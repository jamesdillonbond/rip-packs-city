// app/api/cron/ownership-onchain-walk/route.ts
//
// Pipeline B — on-chain VERIFICATION walk for the TopShot ownership index.
//
// The Dune pipeline (Pipeline A, sync-topshot-ownership-dune) discovers the full
// rookie holder graph via event replay. This route independently CONFIRMS it on
// chain: for the stalest-verified holder wallets, it reads the wallet's current
// TopShot moment-ID set from Flow REST (one cheap call per wallet — no per-moment
// metadata, since we already hold the metadata from Dune) and re-stamps every
// Dune-attributed rookie NFT the wallet STILL holds as source='onchain_walk' with
// a fresh observed_at. NFTs attributed to the wallet but no longer on chain are
// counted as `vanished` (the wallet traded them in, sold or moved them). They are
// NOT deleted — the Dune sync sizes its paid re-walk by count(source='dune') — but
// since 2026-10-15 they are FLAGGED: `walk_missed_at` is set through
// mark_topshot_ownership_walk_missed(), and every holdings reader counts only
// `walk_missed_at IS NULL`. Before that, ~24.5k vanished rows per run stayed
// credited to their old holder forever (the rookie collector boards, Top owners,
// squeeze Top-5 hold). A DB trigger clears the flag when a later write re-confirms
// or moves the row, so Pipeline A's re-discovery needs no change.
//
// INDEXING NEW SETS (2026-10-15). The Dune lane that discovered holdings died on
// 2026-09-10, so no set it had not already covered (topshot_index_dune_sets,
// 39 sets) entered the index, and Series 2026-27 would never have. The walk already holds every
// wallet's full ID set, so it now also sends the ids at or above
// get_topshot_index_walk_id_floor() (the lowest mapped id past the Dune-era
// sets; new mints only get higher ids) to topshot_index_walk_holdings, which
// writes the ones that map to an edition in a set from 219 up that Dune never
// covered as that wallet's holding (2026-10-16: was "> 265", which skipped the
// Series 8 sets Dune missed, e.g. WNBA Base Set). Ids that map to nothing yet are
// queued (topshot_index_unmapped_ids) for the chain hydrator, and indexed on the
// wallet's next walk once hydrated. The
// rotation (get_stale_ownership_wallets) also carries recent pack openers and
// marketplace buyers with no row yet (topshot_ownership_walk_candidates); the
// same call stamps each candidate walked so it does not block the rotation.
//
// Fail OPEN: a wallet whose ID read errored, whose row read was partial, or whose
// read returned NO ids at all (a missing collection capability reads as [] —
// indistinguishable from an emptied wallet) flags nothing.
//
// Reconciliation: both pipelines upsert on nft_id; on-chain confirmation wins
// (fresher observed_at). Flow public REST is free, so this can run daily at no
// Dune-credit cost. It reuses ONLY the contract-verified getOwnedMomentIds script
// from app/api/wallet-backfill/route.ts — no new/unverified Cadence.
//
// Auth: Bearer INGEST_SECRET_TOKEN | CRON_SECRET. after()-wrapped, budgeted,
// logs pipeline_runs('ownership-onchain-walk'). Cron: daily (operator-wired).

import { bearerMatches } from "@/lib/auth/bearer-secret"
import { NextRequest, NextResponse, after } from "next/server"
import fcl from "@/lib/chains/flow/flow"
import * as t from "@onflow/types"
import { supabaseAdmin } from "@/lib/supabase"
import { writeInvocationHeartbeat } from "@/lib/pipeline/heartbeat";
import { rpcWithRetry } from "@/lib/analytics/rpc-with-retry"
import { isComputationLimitError, isStorageLimitError } from "@/lib/chains/flow/wallet-backfill-helpers"

export const dynamic = "force-dynamic"
export const maxDuration = 800

