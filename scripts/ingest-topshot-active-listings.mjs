#!/usr/bin/env node
/**
 * scripts/ingest-topshot-active-listings.mjs
 *
 * Underpriced #1s deal-board ingest — the Atlas-fetching half. Runs from the Windows
 * task on Trevor's machine, with a GitHub Actions backstop. It shells out to curl for
 * every Atlas call. All DB I/O goes through the Vercel route
 * /api/cron/topshot-active-listings-ingest (Bearer INGEST_SECRET_TOKEN) so the
 * service-role key never leaves Vercel.
 *
 * Per sweep:
 *   1. GET targets (board candidates with an Atlas editionId) from the route.
 *   2. For each target, curl Atlas SearchMarketplaceTransactions(completed:false)
 *      twice — SERIAL_NUMBER ASC limit 1 (the #1 end) and DESC limit 1 (the
 *      perfect end). Accept a boundary row ONLY if its serialNumber equals the
 *      target (1 / circulation_count); otherwise that special serial isn't listed.
 *   3. POST the matched #1/perfect rows to the route (chunked upsert).
 *   4. Final POST { deactivate:true } -> drop listings not re-seen in 6h + log.
 *
 * 2026-12-22 — THIS SCRIPT SAYS WHO IT IS. Since that day it reads the address Top Shot
 * documents for tools (nbatopshot.com/build/context.md), names itself in the User-Agent,
 * and sends no Origin/Referer. From 2026-09-19 to 2026-12-22 it drove a Chromium with
 * its automation flags removed so Cloudflare would not challenge it. That worked around
 * a bot check, and is gone on purpose (Trevor, 2026-12-22).
 * ⛔ If Top Shot refuses the named User-Agent (401/403), that is its answer. Do not
 * bring back a browser, browser headers or a proxy: let the run fail and tell Trevor
 * (docs/strategy/topshot-builder-rules-2026-12-18.md).
 *
 * Env:
 *   INGEST_SECRET_TOKEN   (required) — Bearer for the route
 *   BASE_URL              (default https://www.rippackscity.com)
 *   FLOOR                 (default 100) — min #1 estimate $ to be a target
 *   MAX_TARGETS           (optional) — cap targets processed (smoke testing)
 *   DRY_RUN=1             — fetch Atlas + report, but do not upsert/deactivate
 *   DEADLINE_MS           (default 24min) — internal wall-clock budget. If a slow
 *                         or throttling Atlas pushes the sweep past this, the loop
 *                         stops early, flushes the partial rows, and logs a degraded
 *                         run (ok:false, NO deactivate) instead of running into the
 *                         GitHub job's 30-min limit, which kills the
 *                         process mid-sweep — losing all buffered rows AND writing
 *                         no pipeline_runs row (a silent stall). Keep it under
 *                         the workflow's timeout-minutes.
 */

import { execFile } from "child_process";
import { promisify } from "util";
import { pathToFileURL } from "url";

const execFileP = promisify(execFile);

const BASE_URL = (process.env.BASE_URL || "https://www.rippackscity.com").replace(/\/$/, "");
const TOKEN = process.env.INGEST_SECRET_TOKEN;
const FLOOR = process.env.FLOOR != null && process.env.FLOOR !== "" ? Number(process.env.FLOOR) : 100;
const MAX_TARGETS = process.env.MAX_TARGETS ? Number(process.env.MAX_TARGETS) : Infinity;
// TARGET_OFFSET / CHUNK_MODE let an operator run one sweep as several bounded
// invocations (e.g. from a shell with a 3-minute cap): each chunk upserts its slice
// and posts NO final/deactivate; the operator posts `{ final:true, deactivate:true }`
// once after the last chunk, within the route's 6 h re-seen window. Default: whole list.
const TARGET_OFFSET = process.env.TARGET_OFFSET ? Number(process.env.TARGET_OFFSET) : 0;
const CHUNK_MODE = TARGET_OFFSET > 0 || process.env.CHUNK_MODE === "1";
const DRY_RUN = process.env.DRY_RUN === "1" || process.env.DRY_RUN === "true";


