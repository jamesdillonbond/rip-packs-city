// app/api/cron/stage-topshot-acquisitions-dune/route.ts
//
// Known-issue #190 (Trevor 2026-11-14 ~8:50 PM PT: "I have the analyst plan ... do #1").
//
// Pages the LATEST result set of the private temp Dune query STAGE_QUERY_ID (pre-2023-11-08
// marketplace buys of Top Shot moments that saved wallets still hold) through the dune-proxy
// worker into public.topshot_dune_acquisition_stage — a REVIEW table. Nothing reads that table
// and nothing here writes moment_acquisitions: Trevor reviews the staged rows before any
// cost-basis write (standing rule).
//
// The staging walk NEVER executes the query. Executions are run by hand (Dune MCP) so their credit cost
// is a decision, not a schedule — the one exception is ?lane=reveals&execute=extra (bottom of this file),
// fenced to one successful execute per 20 h. Each tick first reads ONE row to learn the latest execution id and its
// total row count; when the stage already holds that execution in full it stops there, so the
// hourly cron is ~free once the stage is current. A new execution is restaged in full.
//
// HONESTY: ok is derived from the writes — a tick is ok only when every mapped row of the
// execution was written (count read back from the table, never from a running counter that
// cannot go down). A row Dune returned that fails the shape check is counted as skipped and
// reported; it is never written. A proxy or DB failure fails the run with the error string.
// `dune_budget_state.paused` is the kill switch; an unreadable switch fails the run.
//
// Auth: Bearer ${CRON_SECRET} (Vercel cron) or ${INGEST_SECRET_TOKEN}. 202 + after().
//
// SCHEDULE (2026-11-15): NO lane is in vercel.json. purchases + provenance finished loading on 11-14 and
// Dune reads are paused (cycle spent). To load a new execution: add the lane's cron entry, deploy, run it
// once from Vercel → Schedules → Cron Jobs, then remove the entry. The hop lane is re-added by the
// Dec 13 scheduled task (known-issues #190).
// 2026-12-13 ~5:05 PM PT: hop lane re-added ("57 * * * *") to load execution 01M7FVKJ3ECV58KPMVTV7H3T77.
// Once pipeline_runs shows completed=true for it, every later tick is a 1-row up-to-date read — remove it.
// Loaded 5:57 PM PT (102,800 rows, completed=true); entry removed the same evening. No lane is scheduled.
// 2026-12-14 ~7:45 AM PT (#261): arrivals lane added ("41 */2 * * *") for query 9301326. Until the dune-proxy
// allowlist (DUNE_ALLOWED_QUERY_IDS, Cloudflare dashboard) carries 9301326 each tick logs ok=false with
// query_id_not_allowed; once it does, one tick stages the execution and later ticks are 1-row up-to-date
// reads — then remove the entry. Applying the dates is separate: apply_flow_arrival_dates().
// Loaded 10:41 AM PT 12-14 (73,122 rows, completed=true); applied 10:51 AM PT (20,088 date rows, migration
// 20261214185123); entry removed the same morning. No lane is scheduled.
// 2026-12-14 ~7 PM PT: history lane added ("27,57 * * * *") for query 9304903 (wallet chain ledger, first
// execution = rigged, 224,060 rows). Needs 9304903 in DUNE_ALLOWED_QUERY_IDS (Cloudflare dashboard) like the
// lanes above. Once a tick logs completed=true: run rebuild_wallet_reconstructed_rips(<wallet>) for each
// wallet in the execution, then remove the entry.
// 2026-12-14 ~7:30 PM PT: mints lane added ("12,42 * * * *") for query 9305074 (first execution = rigged,
// 134,340 rows). Same allowlist step. Once it logs completed=true: rebuild_wallet_reconstructed_rips(<wallet>),
// then remove both this entry and the history entry. Loaded 7:42 PM PT (rigged) and both entries removed.
// 2026-12-14 ~9:20 PM PT: BOTH entries back for the other 70 saved wallets (Trevor: "done for everyone",
// executions 01M9W24Q4C2ZC02GNRM16KQM7M history / 01M9W251CK28BVZ3SF9S7Y8BRS mints). Once both log
// completed=true: rebuild_saved_wallet_reconstructed_rips(), then match_saved_wallet_reconstructed_rips(),
// then remove both entries again. 2026-12-15 3:25 AM PT: both removed STALLED, not complete -- Dune's monthly
// credits ran out (402 from 12:12 AM PT) at history offset 534,000 of 2,046,606 and mints 1,041,000 of 1,102,299.
// Credits renew 2027-01-14: re-add both entries then; each lane resumes from the last committed offset of the
// same execution only if that execution's results are still served (Dune keeps results ~90 days).
// 2026-12-18 ~6 PM PT: Trevor chose to finish the load in January (~3,300 of 4,000 credits). Owned by two standalone
// scheduled tasks: "RPC: restart the old pack-history load after Dune credits renew (Jan 14)" (1-14 8:41 AM PT:
// unpause dune_budget_state, re-add both entries) and "RPC: finish the old pack-history load (check, remove lanes,
// report)" (1-17 9:13 AM PT; re-schedules itself up to three times, or parks the rest for 2-14 on a 402).
// 2026-12-14 ~11 AM PT (#263): reveals lane added ("17 * * * *") for query 9302464 (PackNFT.Revealed
// contents of packs saved wallets sold, opened before 2025-10-15). Same allowlist step as arrivals had: until
// DUNE_ALLOWED_QUERY_IDS carries 9302464 each tick logs ok=false with query_id_not_allowed. Unlike the
// review stages, this lane RUNS ITS LOADER (load_pack_reveal_import) after every page it writes and on every
// up-to-date tick (the loader is idempotent: it only takes rows it has not loaded, plus 'no_rip' rows waiting
// for a rip). Remove the entry once a tick logs completed + loader ok.
// Loaded 1:17 PM PT 12-14 (resumed from 25,000 after a 12:17 PM lock timeout; 106,602 rows staged, completed=true,
// loader ok); entry removed the same afternoon. No lane is scheduled.
// 2026-12-14 ~2:35 PM PT: two entries back for the follow-up — `?lane=reveals&execute=extra` daily at 23:07 UTC
// (3:07 PM PST; fires once, then the 20 h fence makes it a no-op) re-runs 9302464 for the ~3.8k pulls still
// unnamed, and `?lane=reveals` ("17 * * * *") stages that execution. Remove both once it is loaded.