const PIPELINE = "ownership-onchain-walk"
const WALLETS_PER_RUN = 800; // stalest-verified holder wallets per run (cycles the herd over a few runs)
const CONCURRENCY = 6; // parallel Flow REST reads — modest, to stay under public-node rate limits
const UPSERT_CHUNK = 500;
const MARK_CHUNK = 1000;
// 2026-12-16: 5000 -> 2000. topshot_index_walk_holdings is ~linear in ids (pgss: mean 1.9 s, ~88.7k
// blocks per 5000-id call) but its tail reached 28.9 s against the 30 s service_role cap in the
// 5-5:30 PM PT spell: 3 of the 4 kills 12-14..12-16 were this call ("index-walk:" without "id floor:").
// A smaller chunk bounds one call near 12 s at the same tail, and a timeout loses one chunk, not the run's
// whole index write. Same total work. (deep-audit-2026-12-15 B-4)
const INDEX_CHUNK = 2000;
const BUDGET_MS = 720_000; // stop before the 800s lambda ceiling
const WALLET_ERROR_SAMPLE_MAX = 10; // named failures carried on the run row (extra.wallet_error_samples)

// Retry budget for the ONE query that gates the whole run (get_stale_ownership_wallets).
//
// Why this is deliberately far longer than rpc-with-retry's page-render default
// (3 attempts / ~250ms of backoff): that default is tuned for a request a human is
// waiting on, where a long retry trades a 500 for a 20s hang. Nobody is waiting on
// a daily cron. On 2026-08-15 and 08-16 this route died at ~72s with
// "Timed out acquiring connection from connection pool" on this exact call —
// wallets_walked 0, rows_written 0, budget_hit false — so it burned a whole day's
// tick without touching its own 720s budget. Retrying costs one cheap read; NOT
// retrying costs a day of ownership freshness.
//
// Sized to stay well inside BUDGET_MS: worst case ~5 min here still leaves ~7 min
// to walk, and the walk loop's own `Date.now() - startedMs > BUDGET_MS` check already
// accounts for time spent here, so a slow fetch degrades to PARTIAL progress rather
// than an overrun. Partial is real progress — the queue is oldest-observed_at-first
// and resumable, so the next tick picks up where this one stopped.
//
// ⚠ This is a mitigation, NOT a proven fix: if the pool is saturated for longer than
// WALLET_FETCH_BUDGET_MS the run still fails, exactly as before. It converts a
// guaranteed total loss into a likely recovery. Judge it by wallets_walked on the
// next few ticks, not by this comment.
const WALLET_FETCH_ATTEMPTS = 3;
const WALLET_FETCH_BASE_DELAY_MS = 20_000;
const WALLET_FETCH_BUDGET_MS = 300_000;

type OwnershipRow = {
  nft_id: string;
  edition_external_id: string;
  owner_address: string;
  serial_number: number | null;
  source: string;
  observed_at: string;
};

function authed(req: NextRequest): boolean {
  const auth = req.headers.get("authorization");
  return (
    bearerMatches(auth, "INGEST_SECRET_TOKEN", "CRON_SECRET")
  );
}

// Verbatim from app/api/wallet-backfill/route.ts — a wallet's held TopShot moment
// IDs in one Flow REST call. Contract-verified in production; not modified here.
async function getOwnedMomentIds(wallet: string): Promise<string[]> {
  const cadence = `
    import TopShot from 0x0b2a3299cc857e29
    access(all)
    fun main(address: Address): [UInt64] {
      let acct = getAccount(address)
      let col = acct.capabilities.borrow<&{TopShot.MomentCollectionPublic}>(/public/MomentCollection)
      if col == nil { return [] }
      return col!.getIDs()
    }
  `;
  const result = await fcl.query({ cadence, args: (arg: any) => [arg(wallet, t.Address)] });
  return Array.isArray(result) ? (result as unknown[]).map((x) => String(x)) : [];
}

// Bounded-concurrency map (verbatim shape from wallet-backfill).
async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;
  async function runWorker() {
    while (true) {
      const currentIndex = nextIndex++;
      if (currentIndex >= items.length) return;
      results[currentIndex] = await worker(items[currentIndex], currentIndex);
    }
  }
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, () => runWorker())
  );
  return results;
}

export async function POST(req: NextRequest) {
  return run(req);
}
export async function GET(req: NextRequest) {
  return run(req);
}