const ROUTE = `${BASE_URL}/api/cron/topshot-active-listings-ingest`;
const ATLAS_URL =
  "https://nbatopshot.com/api/atlas/public/atlas.v1.MarketplaceService/SearchMarketplaceTransactions";
// The same named User-Agent the database lanes send (atlas_market_headers('nba')).
const ATLAS_HEADERS = {
  "connect-protocol-version": "1",
  "content-type": "application/json",
  "User-Agent": "RipPacksCity/1.0 (+https://www.rippackscity.com)",
};
// Top Shot's builder page asks for about one request a second per tool. Measured start to
// start, so a slow answer is not paid for twice.
const ATLAS_MIN_INTERVAL_MS = 1000;
const ATLAS_MODE = "documented"; // pipeline_runs.extra.atlas_mode
const UPSERT_CHUNK = 200;
// Internal wall-clock budget. ~290 targets x 2 calls at one a second is ~10 min (2026-12-22).
// The GitHub job is killed at 30 and the Windows task at 40, so running out must exit
// cleanly here: partial upsert, degraded log, never a silent kill.
const DEADLINE_MS = process.env.DEADLINE_MS ? Number(process.env.DEADLINE_MS) : 24 * 60 * 1000;
// Consecutive failures (with zero successes) that constitute proof this runner's
// requests are refused, so the sweep can stop in ~1 min instead of ~24. Must be
// > 1: one edition can fail on its own merits, a run of them cannot.
const EGRESS_PROBE_N = process.env.EGRESS_PROBE_N ? Number(process.env.EGRESS_PROBE_N) : 5;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── our Vercel route (plain fetch; not WAF-blocked) ──────────────────────────
async function getTargets() {
  const res = await fetch(`${ROUTE}?phase=targets&floor=${FLOOR}`, {
    headers: { authorization: `Bearer ${TOKEN}` },
    // The route's maxDuration is 60 s; this bound only catches a connection that never answers.
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) {
    const err = new Error(`GET targets failed: ${res.status} ${await res.text()}`);
    err.status = res.status;
    throw err;
  }
  const j = await res.json();
  return j.targets || [];
}

// 2026-12-12: the targets read (topshot_serial_board_targets, ~17 s / 317k buffers on a QUIET
// database) hit service_role's 30 s statement_timeout at 5:13 and 8:13 PM PT under the evening
// IO load. The runner died on the first 500 and wrote NO pipeline_runs row, so two lost sweeps
// read as "the laptop was asleep". A 5xx or a network failure is retried after a wait; a 4xx
// (auth, bad floor) is not — waiting cannot fix it. The caller logs a failed run if all fail.
const TARGETS_RETRY_DELAYS_MS = [60_000, 120_000];
async function withTargetsRetry(fn, { delaysMs = TARGETS_RETRY_DELAYS_MS, sleepFn = sleep, log = console.log } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const status = e && typeof e.status === "number" ? e.status : null;
      const retryable = status == null || status >= 500;
      if (!retryable || attempt >= delaysMs.length) throw e;
      log(
        `[listings-ingest] targets read failed (attempt ${attempt + 1}/${delaysMs.length + 1}): ${String(e).slice(0, 160)} — retrying in ${Math.round(delaysMs[attempt] / 1000)}s`
      );
      await sleepFn(delaysMs[attempt]);
    }
  }
}

async function postRoute(payload) {
  const res = await fetch(ROUTE, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`POST failed: ${res.status} ${await res.text()}`);
  return res.json();
}