import { bearerMatches } from "@/lib/auth/bearer-secret"
import { NextRequest, NextResponse, after } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { writeInvocationHeartbeat } from "@/lib/pipeline/heartbeat"
import { sweepDeadlineSignal } from "@/lib/http/sweep-deadline"
import { recordDuneUsage, columnCount } from "@/lib/dune/budget"
import {
  STAGE_QUERY_ID,
  PROVENANCE_QUERY_ID,
  HOP_QUERY_ID,
  FLOW_ARRIVAL_QUERY_ID,
  mapStageRow,
  mapFlowArrivalRow,
  mapProvenanceStageRow,
  mapHopRow,
  PACK_REVEAL_QUERY_ID,
  mapPackRevealRow,
  buildRevealExtraTokens,
  PACK_REVEAL_COLLECTIONS,
  WALLET_CHAIN_HISTORY_QUERY_ID,
  mapWalletChainHistoryRow,
  WALLET_CHAIN_MINTS_QUERY_ID,
  mapWalletChainMintRow,
} from "@/lib/dune/topshot-acquisition-stage"

export const dynamic = "force-dynamic"
export const maxDuration = 800

const PIPELINE_NAME = "stage-topshot-acquisitions-dune"
// Lanes share one walk. `?lane=provenance` (#190 step 2) loads the wallet-scoped arrival
// provenance into topshot_arrival_provenance; apply_topshot_arrival_provenance() (another
// lane's tested writer) then decides what reaches moment_acquisitions — this route never does.
const LANES = {
  purchases: {
    queryId: STAGE_QUERY_ID,
    table: "topshot_dune_acquisition_stage",
    onConflict: "wallet,nft_id",
    countColumn: "nft_id",
    map: mapStageRow,
    loader: null,
  },
  provenance: {
    queryId: PROVENANCE_QUERY_ID,
    table: "topshot_arrival_provenance",
    onConflict: "wallet,nft_id,arrival_tx",
    countColumn: "nft_id",
    map: mapProvenanceStageRow,
    loader: null,
  },
  hop: {
    queryId: HOP_QUERY_ID,
    table: "topshot_transfer_hop_stage",
    onConflict: "sender,nft_id",
    countColumn: "nft_id",
    map: mapHopRow,
    loader: null,
  },
  // #261 (2026-12-14): All Day / Pinnacle / Golazos / UFC arrival DATES into saved wallets.
  // Review stage only; apply_flow_arrival_dates() decides what reaches moment_acquisitions.
  arrivals: {
    queryId: FLOW_ARRIVAL_QUERY_ID,
    table: "flow_arrival_stage",
    onConflict: "collection_slug,wallet,nft_id",
    countColumn: "nft_id",
    map: mapFlowArrivalRow,
    loader: null,
  },
  // #263 (2026-12-14): contents of packs saved wallets sold, opened before 2025-10-15 (PackNFT.Revealed).
  // Not a review stage: load_pack_reveal_import() names pulls only from chain data, never overwrites a
  // named pull, and is run by this lane once the execution is staged in full.
  reveals: {
    queryId: PACK_REVEAL_QUERY_ID,
    table: "pack_reveal_import",
    onConflict: "collection_id,pack_nft_id,item_kind,item_id",
    countColumn: "item_id",
    map: mapPackRevealRow,
    loader: "load_pack_reveal_import",
  },
  // 2026-12-14 (Trevor: "Yes do it all"): a saved wallet's whole on-chain Top Shot / All Day ledger
  // (query 9304903; buys, sells, pulls, transfers with price and counterparty), 2020-09 to Dune's end.
  // load_wallet_chain_history() marks the rows `sales` / moment_acquisitions already show, so the
  // history readers add only what was missing. After a wallet's execution is staged in full, run
  // rebuild_wallet_reconstructed_rips(<wallet>) once so its custodial pack opens include sold pulls.
  history: {
    queryId: WALLET_CHAIN_HISTORY_QUERY_ID,
    table: "wallet_chain_history",
    onConflict: "collection_id,wallet,tx_hash,nft_id,direction,log_index",
    countColumn: "nft_id",
    map: mapWalletChainHistoryRow,
    loader: "load_wallet_chain_history",
  },
  // 2026-12-14: the mint of every Moment in that ledger (query 9305074), so Moments the wallet no longer
  // holds get a name, a serial and a price. load_wallet_chain_mints() resolves each to an RPC edition.
  // After a wallet's mints are loaded, run rebuild_wallet_reconstructed_rips(<wallet>) again.
  mints: {
    queryId: WALLET_CHAIN_MINTS_QUERY_ID,
    table: "wallet_chain_mints",
    onConflict: "collection_id,nft_id",
    countColumn: "nft_id",
    map: mapWalletChainMintRow,
    loader: "load_wallet_chain_mints",
  },
} as const
type LaneName = keyof typeof LANES
const PAGE_LIMIT = 2000
const WRITE_CHUNK = 1000
const HARD_BUDGET_MS = 720_000
const DUNE_LOG_RESERVE_MS = 30_000
// Dune's per-minute request cap answered 429 after ~77 pages in 46 s (2026-11-14). Pace pages and
// back off on 429 (Retry-After when sent) so a tick walks steadily instead of stopping at the cap.
const INTER_PAGE_MS = 700
const MAX_429_RETRIES = 5
const BACKOFF_BASE_MS = 5_000
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function authed(req: NextRequest): boolean {
  return bearerMatches(req.headers.get("authorization"), "CRON_SECRET", "INGEST_SECRET_TOKEN")
}