async function run(req: NextRequest) {
  if (!authed(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const startedAt = new Date().toISOString();

  // ── Invocation heartbeat (2026-08-20) ────────────────────────────────────
  // `maxDuration` here is 800 s — the longest in the fleet, so this is where a
  // wall kill is most likely, and this route's terminal `log_pipeline_run` sits
  // INSIDE the `after()` body below. A kill terminates the function with that
  // insert still pending, so the tick writes NOTHING and is indistinguishable
  // from a cron that never fired. `try/catch` cannot close it (the kill is
  // outside the language) and `finally` does not run reliably here.
  //
  // Written BEFORE any early return below, so a skipped tick still proves the
  // route was reached. Kills are then read by CORRELATION — a
  // `${PIPELINE}-heartbeat` row with no matching terminal row. Never throws.
  await writeInvocationHeartbeat({
    pipeline: PIPELINE,
    startedAtMs: Date.parse(startedAt),
  });


  after(async () => {
    const startedMs = Date.now();
    const nowIso = new Date().toISOString();
    let ok = true;
    let errMsg: string | null = null;
    let walletsWalked = 0;
    let confirmed = 0;
    let written = 0;
    let vanished = 0;
    let walletErrors = 0;
    // 2026-11-22: wallets no single Flow script can enumerate (Cadence 1110 computation / 1106 storage limit on
    // getIDs). Measured via the access node: TopShot_Buyback_2 0xe1f2a091f7bb5245 (>80k Moments) and
    // 0x0d744d23165bfb6c (~158k) — the same two wallet-backfill classifies as computation_limit_exceeded since
    // 09-25. They are a permanent property, not an error: counted apart so `wallet_errors` can read 0, and
    // stamped as walked so the oldest-first scheduler stops handing them back every run (they cannot be
    // confirmed or flagged either way; their rows are left as they are).
    let walletsTooLarge = 0;
    const tooLargeWallets: string[] = [];
    // 2026-11-22: WHICH wallets failed and why. `wallet_errors` read exactly 2 on every run for days with
    // nothing naming them; a wallet whose walk throws is never re-stamped, so the oldest-first selector hands
    // the same one back every run. Bounded, so a mass failure cannot bloat the row.
    const walletErrorSamples: Array<{ wallet: string; stage: string; error: string }> = [];
    const noteWalletError = (wallet: string, stage: string, err: unknown) => {
      walletErrors++;
      if (walletErrorSamples.length < WALLET_ERROR_SAMPLE_MAX) {
        walletErrorSamples.push({ wallet, stage, error: (err instanceof Error ? err.message : String(err)).slice(0, 200) });
      }
    };
    let budgetHit = false;
    let markedMissed = 0;
    let markError: string | null = null;
    let idFloor: number | null = null;
    let indexWritten = 0;
    let candidatesStamped = 0;
    let unmappedQueued = 0;
    let indexError: string | null = null;
    let indexIdsSent = 0;

    try {
      const { data: walletRows, error: wErr } = await rpcWithRetry<
        Array<{ owner_address: string }>
      >(
        supabaseAdmin as never,
        "get_stale_ownership_wallets",
        { p_limit: WALLETS_PER_RUN },
        {
          attempts: WALLET_FETCH_ATTEMPTS,
          baseDelayMs: WALLET_FETCH_BASE_DELAY_MS,
          timeoutMs: WALLET_FETCH_BUDGET_MS,
        }
      );
      if (wErr) throw new Error(`stale-wallets: ${wErr.message}`);
      const wallets = ((walletRows ?? []) as Array<{ owner_address: string }>).map(
        (r) => r.owner_address
      );

      // Lowest moment id worth sending to the new-set indexer. A failed read
      // indexes nothing this run (and says so) — it never sends every id.
      {
        const { data: floorData, error: floorErr } = await (supabaseAdmin as any).rpc("get_topshot_index_walk_id_floor")
        // Recorded here, folded into `ok` after the confirmations and flags
        // (a floor failure must not stop the walk's own work).
        if (floorErr) indexError = `id floor: ${floorErr.message}`
        else if (floorData != null && Number.isFinite(Number(floorData))) idFloor = Number(floorData)
      }
      const indexOwners: string[] = [];
      const indexIds: number[] = [];
      const walkedOk: string[] = [];

      const upsertBuf: OwnershipRow[] = [];
      // (owner, nft_id) pairs a clean walk of that owner did not find.
      const missedOwners: string[] = [];
      const missedNftIds: string[] = [];

      await mapWithConcurrency(wallets, CONCURRENCY, async (wallet) => {
        if (Date.now() - startedMs > BUDGET_MS) {
          budgetHit = true;
          return;
        }
        let heldIds: Set<string>;
        try {
          heldIds = new Set(await getOwnedMomentIds(wallet));
        } catch (err) {
          if (isComputationLimitError(err) || isStorageLimitError(err)) {
            walletsTooLarge++;
            tooLargeWallets.push(wallet);
            return;
          }
          noteWalletError(wallet, "chain", err);
          return;
        }
        walletsWalked++;
        if (idFloor != null) {
          for (const id of heldIds) {
            const n = Number(id);
            if (Number.isFinite(n) && n >= idFloor) {
              indexOwners.push(wallet);
              indexIds.push(n);
            }
          }
        }

        // This wallet's Dune-attributed rookie rows.
        //
        // 🚨 THE OLD JUSTIFICATION WAS AN AVERAGE USED AS A BOUND: "avg ~23/wallet,
        // well under PostgREST's 1000-row cap". An average says nothing about the
        // tail, and the tail is exactly who this walk exists for. Measured live
        // 2026-09-02: 270,424 rows over 7,903 owners (avg 34), but the MAX is
        // 26,737 and **21 owners hold more than 1,000** — for each of those the
        // read returned 1,000 rows with no error and no short page, so the walk
        // silently confirmed a fraction of their holdings and left the rest
        // looking unconfirmed.
        //
        // Keyset on nft_id, which is this table's primary key.
        const rows: Array<{ nft_id: string; edition_external_id: string; serial_number: number | null }> = [];
        {
          const PAGE = 1000;
          const MAX_PAGES = 100;
          let cursor = "";
          let readErr: string | null = null;
          for (let page = 0; page < MAX_PAGES; page++) {
            let q = (supabaseAdmin as any)
              .from("topshot_ownership")
              .select("nft_id, edition_external_id, serial_number")
              .eq("owner_address", wallet)
              .order("nft_id", { ascending: true })
              .limit(PAGE);
            if (cursor) q = q.gt("nft_id", cursor);
            const { data, error } = await q;
            if (error) { readErr = error.message || String(error) || "ownership read failed"; break; }
            const pageRows = (data ?? []) as typeof rows;
            rows.push(...pageRows);
            if (pageRows.length < PAGE) break;
            const next = pageRows[pageRows.length - 1]?.nft_id;
            // No cursor means no progress — stop rather than re-read page 0.
            if (!next || next === cursor) break;
            cursor = next;
          }
          if (readErr) {
            noteWalletError(wallet, "ownership-read", readErr);
            return;
          }
        }
        // 2026-11-22: stamped as walked only once BOTH reads succeeded. p_walked now also ranks the scheduler
        // (topshot_ownership_owner_walks, 20261123000937): a wallet whose ownership read failed must stay at the
        // head and be retried next run, not rotate to the back for ~3 days.
        walkedOk.push(wallet);
        // An empty ID set cannot be told apart from a missing collection capability.
        const canFlag = heldIds.size > 0;
        for (const r of rows as Array<{
          nft_id: string;
          edition_external_id: string;
          serial_number: number | null;
        }>) {
          if (heldIds.has(String(r.nft_id))) {
            confirmed++;
            upsertBuf.push({
              nft_id: String(r.nft_id),
              edition_external_id: r.edition_external_id,
              owner_address: wallet,
              serial_number: r.serial_number,
              source: "onchain_walk",
              observed_at: nowIso,
            });
          } else {
            vanished++;
            if (canFlag) {
              missedOwners.push(wallet);
              missedNftIds.push(String(r.nft_id));
            }
          }
        }
      });

      // `confirmed` is what the chain CONFIRMED; `written` is what LANDED. A
      // plain upsert writes every row it is sent or none, so a chunk counts in
      // full on success — and the chunks after a failed one are not written and
      // must not be reported as written (2026-09-26: rows_written was
      // `confirmed`, counted at buffer time).
      for (let i = 0; i < upsertBuf.length; i += UPSERT_CHUNK) {
        const chunk = upsertBuf.slice(i, i + UPSERT_CHUNK);
        const { error } = await supabaseAdmin
          .from("topshot_ownership")
          .upsert(chunk, { onConflict: "nft_id" });
        if (error) {
          ok = false;
          errMsg = `upsert: ${error.message}`;
          break;
        }
        written += chunk.length;
      }

      // Flag what the walk did not find — only after every confirmation landed, so
      // a failed upsert can never leave a held row flagged without its re-stamp.
      if (ok) {
        for (let i = 0; i < missedOwners.length; i += MARK_CHUNK) {
          const { data, error } = await (supabaseAdmin as any).rpc("mark_topshot_ownership_walk_missed", {
            p_owners: missedOwners.slice(i, i + MARK_CHUNK),
            p_nft_ids: missedNftIds.slice(i, i + MARK_CHUNK),
            p_walk_at: nowIso,
          });
          if (error) {
            ok = false;
            markError = error.message;
            errMsg = `mark-missed: ${error.message}`;
            break;
          }
          markedMissed += typeof data === "number" ? data : 0;
        }
      }

      // Index holdings in sets past the Dune-era index, and stamp the walked
      // candidates. After the confirmations and flags, so a moment that moved
      // here from a flagged row is re-owned (the DB trigger clears its flag).
      indexIdsSent = indexIds.length;
      // Called even when the floor read failed (no ids then): the walked
      // candidates must still be stamped, or they would hold the head of the
      // rotation every run.
      const stampWalked = [...walkedOk, ...tooLargeWallets];
      if (ok && stampWalked.length > 0) {
        const chunks = Math.max(1, Math.ceil(indexIds.length / INDEX_CHUNK));
        for (let c = 0; c < chunks; c++) {
          const { data, error } = await (supabaseAdmin as any).rpc("topshot_index_walk_holdings", {
            p_owners: indexOwners.slice(c * INDEX_CHUNK, (c + 1) * INDEX_CHUNK),
            p_nft_ids: indexIds.slice(c * INDEX_CHUNK, (c + 1) * INDEX_CHUNK),
            p_walked: c === 0 ? stampWalked : [],
            p_walk_at: nowIso,
          });
          if (error) {
            ok = false;
            indexError = indexError ?? error.message;
            errMsg = errMsg ?? `index-walk: ${error.message}`;
            break;
          }
          const d = (data ?? {}) as { written?: number; candidates_stamped?: number; unmapped_queued?: number };
          unmappedQueued += Number(d.unmapped_queued ?? 0);
          indexWritten += Number(d.written ?? 0);
          candidatesStamped += Number(d.candidates_stamped ?? 0);
        }
      }
      if (indexError != null && ok) {
        ok = false;
        errMsg = errMsg ?? `index-walk: ${indexError}`;
      }
    } catch (e) {
      ok = false;
      errMsg = `${errMsg ? errMsg + "; " : ""}threw: ${e instanceof Error ? e.message : String(e)}`;
    }

    try {
      await (supabaseAdmin as any).rpc("log_pipeline_run", {
        p_pipeline: PIPELINE,
        p_started_at: startedAt,
        p_rows_found: confirmed + vanished,
        p_rows_written: written,
        p_rows_skipped: vanished,
        p_ok: ok,
        p_error: errMsg,
        p_extra: {
          wallets_walked: walletsWalked,
          confirmed,
          written,
          vanished,
          // newly flagged this run (already-flagged rows are not re-counted)
          marked_missed: markedMissed,
          mark_error: markError,
          id_floor: idFloor,
          index_ids_sent: indexIdsSent,
          index_written: indexWritten,
          candidates_stamped: candidatesStamped,
          unmapped_queued: unmappedQueued,
          index_error: indexError,
          wallet_errors: walletErrors,
          wallet_error_samples: walletErrorSamples,
          wallets_too_large: walletsTooLarge,
          wallets_too_large_list: tooLargeWallets.slice(0, WALLET_ERROR_SAMPLE_MAX),
          budget_hit: budgetHit,
          duration_ms: Date.now() - startedMs,
        },
      });
    } catch (logErr) {
      console.log(
        `[${PIPELINE}] log_pipeline_run err: ${logErr instanceof Error ? logErr.message : String(logErr)}`
      );
    }
  });

  return NextResponse.json({ ok: true, accepted: true, pipeline: PIPELINE }, { status: 202 });
}