// ── the Atlas request, one body for both ends ─────────────────────────────
function atlasBoundaryBody(atlasEditionId, direction) {
  return JSON.stringify({
    product: "nba",
    completed: false,
    editionId: String(atlasEditionId),
    sortByOption: "SERIAL_NUMBER",
    sortByDirection: direction, // "ASC" (#1 end) | "DESC" (perfect end)
    limit: "1",
    offset: "0",
    offers: false,
  });
}

// One raw Atlas response text → the boundary transaction, or a typed failure.
//   { tx }            JSON with a transactions array (tx null = nothing listed)
//   { blocked: msg }  a non-200, a challenge page or a throttle body.
//     refused: true   401/403 or a challenge page. Never retried: it is an answer.
function parseAtlasBoundary(text, status) {
  const t = (text ?? "").trimStart();
  if (status != null && status !== 200) {
    const kind = /Just a moment|cf-chl|challenge/i.test(t) ? "challenge" : "http";
    return { blocked: `${kind} ${status}: ${t.slice(0, 80)}`, refused: kind === "challenge" || status === 401 || status === 403 };
  }
  if (t.startsWith("{")) {
    const j = JSON.parse(t);
    return { tx: Array.isArray(j.transactions) ? j.transactions[0] ?? null : null };
  }
  const challenged = /Just a moment|cf-chl/i.test(t);
  const kind = challenged ? "challenge" : "non-JSON (WAF block/throttle)";
  return { blocked: `${kind}: ${t.slice(0, 80)}`, refused: challenged };
}

// Split curl's stdout (body, newline, status from `-w`) back into its two parts.
function splitCurlStatus(stdout) {
  const i = stdout.lastIndexOf("\n");
  const status = Number(stdout.slice(i + 1));
  return { text: stdout.slice(0, Math.max(i, 0)), status: Number.isInteger(status) && status > 0 ? status : null };
}

let lastCallAt = 0;
async function pace() {
  const wait = lastCallAt + ATLAS_MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastCallAt = Date.now();
}

async function atlasBoundary(atlasEditionId, direction) {
  // --connect-timeout/--max-time bound every call: DEADLINE_MS is only read between
  // targets, so one call that never answers would otherwise outlive it.
  const args = ["-s", "--connect-timeout", "10", "--max-time", "30", "-w", "\n%{http_code}", "-X", "POST", ATLAS_URL];
  for (const [k, v] of Object.entries(ATLAS_HEADERS)) args.push("-H", `${k}: ${v}`);
  args.push("--data-binary", atlasBoundaryBody(atlasEditionId, direction));

  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    await pace();
    try {
      const { stdout } = await execFileP("curl", args, { maxBuffer: 8 * 1024 * 1024 });
      const { text, status } = splitCurlStatus(stdout);
      const parsed = parseAtlasBoundary(text, status);
      if ("tx" in parsed) return parsed.tx;
      lastErr = new Error(parsed.blocked);
      lastErr.refused = parsed.refused === true;
    } catch (e) {
      lastErr = e;
    }
    if (lastErr.refused) break;
    await sleep(1500 * (attempt + 1)); // backoff on throttle/network only
  }
  const err = new Error(`Atlas ${direction} edition ${atlasEditionId} failed: ${lastErr}`);
  err.refused = lastErr?.refused === true;
  throw err;
}