type ResultsPage = {
  execution_id?: string
  state?: string
  result?: { rows?: Array<Record<string, unknown>>; metadata?: { total_row_count?: number } }
  next_offset?: number | null
}

export async function GET(req: NextRequest) {
  return run(req)
}
export async function POST(req: NextRequest) {
  return run(req)
}

async function run(req: NextRequest) {
  if (!authed(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const laneParam = req.nextUrl.searchParams.get("lane") ?? "purchases"
  if (!Object.prototype.hasOwnProperty.call(LANES, laneParam)) {
    return NextResponse.json({ error: "unknown lane" }, { status: 400 })
  }
  const laneName = laneParam as LaneName
  const lane = LANES[laneName]
  const executeParam = req.nextUrl.searchParams.get("execute")
  if (executeParam != null) {
    if (laneName !== "reveals" || executeParam !== "extra") {
      return NextResponse.json({ error: "execute=extra is only for lane=reveals" }, { status: 400 })
    }
    return runRevealExtraExecute()
  }
  const pipeline = laneName === "purchases" ? PIPELINE_NAME : `${PIPELINE_NAME}-${laneName}`
  const proxyUrl = process.env.DUNE_PROXY_URL
  const proxySecret = process.env.DUNE_PROXY_SECRET
  const startedAt = new Date().toISOString()
  await writeInvocationHeartbeat({ pipeline, startedAtMs: Date.parse(startedAt) })

  after(async () => {
    const startedMs = Date.now()
    let ok = true
    let errMsg: string | null = null
    let found = 0
    let skipped = 0
    let stagedForExecution: number | null = null
    let executionId: string | null = null
    let totalRows: number | null = null
    let upToDate = false
    let pausedStop = false
    // Next page to read when this tick stops early; the next tick resumes there (never re-buys pages).
    let resumeOffset: number | null = null
    let walkOffset: number | null = null
    let completed = false
    let startOffset = 0
    let loaderResult: unknown = null
    let loaderCalls = 0
    // A row whose conflict key this walk already wrote is skipped and counted: two rows with one key in
    // one upsert is a Postgres error, and across pages it would make the read-back count fall short.
    const seenKeys = new Set<string>()
    let duplicateKeys = 0
    let loaderError: string | null = null

    const fetchPage = async (offset: number, limit: number): Promise<ResultsPage> => {
      for (let attempt = 0; ; attempt++) {
        const page = await fetchOnce(offset, limit)
        if (page !== "rate_limited") return page
        if (attempt >= MAX_429_RETRIES) throw new Error(`dune proxy HTTP 429 at offset ${offset} after ${attempt} retries`)
        const waitMs = BACKOFF_BASE_MS * 2 ** attempt
        if (Date.now() - startedMs + waitMs > HARD_BUDGET_MS) throw new Error(`dune proxy HTTP 429 at offset ${offset}; no time left to back off`)
        await sleep(waitMs)
      }
    }

    const fetchOnce = async (offset: number, limit: number): Promise<ResultsPage | "rate_limited"> => {
      const res = await fetch(
        `${proxyUrl}/results?query_id=${lane.queryId}&limit=${limit}&offset=${offset}`,
        {
          headers: { Authorization: `Bearer ${proxySecret}` },
          cache: "no-store",
          // Whichever fires first: the sweep's own deadline, or 60 s for this one page.
          signal: AbortSignal.any([
            sweepDeadlineSignal(startedMs, HARD_BUDGET_MS, { reserveMs: DUNE_LOG_RESERVE_MS }),
            AbortSignal.timeout(60_000),
          ]),
        },
      )
      const body = (await res.json().catch(() => null)) as ResultsPage | null
      const rows = body?.result?.rows ?? []
      await recordDuneUsage({
        pipeline,
        endpoint: "results",
        queryId: lane.queryId,
        rows: rows.length,
        columns: columnCount(rows),
        httpStatus: res.status,
        note: `offset ${offset}`,
      })
      if (res.status === 429) return "rate_limited"
      if (!res.ok || !body) {
        throw new Error(`dune proxy HTTP ${res.status} at offset ${offset}: ${JSON.stringify(body).slice(0, 300)}`)
      }
      return body
    }

    // A lane with a loader runs it after EVERY page it writes (and on an up-to-date tick), so each call
    // handles about one page of rows: load_pack_reveal_import takes every unloaded row in one statement,
    // and the full 106,603-row execution in one call would outrun the ~120 s PostgREST cap (638 rows took
    // 5.3 s, 12-14). The loader is idempotent (it takes only rows it has not loaded, plus rows still
    // waiting for a rip), so a page re-read after a resume is loaded at most once. Its numeric outputs
    // are summed for the log; an error throws, which fails the run and resumes at that page.
    const runLoader = async (where: string) => {
      if (!lane.loader) return
      const { data: ld, error: ldErr } = await supabaseAdmin.rpc(lane.loader)
      if (ldErr) {
        loaderError = ldErr.message
        throw new Error(`${lane.loader} ${where}: ${ldErr.message}`)
      }
      loaderCalls++
      const acc = (loaderResult ?? {}) as Record<string, number>
      for (const [k, v] of Object.entries((ld ?? {}) as Record<string, unknown>)) {
        if (typeof v === "number") acc[k] = (acc[k] ?? 0) + v
      }
      loaderResult = acc
    }

    try {
      if (!proxyUrl || !proxySecret) throw new Error("DUNE_PROXY_URL / DUNE_PROXY_SECRET unset")

      const { data: st, error: stErr } = await supabaseAdmin
        .from("dune_budget_state")
        .select("paused")
        .eq("id", 1)
        .single()
      if (stErr || !st) throw new Error(`dune_budget_state read: ${stErr?.message ?? "no row"}`)
      if (st.paused === true) {
        pausedStop = true
      } else {
        // One row tells us which execution is latest and how big it is.
        const head = await fetchPage(0, 1)
        executionId = head.execution_id ?? null
        const t = head.result?.metadata?.total_row_count
        totalRows = typeof t === "number" ? t : null
        if (!executionId || totalRows == null) {
          throw new Error(`no completed execution to stage (state ${head.state ?? "unknown"})`)
        }

        const { count: haveCount, error: haveErr } = await supabaseAdmin
          .from(lane.table)
          .select(lane.countColumn, { count: "exact", head: true })
          .eq("dune_execution_id", executionId)
        if (haveErr || haveCount == null) throw new Error(`stage count read: ${haveErr?.message ?? "no count"}`)

        // Done = a previous tick walked this execution to its end. A row count alone cannot say so:
        // rows the mapper skips are never written, so the count may never reach Dune's total, and
        // relying on it alone would re-buy the whole result every hour.
        const { count: doneRuns, error: doneErr } = await supabaseAdmin
          .from("pipeline_runs")
          .select("id", { count: "exact", head: true })
          .eq("pipeline", pipeline)
          .eq("extra->>execution_id", executionId)
          .eq("extra->>completed", "true")
        if (doneErr || doneRuns == null) throw new Error(`completion read: ${doneErr?.message ?? "no count"}`)

        if (haveCount >= totalRows || doneRuns > 0) {
          upToDate = true
          stagedForExecution = haveCount
          await runLoader("on an up-to-date tick")
        } else {
          // Resume where the last tick on THIS execution stopped. Pages already written are not
          // re-read: Dune bills result reads by volume, and a restart from 0 would buy them again.
          const { data: prev, error: prevErr } = await supabaseAdmin
            .from("pipeline_runs")
            .select("extra")
            .eq("pipeline", pipeline)
            .eq("extra->>execution_id", executionId)
            .not("extra->>resume_offset", "is", null)
            .order("started_at", { ascending: false })
            .limit(1)
          if (prevErr) throw new Error(`resume read: ${prevErr.message}`)
          const prevOffset = Number((prev?.[0]?.extra as { resume_offset?: unknown } | undefined)?.resume_offset)
          startOffset = Number.isInteger(prevOffset) && prevOffset > 0 ? prevOffset : 0
          let offset = startOffset
          for (;;) {
            walkOffset = offset
            if (Date.now() - startedMs > HARD_BUDGET_MS) {
              resumeOffset = offset
              throw new Error(`time budget spent at offset ${offset}; next tick resumes there`)
            }
            const page = await fetchPage(offset, PAGE_LIMIT)
            if (page.execution_id !== executionId) {
              throw new Error(`execution changed mid-walk (${executionId} -> ${page.execution_id}); rerun`)
            }
            const rows = page.result?.rows ?? []
            found += rows.length
            const mapped: Record<string, unknown>[] = []
            for (const r of rows) {
              const m = lane.map(r, executionId) as Record<string, unknown> | null
              if (!m) {
                skipped++
                continue
              }
              const key = lane.onConflict.split(",").map((c) => String(m[c])).join("|")
              if (seenKeys.has(key)) {
                skipped++
                duplicateKeys++
                continue
              }
              seenKeys.add(key)
              mapped.push(m)
            }
            for (let i = 0; i < mapped.length; i += WRITE_CHUNK) {
              const { error: upErr } = await supabaseAdmin
                .from(lane.table)
                .upsert(mapped.slice(i, i + WRITE_CHUNK), { onConflict: lane.onConflict })
              if (upErr) throw new Error(`stage upsert at offset ${offset}: ${upErr.message}`)
            }
            if (mapped.length > 0) await runLoader(`after offset ${offset}`)
            if (page.next_offset == null || rows.length === 0) break
            offset = Number(page.next_offset)
            await sleep(INTER_PAGE_MS)
          }
          walkOffset = null
          completed = true

          // Written = what the table now holds for this execution, read back.
          const { count: afterCount, error: afterErr } = await supabaseAdmin
            .from(lane.table)
            .select(lane.countColumn, { count: "exact", head: true })
            .eq("dune_execution_id", executionId)
          if (afterErr || afterCount == null) throw new Error(`stage count re-read: ${afterErr?.message ?? "no count"}`)
          stagedForExecution = afterCount
          if (startOffset === 0 && found !== totalRows) {
            ok = false
            errMsg = `paged ${found} rows but Dune reports ${totalRows}`
          } else if (startOffset === 0 && afterCount !== found - skipped) {
            ok = false
            errMsg = `stage holds ${afterCount} rows for ${executionId}, expected ${found - skipped}`
          }
        }
      }
    } catch (e) {
      // Any failure mid-walk resumes at the page that did not finish, never at 0.
      if (resumeOffset == null && walkOffset != null) resumeOffset = walkOffset
      ok = false
      errMsg = e instanceof Error ? e.message : String(e)
    }

    try {
      await supabaseAdmin.rpc("log_pipeline_run", {
        p_pipeline: pipeline,
        p_started_at: startedAt,
        p_rows_found: found,
        p_rows_written: upToDate ? 0 : stagedForExecution,
        p_rows_skipped: skipped,
        p_ok: ok,
        p_error: errMsg,
        p_extra: {
          query_id: lane.queryId,
          execution_id: executionId,
          dune_total_rows: totalRows,
          staged_for_execution: stagedForExecution,
          up_to_date: upToDate,
          ...(completed ? { completed: true } : {}),
          ...(startOffset > 0 ? { resumed_from: startOffset } : {}),
          ...(resumeOffset != null ? { resume_offset: resumeOffset } : {}),
          ...(pausedStop ? { paused: true } : {}),
          ...(duplicateKeys > 0 ? { duplicate_keys: duplicateKeys } : {}),
          ...(lane.loader ? { loader: lane.loader, loader_calls: loaderCalls, loader_result: loaderResult, loader_error: loaderError } : {}),
          duration_ms: Date.now() - startedMs,
        },
      })
    } catch (logErr) {
      console.log(`[${pipeline}] log_pipeline_run err: ${logErr instanceof Error ? logErr.message : String(logErr)}`)
    }
  })

  return NextResponse.json({ ok: true, accepted: true, pipeline }, { status: 202 })
}

// ── ?lane=reveals&execute=extra (#263 follow-up, 2026-12-14) ─────────────────────────────────────
// Re-executes the reveal query (9302464) with wallets = '' and extra = every UNNAMED Top Shot / All Day
// pull on record ('<coll>:<pack>:<nft>' tokens). The query then looks each NFT's mint up directly (no
// Revealed row needed), so the next ?lane=reveals tick stages that execution and its loader names those
// rows (a named row is never overwritten). This is the only path in this route that SPENDS Dune
// credits (~180 for the full-history mint scan, 12-14), so it is fenced: the shared kill switch, at most
// one successful execute per 20 h for this pipeline, and nothing at all when there is no unnamed pull.
// It does not wait for the execution; Dune keeps serving the previous result until the new one completes.
const EXECUTE_PIPELINE = `${PIPELINE_NAME}-reveals-execute`
const EXECUTE_MIN_GAP_MS = 20 * 3600_000
const TOKEN_PAGE = 1000

async function runRevealExtraExecute() {
  const proxyUrl = process.env.DUNE_PROXY_URL
  const proxySecret = process.env.DUNE_PROXY_SECRET
  const startedAt = new Date().toISOString()
  await writeInvocationHeartbeat({ pipeline: EXECUTE_PIPELINE, startedAtMs: Date.parse(startedAt) })

  after(async () => {
    const startedMs = Date.now()
    let ok = true
    let errMsg: string | null = null
    let tokens = 0
    let skippedReason: string | null = null
    let executionId: string | null = null
    try {
      if (!proxyUrl || !proxySecret) throw new Error("DUNE_PROXY_URL / DUNE_PROXY_SECRET unset")
      const { data: st, error: stErr } = await supabaseAdmin
        .from("dune_budget_state")
        .select("paused")
        .eq("id", 1)
        .single()
      if (stErr || !st) throw new Error(`dune_budget_state read: ${stErr?.message ?? "no row"}`)
      if (st.paused === true) skippedReason = "dune_paused"

      if (skippedReason == null) {
        const { count: recent, error: recentErr } = await supabaseAdmin
          .from("pipeline_runs")
          .select("id", { count: "exact", head: true })
          .eq("pipeline", EXECUTE_PIPELINE)
          .eq("ok", true)
          .not("extra->>execution_id", "is", null)
          .gte("started_at", new Date(startedMs - EXECUTE_MIN_GAP_MS).toISOString())
        if (recentErr || recent == null) throw new Error(`recent-execute read: ${recentErr?.message ?? "no count"}`)
        if (recent > 0) skippedReason = "executed_within_20h"
      }

      if (skippedReason == null) {
        const rows: Array<{ collection_id: string; pack_nft_id: string; nft_id: string }> = []
        for (let from = 0; ; from += TOKEN_PAGE) {
          const { data, error } = await supabaseAdmin
            .from("pack_open_pulls")
            .select("collection_id,pack_nft_id,nft_id")
            .is("edition_id", null)
            .in("collection_id", Object.values(PACK_REVEAL_COLLECTIONS))
            .order("collection_id", { ascending: true })
            .order("pack_nft_id", { ascending: true })
            .order("nft_id", { ascending: true })
            .range(from, from + TOKEN_PAGE - 1)
          // A failed page fails the run: a partial token list would spend credits on part of the set.
          if (error || !data) throw new Error(`unnamed pulls read at ${from}: ${error?.message ?? "no data"}`)
          rows.push(...data)
          if (data.length < TOKEN_PAGE) break
        }
        const list = buildRevealExtraTokens(rows)
        tokens = list.length
        if (tokens === 0) skippedReason = "no_unnamed_pulls"
        else {
          const exRes = await fetch(`${proxyUrl}/execute?query_id=${PACK_REVEAL_QUERY_ID}`, {
            method: "POST",
            headers: { Authorization: `Bearer ${proxySecret}`, "Content-Type": "application/json" },
            body: JSON.stringify({ query_parameters: { wallets: "", extra: list.join(",") } }),
            cache: "no-store",
            signal: AbortSignal.timeout(60_000),
          })
          await recordDuneUsage({
            pipeline: EXECUTE_PIPELINE,
            endpoint: "execute",
            queryId: PACK_REVEAL_QUERY_ID,
            httpStatus: exRes.status,
            note: `extra tokens=${tokens}`,
          })
          if (!exRes.ok) {
            const detail = await exRes.text().catch(() => "<body unreadable>")
            throw new Error(`execute HTTP ${exRes.status}: ${detail.slice(0, 300)}`)
          }
          executionId = ((await exRes.json().catch(() => null)) as { execution_id?: string } | null)?.execution_id ?? null
          if (!executionId) throw new Error("execute answered without an execution_id")
        }
      }
    } catch (e) {
      ok = false
      errMsg = e instanceof Error ? e.message : String(e)
    }
    try {
      await supabaseAdmin.rpc("log_pipeline_run", {
        p_pipeline: EXECUTE_PIPELINE,
        p_started_at: startedAt,
        p_rows_found: tokens,
        p_rows_written: null,
        p_rows_skipped: null,
        p_ok: ok,
        p_error: errMsg,
        p_extra: {
          query_id: PACK_REVEAL_QUERY_ID,
          execution_id: executionId,
          extra_tokens: tokens,
          ...(skippedReason ? { skipped_reason: skippedReason } : {}),
          duration_ms: Date.now() - startedMs,
        },
      })
    } catch (logErr) {
      console.log(`[${EXECUTE_PIPELINE}] log_pipeline_run err: ${logErr instanceof Error ? logErr.message : String(logErr)}`)
    }
  })

  return NextResponse.json({ ok: true, accepted: true, pipeline: EXECUTE_PIPELINE }, { status: 202 })
}