// The target table's primary key is (edition_id, serial_number). A 1-of-1 edition's
// "#1" boundary and its "perfect" boundary are the SAME listing, so the sweep buffers
// two rows with one key and Postgres rejects the whole chunk: "ON CONFLICT DO UPDATE
// command cannot affect row a second time" (hit 2026-09-19 on edition 15601,
// circulation 1 — and it would have killed a 200-row chunk on the curl path too).
// Keep the FIRST row for a key: the #1 pick, whose serial_fmv_usd is the #1 estimate.
function dedupeRows(rows) {
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const k = `${r.edition_id}\u0000${r.serial_number}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

function buildRow(target, tx, isNo1) {
  const nftId = tx.nftId != null ? String(tx.nftId) : null;
  return {
    edition_id: target.rpc_edition_id,
    edition_key: target.external_id,
    serial_number: Number(tx.serialNumber),
    nft_id: nftId,
    ask_usd: tx.priceCents != null ? Number(tx.priceCents) / 100 : null,
    serial_fmv_usd: (isNo1 ? target.no1_estimate_usd : target.perfect_estimate_usd) ?? null,
    listing_resource_id: tx.uuid ?? null,
    // dapper.market keys its per-serial detail page by the on-chain moment id, so
    // the confirmed deep-link is /nba/moment/<nftId> (this ingest is NBA Top Shot
    // only — product:"nba"). Same URL the boards derive as a fallback from nft_id
    // (lib/underpriced-serials-board.ts, lib/collections.ts dapperMarketMomentUrl);
    // persisting it here means the row carries the real listing link, not null.
    listing_url: nftId ? `https://dapper.market/nba/moment/${encodeURIComponent(nftId)}` : null,
    listed_at: tx.listedAt ?? null,
  };
}

async function main() {
  // Moved here from module scope 2026-08-16 so this file can be imported by a test without
  // the import itself calling process.exit. Direct-run behaviour is unchanged and verified
  // byte-for-byte: same stderr line, same exit code 1, and it still happens before any
  // network call.
  if (!TOKEN) {
    console.error("[listings-ingest] missing INGEST_SECRET_TOKEN");
    process.exit(1);
  }
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  let timedOut = false;
  console.log(`[listings-ingest] start floor=$${FLOOR} dryRun=${DRY_RUN} base=${BASE_URL} deadlineMs=${DEADLINE_MS}`);

  let allTargets;
  try {
    allTargets = await withTargetsRetry(getTargets);
  } catch (e) {
    // A sweep that never got its targets must still leave a FAILED row, or the stall reads as a
    // machine that never ran. No deactivate: nothing was re-seen, so nothing is known to be gone.
    if (!DRY_RUN && !CHUNK_MODE) {
      try {
        await postRoute({
          final: true, deactivate: false, startedAt, ok: false,
          error: `targets_unavailable: ${String(e && e.message ? e.message : e).slice(0, 200)}`,
          floor: FLOOR, stats: { atlas_mode: ATLAS_MODE, targets_processed: 0, targets_skipped: 0, listings_found: 0, rows_upserted: 0 },
          arm: process.env.GITHUB_ACTIONS === "true" ? "backstop" : "primary",
        });
      } catch (logErr) {
        console.error(`[listings-ingest] could not log the failed run either: ${String(logErr).slice(0, 160)}`);
      }
    }
    throw e;
  }
  const targets = allTargets.slice(
    TARGET_OFFSET,
    MAX_TARGETS === Infinity ? allTargets.length : TARGET_OFFSET + MAX_TARGETS
  );
  console.log(
    `[listings-ingest] ${allTargets.length} targets; processing ${targets.length}` +
      (CHUNK_MODE ? ` (chunk: offset ${TARGET_OFFSET}, no final/deactivate)` : "")
  );

  const stats = {
    atlas_mode: ATLAS_MODE,
    targets_processed: 0,
    targets_skipped: 0,
    no1_found: 0,
    perfect_found: 0,
    listings_found: 0,
    rows_upserted: 0,
    atlas_calls: 0,
  };
  let buffer = [];
  let refusedInARow = 0;
  let refused = false;

  async function flush() {
    if (!buffer.length) return;
    if (DRY_RUN) {
      buffer = [];
      return;
    }
    const r = await postRoute({ rows: dedupeRows(buffer) });
    stats.rows_upserted += r.upserted || 0;
    buffer = [];
  }

  for (let i = 0; i < targets.length; i++) {
    if (Date.now() - t0 > DEADLINE_MS) {
      timedOut = true;
      console.warn(
        `[listings-ingest] deadline hit (${Math.round((Date.now() - t0) / 1000)}s) after ${i}/${targets.length} targets — stopping early`
      );
      break;
    }
    // Fail-fast egress probe. When Atlas WAF-blocks this runner EVERY target
    // fails, but the `allBlocked` verdict below only lands after the whole
    // ~1,080-target sweep — and each blocked target burns atlasBoundary's 4
    // attempts of backoff, so a fully-blocked run cost ~24 min (measured p95
    // 1,453,742 ms) to learn something the first few calls already proved.
    // Requiring ZERO successes across EGRESS_PROBE_N consecutive failures keeps
    // the exact semantics of `allBlocked` (processed === 0 && skipped > 0) while
    // short-circuiting in ~1 min. N > 1 so a single edition erroring for its own
    // reasons can never trigger a false "blocked" verdict.
    if (stats.targets_processed === 0 && stats.targets_skipped >= EGRESS_PROBE_N) {
      console.error(
        `[listings-ingest] egress probe: ${stats.targets_skipped} consecutive failures with 0 successes after ${Math.round((Date.now() - t0) / 1000)}s — treating as WAF block, stopping early`
      );
      break;
    }
    // The same answer part-way through a sweep: stop asking.
    if (refusedInARow >= EGRESS_PROBE_N) {
      refused = true;
      console.error(`[listings-ingest] refused ${refusedInARow} times in a row after ${i}/${targets.length} targets — stopping`);
      break;
    }
    const t = targets[i];
    try {
      // #1 end
      const ascTx = await atlasBoundary(t.atlas_edition_id, "ASC");
      stats.atlas_calls++;
      if (ascTx && String(ascTx.serialNumber) === "1") {
        buffer.push(buildRow(t, ascTx, true));
        stats.no1_found++;
        stats.listings_found++;
      }

      // perfect end
      const descTx = await atlasBoundary(t.atlas_edition_id, "DESC");
      stats.atlas_calls++;
      if (descTx && t.circulation_count != null && String(descTx.serialNumber) === String(t.circulation_count)) {
        buffer.push(buildRow(t, descTx, false));
        stats.perfect_found++;
        stats.listings_found++;
      }
      stats.targets_processed++;
      refusedInARow = 0;
    } catch (e) {
      stats.targets_skipped++;
      refusedInARow = e?.refused ? refusedInARow + 1 : 0;
      console.log(`[listings-ingest] skip ${t.external_id} (atlas ${t.atlas_edition_id}): ${String(e).slice(0, 100)}`);
    }

    if (buffer.length >= UPSERT_CHUNK) await flush();
    if ((i + 1) % 100 === 0 || i === targets.length - 1) {
      console.log(
        `[listings-ingest] ${i + 1}/${targets.length} | #1=${stats.no1_found} perfect=${stats.perfect_found} upserted=${stats.rows_upserted} atlasCalls=${stats.atlas_calls} skipped=${stats.targets_skipped}`
      );
    }
  }

  await flush();

  // Egress guard: if EVERY target was skipped (Atlas WAF-blocked this egress —
  // datacenter IPs are blocked even via curl, confirmed 2026-06-17 on the GH
  // runner), do NOT deactivate (it would empty the board) and log a failure.
  const allBlocked = stats.targets_processed === 0 && stats.targets_skipped > 0;

  if (!DRY_RUN) {
    if (allBlocked) {
      // arm: the GitHub Actions run is the WAF-blocked BACKSTOP; its failure is logged under its own
      // pipeline name so it never reads as the residential feeder failing (route attributes it).
      await postRoute({ final: true, deactivate: false, startedAt, ok: false, error: "egress_blocked", floor: FLOOR, stats,
        arm: process.env.GITHUB_ACTIONS === "true" ? "backstop" : "primary" });
      console.error(
        `[listings-ingest] ${stats.targets_skipped}/${targets.length} targets attempted, 0 succeeded — egress WAF-blocked; skipped deactivate`
      );
      console.log(`[listings-ingest] DONE ${JSON.stringify(stats)}`);
      process.exit(1);
    }
    if (refused) {
      // Keep what was read, deactivate nothing (the rest was never re-seen), fail the run.
      await postRoute({ final: true, deactivate: false, startedAt, ok: false, error: "atlas_refused", floor: FLOOR, stats,
        arm: process.env.GITHUB_ACTIONS === "true" ? "backstop" : "primary" });
      console.log(`[listings-ingest] DONE ${JSON.stringify(stats)}`);
      process.exit(1);
    }
    if (timedOut) {
      // Ran out of the internal wall-clock budget before finishing the sweep
      // (Atlas slow/throttling). Land the partial rows we DID collect, but do NOT
      // deactivate — an incomplete sweep would wrongly drop still-live listings it
      // never got to re-see. Log a degraded run so the stall/alert path sees a real
      // row instead of the silent kill that used to lose everything.
      await postRoute({ final: true, deactivate: false, startedAt, ok: false, error: "time_budget_exceeded", floor: FLOOR, stats });
      console.error(
        `[listings-ingest] TIME BUDGET EXCEEDED after ${stats.targets_processed}/${targets.length} targets (${Math.round((Date.now() - t0) / 1000)}s) — landed partial rows, skipped deactivate`
      );
      console.log(`[listings-ingest] DONE ${JSON.stringify(stats)}`);
      process.exit(0);
    }
    if (CHUNK_MODE) {
      console.log(`[listings-ingest] chunk complete — final/deactivate left to the operator`);
    } else {
      const fin = await postRoute({ final: true, deactivate: true, startedAt, ok: true, floor: FLOOR, stats });
      console.log(`[listings-ingest] deactivated stale=${fin.deactivated}`);
    }
  }

  console.log(`[listings-ingest] DONE ${JSON.stringify(stats)}`);
}

// Run only when invoked directly, so the pure helpers above can be imported by a test.
//
// ⚠ THIS GUARD IS LOAD-BEARING AND ITS FAILURE MODE IS SILENT. This script is the whole of
// the `topshot-active-listings-ingest` workflow; if the condition were wrong the job would
// exit 0 having done nothing, writing no pipeline_runs row — indistinguishable from "the
// cron never fired", which is the exact invisible-failure shape CLAUDE.md records for the
// 401'd catalog cron and the gate-key outage. It is compared as a file URL rather than a
// raw path because argv[1] is an OS path (backslashes on Windows) while import.meta.url is
// always a URL, so a string compare of the two is wrong on the maintainer's own machine.
// __tests__/scripts-ingest-topshot-active-listings.test.ts SPAWNS this file and asserts it
// still runs, rather than trusting the condition by reading it.
const isDirectRun =
  process.argv[1] != null && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  // ⛔ HARD WALL CLOCK (2026-09-29). DEADLINE_MS is checked only BETWEEN targets, so one
  // await that never settles would outlive it, and the Windows task runs with IgnoreNew:
  // a hung run skips every later one (the class that already cost the Panini task days on
  // this box). No hang of THIS script has been observed — this closes the gap before one.
  // The timer fires whatever is stuck, says so, and exits 1 so the next run can start.
  const hardKillMs = DEADLINE_MS + 5 * 60 * 1000;
  const watchdog = setTimeout(() => {
    console.error(`[listings-ingest] WATCHDOG: still running ${Math.round(hardKillMs / 1000)}s after start (deadline ${Math.round(DEADLINE_MS / 1000)}s) — a call hung; exiting 1`);
    process.exit(1);
  }, hardKillMs);
  main()
    .catch((e) => {
      console.error("[listings-ingest] FATAL", e);
      process.exit(1);
    })
    .finally(() => clearTimeout(watchdog));
}

export { buildRow, parseAtlasBoundary, atlasBoundaryBody, dedupeRows, splitCurlStatus, withTargetsRetry, ATLAS_URL, ATLAS_HEADERS };
