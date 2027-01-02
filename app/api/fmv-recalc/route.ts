import { NextRequest, NextResponse, after } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { bearerMatches } from "@/lib/auth/bearer-secret"
import { applyAllFmvGuards, capFmvAtCheapestAsk } from "@/lib/fmv-phantom-guard"
import { fetchCandyConfirmedFloors, mergeCeilingAsks } from "@/lib/fmv-candy-ceiling"
import { computeConfidence, escalateConfidence, gateHighToRecentVolume, gateMediumToRecentSale, MIN_SALES_30D_MEDIUM } from "@/lib/fmv-confidence"
import { staleTouchDaysSinceSale } from "@/lib/fmv-stale-touch"
import { COLLECTION_UUID_BY_SLUG } from "@/lib/collections"
import { fetchAllPaged } from "@/lib/supabase-paginate"

// Collections whose sales are NOT in `sales` (Panini: `panini_sales`). For them the
// stale re-stamp's `rt.edition_id IS NULL` is true by construction, so its "zero
// recent sales" is unknown, not measured — the 1.8.2 MEDIUM gate must not act on it.
const SALES_OUTSIDE_SALES_TABLE = new Set<string>([COLLECTION_UUID_BY_SLUG["panini-blockchain"]])
import { rpcWithRetry, queryWithRetry } from "@/lib/analytics/rpc-with-retry"
import { writeInvocationHeartbeat } from "@/lib/pipeline/heartbeat"
import { topShotAskObservedAt } from "@/lib/market/ask-freshness"

// ── FMV Recalc Route ──────────────────────────────────────────────────────────
//
// Recomputes FMV snapshots from the full 30-day sales history in the `sales`
// table, rather than relying on the batch-level prices seen during ingest.
//
// Model (1.8.0, 2026-10-03): FMV = median of the edition's 7 most recent typical
//   sales (lib/fmv-recalc-math.ts typicalSalesPrice: 3, not 7, for All Day under $0.25 since 1.9.1; register R125 for the
//   out-of-sample measurement that retired the weighted average as the FMV).
// asp_usd / asp_without_outliers: recency-weighted average price (tiered 3/2/1
//   weights over 0–7 / 7–14 / 14–30 days), raw and outlier-filtered — kept as
//   diagnostics, no longer the published price.
// Window: 30 days
// Confidence: lib/fmv-confidence.ts is the ONLY description — computeConfidence
//   (HIGH ≥ 7 sales/30d with a 0.20 serial-residual dispersion gate; MEDIUM ≥ 5
//   with a 0.35 ceiling that demotes to LOW) plus escalateConfidence and the
//   1.8.2/1.8.3 recent-sale gates. ⚠ Read it there; this line used to restate an
//   older model ("dispersion < 40 %", version 1.8.1) for weeks after the code
//   moved on (2026-11-07 review — a header that DESCRIBES a model is an untested
//   claim). Do not copy thresholds back into this header.
// algo_version: FMV_ALGO_VERSION (lib/fmv-recalc-math.ts)
//
// Populates: fmv_usd, floor_price_usd, asp_usd, confidence,
//            sales_count_7d (30d window), sales_count_30d, days_since_sale
//
// NOTE: fmv_snapshots is a partitioned table (partition key: computed_at).
// Upsert with onConflict does not work without a unique constraint covering
// all partition columns. Step 4 INSERTS FIRST and then deletes today's other
// rows for the editions it wrote, keeping the ids just inserted (2026-10-23).
// ⚠ Steps 5–6 (fallback / cold-tail / ask-only / stale-touch writers) are still
// delete-then-insert — the open window CLAUDE.md says to close by order; queued.
//
// Pagination: by distinct edition_id ordered by MAX(sold_at) DESC, so the
// most-recently-traded editions price first. `limit` counts distinct editions,
// not sales rows. The route then fetches ALL in-window sales for that edition
// set — sales rows for a single edition must never split across pages, since
// each page does delete-then-insert and a partial page would clobber a fuller
// snapshot.
//
// Run via POST /api/fmv-recalc (token-gated, same as ingest)
// ─────────────────────────────────────────────────────────────────────────────

const ALGO_VERSION = FMV_ALGO_VERSION
const WINDOW_DAYS = 30
/** Step 5e: a topshot_parallel_asks row older than this was not re-observed by its daily sweep (#206). */
const PARALLEL_ASK_MAX_AGE_HOURS = 48

// ── Page size MUST stay below PostgREST's 1000-row cap ───────────────────────
// 2026-08-03: DEFAULT_LIMIT was 2500. `fmv_recalc_edition_page` is called over
// PostgREST, which clamps any RPC result set to db-max-rows = 1000, so the route
// asked for 2500 and silently received 1000. `hasMore` keys on
// `pageEditionIds.length === limit` (1000 !== 2500) → false → cursor_after=null
// → every run restarted at offset 0. Measured: 20h of runs all logged
// cursor_before='0', cursor_after=NULL, and only ~1,000 of the 11,606 editions
// with a sale in the window were EVER recomputed — 74% of the actively-traded
// catalogue was never repriced by the current algo, with ok=true throughout.
// This is the SAME 1000-row cap the .in() chunk sites were already guarded
// against (see __tests__/invariants-fmv-recalc-chunking.test.ts); the page fetch
// itself was never covered.
//
// 500 (not 900) because runs already average 181s against maxDuration=300 and
// 23.6% of invocations (95 of ~402 in 72h) are killed at the wall before writing
// a terminal row. A killed run logs no cursor_after, so the next run retries the
// SAME offset — harmless while the cursor was pinned at 0, but once it advances a
// systematically-slow page could re-stall the sweep. Halving the per-page work
// buys headroom. 11,606 / 500 ≈ 24 pages ≈ 5h per full sweep at ~5.6 runs/hour.
const DEFAULT_LIMIT = 500
// Hard ceiling for an explicit body.limit — must stay < 1000 or the truncation
// above silently returns and the cursor stops advancing again.
const MAX_PAGE_LIMIT = 900
// PostgREST's row cap. Only used to detect that we hit it (tripwire below).
const POSTGREST_ROW_CAP = 1000

// Route-segment config: the paginated sweep plus the haircut pass can run
// well past the platform default, so pin the Vercel Pro maximum.
export const maxDuration = 300

// Step-1 retry budgets. ⚠ Sized against `maxDuration = 300`, NOT chosen for
// comfort: a run that spends its whole budget retrying and then succeeds is worse
// than one that fails fast, because it gets killed at the wall having written
// nothing either way. Step 1a RETURNS on failure so it can never stack with 1b;
// a run that proceeds therefore risks at most STEP1B_BUDGET_MS of retrying on top
// of a sweep that averages ~194 s.
// ⚠ The BACKOFF, not the retry, is the load-bearing part — rpc-with-retry's
// default is ~250 ms total, which lands entirely inside a saturation spell that
// lasts seconds. See queryWithRetry's header.
const STEP1_RETRY_ATTEMPTS = 3
const STEP1_RETRY_BASE_MS = 1_500 // → 1.5 s + 6 s of backoff across 3 attempts
const STEP1A_BUDGET_MS = 90_000
// 2026-11-12 — the HOT LANE. The sweep order is frozen when a sweep starts, so an edition that sells
// mid-sweep waits for the whole walk (measured: after 7 quiet days, sale → next snapshot p50 8–9 h, p90
// ~24 h; one edition published $31 for 23.5 h under 68 sales at $1–3). Each run also re-prices up to this
// many editions whose newest sale is newer than their latest snapshot and whose price is not already
// sale-backed with depth (fmv_recalc_hot_editions). They ride the page's own pricing path; the cursor,
// hasMore and page_size stay the PAGE's.
const HOT_LANE_LIMIT = 150
const HOT_LANE_BUDGET_MS = 15_000
const STEP1B_BUDGET_MS = 120_000
const PRICE_AT_SALE_BUDGET_MS = 8_000

// Disney Pinnacle owns its own FMV table (pinnacle_fmv_snapshots) and edition
// table (pinnacle_editions). 314 Pinnacle rows pre-dated the split and still
// live in main `editions`; without this guard, Step 5/5b/6 backfill polluted
// main fmv_snapshots with LOW-confidence duplicates of pinnacle_fmv_snapshots
// rows every 20-min tick. See docs/audits/pinnacle-editions-pollution-2026-05.md.
const PINNACLE_COLLECTION_ID = "7dd9dd11-e8b6-45c4-ac99-71331f959714"
const PANINI_COLLECTION_ID = COLLECTION_UUID_BY_SLUG["panini-blockchain"]
const ALLDAY_COLLECTION_ID = "dee28451-5d62-409e-a1ad-a83f763ac070"
const TOPSHOT_COLLECTION_ID = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
// Step 6b reads every priced Candy edition (3,067 on 2026-11-22): 20 pages = 20,000 rows of headroom.
const CANDY_CEILING_SWEEP_MAX_PAGES = 20

// FMV price-math primitives (trimmedMedian / weightedAveragePrice / liquidityRating /
// wapWithoutOutliers / medianOf / lowSerialThreshold / isPremiumSerial / dampenGrailSpike)
// + their tuning constants live in lib/fmv-recalc-math.ts so they can be unit-tested.
// Behavior is identical to the previous inline definitions.
import {
  trimmedMedian,
  weightedAveragePrice,
  liquidityRating,
  wapWithoutOutliers,
  typicalSalesPrice,
  isPremiumSerial,
  dampenGrailSpike,
  burstIndices,
  oneVotePerBuyerInBursts,
  BURST_MIN_SALES,
  type BuyerSale,
  TYPICAL_SERIAL_MIN,
  FMV_ALGO_VERSION,
} from "@/lib/fmv-recalc-math"

// ── Serial-aware base FMV (2026-06-20) ───────────────────────────────────────
// The edition-level base FMV must reflect a TYPICAL serial, not the average of
// all serials. Low/special serials carry a large collector premium; averaging
// them in pushes the base ABOVE what a typical serial (and the floor ask) trades
// at, producing fake "deals" (FMV > low ask) on the deal board + alerts. The
// proven case (Trevor, 2026-06-20): Nolan Traore "Metallic Gold LE" (233:8121,
// circ 164) read FMV $45.83 vs a $23 floor ask — its typical serials (>20) trade
// ~$23 (= the ask) while serials <=20 trade ~$39, and three recent low-serial
// sales dragged the recency-WAP to $45.83.
//
// Fix: exclude PREMIUM-serial sales from the central value only. A premium serial
// is #1, the perfect/last-mint (serial == circulation), the player's jersey
// number, or a low serial below a circulation-scaled threshold. The low-serial
// PREMIUM itself is a SEPARATE layer (serial_fmv_*); the base writer just stops
// folding it into the typical floor. Confidence/volume and the serial-residual
// HIGH dispersion gate keep using the FULL sale set — that gate WANTS the serial
// structure (lib/fmv-confidence.ts) — so only the central VALUE is serial-aware.
// When the typical-serial subset is too thin to trust (low-circ / grail-only
// editions) the base falls back to the full cleaned set, so no real edition
// loses pricing or drops to NO_DATA.
// FMV confidence-tier logic (computeConfidence / escalateConfidence) lives in
// lib/fmv-confidence.ts — the single source of truth shared with fmv-backfill
// so the HIGH/MEDIUM/LOW thresholds can never drift again (audit 2026-05-20 F11).

/**
 * Write today's fmv_snapshots rows in the R123 order (2026-11-08): INSERT first,
 * then delete today's OTHER rows only for the editions whose insert landed
 * (purge_fmv_snapshots_today_except_before keeps the ids just written, and since 2026-11-27 any row written after this run started). Steps 5-6 used
 * to delete-then-insert, so a failed insert chunk left those editions with NO
 * row for today and readers fell back to an older snapshot. History (pre-today
 * rows) is never touched. A purge failure leaves duplicates for today (readers
 * take the newest computed_at) and is reported, like Step 3.
 */
async function writeTodaySnapshots(
  rows: Array<Record<string, unknown>>,
  todayStartIso: string,
  chunkSize: number,
  // The calling run's start. The purge spares rows written at or after it, so a run that overlaps this one on
  // the same page keeps its rows (2026-11-27: two runs at offset 3000 deleted each other's, ~490 editions left
  // with no row for today). Rows from earlier today are still replaced.
  writtenBeforeIso: string,
): Promise<{ written: number; error: string | null }> {
  let written = 0
  let error: string | null = null
  const keepIds: string[] = []
  const writtenEditionIds = new Set<string>()
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize)
    const { data, error: insErr } = await supabaseAdmin
      .from("fmv_snapshots")
      .insert(chunk)
      .select("id, edition_id")
    if (insErr) {
      error = error ?? `insert: ${insErr.message}`
      continue
    }
    written += chunk.length
    for (const r of (data ?? []) as Array<{ id: string; edition_id: string }>) {
      keepIds.push(r.id)
      writtenEditionIds.add(r.edition_id)
    }
  }
  const editions = [...writtenEditionIds]
  const DEL_CHUNK = 500
  for (let i = 0; i < editions.length; i += DEL_CHUNK) {
    const { error: purgeErr } = await supabaseAdmin.rpc("purge_fmv_snapshots_today_except_before", {
      p_edition_ids: editions.slice(i, i + DEL_CHUNK),
      p_today_start: todayStartIso,
      p_keep_ids: keepIds,
      p_written_before: writtenBeforeIso,
    })
    if (purgeErr) {
      error = error ?? `purge: ${purgeErr.message}`
      break
    }
  }
  return { written, error }
}

export async function POST(req: NextRequest) {
  // Taken before any read: the purges below delete only today's rows computed BEFORE this instant, so a second
  // run on the same page (the GitHub pipeline and cron-job.org collide a few times a day) cannot delete ours,
  // nor we theirs.
  const runStartedAt = new Date()
  const ingestToken = process.env.INGEST_SECRET_TOKEN
  if (!ingestToken) {
    return NextResponse.json(
      { error: "Server misconfigured: INGEST_SECRET_TOKEN not set" },
      { status: 500 }
    )
  }

  // ?chain=true once chained this route to /api/listing-cache (Flowty), retired 2026-10-30 with the Flowty API.
  const forceStale = req.nextUrl.searchParams.get("force_stale") === "true"

  // ⛔ 2026-11-07 review: an "auth debug" line logged the first 8 characters of
  // INGEST_SECRET_TOKEN — and of whatever bearer the caller sent — on EVERY
  // request, and the compare was a plain `===`. Constant-time via the shared
  // helper; nothing about either token is logged.
  const isAuthed = bearerMatches(req.headers.get("authorization"), "INGEST_SECRET_TOKEN", "CRON_SECRET")

  if (!isAuthed) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const body = await req.json().catch(() => ({}))
  // Clamp to [1, MAX_PAGE_LIMIT]. Number.isFinite guard, not a bare Math.min:
  // `Math.min(NaN, 900)` is NaN, and a NaN limit reaches the RPC as a null
  // p_limit — the same NaN-clamp class already swept out of /api/edition-history,
  // /api/recent-sales and the /insights routes. Ceiling is MAX_PAGE_LIMIT (was
  // 5000) so a manual call can never re-trigger the PostgREST truncation.
  const rawLimit = Number(body.limit ?? DEFAULT_LIMIT)
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(Math.trunc(rawLimit), 1), MAX_PAGE_LIMIT)
    : DEFAULT_LIMIT

  // Resume the paginated sweep from the previous run's cursor. The cron and the
  // sales-indexer chains call this route with no explicit offset; without a
  // persisted cursor every run reprocessed page 0, so ~95% of editions were
  // never recomputed by the current algo and stayed labelled by stale /
  // cold-tail pipelines (audit 2026-05-23). The route logs cursor_after as null
  // at the end of the table, which naturally wraps the sweep back to 0. An
  // explicit body.offset still overrides (used by force_stale / manual calls).
  let offset = 0
  if (body.offset != null && Number.isFinite(Number(body.offset))) {
    offset = Number(body.offset)
  } else {
    // ⚠ A FAILED cursor read is not "start from 0" (2026-11-07 review): the
    // `error` was discarded, so under DB pressure every tick silently restarted
    // at page 0 — re-running the heavy offset-0 90-day catch-up scans and never
    // getting past page 0, with cursor_before '0' reading like a real wrap. The
    // run cannot know where it is, so it does not run; the next tick retries.
    let cursorReadError: string | null = null
    try {
      const { data: cursorRow, error: cursorErr } = await (supabaseAdmin as any)
        .from("pipeline_runs")
        .select("cursor_after")
        .eq("pipeline", "fmv-recalc")
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle()
      if (cursorErr) cursorReadError = cursorErr.message ?? String(cursorErr)
      const prev = Number(cursorRow?.cursor_after)
      if (!cursorReadError && Number.isFinite(prev) && prev > 0) offset = prev
    } catch (err) {
      cursorReadError = err instanceof Error ? err.message : String(err)
    }
    if (cursorReadError) {
      console.error(`[FMV-RECALC] cursor read failed — not running from a guessed offset: ${cursorReadError}`)
      return NextResponse.json({ error: "Sweep cursor unavailable; the next run retries.", retryable: true }, { status: 503 })
    }
  }

  // Recalc pages can exceed cron-job.org's 30s timeout. Run the heavy work
  // after the response is sent so callers get an immediate ack.
  after(async () => {
    const startTime = Date.now()
    const now = new Date()
    // 2026-06-11 (Item 3): maxDuration hard-kill heartbeat. fmv-recalc's only
    // failure-visibility is the end-of-run log_pipeline_run; a run killed at the
    // 300s cap (the 21:28/21:30Z 06-10 saturation kills, which did real work per
    // Vercel logs but wrote no pipeline_runs row) dies before any terminal log
    // and is invisible. Drop a 'started' marker at after() entry into a SEPARATE
    // pipeline name (so the real fmv-recalc cadence / detect_stalled / cursor-
    // resume signals, all keyed on pipeline='fmv-recalc', are untouched; ok stays
    // true so no ok=false alert fires).
    //
    // Kills are detected by CORRELATION, not by a finalize step — a finally after
    // a heavy after() body does not run reliably under Vercel's lambda lifecycle
    // (the post-completion fireNextPipelineStep await can consume the remaining
    // execution window before finally), and a normal run already writes a terminal
    // fmv-recalc row at the SAME started_at. A maxDuration kill is the one case
    // that writes NO terminal fmv-recalc row, so:
    //   SELECT hb.started_at FROM pipeline_runs hb
    //   WHERE hb.pipeline='fmv-recalc-heartbeat'
    //     AND hb.started_at < now() - interval '10 minutes'
    //     AND NOT EXISTS (SELECT 1 FROM pipeline_runs fr
    //       WHERE fr.pipeline='fmv-recalc'
    //         AND fr.started_at BETWEEN hb.started_at - interval '5 s'
    //                              AND hb.started_at + interval '5 s');  -- = kills
    // Telemetry only.
    //
    // 2026-08-20: the hand-rolled insert that stood here moved to
    // `lib/pipeline/heartbeat.ts`. It was one of FIVE copies of this contract and
    // no two agreed — this one wrote `rows_found`/`rows_written` as the column
    // default 0 across all 564 of its live rows, which is the fabricated-
    // measurement shape (`?? 0` on a count) that made a live pipeline read as
    // inert in the 2026-08-16 retirement sweep. The helper sends them NULL. It
    // also keeps the `finished_at` pin that landed here on 2026-08-15 — the
    // reason is now in the helper's own comment rather than repeated per site.
    await writeInvocationHeartbeat({
      pipeline: "fmv-recalc",
      startedAtMs: startTime,
      cursor: String(offset),
      extra: { offset, edition_limit: limit, max_duration_s: 300 },
    })
    try {

    const windowStart = new Date(
      Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000
    ).toISOString()

    console.log(
      `[FMV-RECALC] Starting — offset=${offset} editionLimit=${limit} window=${WINDOW_DAYS}d since=${windowStart}`
    )
    console.log(`[FMV-RECALC] SUPABASE_SERVICE_ROLE_KEY set: ${!!process.env.SUPABASE_SERVICE_ROLE_KEY}`)

    // ── Step 1a: Page through distinct edition_ids by recency ────────────────
    // Ordered by MAX(sold_at) DESC so recently-traded editions price first
    // during the initial sweep. Pagination unit is distinct editions — never
    // sales rows — because the per-page delete-then-insert flow requires an
    // edition's full sales set to land in the same chunk.
    type EditionPageRow = { edition_id: string }
    // 2026-07-11: moved off the generic query_sql (service_role 30s
    // statement_timeout) into a dedicated SECURITY DEFINER fn with a
    // function-local statement_timeout=120s. The 30-day GROUP BY edition_id /
    // ORDER BY MAX(sold_at) scan of ~110K sales rows was crossing 30s under
    // cold cache (~31s cold vs <0.2s warm), producing intermittent
    // "edition_page_fetch: canceling statement due to statement timeout"
    // failures. See migration audit_20260711_fmv_recalc_edition_page_fn_120s_timeout
    // + the covering index idx_sales_2026_fmv_recalc_window.
    // 2026-08-16: retried, because a failure here discards the ENTIRE run before
    // the cursor can advance — 3 of the 17 consecutive zero-row runs in the
    // 06:48–19:10Z outage died right here on "Timed out acquiring connection from
    // connection pool", at 45–139 s against a 300 s ceiling. The batch-sized
    // backoff (not the page-render default of ~250 ms) is the load-bearing part;
    // see queryWithRetry's header for why a background sweep and a page render
    // take opposite answers on whether to retry under saturation.
    const { data: editionPage, error: editionPageError } = await rpcWithRetry<
      EditionPageRow[]
    >(
      supabaseAdmin as never,
      "fmv_recalc_edition_page",
      {
        p_window_start: windowStart,
        p_pinnacle_collection_id: PINNACLE_COLLECTION_ID,
        p_limit: limit,
        p_offset: offset,
      },
      { attempts: STEP1_RETRY_ATTEMPTS, baseDelayMs: STEP1_RETRY_BASE_MS, timeoutMs: STEP1A_BUDGET_MS }
    )

    if (editionPageError) {
      console.error("[FMV-RECALC] Edition page fetch error:", editionPageError.message)
      // 2026-06-10: this early return previously skipped log_pipeline_run entirely,
      // so saturation-era Step-1a timeouts produced SILENT unlogged runs and
      // get_pipeline_alerts fired a false "cron_silent" while the cron was firing.
      // Every exit path must log.
      try {
        await supabaseAdmin.rpc("log_pipeline_run", {
          p_pipeline: "fmv-recalc",
          p_started_at: new Date(startTime).toISOString(),
          p_rows_found: 0,
          p_rows_written: 0,
          p_rows_skipped: 0,
          p_ok: false,
          p_error: `edition_page_fetch: ${editionPageError.message}`,
          p_collection_slug: null,
          p_cursor_before: String(offset),
          p_cursor_after: String(offset),
          p_extra: { algo_version: ALGO_VERSION, stage: "step1a_edition_page" },
        })
      } catch (logErr) {
        console.warn("[FMV-RECALC] step1a-fail log failed:", logErr)
      }
      return
    }

    const rawPageRows = (editionPage as EditionPageRow[] | null) ?? []

    // TRIPWIRE — the 2026-08-03 stall was invisible because a truncated page is
    // indistinguishable from a short final page: both just make hasMore false.
    // If the page comes back AT the cap while we asked for more, PostgREST
    // truncated us and the cursor can no longer advance. Say so loudly rather
    // than letting it be inferred from a flat cursor 20 hours later.
    if (rawPageRows.length >= POSTGREST_ROW_CAP && limit > POSTGREST_ROW_CAP) {
      console.error(
        `[FMV-RECALC] PostgREST row cap hit: requested limit=${limit}, got ${rawPageRows.length}. ` +
          `hasMore will read false and the sweep cursor will reset to 0 every run. ` +
          `Lower DEFAULT_LIMIT/MAX_PAGE_LIMIT below ${POSTGREST_ROW_CAP}.`
      )
    }

    const pageEditionIds: string[] = rawPageRows
      .map((r) => r.edition_id)
      .filter((id): id is string => !!id)

    if (pageEditionIds.length === 0) {
      console.log(
        `[FMV-RECALC] No editions found in window at offset ${offset} — durationMs=${Date.now() - startTime}`
      )
      // If the paginated sweep walked off the end, log a null cursor so the
      // next run wraps back to offset 0 instead of getting stuck on the empty
      // page past the end. (2026-06-10: now logs at offset 0 too — every exit
      // path must produce a pipeline_runs row or cron-silence alerts go blind.)
      {
        try {
          await supabaseAdmin.rpc("log_pipeline_run", {
            p_pipeline: "fmv-recalc",
            p_started_at: new Date(startTime).toISOString(),
            p_rows_found: 0,
            p_rows_written: 0,
            p_rows_skipped: 0,
            p_ok: true,
            p_error: null,
            p_collection_slug: null,
            p_cursor_before: String(offset),
            p_cursor_after: null,
            p_extra: { algo_version: ALGO_VERSION, sweep_wrapped: offset > 0, empty_window_at_zero: offset === 0 },
          })
        } catch (err) {
          console.warn("[FMV-RECALC] sweep-wrap log failed:", err)
        }
      }
      return
    }

    // ── Step 0: keep the price each recent Top Shot sale sold against (2027-01-01) ──
    // This run deletes today's earlier snapshots when it re-prices, so the price in force at a sale is
    // gone afterwards and a drop day could not be scored (topshot_price_at_sale, scripts/topshot-gate-read.sql).
    // It must run BEFORE any write below. A failure never stops pricing; it is recorded beside the count.
    let priceAtSaleRows: number | null = null
    let priceAtSaleError: string | null = null
    try {
      const { data: kept, error: keptErr } = await rpcWithRetry<number>(
        supabaseAdmin as never,
        "capture_topshot_price_at_sale",
        {},
        { attempts: 1, baseDelayMs: STEP1_RETRY_BASE_MS, timeoutMs: PRICE_AT_SALE_BUDGET_MS }
      )
      if (keptErr) priceAtSaleError = keptErr.message ?? String(keptErr)
      else if (typeof kept === "number") priceAtSaleRows = kept
      else priceAtSaleError = "unreadable result"
    } catch (err) {
      priceAtSaleError = err instanceof Error ? err.message : String(err)
    }
    if (priceAtSaleError) console.warn(`[FMV-RECALC] price-at-sale capture failed: ${priceAtSaleError}`)

    // ── Step 1a′: the hot lane (2026-11-12) ──────────────────────────────────
    // A failed or slow read is "no hot editions this run" — the page prices exactly as before, and
    // the failure is recorded beside the count (never a silent 0).
    let hotEditionIds: string[] = []
    let hotLaneError: string | null = null
    try {
      const { data: hotRows, error: hotErr } = await rpcWithRetry<EditionPageRow[]>(
        supabaseAdmin as never,
        "fmv_recalc_hot_editions",
        { p_pinnacle_collection_id: PINNACLE_COLLECTION_ID, p_limit: HOT_LANE_LIMIT },
        { attempts: 1, baseDelayMs: STEP1_RETRY_BASE_MS, timeoutMs: HOT_LANE_BUDGET_MS }
      )
      if (hotErr) {
        hotLaneError = hotErr.message ?? String(hotErr)
      } else {
        const inPage = new Set(pageEditionIds)
        hotEditionIds = ((hotRows as EditionPageRow[] | null) ?? [])
          .map((r) => r.edition_id)
          .filter((id): id is string => !!id && !inPage.has(id))
          .slice(0, HOT_LANE_LIMIT)
      }
    } catch (err) {
      hotLaneError = err instanceof Error ? err.message : String(err)
    }
    if (hotLaneError) console.warn(`[FMV-RECALC] hot lane read failed — page only this run: ${hotLaneError}`)
    // The set this run PRICES. `pageEditionIds` stays the cursor's unit everywhere below.
    const runEditionIds: string[] = hotEditionIds.length > 0 ? [...pageEditionIds, ...hotEditionIds] : pageEditionIds

    // ── Step 1b: Fetch ALL in-window sales for this edition set ──────────────
    // .in() caps around 1000 elements per PostgREST request, so chunk the IDs.
    type SaleRow = {
      edition_id: string
      collection_id: string
      price_usd: number | string
      sold_at: string
      serial_number: number | null
      buyer_address: string | null
    }
    const salesPage: SaleRow[] = []
    let salesFetchErrors = 0
    const IN_CHUNK = 500
    // PostgREST caps an unlimited response at 1000 rows. A 500-edition chunk on
    // an actively-traded page routinely carries 5k–12k+ in-window sales
    // (measured 2026-06-05), so a single unpaginated `.in()` fetch silently
    // truncated each chunk to its first ~1000 rows — dropping 75–92% of sales on
    // hot pages. Editions whose sales fell past the cutoff got zero sales, fell
    // out of Step-1 pricing, and landed on the Step-5b `snap_n=0` fossil (the
    // held-wallet LOW root cause). Paginate each chunk with `.range()` until
    // exhausted so the full sales set always lands. The explicit unique
    // `.order("id")` gives a total order so range pages can't skip/duplicate
    // rows across boundaries (`sold_at` alone ties and is unsafe to paginate on).
    const SALES_PAGE = 1000
    for (let i = 0; i < runEditionIds.length; i += IN_CHUNK) {
      const slice = runEditionIds.slice(i, i + IN_CHUNK)
      let from = 0
      for (;;) {
        // 2026-08-16: retried. This single fetch is what took the sweep dark for
        // 12.4 h — 14 of 17 consecutive runs logged `sales_refetch_failed: 1 chunk
        // fetch errors`, and ⚠ "1 chunk" is not one-of-many: IN_CHUNK equals
        // DEFAULT_LIMIT (both 500), so a full page is exactly ONE chunk and a
        // single transient pool timeout empties `salesPage`, skips the page, and
        // leaves the cursor pinned at its offset. Nothing downstream ran.
        // ⚠ A FACTORY, not a builder — a PostgREST builder is a single-use
        // thenable, so a retry closing over one object would re-await the first
        // attempt's settled result and "succeed" at retrying nothing.
        const { data: chunkSales, error: chunkErr } = await queryWithRetry<SaleRow[]>(
          () =>
            supabaseAdmin
              // sales minus issuer buy-backs (known-issues #169) — never `sales` here
              .from("sales_market")
              .select("edition_id, collection_id, price_usd, sold_at, serial_number, buyer_address")
              .gte("sold_at", windowStart)
              .gt("price_usd", 0)
              .neq("collection_id", PINNACLE_COLLECTION_ID)
              .in("edition_id", slice)
              .order("id", { ascending: true })
              .range(from, from + SALES_PAGE - 1),
          `fmv-recalc sales chunk ${i}+${from}`,
          { attempts: STEP1_RETRY_ATTEMPTS, baseDelayMs: STEP1_RETRY_BASE_MS, timeoutMs: STEP1B_BUDGET_MS }
        )
        if (chunkErr) {
          console.error(
            `[FMV-RECALC] Sales fetch error for edition slice ${i}-${i + slice.length} range ${from}:`,
            chunkErr.message
          )
          salesFetchErrors++
          break
        }
        const batch = (chunkSales as SaleRow[] | null) ?? []
        if (batch.length > 0) salesPage.push(...batch)
        if (batch.length < SALES_PAGE) break
        from += SALES_PAGE
      }
    }

    // ⛔ 2026-10-10: ANY failed chunk skips the page, not only a fully empty
    // one. A failed page mid-walk used to `break` and fall through here with the
    // other chunks' sales, so FMV was computed from a PARTIAL set — ordered by
    // id, the newest sales were the ones dropped — and persisted (today's rows
    // deleted, the partial-set rows inserted) under ok:true. Skipping holds the
    // cursor, and the next tick re-reads the page whole.
    if (salesPage.length === 0 || salesFetchErrors > 0) {
      console.warn(
        salesFetchErrors > 0
          ? `[FMV-RECALC] ${salesFetchErrors} sales chunk fetch error(s) — the page's sales set is partial; skipping without writing`
          : `[FMV-RECALC] Edition page returned ${pageEditionIds.length} ids but no in-window sales survived re-fetch — skipping`
      )
      // 2026-06-10: previously a SILENT unlogged exit. Under DB saturation every
      // Step-1b chunk fetch errors -> empty salesPage -> this path, which is how
      // fmv-recalc "went dark" 18:28-20:28Z while the cron showed green. Log it,
      // failing the run when the emptiness was caused by fetch errors.
      //
      // ⛔ 2026-10-18 (wedge fix): HOLD the cursor (re-read the whole page next
      // tick) ONLY when a fetch error made the set partial — the 2026-10-10 case.
      // A GENUINELY empty page (salesFetchErrors === 0: the page's editions had no
      // in-window sales_market rows at all — issuer buy-backs / Pinnacle / out of
      // window) must ADVANCE exactly like the terminal write path below
      // (cursor_after = offset+limit, or null to wrap), or the sweep wedges forever
      // re-reading the same empty page. On 2026-10-17 ~19:48Z it did: fmv-recalc sat
      // in step1b_refetch_empty for 4.5h and fmv_sweep_wedge_hours breached while
      // every per-collection freshness arm stayed green, because the old hold could
      // not tell a fetch-error empty from a genuine one.
      const step1bHasMore = pageEditionIds.length >= limit
      const step1bCursorAfter =
        salesFetchErrors > 0 ? String(offset) : step1bHasMore ? String(offset + limit) : null
      try {
        await supabaseAdmin.rpc("log_pipeline_run", {
          p_pipeline: "fmv-recalc",
          p_started_at: new Date(startTime).toISOString(),
          p_rows_found: pageEditionIds.length,
          p_rows_written: 0,
          p_rows_skipped: pageEditionIds.length,
          p_ok: salesFetchErrors === 0,
          p_error: salesFetchErrors > 0 ? `sales_refetch_failed: ${salesFetchErrors} chunk fetch errors (saturation-class)` : null,
          p_collection_slug: null,
          p_cursor_before: String(offset),
          p_cursor_after: step1bCursorAfter,
          p_extra: {
            algo_version: ALGO_VERSION,
            stage: salesPage.length === 0 ? "step1b_refetch_empty" : "step1b_refetch_partial",
            sales_fetch_errors: salesFetchErrors,
            sales_rows_read_before_failure: salesPage.length,
            cursor_held: salesFetchErrors > 0,
            cursor_wrapped: salesFetchErrors === 0 && !step1bHasMore,
          },
        })
      } catch (logErr) {
        console.warn("[FMV-RECALC] step1b-empty log failed:", logErr)
      }
      return
    }

    // ── Step 2: Group sales by edition ────────────────────────────────────────
    const editionSalesMap = new Map<string, {
      sales: BuyerSale[]
      collectionId: string
      latestSoldAt: Date
    }>()

    for (const row of salesPage) {
      const price = Number(row.price_usd)
      const soldAt = new Date(row.sold_at)
      const serial = row.serial_number == null ? null : Number(row.serial_number)
      const buyer = row.buyer_address ?? null
      const existing = editionSalesMap.get(row.edition_id)
      if (existing) {
        existing.sales.push({ price, soldAt, serial, buyer })
        if (soldAt > existing.latestSoldAt) existing.latestSoldAt = soldAt
      } else {
        editionSalesMap.set(row.edition_id, {
          sales: [{ price, soldAt, serial, buyer }],
          collectionId: row.collection_id,
          latestSoldAt: soldAt,
        })
      }
    }

    // The PUBLISHED 30-day count (fmv_snapshots.sales_count_30d) counts every in-window market sale,
    // not the pricing sample. 2026-10-21 live sweep: /nfl-all-day/edition/1047 read "10 sales in the
    // last 30 days" over 32 listed (Top Shot 124:4360: 8 over 12) — the count was captured AFTER the
    // Step 2a burst step, which drops or thins the sales in a 3-in-10-minutes cluster (bot sweeps,
    // pack-rip sell-offs). That filter is a PRICING choice; the count is a FACT with the window in its
    // name. Kept per edition with serials so the Step 2a-ter mis-key guard (an impossible serial is a
    // mis-attributed sale, not this edition's) applies to it too. Confidence still gates on count30.
    const marketSerials30ByEdition = new Map<string, (number | null)[]>()
    for (const [id, d] of editionSalesMap) marketSerials30ByEdition.set(id, d.sales.map((x) => x.serial))
    // 2026-10-29: the LAST SALE's time is a fact for the same reason — published as days_since_sale. Captured here,
    // before the wash-trade filter, under the same mis-key guard below. 10-29 measured: HIGH 44:1501 published "6 days"
    // over a $1.15 sale 3.7 days old that the wash filter had dropped (~50 latest rows a night, HIGH/MEDIUM/LOW).
    const marketSoldAt30ByEdition = new Map<string, { serial: number | null; soldAt: Date }[]>()
    for (const [id, d] of editionSalesMap) {
      marketSoldAt30ByEdition.set(id, d.sales.map((x) => ({ serial: x.serial, soldAt: x.soldAt })))
    }

    // ── Step 2-bis: page editions whose ONLY in-window sales are buy-backs ───
    // 2026-10-10 (known-issues #169 re-measure). The page selector reads `sales`
    // on purpose so a buy-back-only edition stays in the work list and is
    // re-priced WITHOUT its buy-backs. But Step 2 groups only the rows Step 1b
    // read from `sales_market`, so such an edition never entered
    // editionSalesMap, was never written, and kept its pre-exclusion FMV (50
    // Top Shot editions still on a 10-03 1.7.0 MEDIUM/LOW snapshot, 10-10).
    // Seed them EMPTY, exactly like the 90d catch-up seed below: Step 2a-quater
    // widens them to their 90d market sales, and one with none still skips at
    // the main loop's `sales.length === 0` guard and keeps its prior snapshot.
    // A failed collection lookup seeds nothing (the status quo), never a guess.
    {
      const unsoldPageIds = pageEditionIds.filter((id) => !editionSalesMap.has(id))
      if (unsoldPageIds.length > 0) {
        let seededBuybackOnly = 0
        for (let i = 0; i < unsoldPageIds.length; i += IN_CHUNK) {
          const slice = unsoldPageIds.slice(i, i + IN_CHUNK)
          const { data: edRows, error: edErr } = await supabaseAdmin
            .from("editions")
            .select("id, collection_id")
            .in("id", slice)
          if (edErr) {
            console.warn(`[FMV-RECALC] buy-back-only seed: editions lookup failed (non-fatal): ${edErr.message}`)
            continue
          }
          for (const r of (edRows as { id: string; collection_id: string | null }[] | null) ?? []) {
            if (!r.collection_id || r.collection_id === PINNACLE_COLLECTION_ID || editionSalesMap.has(r.id)) continue
            editionSalesMap.set(r.id, { sales: [], collectionId: r.collection_id, latestSoldAt: new Date(0) })
            seededBuybackOnly++
          }
        }
        if (seededBuybackOnly > 0) {
          console.log(`[FMV-RECALC] seeded ${seededBuybackOnly} page editions with no in-window market sale for 90d pricing`)
        }
      }
    }

    // ── Step 2a: Sale bursts (3+ sales of one edition within 10 minutes) ───
    // Top Shot: one sale per buyer inside a burst (2026-12-28; the reason, the numbers and the
    // rule are at oneVotePerBuyerInBursts in lib/fmv-recalc-math.ts).
    // Every other collection: the original wash-trade filter, which removes the burst.
    let washTradeEditionCount = 0
    let burstOneVoteEditionCount = 0

    for (const [editionId, editionData] of editionSalesMap.entries()) {
      const { sales } = editionData
      if (sales.length < BURST_MIN_SALES) continue

      const sorted = [...sales].sort((a, b) => a.soldAt.getTime() - b.soldAt.getTime())
      const inBurst = burstIndices(sorted)
      if (inBurst.size === 0) continue

      if (editionData.collectionId === TOPSHOT_COLLECTION_ID) {
        // Never empty: each burst leaves at least one sale. latestSoldAt stays the newest sale
        // KEPT, the same meaning it has on the filter path.
        editionData.sales = oneVotePerBuyerInBursts(sorted)
        editionData.latestSoldAt = editionData.sales[editionData.sales.length - 1].soldAt
        burstOneVoteEditionCount++
        continue
      }

      const filtered = sorted.filter((_, idx) => !inBurst.has(idx))
      if (filtered.length === 0) {
        // Every sale is in a burst: remove the edition (it keeps its previous snapshot)
        editionSalesMap.delete(editionId)
      } else {
        editionData.sales = filtered
        editionData.latestSoldAt = filtered[filtered.length - 1].soldAt
      }
      washTradeEditionCount++
    }

    if (washTradeEditionCount > 0 || burstOneVoteEditionCount > 0) {
      console.log(
        `[FMV-RECALC] Bursts: removed from ${washTradeEditionCount} editions, one sale per buyer on ${burstOneVoteEditionCount} Top Shot editions`,
      )
    }

    // ── Step 2a-quinquies: 90d catch-up seed (offset 0 only) ─────────────────
    // Editions that trade but NOT in the recent 30d window are never enumerated
    // by fmv_recalc_edition_page (a 30d GROUP BY), so they fall to ASK_ONLY /
    // NO_DATA / stale — or worse, keep a STALE false-HIGH — instead of a real
    // 90d sales-based MEDIUM. Seed each collection's set (>=5 sales/90d, 0/30d)
    // into editionSalesMap with EMPTY sales, so the existing 90d-widening
    // (Step 2a-quater) fetches their 90d sales and the main loop prices them off
    // the wider window. count30ByEdition captures 0 for them (seeded before that
    // capture), so gateHighToRecentVolume caps them at MEDIUM — HIGH stays
    // reserved for recent-30d liquidity (this is what re-prices the stale
    // false-HIGH tail). Purely additive: a seed that gets no 90d sales after the
    // mis-key filter stays empty and skips at the main-loop `sales.length === 0`
    // guard, keeping its prior snapshot. Offset-0 only (once per full sweep):
    // each enumeration is a ~12-17s 90d scan, far too heavy to run per page.
    // Non-fatal per collection. Measured 2026-08-07: 878 TS + 230 All Day in
    // scope (Golazos 2 / UFC 0 — not worth the extra scan). Pinnacle is excluded
    // (its FMV lives in pinnacle_fmv_history, not fmv_snapshots).
    if (offset === 0) {
      const CATCHUP_COLLECTIONS: [string, string][] = [
        ["Top Shot", TOPSHOT_COLLECTION_ID],
        ["All Day", ALLDAY_COLLECTION_ID],
      ]
      for (const [label, catchupCollectionId] of CATCHUP_COLLECTIONS) {
        try {
          const { data: catchupRows, error: catchupErr } = await (supabaseAdmin as any)
            .rpc("fmv_recalc_90d_catchup_editions", {
              p_collection_id: catchupCollectionId,
              p_limit: 2000,
            })
          if (catchupErr) {
            console.warn(`[FMV-RECALC] 90d catch-up enumeration error for ${label} (non-fatal):`, catchupErr.message)
            continue
          }
          let seeded = 0
          for (const row of (catchupRows as { edition_id: string }[] | null) ?? []) {
            const edId = String((row as any).edition_id)
            if (!edId || editionSalesMap.has(edId)) continue
            editionSalesMap.set(edId, {
              sales: [],
              collectionId: catchupCollectionId,
              latestSoldAt: new Date(0),
            })
            seeded++
          }
          if (seeded > 0) {
            console.log(`[FMV-RECALC] 90d catch-up: seeded ${seeded} zero-30d ${label} editions for 90d pricing`)
          }
        } catch (err) {
          console.warn(`[FMV-RECALC] 90d catch-up seed failed for ${label} (non-fatal):`, err instanceof Error ? err.message : err)
        }
      }
    }

    const editionIds = [...editionSalesMap.keys()]
    console.log(`[FMV-RECALC] Processing ${editionIds.length} distinct editions`)

    // ── Step 2a-bis: Fetch tier + circulation_count for the sanity guard ─────
    // Used downstream to skip anomalous high-priced single-sale snapshots on
    // common editions while preserving legitimate Legendary/Ultimate FMVs.
    // Chunked .in() to stay under PostgREST URL limits — at limit=2500 a single
    // .in() of UUIDs blows the request size and supabase-js returns an error.
    // absLowBand (2026-12-06): Candy's premium-low band is serials 1..15 only (lib/fmv-recalc-math.ts lowSerialThreshold).
    const editionMetaById = new Map<string, { tier: string | null; circulationCount: number | null; externalId: string | null; jersey: number | null; absLowBand: boolean }>()
    // ⛔ FAIL CLOSED (2026-11-07 review). A failed chunk used to `continue`, so its
    // editions were priced with NO tier and NO circulation — and every guard that
    // reads them fails OPEN on a missing value: ULTIMATE editions were not skipped
    // (so today's ultimate-v1 row got purged by the sales path), `isCommonish =
    // !tierUpper` called them common, and the serial > circulation mis-key guard
    // passed mis-keyed sales. An edition whose metadata read failed is now LEFT
    // OUT of this run and the cursor HOLDS (the page re-runs next tick), counted in
    // `edition_meta_skipped` with its `edition_meta_error`.
    let editionMetaError: string | null = null
    const metaFailedIds = new Set<string>()
    let metaCursor = 0
    try {
      const META_CHUNK = 500
      for (let i = 0; i < editionIds.length; i += META_CHUNK) {
        metaCursor = i
        const slice = editionIds.slice(i, i + META_CHUNK)
        const { data: edMetaRows, error: edMetaErr } = await supabaseAdmin
          .from("editions")
          .select("id, tier, circulation_count, external_id, jersey_number, collection_id")
          .in("id", slice)
        if (edMetaErr) {
          console.warn(
            `[FMV-RECALC] Edition meta chunk ${i}-${i + slice.length} error:`,
            edMetaErr.message,
          )
          editionMetaError = editionMetaError ?? edMetaErr.message
          for (const id of slice) metaFailedIds.add(id)
          continue
        }
        for (const row of edMetaRows ?? []) {
          editionMetaById.set(String((row as any).id), {
            tier: (row as any).tier ?? null,
            circulationCount: (row as any).circulation_count ?? null,
            externalId: (row as any).external_id ?? null,
            jersey: (row as any).jersey_number == null ? null : Number((row as any).jersey_number),
            absLowBand: String((row as any).collection_id ?? "") === COLLECTION_UUID_BY_SLUG["candy-mlb"],
          })
        }
      }
    } catch (err) {
      console.warn("[FMV-RECALC] Edition meta fetch failed (non-fatal):", err instanceof Error ? err.message : err)
      editionMetaError = editionMetaError ?? (err instanceof Error ? err.message : String(err))
      // every id from the chunk that threw onward is unread
      for (const id of editionIds.slice(metaCursor)) if (!editionMetaById.has(id)) metaFailedIds.add(id)
    }
    for (const id of metaFailedIds) editionSalesMap.delete(id)
    if (metaFailedIds.size > 0) {
      console.warn(`[FMV-RECALC] ${metaFailedIds.size} editions left out of this run: their tier/circulation read failed`)
    }

    // ── Step 2a-ter: live ask per edition for ask-corroboration (A2) ─────────
    // edition_offers.low_ask, keyed by (collection_id, external_id). Used ONLY
    // to RAISE confidence (LOW->MEDIUM in escalateConfidence) when the sales
    // median agrees with it — never to lower a sales-based FMV (the ask is a
    // floor). TS external_ids carry a colon so they never collide with All
    // Day's bare-integer keys, making the external_id lookup unambiguous.
    // ⚠ THIS STEP IS THE TOP SHOT HALF ONLY — it is no longer the whole feed.
    // Step 2a-ter(c) merges All Day's on-chain floor ask into these same two maps
    // (2026-09-09, go-live M2).
    // ⚠ CORRECTED SAME DAY, because the first version of this line claimed the other
    // four collections have "no ask feed at all" and that was WRONG on two of them.
    // What is absent is an EDITION-KEYED feed, which is not the same thing (measured
    // live 2026-09-09):
    //   UFC             — no `cached_listings_v2` rows at all. Genuinely no feed.
    //   Candy           — no `cached_listings_v2` rows, but since 2026-09-25 it HAS an
    //                     edition-keyed confirmed ask (candy_listing_floor), and since
    //                     2026-10-11 that ask also corroborates (Step 2a-ter(b'), below).
    //   Pinnacle        — 13,945 OPEN asks, ingesting live, but `edition_id` is NULL
    //                     on every row: its grain is the (character_name, set_name,
    //                     variant_type) triple, so it cannot be joined by edition_id
    //                     here. ⛔ Corroborating Pinnacle means the TRIPLE and never
    //                     `edition_key` alone (CLAUDE.md) — a real lever, not free.
    //   Golazos         — 539 open asks over 198 editions, edition-keyed, so it COULD
    //                     join. Not wired because the market is inactive rather than
    //                     the lane broken: `golazos-listings-indexer` and
    //                     `golazos-sales-indexer` both run every few minutes, ok, and
    //                     wrote 0 rows in 48 h. Corroboration needs ≥3 recent SALES,
    //                     which a market with no sales cannot supply.
    const editionAskById = new Map<string, number>()
    // ⚠ AGE, CARRIED ALONGSIDE THE ASK. Until 2026-08-29 the corroboration had NO age
    // bound, so an ask nobody had confirmed in 87 days could still lift an edition to
    // MEDIUM — and MEDIUM is what gates the public Below-FMV board. The threshold lives
    // in lib/fmv-confidence.ts (7 days, MEASURED — see the comment there for why it is
    // deliberately NOT the boards' 12 h display marker).
    const editionAskAgeHoursById = new Map<string, number | null>()
    try {
      const extIdToEditionIds = new Map<string, string[]>()
      for (const [edId, meta] of editionMetaById.entries()) {
        if (!meta.externalId) continue
        const arr = extIdToEditionIds.get(meta.externalId) ?? []
        arr.push(edId)
        extIdToEditionIds.set(meta.externalId, arr)
      }
      const extIds = [...extIdToEditionIds.keys()]
      const ASK_CHUNK = 500
      for (let i = 0; i < extIds.length; i += ASK_CHUNK) {
        const slice = extIds.slice(i, i + ASK_CHUNK)
        const { data: askRows, error: askErr } = await supabaseAdmin
          .from("edition_offers")
          .select("external_id, low_ask, updated_at, low_ask_confirmed_at")
          .in("external_id", slice)
          .gt("low_ask", 0)
        if (askErr) {
          console.warn(`[FMV-RECALC] ask fetch chunk ${i} error:`, askErr.message)
          continue
        }
        for (const row of askRows ?? []) {
          const ask = Number((row as any).low_ask)
          if (!(ask > 0)) continue
          // AGE = WHEN THE ASK WAS LAST SEEN, not when its price last changed
          // (register R103, 2026-10-03). updated_at alone is a last-CHANGED stamp,
          // so a stable ask aged out of corroboration while Atlas was still seeing
          // it; low_ask_confirmed_at is the re-observation stamp. The helper takes
          // the later parseable one and returns null only when neither parses —
          // passed through rather than coalesced, because escalateConfidence treats
          // "I could not date this ask" as NOT corroborating. Substituting 0 would
          // publish it as fresh.
          const rawAskAt = topShotAskObservedAt(row as any)
          const askAtMs = rawAskAt ? Date.parse(String(rawAskAt)) : NaN
          const askAgeHours = Number.isNaN(askAtMs) ? null : (Date.now() - askAtMs) / 3_600_000
          for (const edId of extIdToEditionIds.get(String((row as any).external_id)) ?? []) {
            editionAskById.set(edId, ask)
            editionAskAgeHoursById.set(edId, askAgeHours)
          }
        }
      }
    } catch (err) {
      console.warn("[FMV-RECALC] ask fetch failed (non-fatal):", err instanceof Error ? err.message : err)
    }

    // ── Step 2a-ter(b): ceiling-ask map (TS edition_offers ∪ All Day floor) ───
    // The ask-ceiling (Step 1, capFmvAtCheapestAsk) must not let a sales-derived
    // base FMV exceed the cheapest current ask. Top Shot's ceiling source is the
    // edition_offers.low_ask feed built above; All Day's ask is NOT in
    // edition_offers (that carries All Day's bid side, highest_offer) — it lives
    // in allday_edition_floor_ask.floor_ask, keyed by edition_id. Build a
    // SEPARATE map for the ceiling: the ceiling only ever LOWERS an overstated
    // FMV, corroboration RAISES confidence, so the two want different,
    // independently-reasoned inputs and must stay free to diverge.
    // ⚠ CORRECTED 2026-09-09: this comment used to say the All Day floor "never
    // leaks into ask-corroboration (editionAskById stays Top-Shot-only by
    // design)". That is no longer true and the separation is no longer what
    // enforces it — Step 2a-ter(c) now feeds the All Day floor to corroboration
    // DELIBERATELY, with its own age semantics (feed liveness, not listed_at).
    // What this copy still guarantees is the one-way direction: because the
    // ceiling map is materialised HERE as a copy, taken BEFORE 2a-ter(c) runs,
    // no corroboration change can ever move a published FMV value.
    // Fetching by edition_id is inherently All-Day-scoped (only All Day editions
    // exist in that table). Measured 2026-08-08: 1,549 of 2,970 priced All Day
    // editions with a live floor read above it (avg 1.74x, max ~17x) — a
    // confident wrong number that fabricates "deals".
    const editionCeilingAskById = new Map<string, number>(editionAskById)
    // Kept as its own map so Step 2a-ter(c) can reuse these rows for
    // ask-corroboration WITHOUT a second identical fetch. Populated from the
    // same loop below; read only after it completes.
    const allDayFloorAskById = new Map<string, number>()
    // Chunk-level failures below `continue`, so this map can be INCOMPLETE. That
    // is safe in both consumers and in opposite directions: a missing ceiling
    // simply does not cap (the pre-existing behaviour), and a missing
    // corroboration ask simply does not lift — it can only UNDERSTATE
    // confidence, never publish an unsupported MEDIUM.
    try {
      const CEIL_CHUNK = 500
      for (let i = 0; i < editionIds.length; i += CEIL_CHUNK) {
        const slice = editionIds.slice(i, i + CEIL_CHUNK)
        const { data: adFloorRows, error: adFloorErr } = await supabaseAdmin
          .from("allday_edition_floor_ask")
          .select("edition_id, floor_ask")
          .in("edition_id", slice)
          .gt("floor_ask", 0)
        if (adFloorErr) {
          console.warn(`[FMV-RECALC] All Day floor-ask ceiling chunk ${i} error:`, adFloorErr.message)
          continue
        }
        for (const row of adFloorRows ?? []) {
          const ask = Number((row as any).floor_ask)
          if (!(ask > 0)) continue
          const edId = String((row as any).edition_id)
          // An edition is only ever one collection, so in practice this just
          // sets the All Day floor; min() is a belt-and-braces guard against an
          // edition_id colliding across both feeds.
          const prior = editionCeilingAskById.get(edId)
          editionCeilingAskById.set(edId, prior != null ? Math.min(prior, ask) : ask)
          allDayFloorAskById.set(edId, ask)
        }
      }
    } catch (err) {
      console.warn("[FMV-RECALC] All Day floor-ask ceiling fetch failed (non-fatal):", err instanceof Error ? err.message : err)
    }

    // ── Step 2a-ter(b'): Candy MLB confirmed ask into the CEILING (2026-09-25) ──
    // The third collection with a live, edition-keyed ask. Ceiling ONLY — it is
    // deliberately NOT fed to ask-corroboration (editionAskById), so this step can
    // lower an overstated Candy FMV and can never raise a confidence. Measured the
    // day it shipped: 56 of 123 Candy editions sat above 1.5x their confirmed ask
    // (Murakami Green LEGENDARY $584.48 MEDIUM vs a $66.50 ask). See
    // lib/fmv-candy-ceiling.ts. Only Candy editions exist in candy_listing_floor,
    // so querying the page's ids is inherently Candy-scoped.
    const candyCeiling = await fetchCandyConfirmedFloors(supabaseAdmin, editionIds)
    mergeCeilingAsks(editionCeilingAskById, candyCeiling.floors)
    let candyCeilingError: string | null = candyCeiling.error
    if (candyCeilingError) console.warn("[FMV-RECALC] Candy confirmed-ask ceiling fetch error (non-fatal):", candyCeilingError)
    let candyCeilingCaps = 0
    // 2026-10-11: the same confirmed Candy ask CORROBORATES as well as caps. It was
    // trusted to LOWER a Candy FMV (the ceiling, above) while corroboration stayed
    // TS/All-Day-only, so no Candy edition could be lifted LOW -> MEDIUM by an ask
    // that agrees with its sales: the All Day inconsistency of 2026-09-09 again
    // (__tests__/fmv-allday-ask-corroboration.test.ts). Measured out of sample before
    // shipping: the Candy LOW editions this lifts (sales median within +/-25 % of the
    // confirmed ask, >= 3 sales) priced at MdAPE 19.2 % / 67.5 % within 25 % over the
    // next 7 days, against 20.0 % / 54.3 % for Candy MEDIUM and 27.3 % / 46.5 % for the
    // LOW that stays LOW. The ask's AGE is when its listing was last SEEN; written as a
    // PAIR with the ask, so an undatable one withholds (null) instead of passing.
    // editionCeilingAskById is a separate map, so nothing here can move a price.
    let candyCorroborationAsks = 0
    for (const [edId, ask] of candyCeiling.floors) {
      if (editionAskById.has(edId)) continue
      const seen = candyCeiling.seenAt.get(edId) ?? null
      const seenMs = seen ? Date.parse(seen) : NaN
      editionAskById.set(edId, ask)
      editionAskAgeHoursById.set(edId, Number.isNaN(seenMs) ? null : (Date.now() - seenMs) / 3_600_000)
      candyCorroborationAsks++
    }

    // ── Step 2a-ter(c): All Day ask-CORROBORATION (M2, 2026-09-09) ────────────
    // Ask-corroboration (lib/fmv-confidence.ts, A2) lifts LOW -> MEDIUM when an
    // independent live ask agrees with the sales median. Until today it was fed
    // ONLY by Top Shot's edition_offers.low_ask, so NO All Day edition could ever
    // be corroborated — the comment at Step 2a-ter said so and gave the reason as
    // "All Day's ask is not in edition_offers", a DATA-AVAILABILITY fact, not a
    // judgement that the All Day ask is weaker evidence.
    //
    // ⭐ THE STATE THAT ARGUMENT LEFT BEHIND WAS INTERNALLY INCONSISTENT, and that
    // is the finding. This same floor_ask is ALREADY trusted, in this same route,
    // for two strictly stronger jobs: it CAPS a sales-derived FMV (Step 1's
    // capFmvAtCheapestAsk — it overrides the sales evidence) and it is the SOLE
    // price signal for All Day's ASK_ONLY tier at floor x 0.90 (Step 5d, 1,560
    // editions today). An ask good enough to set a price alone and to overrule a
    // sales median cannot be too weak to merely AGREE with one.
    //
    // Measured before shipping (2026-09-09, live): of 1,670 LOW All Day editions,
    // 1,545 carry a live floor ask and 449 have >= MIN_SALES_ASK_CORROBORATION
    // sales whose median sits inside the +/-25% band — i.e. M2 (go-live bar 30%)
    // moves from a measured 22.6% toward ~29-30% on editions whose price two
    // independent signals already agree on. The band IS the safety gate: 1,096 of
    // the 1,545 do NOT agree and stay LOW.
    //
    // 🚨 AGE: THE ALL DAY ASK HAS NO POLL TIMESTAMP, AND listed_at IS NOT ONE.
    // Top Shot's age came from edition_offers.updated_at until 2026-10-03 (R103), and
    // THAT COLUMN IS A LAST-CHANGED STAMP, not the "when we last re-confirmed this ask
    // exists" sweep time this comment claimed until 2026-09-13. It now comes from
    // topShotAskObservedAt() — the later of updated_at and low_ask_confirmed_at, the
    // re-observation stamp added 2026-10-01 — see Step 2a-ter above. `sync_edition_offers_from_atlas()`
    // bumps it only under `ON CONFLICT … WHERE low_ask IS DISTINCT FROM
    // EXCLUDED.low_ask`, so an unchanged floor keeps an old stamp however recently
    // the Atlas verifier re-observed it (register #98; `lib/market/ask-freshness.ts`
    // carries the full contract, kind `"changed"`).
    //
    // ⭐ MEASURED 2026-09-13 BEFORE CORRECTING THIS, because a wrong contract is not
    // automatically a wrong threshold: only 57 of 12,955 Top Shot asks (0.4%) carry a
    // stamp past MAX_ASK_AGE_HOURS_CORROBORATION, and the gate fails CLOSED — it
    // withholds a lift, it never publishes a price. So the 7-day threshold is LEFT AS
    // IS deliberately; what was defective was the contract stated here, which is the
    // thing a future reader would have reasoned from. (At 24 h the same column would
    // be a different story: 10,142 of 12,955, 78%, are past that.) A genuine Top Shot
    // "checked" stamp needs `topshot_atlas_edition_verified.verified_at` plumbed into
    // `edition_offers` — specified in known-issues #98, not shipped here.
    // All Day's ask comes from
    // cached_listings_v2, which is EVENT-SOURCED: a row is written on a Listed
    // event and stamped completed_at on a Completed/Withdrawn event, so an open
    // row means "the lane has not seen this listing end". Its listed_at is how
    // long the thing has been ON SALE, a different contract entirely — the median
    // open All Day ask is 53 days old and perfectly live, so dating asks by
    // listed_at would reject almost the whole population for no reason.
    //
    // So what has to be bounded is THE LANE, not the row: if the listings indexer
    // dies, every open listing keeps looking open forever — a failed read
    // publishing itself as a fact, the defect class this repo is built around.
    // The probe is therefore the newest OPEN All Day listing's listed_at, read as
    // FEED LIVENESS ("when did this lane last observe a new listing"), never as
    // any individual ask's age, and the same lag is passed for every All Day ask.
    // It is index-only on idx_cl_v2_collection_listed_active: measured 5 buffers /
    // 2 ms, so the honesty check is free. Threshold is the EXISTING
    // MAX_ASK_AGE_HOURS_CORROBORATION (7 days) — the same question ("is this still
    // evidence"), so deliberately not a new constant to justify.
    //
    // THREE STATES, and they are not interchangeable (the pattern Step 2a-ter
    // established for Top Shot):
    //   lane fresh    -> pass the lag; corroboration is live
    //   lane stale    -> pass the lag; escalateConfidence withholds every lift,
    //                    so a dead indexer turns this feature off by itself
    //   probe FAILED  -> pass null; "I could not tell" is NOT "recent enough".
    // ⚠ The ask and its age are written as a PAIR and must be read as one. Never
    // put an entry in editionAskById without the matching editionAskAgeHoursById
    // entry: a consumer that reads the ask alone treats an undatable ask as fresh.
    // ⓘ editionCeilingAskById was already materialised as a COPY above, so nothing
    // here can change the ask-CEILING — this step only ever raises confidence.
    let allDayCorroborationAsks = 0
    let allDayFeedLagHours: number | null = null
    if (allDayFloorAskById.size > 0) {
      try {
        const { data: liveRows, error: liveErr } = await supabaseAdmin
          .from("cached_listings_v2")
          .select("listed_at")
          .eq("collection_id", ALLDAY_COLLECTION_ID)
          .is("completed_at", null)
          // 2026-10-17: Postgres sorts NULLs FIRST under DESC. 4,913 open All Day rows
          // carry listed_at NULL, so without this filter the probe read NULL on every
          // run, logged "UNDATABLE (no lift)", and silently switched All Day
          // corroboration OFF (logs: every run 10-11 -> 10-17). A row with no
          // listed_at is no evidence about feed liveness; the newest DATED open
          // listing is. Same index (idx_cl_v2_collection_listed_active), 5 buffers.
          .not("listed_at", "is", null)
          .order("listed_at", { ascending: false })
          .limit(1)
        if (liveErr) {
          // supabase-js RETURNS errors rather than throwing, so this branch is the
          // one that actually runs on failure. Leaving the lag null is what makes
          // the failure withhold the lift instead of publishing one.
          console.warn("[FMV-RECALC] All Day listings-feed liveness probe error:", liveErr.message)
        } else {
          const newest = (liveRows as { listed_at: string | null }[] | null)?.[0]?.listed_at ?? null
          const newestMs = newest ? Date.parse(String(newest)) : NaN
          allDayFeedLagHours = Number.isNaN(newestMs) ? null : (Date.now() - newestMs) / 3_600_000
        }
      } catch (err) {
        console.warn("[FMV-RECALC] All Day listings-feed liveness probe failed:", err instanceof Error ? err.message : err)
      }

      for (const [edId, ask] of allDayFloorAskById.entries()) {
        editionAskById.set(edId, ask)
        editionAskAgeHoursById.set(edId, allDayFeedLagHours)
        allDayCorroborationAsks++
      }
      const lagLabel =
        allDayFeedLagHours == null ? "UNDATABLE (no lift)" : `${allDayFeedLagHours.toFixed(1)}h`
      console.log(
        `[FMV-RECALC] All Day ask-corroboration: ${allDayCorroborationAsks} editions carry a live floor; listings-feed lag ${lagLabel}`,
      )
    }

    // ULTIMATE rows in fmv_snapshots are owned exclusively by recalc_ultimate_fmv
    // (the ultimate-v1 algo, which excludes special-serial sales). Drop any
    // ULTIMATE editions from this run so the legacy WAP+median path cannot
    // overwrite them with sales-inflated values.
    let ultimateSkipped = 0
    for (const edId of [...editionSalesMap.keys()]) {
      const tierUpper = String(editionMetaById.get(edId)?.tier ?? "").toUpperCase()
      if (tierUpper === "ULTIMATE") {
        editionSalesMap.delete(edId)
        ultimateSkipped++
      }
    }
    if (ultimateSkipped > 0) {
      console.log(`[FMV-RECALC] Skipped ${ultimateSkipped} ULTIMATE editions (owned by recalc_ultimate_fmv)`)
    }

    // ── Step 2a-ter: Mis-key sanity guard (serial > circulation) ─────────────
    // Drop any sale whose serial_number exceeds the edition's circulation_count.
    // A serial above the print run is physically impossible for a correctly-keyed
    // edition — it means an upstream writer mis-attributed a contiguous mint block
    // of a DIFFERENT moment to this setID:playID (the 2026-06-03 mis-key class,
    // e.g. De'Andre Hunter "Clamps" sales siphoned onto Giannis "Cosmic" 8:62 of
    // circ 49). Averaging those prices poisons the WAP. wmc is canonical for
    // nft_id→edition; until the attribution is repaired we simply exclude the
    // impossible rows from pricing here, which protects the entire mis-key class
    // regardless of cleanup status. Null-serial sales are kept (not provably
    // impossible); editions whose circulation_count is unknown/0 are untouched.
    // An edition left with zero surviving sales falls out of this run's Step-1
    // pricing (it keeps its prior snapshot / heals via the Step 5b fallback) —
    // strictly better than pricing off impossible sales.
    let miskeyDroppedSales = 0
    let miskeyEmptiedEditions = 0
    for (const [edId, edData] of [...editionSalesMap.entries()]) {
      const circ = editionMetaById.get(edId)?.circulationCount ?? null
      if (circ == null || circ <= 0) continue
      const kept = edData.sales.filter((s) => s.serial == null || s.serial <= circ)
      const dropped = edData.sales.length - kept.length
      if (dropped === 0) continue
      miskeyDroppedSales += dropped
      if (kept.length === 0) {
        editionSalesMap.delete(edId)
        miskeyEmptiedEditions++
      } else {
        edData.sales = kept
        edData.latestSoldAt = kept.reduce(
          (latest, s) => (s.soldAt > latest ? s.soldAt : latest),
          kept[0].soldAt,
        )
      }
    }
    if (miskeyDroppedSales > 0) {
      console.log(
        `[FMV-RECALC] Mis-key guard: dropped ${miskeyDroppedSales} serial>circulation sales (${miskeyEmptiedEditions} editions emptied)`,
      )
    }
    // Same guard over the published-count serials (above): a mis-keyed sale is not this edition's.
    for (const [edId, serials] of marketSerials30ByEdition) {
      const circ = editionMetaById.get(edId)?.circulationCount ?? null
      if (circ == null || circ <= 0) continue
      marketSerials30ByEdition.set(edId, serials.filter((sn) => sn == null || sn <= circ))
    }
    for (const [edId, rows] of marketSoldAt30ByEdition) {
      const circ = editionMetaById.get(edId)?.circulationCount ?? null
      if (circ == null || circ <= 0) continue
      marketSoldAt30ByEdition.set(edId, rows.filter((r) => r.serial == null || r.serial <= circ))
    }

    // ── Step 2a-quater: 90d window extension for thin editions ───────────────
    // Audit 2026-06-09: when an edition's 30d window rolls down to < 5 sales, a
    // single grail-serial sale can own its FMV (the "$9,000 S1 Jokić" — a circ
    // 3,525 edition whose 30d window became [$6, $9,000-for-serial-#1]). The
    // dampener (Step 4) needs a stable reference, which a 2-sale window can't
    // give. Widen the window to 90d for just the thin editions so the dampener's
    // survivor median is computed over the real cluster of cheap sales. Bounded
    // to thin editions (each has few rows by definition), re-applying the same
    // impossible-serial mis-key filter to the fetched rows.
    // Capture the true 30-DAY sale count per edition BEFORE the 90d widening
    // below replaces `data.sales` with the wider set. HIGH confidence is
    // reserved for editions liquid in the RECENT 30d window (Trevor 2026-08-07:
    // "HIGH stays >=7 sales/30d"); the widened count may only earn MEDIUM.
    const count30ByEdition = new Map<string, number>()
    for (const [id, d] of editionSalesMap) count30ByEdition.set(id, d.sales.length)

    // 2026-12-19: thin editions whose 90d slice could not be read. Step 4 SKIPS them, so each
    // keeps its previous snapshot. Before this, a failed slice left them on the bare 30d set,
    // priced as liquidity 1, and published as LOW: every run from 4:28 to 6:48 AM PT on 12-19
    // hit `statement timeout` on slice 0. That demoted ~300 editions per run, and the next
    // clean daytime pass promoted them back. 454 of the 625 MEDIUM→LOW editions that night
    // had 6+ market sales in 90 days. The run read ok=true, and this was not recorded anywhere.
    const extWidenFailedIds = new Set<string>()
    let extWidenError: string | null = null

    {
      const thinIds = [...editionSalesMap.entries()]
        .filter(([id, d]) => {
          if (d.sales.length < MIN_SALES_30D_MEDIUM) return true
          // Also widen when the TYPICAL-serial subset is too thin to set the
          // base, even if total volume is fine — the Traore "Metallic Gold LE"
          // class (5 sales/30d, only 2 non-premium serials). A 30d typical
          // median over 1-2 sales is unstable; 90d gives a robust typical
          // sample (Traore: 2 typical @30d -> 43 typical @90d, median $23).
          const meta = editionMetaById.get(id)
          let typN = 0
          for (const s of d.sales) {
            if (!isPremiumSerial(s.serial, meta?.circulationCount ?? null, meta?.jersey ?? null, meta?.absLowBand ?? false)) typN++
          }
          return typN < TYPICAL_SERIAL_MIN
        })
        .map(([id]) => id)
      if (thinIds.length > 0) {
        const extWindowStart = new Date(
          Date.now() - 90 * 24 * 60 * 60 * 1000,
        ).toISOString()
        let extSalesFetched = 0
        let extEditionsWidened = 0
        // 2026-12-19: 500 → 100. The cost is heap reads, not the plan. A 500-edition slice
        // touched ~3,200 cold pages (16 s by EXPLAIN ANALYZE at 12:10 PM PT, outside any stall
        // window), and every .range() page re-runs the whole read before its sort. A 100-edition
        // slice reads about a fifth of that per statement. Each failed page is retried once.
        const EXT_IN_CHUNK = 100
        const EXT_PAGE = 1000
        for (let i = 0; i < thinIds.length; i += EXT_IN_CHUNK) {
          const slice = thinIds.slice(i, i + EXT_IN_CHUNK)
          const byEdition = new Map<string, BuyerSale[]>()
          let from = 0
          let extSliceFailed = false
          for (;;) {
            let extRows: unknown[] | null = null
            let extErr: { message: string } | null = null
            for (let attempt = 0; attempt < 2; attempt++) {
              const res = await supabaseAdmin
                // sales minus issuer buy-backs (known-issues #169) — never `sales` here
                .from("sales_market")
                .select("edition_id, price_usd, sold_at, serial_number, buyer_address")
                .gte("sold_at", extWindowStart)
                .gt("price_usd", 0)
                .neq("collection_id", PINNACLE_COLLECTION_ID)
                .in("edition_id", slice)
                .order("id", { ascending: true })
                .range(from, from + EXT_PAGE - 1)
              extRows = res.data
              extErr = res.error
              if (!extErr) break
            }
            if (extErr) {
              console.warn(
                `[FMV-RECALC] 90d extension fetch error (slice ${i}, range ${from}):`,
                extErr.message,
              )
              extWidenError ??= `90d extension read failed (slice ${i}, range ${from}): ${extErr.message}`
              extSliceFailed = true
              break
            }
            const batch = (extRows as { edition_id: string; price_usd: number | string; sold_at: string; serial_number: number | null; buyer_address: string | null }[] | null) ?? []
            for (const r of batch) {
              const circ = editionMetaById.get(r.edition_id)?.circulationCount ?? null
              const serial = r.serial_number == null ? null : Number(r.serial_number)
              // Re-apply the impossible-serial mis-key filter to fetched rows.
              if (circ != null && circ > 0 && serial != null && serial > circ) continue
              const arr = byEdition.get(r.edition_id) ?? []
              arr.push({ price: Number(r.price_usd), soldAt: new Date(r.sold_at), serial, buyer: r.buyer_address ?? null })
              byEdition.set(r.edition_id, arr)
            }
            if (batch.length < EXT_PAGE) break
            from += EXT_PAGE
          }
          // ⛔ A failed page leaves this slice's 90d sets PARTIAL (newest rows
          // missing, order is by id). Adopting one because it is "longer than the
          // 30d set" persisted FMV and latestSoldAt from a truncated set. Keep
          // the slice's honest 30d sets instead (2026-10-10).
          // ⛔ …and do not PRICE them off that 30d set either (2026-12-19). An edition is in
          // this slice because its 30d set is too thin to price well, so a row written from it
          // is the degraded answer, published as fact. Step 4 skips these editions, and each
          // keeps its previous snapshot until a run whose widening read succeeds.
          if (extSliceFailed) {
            for (const id of slice) extWidenFailedIds.add(id)
            continue
          }
          for (const [edId, fetchedSales] of byEdition.entries()) {
            const data = editionSalesMap.get(edId)
            if (!data) continue
            // The 90d set is re-read raw, so Top Shot gets the Step 2a burst rule here too.
            const widenedSales =
              data.collectionId === TOPSHOT_COLLECTION_ID ? oneVotePerBuyerInBursts(fetchedSales) : fetchedSales
            // Only adopt the 90d set when it genuinely adds depth.
            if (widenedSales.length > data.sales.length) {
              data.sales = widenedSales
              data.latestSoldAt = widenedSales.reduce(
                (latest, s) => (s.soldAt > latest ? s.soldAt : latest),
                widenedSales[0].soldAt,
              )
              extSalesFetched += widenedSales.length
              extEditionsWidened++
            }
          }
        }
        if (extEditionsWidened > 0) {
          console.log(
            `[FMV-RECALC] 90d window extension: widened ${extEditionsWidened} thin editions (${extSalesFetched} sales)`,
          )
        }
      }
    }

    // The former Step 2b (Flowty LiveToken FMV blend) and Step 2c (floor-ask proxy) read from
    // `cached_listings`. Both code paths were removed 2026-05-24 and FMV is now purely sales-based
    // (outlier-filtered WAP + trimmed-median fallback). That removal still stands — nothing here
    // reads the table.
    //
    // ⚠ BUT THE REASON WRITTEN HERE IS NO LONGER TRUE, AND IT MISLEADS. This comment used to say
    // `cached_listings` "now holds only ~24 frozen multi-week-stale rows". Measured 2026-09-04:
    // the table holds ~300 rows across THREE collections and is rewritten every 20 minutes by the
    // Vercel cron on `/api/topshot-listing-cache` (`15,35,55`), with live asks and `buy_url`s. It
    // is one of the freshest tables in the database, not a fossil.
    // (2026-10-30: that Flowty-fed lane and its All Day / Golazos siblings were retired when the Flowty API
    // went dark; the table keeps Top Shot's own `source='topshot'` rows.)
    //
    // Corrected because a future reader — this one nearly did — concludes from the old sentence
    // that the whole table is dead and reasons on from there. The scope of the claim is now
    // exactly what was measured: the FRESHNESS of `cached_listings`. Whether Flowty's marketplace
    // is up, down, or partially retired was NOT measured here, so nothing above asserts it.

    // ── Step 3: (moved) today's replace-delete runs AFTER Step 4's insert ─────
    // 2026-10-23: this step used to DELETE today's snapshots for every edition
    // in the page BEFORE Step 4 built the new rows. Step 4 can skip an edition
    // (every sale removed by dampenGrailSpike, the single-sale common guard, a
    // failed insert chunk), and a skipped edition then kept NEITHER row: today's
    // row from another writer (drain_fmv_cold_tail's ask re-stamp, 185:6539 at
    // 2:47 AM PT) was deleted and readers fell back to an older snapshot. Now
    // Step 4 inserts first and purge_fmv_snapshots_today_except_before deletes today's
    // rows ONLY for the editions it wrote, minus the rows it just inserted (the
    // R123 order edition-floor already uses). History (pre-today rows) is never
    // touched; ULTIMATE editions never enter editionSalesMap, so today's
    // ultimate-v1 row is never deleted.
    const todayStart = new Date()
    todayStart.setUTCHours(0, 0, 0, 0)

    // ── Step 4: Build and insert fresh snapshots ──────────────────────────────
    // Sales-only FMV (1.8.0): median of the 7 most recent typical sales, with the
    // outlier-filtered WAP then the trimmed median as fallbacks. The Flowty LiveToken blend and floor-ask
    // proxy paths were removed 2026-05-24. ⚠ Do not re-derive their removal from
    // "cached_listings is dead" — it is not; see the note at Step 2's end.
    const insertRows: Record<string, unknown>[] = []
    // ⛔ `blendedCount` / `askProxyCount` REMOVED 2026-09-12. They were
    // `const … = 0`, never reassigned, left behind when the two paths above were
    // removed on 2026-05-24 — and they were still being SHIPPED into
    // `pipeline_runs.extra` as `blended` / `ask_proxy` on every run.
    // 🚨 A hardcoded zero in a pipeline's own record is indistinguishable from a
    // measured one: `pipeline_runs_daily` shows both at 0 for every day since the
    // fields began being recorded (2026-08-31) — ~1,700 runs, ~800,000 rows — while
    // every OTHER leg (`historical_fallback`, `ask_offers_fallback`,
    // `parallel_ask_floor`, `haircut_rows`) varies day to day. **A reader sees "the
    // blend path ran and found nothing to blend" where the truth is "that path was
    // deleted in May."** This cost a real investigation on 2026-09-12 before the
    // `const` was found, which is the evidence it was worth deleting rather than
    // documenting. Nothing read either key. See register #86.

    let extWidenSkipped = 0
    for (const [editionId, edEntry] of editionSalesMap.entries()) {
      const { collectionId } = edEntry
      // Its 90d widening read failed: keep the previous snapshot, do not write a thin-set price.
      if (extWidenFailedIds.has(editionId)) { extWidenSkipped++; continue }
      const edMeta = editionMetaById.get(editionId)
      const tierUpper = (edMeta?.tier ?? "").toUpperCase()
      const isCommonish = !tierUpper || tierUpper === "COMMON" || tierUpper === "FANDOM"

      // Thin-window grail guard (audit 2026-06-09): strip grail-serial spikes
      // before any pricing so a single $9,000 serial-#1 sale can't own the FMV
      // of a circ-3,525 common edition. Operates on the (possibly 90d-widened)
      // sale set; capValue is the 3x-survivor-median ceiling for thin results.
      const { cleaned: sales, capValue } = dampenGrailSpike(edEntry.sales, { isCommonish })
      if (sales.length === 0) continue

      const prices = sales.map(s => s.price)
      const serials = sales.map(s => s.serial)
      const latestSoldAt = sales.reduce(
        (latest, s) => (s.soldAt > latest ? s.soldAt : latest),
        sales[0].soldAt,
      )

      // Serial-aware base (2026-06-20): the central VALUE is computed over typical
      // serials only — premium serials (#1 / perfect / jersey / low band) carry a
      // collector premium that belongs in the serial_fmv layer, not the edition
      // base, and was inflating FMV above the typical floor (fake deals). Fall
      // back to the full cleaned set when the typical subset is too thin to trust
      // (low-circ / grail-only editions) so no real edition loses pricing.
      // Confidence, volume and the serial-residual dispersion gate still use the
      // FULL set (prices/serials/sales.length) below.
      const circForSerial = edMeta?.circulationCount ?? null
      const jerseyForSerial = edMeta?.jersey ?? null
      const typicalSales = sales.filter(
        s => !isPremiumSerial(s.serial, circForSerial, jerseyForSerial, edMeta?.absLowBand ?? false),
      )
      const valueSales = typicalSales.length >= TYPICAL_SERIAL_MIN ? typicalSales : sales
      const valuePrices = valueSales.map(s => s.price)

      const median = trimmedMedian(valuePrices)
      const wap = weightedAveragePrice(valueSales, now)
      const floor = Math.min(...prices)
      // fmv_confidence is a Postgres enum with UPPERCASE values — never use lowercase strings here.
      const baseConfidence = computeConfidence(sales.length)
      // serials enable the serial-residual HIGH dispersion gate; the live ask
      // (when present) enables ask-corroboration LOW->MEDIUM (see lib/fmv-confidence.ts).
      let confidence: string = escalateConfidence(
        baseConfidence, sales.length, prices, serials,
        editionAskById.get(editionId) ?? null,
        // ⚠ `?? null` NOT `?? undefined`: an ask we hold but could not date must not
        // corroborate, and undefined is the legacy "caller is not age-aware" path.
        editionAskAgeHoursById.get(editionId) ?? null,
      )
      // Volume-tier gate (Trevor 2026-08-07): the 90d widening above lifts a
      // thin edition's effective count so it can price + earn MEDIUM off the
      // wider window — but HIGH is reserved for editions liquid in the RECENT
      // 30d window. Demote HIGH -> MEDIUM when the true 30d count is short of
      // the HIGH floor, so a stale-spread 90d edition never reads top-tier.
      // ⚠ 2026-09-25 — the PUBLISHED count is the TRUE 30d count, never the
      // sample size. `sales` may be the 90d-widened set (Step 2a-quater/-quinquies),
      // and writing `sales.length` into `sales_count_30d` published "7 sales in
      // the last 30 days" on the edition page for an edition whose last sale
      // was 47 days old (Candy Bobby Witt Jr. BLUE, 6,867 latest rows overstated
      // estate-wide, 426 with NO 30d sale at all). The widening is a PRICING
      // input; the count is a FACT with the window in its name. Falls back to
      // counting the priced set inside the window only if the map somehow lacks
      // the edition (it is filled from the same map this loop walks).
      const count30 = count30ByEdition.get(editionId)
        ?? sales.filter((s) => s.soldAt.getTime() >= Date.parse(windowStart)).length
      // What the snapshot PUBLISHES: every in-window market sale (never fewer than the gate's count).
      const published30 = Math.max(marketSerials30ByEdition.get(editionId)?.length ?? count30, count30)
      confidence = gateHighToRecentVolume(confidence, count30)
      // 1.8.2: MEDIUM needs at least one sale in the true 30-day window (lib/fmv-confidence.ts).
      // ⛔ 1.8.3 (2026-10-18): counted over the sales the PRICE can use — the
      // grail-spike-cleaned set — not the raw 30d count. When the only recent sale
      // is a stripped spike (#1 at $111 over a $25–34 cluster), the price rests
      // entirely on 30–90-day-old sales, days_since_sale reads > 30, and the
      // zero_stale_sales_count trigger zeroes the published count; the 1.8.2 gate
      // still saw 1 and kept MEDIUM (6 rows on 10-17/18). The backtest that set the
      // rule measured exactly this class as "no recent sale".
      const usableRecent30 = sales.filter((s) => s.soldAt.getTime() >= Date.parse(windowStart)).length
      confidence = gateMediumToRecentSale(confidence, Math.min(count30, usableRecent30))
      // 2026-10-28: TWO ages. `latestSoldAt` is the newest sale the PRICE rests on (the grail-spike-cleaned set); the
      // edition's last market sale can be newer — a stripped spike (a #3 at $8.90 over a $1 cluster, a #1/5 at $150).
      // days_since_sale is read everywhere as the LAST SALE's age (the edition page prints it; the moment page and the
      // fmv_snapshots_zero_stale_sales_count trigger gate the 30-day count on it), so stamping it from the cleaned set
      // published "last sale 51 days ago" and a zeroed count over a 6-day-old sale (133 latest rows, 10-28). It is now
      // the true market age (edEntry.sales: market sales after the mis-key guard, before cleaning); the cleaned age is
      // basis_days_since_sale, which the sniper's staleness penalty reads.
      // …and the in-window market sales captured before the wash-trade filter (Step 2a drops clustered sales
      // from edEntry.sales; a dropped sale is still the edition's last sale).
      const marketLatestSoldAt = [
        ...edEntry.sales.map((s) => s.soldAt),
        ...(marketSoldAt30ByEdition.get(editionId) ?? []).map((r) => r.soldAt),
      ].reduce((latest, t) => (t > latest ? t : latest), latestSoldAt)
      const daysSinceSale = Math.round(
        (now.getTime() - marketLatestSoldAt.getTime()) / (1000 * 60 * 60 * 24)
      )
      const basisDaysSinceSale = Math.round(
        (now.getTime() - latestSoldAt.getTime()) / (1000 * 60 * 60 * 24)
      )

      // 1.8.0 (2026-10-03, register R125): the FMV is the median of the most
      // recent FMV_RECENT_SALES_N typical sales. Measured out of sample against
      // five weeks of realized Top Shot sales, the outlier-filtered WAP that was
      // the FMV through 1.7.0 trailed this median every week and ran 4–20 % high
      // in a falling market (see lib/fmv-recalc-math.ts). The WAP is still
      // computed and published as asp_without_outliers (and the raw WAP as
      // asp_usd) so the backtest can keep reading both. Falls back to the WAP,
      // then the trimmed median, only when the recent median is 0 (all-zero
      // prices). Computed over the typical-serial set (valueSales).
      const cleanWap = wapWithoutOutliers(valueSales, now)
      // 1.9.1: All Day under $0.25 reads the last 3 (typicalSalesPrice, lib/fmv-recalc-math.ts).
      const recentMedian = typicalSalesPrice(valueSales, collectionId === ALLDAY_COLLECTION_ID)
      let fmv = recentMedian > 0 ? recentMedian : cleanWap > 0 ? cleanWap : median
      // When the dampened set is too thin to trust the raw WAP, cap at 3x the
      // survivor median so a residual spike can't publish an absurd price.
      if (sales.length < 2 && capValue > 0) fmv = Math.min(fmv, capValue)

      // Ask-ceiling (Trevor 2026-08-07): the non-special-serial base FMV must
      // not exceed the cheapest current ask for this (sub)edition — a base FMV
      // above buy-it-now is a confident wrong number that fabricates "deals".
      // `fmv` here is computed over valueSales (premium/low serials excluded),
      // so it IS the non-special base; special-serial premiums are layered on by
      // the serial-multiplier pipeline downstream and stay exempt. Pure min():
      // only ever lowers an overstated value toward a real listing. Source is
      // editionCeilingAskById = Top Shot edition_offers.low_ask ∪ All Day
      // allday_edition_floor_ask.floor_ask (built at Step 2a-ter(b)).
      const preCeilingFmv = fmv
      fmv = capFmvAtCheapestAsk(fmv, editionCeilingAskById.get(editionId) ?? null)
      if (fmv < preCeilingFmv && candyCeiling.floors.has(editionId)) candyCeilingCaps++

      // Sanity guard: a single anomalous high-priced sale (e.g. a stale wallet
      // seed or one-off transaction) can produce a wildly inflated LOW
      // confidence snapshot. Skip these for common-tier editions only — a
      // $500+ single-sale price is plausible for Legendary/Ultimate but
      // suspicious on a Common or Fandom edition.
      if (fmv > 500 && confidence === "LOW" && sales.length === 1 && isCommonish) {
        console.warn(
          `[FMV-RECALC] Skipping anomalous LOW snapshot — editionId=${editionId} fmv=${fmv.toFixed(2)} tier=${tierUpper || "unknown"} (single-sale common guard)`
        )
        continue
      }

      insertRows.push(applyAllFmvGuards({
        edition_id: editionId,
        collection_id: collectionId,
        fmv_usd: Number(fmv.toFixed(2)),
        floor_price_usd: Number(floor.toFixed(2)),
        asp_usd: Number(wap.toFixed(2)),
        asp_without_outliers: Number(cleanWap.toFixed(2)),
        liquidity_rating: liquidityRating(sales.length),
        confidence,
        ask_proxy_fmv: null,
        // Both columns carry the TRUE 30d count (sales_count_7d is retained for
        // schema compat and has mirrored the 30d window since 1.7.0). The sample
        // the price was computed over is `liquidity_rating`'s input, not these.
        sales_count_7d: published30,
        sales_count_30d: published30,
        days_since_sale: daysSinceSale,
        basis_days_since_sale: basisDaysSinceSale,
        algo_version: ALGO_VERSION,
      }))
    }

    const CHUNK_SIZE = 100
    let snapshotsUpdated = 0
    // A failed insert holds the cursor at this page and reports the failure
    // (2026-10-09). Since 2026-10-23 nothing was deleted first, so a failed
    // chunk leaves those editions on their previous rows, never on none.
    let step4RowsFailed = 0
    let step4InsertError: string | null = null
    const keepIds: string[] = []
    const writtenEditionIds = new Set<string>()

    for (let i = 0; i < insertRows.length; i += CHUNK_SIZE) {
      const chunk = insertRows.slice(i, i + CHUNK_SIZE)
      const { data: inserted, error: insertError } = await supabaseAdmin
        .from("fmv_snapshots")
        .insert(chunk)
        .select("id, edition_id")

      if (insertError) {
        console.error("DB write failed:", insertError, { chunkIndex: i, chunkSize: chunk.length })
        step4RowsFailed += chunk.length
        step4InsertError = step4InsertError ?? insertError.message
      } else {
        snapshotsUpdated += chunk.length
        for (const r of (inserted ?? []) as Array<{ id: string; edition_id: string }>) {
          keepIds.push(r.id)
          writtenEditionIds.add(r.edition_id)
        }
      }
    }

    // Step 3 (replace-delete): today's OLDER rows for the editions just written.
    // Chunked like the old purge (a single .in() over a 2,500-edition page blew
    // the PostgREST URL cap, 2026-05-24); one retry for transient lock contention.
    // A failure leaves duplicates for today (readers take the newest computed_at,
    // so prices are right) but is reported and holds the cursor, as before.
    let step3ReplaceDeleteError: string | null = null
    {
      const written = [...writtenEditionIds]
      const DEL_CHUNK = 500
      for (let i = 0; i < written.length && !step3ReplaceDeleteError; i += DEL_CHUNK) {
        const slice = written.slice(i, i + DEL_CHUNK)
        let err: { message: string } | null = null
        for (let attempt = 0; attempt < 2; attempt++) {
          const res = await supabaseAdmin.rpc("purge_fmv_snapshots_today_except_before", {
            p_edition_ids: slice,
            p_today_start: todayStart.toISOString(),
            p_keep_ids: keepIds,
            // Spare rows a concurrent run wrote after this one started (see writeTodaySnapshots).
            p_written_before: runStartedAt.toISOString(),
          })
          err = res.error
          if (!err) break
          if (attempt === 0) await new Promise((r) => setTimeout(r, 750))
        }
        if (err) {
          console.error(`[FMV-RECALC] Step 3 replace-delete chunk ${i}-${i + slice.length} failed:`, err.message)
          step3ReplaceDeleteError = err.message
        }
      }
    }

    // ── Slow steps (5 and 5b) run about once an hour, not every tick (2026-12-29) ─
    // Both walk EVERY edition's newest snapshot to find a handful: 5 finds editions
    // with no price at all, 5b finds prices that turned 7 days old. Neither answer
    // moves within the hour, and together they were ~570k blocks a tick, three ticks
    // an hour; 5b was killed at its 60 s limit in 5-7 runs a day.
    // Keyed on when the step last SUCCEEDED, never on the clock minute: a moved cron
    // cannot switch it off, and a failed run is retried on the next tick. If this
    // read fails, both steps run. A skipped step reports null, never 0.
    const SLOW_STEP_EVERY_MS = 50 * 60 * 1000
    let uncoveredRanRecently = false
    let historicalRanRecently = false
    try {
      const { data: recentRuns, error: recentErr } = await supabaseAdmin
        .from("pipeline_runs")
        .select("extra")
        .eq("pipeline", "fmv-recalc")
        .gte("started_at", new Date(runStartedAt.getTime() - SLOW_STEP_EVERY_MS).toISOString())
        .order("started_at", { ascending: false })
        .limit(20)
      if (recentErr) {
        console.warn("[FMV-RECALC] slow-step history read failed, running both:", recentErr.message)
      } else if (Array.isArray(recentRuns)) {
        for (const r of recentRuns as Array<{ extra: Record<string, unknown> | null }>) {
          const x = r.extra ?? {}
          if (typeof x.uncovered_census === "number" && x.backfill_error == null) uncoveredRanRecently = true
          if (typeof x.historical_fallback === "number" && x.historical_fallback_error == null) historicalRanRecently = true
        }
      }
    } catch (err) {
      console.warn("[FMV-RECALC] slow-step history read failed, running both:", err instanceof Error ? err.message : String(err))
    }

    // ── Step 5: Backfill editions with zero FMV coverage ─────────────────────
    // Query editions that have no fmv_snapshots row at all and use badge_editions
    // low_ask as a proxy to insert LOW confidence snapshots.
    let backfillCount = 0
    // Null when the step ran; the error string when its candidate query failed.
    // Without this a count of 0 cannot be told apart from a step that never ran.
    let backfillError: string | null = null
    // The uncovered-edition census, shared with the candidate read below.
    // null (not 0) when that read failed — see the note at its assignment.
    let uncoveredCensus: number | null = null

    if (!uncoveredRanRecently) try {
      // ── ONE anti-join, not two ────────────────────────────────────────────
      // 2026-09-04: this step sent TWO `query_sql` scans over the SAME
      // `editions` × `fmv_snapshots` anti-join — a COUNT(*) whose only consumer
      // was the console.log below (101,407 buffers, 2,234 ms) and the candidate
      // read (106,598 buffers). 208,005 buffers a tick, 151 ticks a day.
      //
      // `query_sql` is the database's #1 reader (inbox 2026-09-04T0500Z) AND it
      // is invisible in pg_stat_statements by construction — `track = top` with
      // zero non-toplevel rows, so every caller of the wrapper collapses into
      // one queryid whose text is `%s`. Moving to a named function therefore
      // buys attribution as well as the buffers, which is what that filing
      // actually asked for.
      //
      // Measured warm, all shapes on the same cache: 208,005 → 101,725 buffers,
      // −51%. The win is that the badge join stops DRIVING the anti-join: today
      // `badge_editions` is the outer side and feeds 17,108 probes into
      // fmv_snapshots_2026; now the anti-join runs once and its 171 survivors
      // drive an index scan into badge_editions for 342 buffers.
      //
      // ⚠ NOT a retirement — the step is rare but real (42 rows converted in 1
      // of 460 runs over 73 h). ⚠ And do NOT "optimise" it by scoping to
      // recently-created editions: rows leave this set when a `badge_editions`
      // row ARRIVES, not when an edition is created — measured, none of the 171
      // was created in the last 7 days yet 42 converted. Full equivalence
      // argument in migration 20260905033723.
      const { data: uncovered, error: uncoveredErr } = await supabaseAdmin
        .rpc("fmv_recalc_uncovered_editions", {
          p_pinnacle_collection_id: PINNACLE_COLLECTION_ID,
          p_limit: 500,
        })

      // This read ignored `error` entirely until 2026-08-31 — supabase-js RETURNS
      // errors rather than throwing, so a failed candidate read resolved to
      // `{data: null, error}`, `?? []` turned it into an empty list, and the step
      // reported `backfill: 0` with not even a console.warn behind it.
      if (uncoveredErr) backfillError = uncoveredErr.message

      const uncoveredPayload = uncovered as {
        missing_total: number
        candidates: { edition_id: string; collection_id: string; low_ask: number }[]
      } | null

      // ⚠ null — never 0 — when the read failed. A census of 0 ("every edition is
      // priced") is a real and completely different answer from "we could not
      // count", and `?? 0` on a failed count is the fabricated-number shape this
      // repo bans. Its failure sibling in `extra` is backfill_error: one read now
      // produces both keys, so one error covers both.
      uncoveredCensus = uncoveredPayload?.missing_total ?? null
      console.log(
        `[FMV-RECALC] Editions missing FMV snapshots: ${uncoveredCensus ?? "unknown"}`
      )

      const rows = uncoveredPayload?.candidates ?? []

      if (rows.length > 0) {
        console.log(`[FMV-RECALC] Backfill: ${rows.length} editions with no snapshot`)

        // These editions have no snapshot at all and no in-window sales — the
        // value is purely the live TS ask × 0.90, so ASK_ONLY is the honest
        // label (was "LOW"; unified with Step 5b / drain / the guard so the
        // ask-derived class reads consistently and survives applyStaleGuard).
        const backfillRows = rows.map((row) => applyAllFmvGuards({
          edition_id: row.edition_id,
          collection_id: row.collection_id,
          fmv_usd: Number((row.low_ask * 0.90).toFixed(2)),
          floor_price_usd: Number(Number(row.low_ask).toFixed(2)),
          asp_usd: Number((row.low_ask * 0.90).toFixed(2)),
          confidence: "ASK_ONLY",
          ask_proxy_fmv: Number((row.low_ask * 0.90).toFixed(2)),
          top_shot_ask: Number(Number(row.low_ask).toFixed(2)),
          sales_count_7d: 0,
          sales_count_30d: 0,
          days_since_sale: null,
          algo_version: ALGO_VERSION,
        }))

        // Never upsert fmv_snapshots (partitioned table); history (pre-today rows) is never touched.
        // Insert first, then purge today's OTHER rows for the editions written (the
        // R123 order Step 4 uses since 2026-10-23): a failed insert leaves an edition
        // on its previous row, never on none.
        const w = await writeTodaySnapshots(backfillRows, todayStart.toISOString(), CHUNK_SIZE, runStartedAt.toISOString())
        backfillCount += w.written
        if (w.error) { backfillError = backfillError ?? w.error; console.warn("[FMV-RECALC] Backfill write error:", w.error) }

        console.log(`[FMV-RECALC] Backfill complete: ${backfillCount} editions covered`)
      }
    } catch (err) {
      backfillError = err instanceof Error ? err.message : String(err)
      console.warn("[FMV-RECALC] Backfill pass error:", backfillError)
    }

    // ── Step 5b: Historical sales fallback ───────────────────────────────────
    // Some editions have sales in sales_2026 but all older than the 30-day
    // recalc window. They never get a snapshot from Step 1 and they have no
    // badge_editions.low_ask (Step 5 backfill skips them). Compute a LOW
    // confidence FMV from whatever historical sales exist so these editions
    // show up in wallet valuations instead of silently reading as "no FMV".
    let historicalBackfillCount = 0
    // Non-null when the candidate query itself failed. Load-bearing for honesty:
    // without it a 100%-failing step and a step with nothing to do BOTH report
    // `historicalFallback=0`, which is exactly how this went unnoticed (see below).
    let historicalFallbackError: string | null = null

    // ⚠ REWRITTEN 2026-08-31 — this step had been failing on 100% of runs.
    // Every fmv-recalc tick in the whole pipeline_runs retention window (350 runs
    // over 4 days) logged "Historical fallback query error: canceling statement
    // due to statement timeout", and every one of them still reported
    // `historicalFallback=0`, `ok: true`, with `rows_written` looking healthy from
    // the OTHER steps. The failure was visible only in a console.warn nobody reads.
    // ⚠ The sizing first written here — "8,571 editions qualify, 4,277 with paid
    // sales getting no historical FMV at all" — was the OLD PREDICATE'S OUTPUT, not a
    // measure of genuine need, and it is retained only so the correction below reads
    // in order. The real backlog was ~13. Sizing a backlog with the same broken
    // predicate that defines it is circular; measure the PROPERTY instead.
    //
    // The old shape could not finish. `LIMIT 1000` sat AFTER the GROUP BY, so the
    // planner merge-joined ALL editions against 4,853,937 sales rows and aggregated
    // 25,595 groups before the limit could discard any of it — a textbook case of
    // "a LIMIT bounds a query's OUTPUT, not its COST".
    //
    // Now: pick the candidate editions FIRST (cheap per-edition LATERAL for the
    // latest snapshot, same predicate term-for-term), bound THAT to a small batch,
    // and only then join sales and aggregate.
    //   old shape        : TIMES OUT (>30s), 0 rows, every run
    //   candidate-first, LIMIT 1000 : 29,904 ms / 265,372 buffers — on the 30s wall
    //   candidate-first, LIMIT 200  :  6,981 ms /  75,418 buffers  ← shipped
    // Cutting ITEMS per tick rather than rows per item, per the standing rule.
    // At ~5 ticks/hour that is ~1,000 editions/hour, so the 4,277 backlog clears in
    // roughly 4 hours and then the step idles at whatever arrives.
    //
    // ✅ CONFIRMED IN PRODUCTION on the first tick after deploy (2026-09-01 05:15:47Z):
    // "Historical fallback complete: 200 editions covered", extra.historical_fallback
    // = 200 with historical_fallback_error = null, against 0 on each of the previous
    // 350 runs. The whole route also got FASTER — 42.1 s vs 53–100 s before — because
    // the step now completes instead of burning its budget into a timeout. If you are
    // reading this because the number is 0 again, read `historical_fallback_error`
    // first: it now tells you whether the step failed or simply had nothing to do.
    //
    // ⛔ CORRECTION 2026-09-01 ~00:1xZ — THE ADMISSION PREDICATE WAS WRONG, and making
    // the step RUN is what exposed it. 18 h after the fix: 119 runs, 23,800 editions
    // "covered", and the qualifying population had fallen only 4,277 → 3,382. It was
    // a TREADMILL, not a drain.
    //   The mechanism, read off one edition's snapshot history: this step writes
    //   `algo_version = 1.7.0` at 00:08:29, and the thin-sales guard overwrites the
    //   same edition with `algo_version = thin-sales-guard-v3` 43 seconds later. The
    //   old clause `algo_version NOT LIKE '1.7.%'` then re-admitted it on the very
    //   next tick, forever.
    //   `algo_version NOT LIKE '1.7.%'` was a staleness PROXY from when 1.7.x was the
    //   only writer. There are now EIGHT, and seven do not match: cold-tail-1.0 (2,537
    //   editions), thin-sales-guard-v3 (615), ask_only_v2 (86), topshot-gql-v1_haircut
    //   (82), allday-listing-ask-v1 (44), topshot-gql-v1 (13), ask_only_v2_haircut
    //   (12), thin-sales-guard-v3_p90clamp (1). None of them is stale — ZERO of the
    //   cold-tail rows were older than 7 days.
    //   Measured over the same population: old predicate admits 3,390, the staleness
    //   predicate admits 13 (10 NO_DATA + 3 older than 7 days + 0 never-priced).
    //   **99.6% of admissions were false**, ~200 redundant delete+insert pairs per tick
    //   on a hot partitioned table.
    // ⭐ So the test is now on the PROPERTY (computed_at age) rather than on the
    // IDENTITY of the writer. An algo-version allowlist would rot again the moment a
    // ninth writer appears; a staleness test cannot.
    // ⚠ Expect `historical_fallback` to read ~13 or 0 from here, NOT 200. That is the
    // step working correctly on a real backlog, not the old timeout — and
    // `historical_fallback_error` is what distinguishes the two.
    //
    // ⚠ The `EXISTS (sales)` is INSIDE the candidate CTE on purpose, and moving it
    // out would starve this backfill. 4,294 of the 8,571 qualifying editions have
    // NO paid sales and can never be converted by this step; if they could enter
    // the bounded candidate set they would occupy the head of an unordered LIMIT
    // forever and the same dead rows would be re-picked every tick while the
    // convertible ones were never reached. Editions that ARE converted stop
    // qualifying (the insert below always stamps algo_version = ALGO_VERSION and a
    // confidence of ASK_ONLY/SALES_ONLY/STALE/LOW — never NO_DATA), so the head
    // advances on its own.
    const HIST_CANDIDATE_LIMIT = 200
    // The staleness bound the candidate filter uses; was an inline SQL literal.
    const HIST_STALE_AFTER_DAYS = 7

    // 2026-09-04: moved off the generic query_sql into a named SECURITY DEFINER
    // fn, for BOTH reasons its sibling fmv_recalc_edition_page was moved in July.
    //
    // (1) IT WAS BEING KILLED. `extra.historical_fallback_error` over the
    //     trailing 73 h: 38 of 459 runs (8.3%) died on "canceling statement due
    //     to statement timeout" — evenly spread, i.e. the steady state, not a
    //     spike. service_role's PostgREST timeout is 30 s; this query measured
    //     21 s. The fn declares statement_timeout = 60s, which on the PostgREST
    //     path RAISES the effective limit (measured 30 -> 60; a LOWER one is
    //     inert). ⚠ 60 and not the sibling's 120 on purpose: the Supabase gateway
    //     hard-caps this path at ~120 s, so declaring 120 puts an overrun on the
    //     cap, where it returns a gateway `504 upstream request timeout` that
    //     names no statement, instead of an attributable statement timeout.
    //
    // (2) THE ORDER WAS BACKWARDS. The planner evaluated the `EXISTS (sales)`
    //     FIRST, as a Merge Semi Join over 4,866,318 sales rows across all 8
    //     partitions — and it is the LEAST selective term (18,946 of 26,722
    //     editions, 71%, have a paid sale). The snapshot-staleness test, which is
    //     the selective one, then threw away everything that survived. The fn
    //     puts the selective half in a MATERIALIZED CTE first:
    //     513,102 -> 306,847 buffers, 21,113 -> 9,061 ms.
    //     ⚠ MATERIALIZED is load-bearing, not decoration — without it the planner
    //     re-inlines and reproduces the old plan exactly (measured: 513,184).
    //
    // ⚠ The EXISTS still runs BEFORE the LIMIT, which is what the note above
    // requires; only the order relative to the staleness filter changed. Proven
    // live on a non-empty population (staleness relaxed to 1 day, 5,060 editions
    // qualifying): both orders return 5,060 rows, EXCEPT ALL empty both ways.
    // Migration 20260905040111.
    if (!historicalRanRecently) try {
      const { data: histRows, error: histErr } = await supabaseAdmin
        .rpc("fmv_recalc_historical_candidates", {
          p_pinnacle_collection_id: PINNACLE_COLLECTION_ID,
          p_stale_after: `${HIST_STALE_AFTER_DAYS} days`,
          p_limit: HIST_CANDIDATE_LIMIT,
        })

      if (histErr) {
        historicalFallbackError = histErr.message
        console.warn("[FMV-RECALC] Historical fallback query error:", histErr.message)
      } else {
        const rows = (histRows as Array<{
          edition_id: string
          collection_id: string
          avg_price: number
          min_price: number
          sales_count: number
          latest_sold_at: string
          prev_confidence: string | null
          low_ask: number | string | null
        }> | null) ?? []

        if (rows.length > 0) {
          console.log(`[FMV-RECALC] Historical fallback: ${rows.length} editions with sales but no snapshot`)

          // Ask-ceiling for THIS step (2026-09-23). Step 4 caps every sales-derived
          // base FMV at the cheapest current ask; this step never did, so an average
          // of old sales published above a live buy-it-now. Measured the day it was
          // fixed: 20 All Day LOW rows carrying this step's signature
          // (sales_count_30d = 0, days_since_sale 7–59) sat above the ghost-filtered
          // floor, e.g. Garrett Wilson Dynamic $62.10 against a $3 ask.
          // editionCeilingAskById only covers the PAGE's edition ids, and these
          // candidates come from a different query, so fetch the All Day floor for
          // them here. The TS ask the RPC already returns (badge_editions.low_ask)
          // joins the same min(). A failed fetch leaves an edition uncapped — the
          // pre-existing behaviour — and never removes a row.
          const histCeilingById = new Map<string, number>()
          const addHistCeiling = (edId: string, ask: number) => {
            if (!(ask > 0)) return
            const prior = histCeilingById.get(edId)
            histCeilingById.set(edId, prior != null ? Math.min(prior, ask) : ask)
          }
          for (const row of rows) {
            const pageCeiling = editionCeilingAskById.get(row.edition_id)
            if (pageCeiling != null) addHistCeiling(row.edition_id, pageCeiling)
            if (row.low_ask != null) addHistCeiling(row.edition_id, Number(row.low_ask))
          }
          try {
            const { data: histFloorRows, error: histFloorErr } = await supabaseAdmin
              .from("allday_edition_floor_ask")
              .select("edition_id, floor_ask")
              .in("edition_id", rows.map((r) => r.edition_id))
              .gt("floor_ask", 0)
            if (histFloorErr) {
              console.warn("[FMV-RECALC] Historical fallback floor-ask ceiling error:", histFloorErr.message)
            } else {
              for (const fr of histFloorRows ?? []) {
                addHistCeiling(String((fr as any).edition_id), Number((fr as any).floor_ask))
              }
            }
          } catch (err) {
            console.warn("[FMV-RECALC] Historical fallback floor-ask ceiling fetch failed (non-fatal):", err instanceof Error ? err.message : err)
          }
          // Candy's confirmed ask joins the same min() (Step 2a-ter(b'), 2026-09-25).
          {
            const histCandy = await fetchCandyConfirmedFloors(supabaseAdmin, rows.map((r) => r.edition_id))
            for (const [edId, ask] of histCandy.floors) addHistCeiling(edId, ask)
            if (histCandy.error) {
              candyCeilingError = candyCeilingError ?? `historical_fallback ${histCandy.error}`
              console.warn("[FMV-RECALC] Historical fallback Candy ceiling error (non-fatal):", histCandy.error)
            }
          }

          const histInsert = rows.map((row) => {
            // ⚠ 2026-09-25: `avg_price` is the MEDIAN of the edition's LAST 30
            // paid sales (20260925135620), not the all-time mean it used to be —
            // the all-time mean leap-frogged drain_fmv_cold_tail's last-30 median
            // every 7 days (797 editions alternating, "24H CHANGE +232%" with no
            // sale in 3 years). Both cold-population writers now share one
            // estimator; `sales_count` is therefore ≤ 30. Since 20260926032039
            // (#140) both keep only the sales within 90 days of the edition's
            // newest sale, never fewer than its 3 most recent — a thin
            // edition's 2024 prints no longer price it in 2026.
            const avgPrice = Number(row.avg_price)
            const daysSinceSale = Math.round(
              (now.getTime() - new Date(row.latest_sold_at).getTime()) / (1000 * 60 * 60 * 24)
            )
            const freshAsk = row.low_ask == null ? 0 : Number(row.low_ask)

            // Source-side ask preference: an edition with no in-window (30d)
            // sales would otherwise be priced off a 30+-day-old WAP — labelled
            // LOW (then flipped STALE by applyStaleGuard) or STALE outright.
            // When a fresh TS marketplace ask exists (badge_editions.low_ask,
            // refreshed every 6h, already filtered to 0 < ask <= 10000 in the
            // query), price it ASK_ONLY at ask × 0.90 instead — the same proxy
            // the Step 5 backfill and drain_fmv_cold_tail use. The >= 30 gate
            // (≡ sales_count_30d = 0, the DB guard's stale-30d rescue domain)
            // makes the 2026-05-31 thin-sales-guard stopgap durable at the
            // source: the guard now skips ASK_ONLY rows, so there is no
            // STALE→ASK_ONLY re-clobber churn. It also covers the sub-$200
            // stale-WAP class the guard's fmv_usd > 200 filter could never
            // reach (e.g. LeBron Base S1 2:133 = $78 WAP vs $945 ask). No >200
            // gate here. Editions with a genuine in-window sale (< 30d) fall
            // through to sales pricing and are repriced by the main sweep.
            if (daysSinceSale >= 30 && freshAsk > 0) {
              const askFmv = Number((freshAsk * 0.90).toFixed(2))
              return applyAllFmvGuards({
                edition_id: row.edition_id,
                collection_id: row.collection_id,
                fmv_usd: askFmv,
                floor_price_usd: Number(freshAsk.toFixed(2)),
                asp_usd: askFmv,
                asp_without_outliers: askFmv,
                ask_proxy_fmv: askFmv,
                top_shot_ask: Number(freshAsk.toFixed(2)),
                liquidity_rating: liquidityRating(Number(row.sales_count)),
                confidence: "ASK_ONLY",
                sales_count_7d: 0,
                sales_count_30d: 0,
                days_since_sale: daysSinceSale,
                algo_version: ALGO_VERSION,
              })
            }

            // F5 recovery rows (previously frozen at NO_DATA) carry an honest
            // sales-derived label: SALES_ONLY when enough sales exist to trust the
            // average, else STALE — never LOW (LOW implies a healthy in-window
            // read these don't have). The pre-existing non-1.7.x population keeps
            // its original daysSinceSale>=60 ? STALE : LOW behavior unchanged.
            const wasNoData = row.prev_confidence === "NO_DATA"
            const histConfidence = wasNoData
              ? (Number(row.sales_count) >= MIN_SALES_30D_MEDIUM ? "SALES_ONLY" : "STALE")
              : (daysSinceSale >= 60 ? "STALE" : "LOW")

            // asp_* stay the raw sales average (that IS what sold); only the
            // published FMV is capped at buy-it-now, as in Step 4.
            const histFmv = capFmvAtCheapestAsk(avgPrice, histCeilingById.get(row.edition_id) ?? null)

            return applyAllFmvGuards({
              edition_id: row.edition_id,
              collection_id: row.collection_id,
              fmv_usd: Number(histFmv.toFixed(2)),
              floor_price_usd: Number(Number(row.min_price).toFixed(2)),
              asp_usd: Number(avgPrice.toFixed(2)),
              asp_without_outliers: Number(avgPrice.toFixed(2)),
              liquidity_rating: liquidityRating(Number(row.sales_count)),
              // Honesty gate: if the edition hasn't traded in 60+ days (and has
              // no fresh ask, handled above), label it STALE rather than LOW —
              // single-sale WAP from 2+ months ago is unreliable signal, not
              // healthy low-confidence pricing.
              confidence: histConfidence,
              // 2026-10-28: a window count is published only where the sale's AGE proves it. This step never
              // counts in-window sales, yet it wrote 0/0 for candidates whose last sale was 7–29 days old, so
              // the edition page read "Sales (30d) 0" above its own listed sale (2–9 editions a day; e.g. Top
              // Shot 274:9079::23, sold 10-13, published 10-28 as 0 in 30 days). 0 is a FACT once the newest
              // sale is older than the window; inside it the count is unknown here → null (rendered unknown,
              // and the stale guard leaves the label alone). The main sweep publishes the real count.
              sales_count_7d: daysSinceSale >= 7 ? 0 : null,
              sales_count_30d: daysSinceSale >= 30 ? 0 : null,
              days_since_sale: daysSinceSale,
              algo_version: ALGO_VERSION,
            })
          })

          // Never upsert fmv_snapshots (partitioned table).
          // Insert first, then purge today's OTHER rows for the editions written (the
          // R123 order Step 4 uses since 2026-10-23): a failed insert leaves an edition
          // on its previous row, never on none.
          const w = await writeTodaySnapshots(histInsert, todayStart.toISOString(), CHUNK_SIZE, runStartedAt.toISOString())
          historicalBackfillCount += w.written
          if (w.error) { historicalFallbackError = historicalFallbackError ?? w.error; console.warn("[FMV-RECALC] Historical fallback write error:", w.error) }

          console.log(`[FMV-RECALC] Historical fallback complete: ${historicalBackfillCount} editions covered`)
        }
      }
    } catch (err) {
      historicalFallbackError = err instanceof Error ? err.message : String(err)
      console.warn("[FMV-RECALC] Historical fallback error:", historicalFallbackError)
    }

    // ── Step 5c: edition_offers ASK fallback (zero-sales NO_DATA tail) ────────
    // The real no-market NO_DATA tail after the dupe cleanup is tiny (~580
    // canonical TS editions), and ~480 of them HAVE a live ask in
    // edition_offers.low_ask (the near-complete TS ask feed from the OffersV2
    // indexer) yet are stuck NO_DATA: they have zero sales (so Step 5b's
    // `JOIN sales` never admits them) and they already carry a NO_DATA snapshot
    // (so Step 5's `fs.edition_id IS NULL` never admits them either). Step 5/5b
    // only read badge_editions.low_ask, which does not cover this set. Add
    // edition_offers as an ASK source so these read as honest ASK_ONLY at the
    // standard ×0.90 haircut instead of NO_DATA. The handful with no ask at all
    // (and the 3 with an absurd >$10k ask) stay honest NO_DATA — never estimated.
    //
    // Scoped to zero-sales editions only: an edition with ANY sale heals to a
    // sales-based label via Step 5b (strictly better than ask-only), so we must
    // not steal it here. The same ≤$10k ceiling as the badge/Step-5b ask path
    // guards against the $5M garbage asks present in edition_offers. Collection-
    // agnostic; in practice only Top Shot has populated low_ask (All Day's
    // edition_offers carries the bid side, highest_offer, not low_ask).
    //
    // ── LATEST-SNAPSHOT LOOKUP (Steps 5c / 5d / 5e), 2026-08-31 ──────────────
    // These three steps each used `WITH latest AS (SELECT DISTINCT ON (edition_id)
    // ... FROM fmv_snapshots ORDER BY edition_id, computed_at DESC)`, which walks
    // the WHOLE snapshot history (1,368,098 rows) to materialise 27,170, purely to
    // answer "does this edition have a snapshot, and is it NO_DATA?" for a handful
    // of candidates. Replaced with a per-edition LATERAL + LIMIT 1.
    // Measured warm-vs-warm on Step 5c (EXPLAIN ANALYZE BUFFERS, 2026-08-31):
    //   DISTINCT ON CTE : 98,172 buffers / 452 ms
    //   LATERAL LIMIT 1 : 75,975 buffers / 159 ms
    // Equivalence proven, NOT argued: over all 27,170 editions carrying a snapshot
    // (4,508 of them in the NO_DATA class this predicate selects on), the two forms
    // are EXCEPT-identical in both directions. The Step 5c EXCEPT alone would have
    // been VACUOUS — both forms return zero rows here — so the comparison was run
    // against the full edition population instead.
    //
    // ⛔ DO NOT "simplify" this to a read of public.edition_fmv_current. That swap
    // was the queued suggestion and it is NOT SAFE, measured 2026-08-31: the two
    // sources agree on membership (27,170 = 27,170, zero drift both ways) but
    // disagree on `confidence` for 41 editions, and for 4 of those
    // edition_fmv_current reads NO_DATA while the true latest snapshot does not.
    // Those 4 would be admitted here and have a real snapshot OVERWRITTEN with an
    // ASK_ONLY x0.90 haircut. This is the third time edition_fmv_current has been
    // found non-substitutable (see the 2026-08-24 and 2026-08-26 inbox filings).
    // The LATERAL reads fmv_snapshots directly, so it cannot drift at all.
    //
    // ⚠ Also falsified: hoisting the predicate into a COALESCE(...) = 'NO_DATA'
    // correlated subquery, to let the sales anti-join filter first. The planner
    // keeps it as a per-row SubPlan and it costs MORE (120,508 buffers). Measured,
    // not assumed — do not re-try it.
    let askOffersBackfillCount = 0
    // Null when the step ran; the error string when its candidate query failed.
    // Without this a count of 0 cannot be told apart from a step that never ran.
    let askOffersError: string | null = null
    try {
      const { data: askOnlyRows, error: askOnlyErr } = await supabaseAdmin
        .rpc("query_sql", {
          query: `
            SELECT e.id AS edition_id, e.collection_id, eo.low_ask
            FROM editions e
            JOIN edition_offers eo
              ON eo.external_id = e.external_id
             AND eo.collection_id = e.collection_id
            LEFT JOIN LATERAL (
              SELECT fs.edition_id, fs.confidence
              FROM fmv_snapshots fs
              WHERE fs.edition_id = e.id
              ORDER BY fs.computed_at DESC
              LIMIT 1
            ) l ON true
            WHERE (l.edition_id IS NULL OR l.confidence = 'NO_DATA')
              AND eo.low_ask > 0
              AND eo.low_ask <= 10000
              AND (e.tier IS NULL OR e.tier <> 'ULTIMATE')
              AND e.collection_id <> '${PINNACLE_COLLECTION_ID}'
              AND NOT EXISTS (
                SELECT 1 FROM sales s
                WHERE s.edition_id = e.id AND s.price_usd > 0
              )
            LIMIT 1000
          `,
        })

      if (askOnlyErr) {
        askOffersError = askOnlyErr.message
        console.warn("[FMV-RECALC] edition_offers ASK fallback query error:", askOnlyErr.message)
      } else {
        const rows = (askOnlyRows as { edition_id: string; collection_id: string; low_ask: number | string }[] | null) ?? []
        if (rows.length > 0) {
          console.log(`[FMV-RECALC] edition_offers ASK fallback: ${rows.length} zero-sales NO_DATA editions with a live ask`)

          const askRows = rows.map((row) => {
            const ask = Number(row.low_ask)
            const askFmv = Number((ask * 0.90).toFixed(2))
            return applyAllFmvGuards({
              edition_id: row.edition_id,
              collection_id: row.collection_id,
              fmv_usd: askFmv,
              floor_price_usd: Number(ask.toFixed(2)),
              asp_usd: askFmv,
              asp_without_outliers: askFmv,
              ask_proxy_fmv: askFmv,
              top_shot_ask: Number(ask.toFixed(2)),
              liquidity_rating: 0,
              confidence: "ASK_ONLY",
              sales_count_7d: 0,
              sales_count_30d: 0,
              days_since_sale: null,
              algo_version: ALGO_VERSION,
            })
          })

          // Never upsert fmv_snapshots (partitioned table).
          // Insert first, then purge today's OTHER rows for the editions written (the
          // R123 order Step 4 uses since 2026-10-23): a failed insert leaves an edition
          // on its previous row, never on none.
          const w = await writeTodaySnapshots(askRows, todayStart.toISOString(), CHUNK_SIZE, runStartedAt.toISOString())
          askOffersBackfillCount += w.written
          if (w.error) { askOffersError = askOffersError ?? w.error; console.warn("[FMV-RECALC] ASK fallback write error:", w.error) }

          console.log(`[FMV-RECALC] edition_offers ASK fallback complete: ${askOffersBackfillCount} editions covered`)
        }
      }
    } catch (err) {
      askOffersError = err instanceof Error ? err.message : String(err)
      console.warn("[FMV-RECALC] edition_offers ASK fallback error:", askOffersError)
    }

    // ── Step 5e: Top Shot per-parallel ASK floor (STALE/NO_DATA :: editions) ──
    // The base-edition ASK feeds (badge_editions / edition_offers) are keyed on the
    // base setID:playID and carry NO per-parallel (::subID) rows, so a thinly traded
    // parallel whose sales went stale sits STALE/NO_DATA with no live floor — unlike
    // base editions, which Step 5/5b/5c float to ASK_ONLY. topshot_parallel_asks
    // (written by backfill-topshot-subedition-circulation from the same
    // searchMarketplaceEditions feed, keyed on the :: external_id) is the missing
    // per-parallel ask source. Mirror the TS ASK_ONLY pattern exactly: ASK_ONLY at
    // low_ask × 0.90 with the same <=$10k troll-ask ceiling. Scoped to :: editions
    // reading STALE / NO_DATA / no-snapshot — an edition with a fresh sales label
    // (HIGH/MEDIUM/LOW/SALES_ONLY) is strictly better and is never stolen.
    //
    // ⛔ 2026-10-21 (#206): ONLY A RECENTLY-SWEPT ASK IS A LIVE ASK. The table's only writer
    // (admin/backfill-topshot-subedition-circulation) was unscheduled 09-08 — its GraphQL host has
    // answered 530 since ~08-28 — so every row is frozen at its last sweep (newest 2026-08-27). With
    // no age gate this step kept re-flooring parallels that aged to STALE from those frozen asks.
    // Measured 10-21: 614 parallels' current ASK_ONLY equals a frozen row × 0.90, but 553 of them are
    // ALSO backed by a fresh badge_editions ask at the same price (cold-tail re-prices from that) —
    // the frozen-only cases were 17 with NO live ask ($19,773) and 44 whose live ask has moved
    // ($5,580 shown vs $3,594 at today's ask). Count the backing, not the match. The writer swept daily, so a
    // row older than PARALLEL_ASK_MAX_AGE_HOURS was not re-observed by the last two sweeps. Today
    // that admits ZERO rows (the honest answer while the feed is down); the step re-arms on its own
    // the day the feed is re-pointed and swept.
    let parallelAskBackfillCount = 0
    // Null when the step ran; the error string when its candidate query failed.
    // Without this a count of 0 cannot be told apart from a step that never ran.
    let parallelAskError: string | null = null
    try {
      const { data: parAskRows, error: parAskErr } = await supabaseAdmin
        .rpc("query_sql", {
          query: `
            SELECT e.id AS edition_id, e.collection_id, ta.low_ask
            FROM editions e
            JOIN topshot_parallel_asks ta ON ta.external_id = e.external_id
            LEFT JOIN LATERAL (
              SELECT fs.edition_id, fs.confidence
              FROM fmv_snapshots fs
              WHERE fs.edition_id = e.id
                AND fs.collection_id = '${TOPSHOT_COLLECTION_ID}'
              ORDER BY fs.computed_at DESC
              LIMIT 1
            ) l ON true
            WHERE e.collection_id = '${TOPSHOT_COLLECTION_ID}'
              AND e.external_id ~ '::'
              AND (l.edition_id IS NULL OR l.confidence IN ('STALE','NO_DATA'))
              AND ta.low_ask > 0
              AND ta.low_ask <= 10000
              AND ta.updated_at > now() - interval '${PARALLEL_ASK_MAX_AGE_HOURS} hours'
              AND (e.tier IS NULL OR e.tier <> 'ULTIMATE')
            LIMIT 2000
          `,
        })

      if (parAskErr) {
        parallelAskError = parAskErr.message
        console.warn("[FMV-RECALC] parallel ASK floor query error:", parAskErr.message)
      } else {
        const rows = (parAskRows as { edition_id: string; collection_id: string; low_ask: number | string }[] | null) ?? []
        if (rows.length > 0) {
          console.log(`[FMV-RECALC] parallel ASK floor: ${rows.length} STALE/NO_DATA :: editions with a live ask`)

          const parRows = rows.map((row) => {
            const ask = Number(row.low_ask)
            const askFmv = Number((ask * 0.90).toFixed(2))
            return applyAllFmvGuards({
              edition_id: row.edition_id,
              collection_id: row.collection_id,
              fmv_usd: askFmv,
              floor_price_usd: Number(ask.toFixed(2)),
              asp_usd: askFmv,
              asp_without_outliers: askFmv,
              ask_proxy_fmv: askFmv,
              top_shot_ask: Number(ask.toFixed(2)),
              liquidity_rating: 0,
              confidence: "ASK_ONLY",
              sales_count_7d: 0,
              sales_count_30d: 0,
              days_since_sale: null,
              algo_version: ALGO_VERSION,
            })
          })

          // Never upsert fmv_snapshots (partitioned table).
          // Insert first, then purge today's OTHER rows for the editions written (the
          // R123 order Step 4 uses since 2026-10-23): a failed insert leaves an edition
          // on its previous row, never on none.
          const w = await writeTodaySnapshots(parRows, todayStart.toISOString(), CHUNK_SIZE, runStartedAt.toISOString())
          parallelAskBackfillCount += w.written
          if (w.error) { parallelAskError = parallelAskError ?? w.error; console.warn("[FMV-RECALC] parallel ASK floor write error:", w.error) }

          console.log(`[FMV-RECALC] parallel ASK floor complete: ${parallelAskBackfillCount} :: editions floored`)
        }
      }
    } catch (err) {
      parallelAskError = err instanceof Error ? err.message : String(err)
      console.warn("[FMV-RECALC] parallel ASK floor error:", parallelAskError)
    }

    // ── Step 5d: All Day floor-ask ASK fallback (zero-sales NO_DATA tail) ─────
    // LiveToken does NOT cover All Day, so the TS ASK_ONLY structure (Step 5/5b/5c)
    // is replicated here using the All Day-native ask source instead. All Day's
    // ask is NOT in badge_editions.low_ask (null platform-wide) nor edition_offers
    // (which only carries the bid side, highest_offer); it lives in
    // allday_edition_floor_ask.floor_ask (the cheapest active on-chain listing,
    // keyed by edition_id). ~606 All Day editions sit NO_DATA with a live floor —
    // zero sales (so Step 5b's `JOIN sales` never admits them) + an existing
    // NO_DATA snapshot (so Step 5's no-snapshot guard skips them). Price them
    // ASK_ONLY at floor × 0.90, the same haircut + ≤$10k troll-ask ceiling the TS
    // path uses, so they read as honest floor-anchored value instead of "no FMV".
    // Zero-sales-only: any All Day edition with a sale heals to a sales label via
    // Step 5b (strictly better), so we never steal it here. ASK_ONLY is exempt
    // from both stale guards, so there is no re-clobber churn.
    let allDayAskBackfillCount = 0
    // Null when the step ran; the error string when its candidate query failed.
    // Without this a count of 0 cannot be told apart from a step that never ran.
    let allDayAskError: string | null = null
    try {
      const { data: adAskRows, error: adAskErr } = await supabaseAdmin
        .rpc("query_sql", {
          query: `
            SELECT e.id AS edition_id, e.collection_id, af.floor_ask
            FROM editions e
            JOIN allday_edition_floor_ask af ON af.edition_id = e.id
            LEFT JOIN LATERAL (
              SELECT fs.edition_id, fs.confidence
              FROM fmv_snapshots fs
              WHERE fs.edition_id = e.id
              ORDER BY fs.computed_at DESC
              LIMIT 1
            ) l ON true
            WHERE (l.edition_id IS NULL OR l.confidence = 'NO_DATA')
              AND af.floor_ask > 0
              AND af.floor_ask <= 10000
              AND (e.tier IS NULL OR e.tier <> 'ULTIMATE')
              AND e.collection_id = '${ALLDAY_COLLECTION_ID}'
              AND NOT EXISTS (
                SELECT 1 FROM sales s
                WHERE s.edition_id = e.id AND s.price_usd > 0
              )
            LIMIT 1000
          `,
        })

      if (adAskErr) {
        allDayAskError = adAskErr.message
        console.warn("[FMV-RECALC] All Day ASK fallback query error:", adAskErr.message)
      } else {
        const rows = (adAskRows as { edition_id: string; collection_id: string; floor_ask: number | string }[] | null) ?? []
        if (rows.length > 0) {
          console.log(`[FMV-RECALC] All Day ASK fallback: ${rows.length} zero-sales NO_DATA editions with a live floor`)

          const adRows = rows.map((row) => {
            const ask = Number(row.floor_ask)
            const askFmv = Number((ask * 0.90).toFixed(2))
            return applyAllFmvGuards({
              edition_id: row.edition_id,
              collection_id: row.collection_id,
              fmv_usd: askFmv,
              floor_price_usd: Number(ask.toFixed(2)),
              asp_usd: askFmv,
              asp_without_outliers: askFmv,
              ask_proxy_fmv: askFmv,
              top_shot_ask: Number(ask.toFixed(2)),
              liquidity_rating: 0,
              confidence: "ASK_ONLY",
              sales_count_7d: 0,
              sales_count_30d: 0,
              days_since_sale: null,
              algo_version: ALGO_VERSION,
            })
          })

          // Never upsert fmv_snapshots (partitioned table).
          // Insert first, then purge today's OTHER rows for the editions written (the
          // R123 order Step 4 uses since 2026-10-23): a failed insert leaves an edition
          // on its previous row, never on none.
          const w = await writeTodaySnapshots(adRows, todayStart.toISOString(), CHUNK_SIZE, runStartedAt.toISOString())
          allDayAskBackfillCount += w.written
          if (w.error) { allDayAskError = allDayAskError ?? w.error; console.warn("[FMV-RECALC] All Day ASK fallback write error:", w.error) }

          console.log(`[FMV-RECALC] All Day ASK fallback complete: ${allDayAskBackfillCount} editions covered`)
        }
      }
    } catch (err) {
      allDayAskError = err instanceof Error ? err.message : String(err)
      console.warn("[FMV-RECALC] All Day ASK fallback error:", allDayAskError)
    }

    // ── Step 6: Stale freshness touch (force_stale=true) ──────────────────────
    // Editions whose most recent fmv_current row has not been touched in >24h
    // and that didn't pick up new sales this run will otherwise show as stale
    // indefinitely. Re-inserting the current values with a fresh computed_at is
    // a safe liveness signal — BUT ONLY for editions that have no in-window
    // sales. The original premise "WAP over a fixed window is idempotent" is
    // only true when there is no trading: as soon as an edition has sales in the
    // last 30 days, its WAP is NOT idempotent (the window rolls, new sales land),
    // and re-stamping the prior snapshot forward as fake-fresh `1.7.0` pins the
    // edition to a stale value/confidence forever. That is the Cause-B "fossil"
    // bug (2026-06-04): actively-traded editions (e.g. Chaz Lanier 219:7409 with
    // 200+ sales/30d frozen at LOW $6.76 sales_count_30d=0; Neemias Queta 218:7778
    // frozen at MEDIUM $6.40 while real sales collapsed to ~$0.39) kept alive as
    // fresh by this touch, never re-priced by Step 1.
    //
    // Fix: the `recent_traded` anti-join excludes ANY edition with an in-window
    // sale from the stale-touch — those are owned by Step 1's sales recompute
    // (which pages by MAX(sold_at) DESC, so traded editions price first). Step 6
    // now only refreshes genuinely-cold editions (no recent sales), the exact
    // population for which the idempotency premise actually holds. This is
    // collection-agnostic, so it covers Top Shot AND All Day in one shared fix.
    let staleTouchCount = 0
    // Null when the step ran; the error string when its candidate query failed.
    // Without this a count of 0 cannot be told apart from a step that never ran.
    let staleTouchError: string | null = null
    // How many cold editions the candidate query handed the re-stamp (null = the
    // query did not run or failed). 2026-10-21: since 1.8.2 a re-stamp lands on LOW,
    // which leaves the HIGH/MEDIUM cohort, so the step drained its ~692 editions on
    // 10-18 and has had none since (measured: 0 Top Shot, 0 All Day). stale_touch = 0
    // alone could not tell that from a dead step; fmv_stale_touch_hours reads this.
    let staleTouchCandidates: number | null = null
    if (forceStale) {
      try {
        const { data: staleRows, error: staleErr } = await supabaseAdmin
          .rpc("query_sql", {
            query: `
              -- ── STEP 6 JOINS ITS SIBLINGS ON THE LATERAL, 2026-09-05 ──────────
              -- This was the LAST 'DISTINCT ON' snapshot walk in this route. Steps
              -- 5c/5d/5e were converted to a per-edition LATERAL on 2026-08-31 (see
              -- the note above); Step 6 was left behind, and it is the one that runs
              -- on essentially EVERY tick — 460 of 461 runs in the 73 h to
              -- 2026-09-05.
              --
              -- 🚨 MEASURED, warm-vs-warm, EXPLAIN (ANALYZE, BUFFERS):
              --   DISTINCT ON CTE : 1,390,030 buffers / 27,248 ms
              --   LATERAL LIMIT 1 :   138,786 buffers /  2,000 ms     (−90%, 13.6×)
              --
              -- ⛔ AND IT WAS BEING KILLED. 27.2 s sits against the 30 s
              -- statement_timeout, so this query failed with 'canceling statement
              -- due to statement timeout' on **27 of 460 runs (5.9%)** — under
              -- 'ok = true', because the step records its failure in
              -- 'extra.stale_touch_error' and the run still reports success.
              --
              -- ⚠ THE OLD SHAPE'S COST WAS ALL WASTE: the 'Unique' node walked
              -- 1,429,511 rows to emit 27,849, and the filter below then discarded
              -- 27,844 of those — 1.39 MILLION buffers to return, in the sampled
              -- run, ZERO rows.
              --
              -- ⚠ THE PREDICATE STILL APPLIES TO THE LATEST ROW, WHICH IS THE WHOLE
              -- POINT. It is tempting to filter 'computed_at < now() - 24h' or
              -- 'confidence IN (HIGH,MEDIUM)' INSIDE the LATERAL so the index does
              -- the work — that is WRONG and would silently change the meaning:
              -- it would pick the newest OLD snapshot for an edition that also has
              -- a fresh one, reporting a freshly-priced edition as stale and
              -- re-stamping it. The LATERAL takes the true latest; the filters stay
              -- outside.
              --
              -- ⭐ EQUIVALENCE PROVEN, NOT ARGUED, over the full population:
              -- both forms return 27,114 rows, EXCEPT-identical in BOTH directions.
              -- ⚠ The one shape that could legitimately diverge is a TIE on
              -- computed_at, where 'DISTINCT ON' and 'ORDER BY … LIMIT 1' are each
              -- free to pick either row — and 12,121 tied groups in this table DO
              -- carry different values (up to 22 variants at one instant). It does
              -- not bite here, and that was checked rather than assumed: **0 of
              -- 27,849 editions have a tie at their LATEST computed_at** (max rows
              -- at one instant = 1), so "the latest snapshot" is unambiguous.
              WITH cand AS (
                SELECT e.id AS edition_id
                FROM editions e
                WHERE (e.tier IS NULL OR e.tier <> 'ULTIMATE')
                  AND e.collection_id <> '${PINNACLE_COLLECTION_ID}'
                  -- 2026-10-17: Panini is priced by its own engine and bridged in
                  -- (sync_panini_bridge) with the ENGINE's computed_at, which is
                  -- earlier than the bridge time. A re-stamp landing in that gap
                  -- became the "latest" row and buried the newer engine price
                  -- (42 editions, e.g. engine $1.00 at 12:46 PM PT 10-16, re-stamp
                  -- $2.00 at 12:48 PM PT, carried forward daily since). The engine
                  -- rewrites every edition within ~4.6 days; nothing reads Panini
                  -- fmv_snapshots on a 24 h cutoff that matters (tier-pulse excludes
                  -- inactive collections). Excluded like Pinnacle.
                  AND e.collection_id <> '${PANINI_COLLECTION_ID}'
              ),
              latest AS (
                SELECT
                  c.edition_id,
                  l.collection_id,
                  l.fmv_usd,
                  l.floor_price_usd,
                  l.asp_usd,
                  l.asp_without_outliers,
                  l.liquidity_rating,
                  l.confidence::text AS confidence,
                  l.ask_proxy_fmv,
                  l.sales_count_7d,
                  l.sales_count_30d,
                  l.days_since_sale,
                  l.computed_at
                FROM cand c
                CROSS JOIN LATERAL (
                  SELECT
                    fs.collection_id,
                    fs.fmv_usd,
                    fs.floor_price_usd,
                    fs.asp_usd,
                    fs.asp_without_outliers,
                    fs.liquidity_rating,
                    fs.confidence,
                    fs.ask_proxy_fmv,
                    fs.sales_count_7d,
                    fs.sales_count_30d,
                    fs.days_since_sale,
                    fs.computed_at
                  FROM fmv_snapshots fs
                  WHERE fs.edition_id = c.edition_id
                  ORDER BY fs.computed_at DESC
                  LIMIT 1
                ) l
              ),
              recent_traded AS (
                SELECT edition_id
                FROM sales
                WHERE sold_at >= now() - interval '30 days'
                  AND price_usd > 0
                  AND edition_id IS NOT NULL
                GROUP BY edition_id
              )
              SELECT
                l.edition_id,
                l.collection_id,
                l.fmv_usd,
                l.floor_price_usd,
                l.asp_usd,
                l.asp_without_outliers,
                l.liquidity_rating,
                l.confidence,
                l.ask_proxy_fmv,
                l.sales_count_7d,
                l.sales_count_30d,
                l.days_since_sale,
                l.computed_at,
                -- 2026-09-25: the TRUE last sale, so the re-stamp can carry a
                -- live age instead of freezing the prior row's. ~7 buffers per
                -- edition through idx_sales_edition (1,000 rows: 161 ms measured),
                -- evaluated only for the rows the filter below emits.
                (SELECT max(s.sold_at) FROM sales s
                  WHERE s.edition_id = l.edition_id AND s.price_usd > 0) AS last_sold_at
              FROM latest l
              LEFT JOIN recent_traded rt ON rt.edition_id = l.edition_id
              WHERE l.computed_at < now() - interval '24 hours'
                -- Audit 2026-06-09: only re-stamp HIGH/MEDIUM editions. Touching
                -- LOW/ASK_ONLY rows made ask-derived poison immortal (a $550
                -- troll-ask ASK_ONLY and a $9,000 single-grail LOW were kept
                -- fake-fresh as 1.7.0 forever, and it hid true staleness from
                -- every freshness metric). LOW/ASK_ONLY/SALES_ONLY/STALE now age
                -- visibly until a real recompute (Step 1 / Step 5b) reprices them.
                AND l.confidence IN ('HIGH','MEDIUM')
                AND rt.edition_id IS NULL
              LIMIT 1000
            `,
          })

        if (staleErr) {
          staleTouchError = staleErr.message
          console.warn("[FMV-RECALC] Stale freshness query error:", staleErr.message)
        } else {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const rows: any[] = (staleRows as any[] | null) ?? []
          // Skip editions already written in this run to avoid duplicate today rows.
          const skipSet = new Set<string>(insertRows.map((r) => String(r.edition_id)))
          const touchSource = rows.filter((r) => !skipSet.has(String(r.edition_id)))
          staleTouchCandidates = touchSource.length
          // ⚠ 2026-09-26 — the Candy ask-CEILING (Step 2a-ter(b')) applied only to
          // editions PRICED this run. A cold Candy edition is never priced, so this
          // re-stamp carried its pre-ceiling FMV forward dated NOW, every night:
          // Paul Skenes Green re-stamped at $82.22 against a $30.38 confirmed ask,
          // Murakami Green due at $584.48 against $66.83 (10 of 123 Candy editions
          // over their ask the morning after the ceiling shipped). A re-stamp is a
          // NEW ROW, so it takes the same min(). The filter is only a query-count
          // bound — candy_listing_floor holds Candy editions alone.
          const candyTouchIds = touchSource
            .filter((r) => String(r.collection_id) === COLLECTION_UUID_BY_SLUG["candy-mlb"])
            .map((r) => String(r.edition_id))
          const touchCandy = candyTouchIds.length > 0
            ? await fetchCandyConfirmedFloors(supabaseAdmin, candyTouchIds)
            : { floors: new Map<string, number>(), error: null }
          if (touchCandy.error) {
            candyCeilingError = candyCeilingError ?? `stale_touch ${touchCandy.error}`
            console.warn("[FMV-RECALC] Stale touch Candy ceiling error (non-fatal):", touchCandy.error)
          }
          const touchRows = touchSource
            .map((r) => {
              const carried = Number(r.fmv_usd)
              const capped = capFmvAtCheapestAsk(carried, touchCandy.floors.get(String(r.edition_id)) ?? null)
              if (capped < carried) candyCeilingCaps++
              return { r, fmv: capped < carried ? capped : r.fmv_usd }
            })
            .map(({ r, fmv }) => applyAllFmvGuards({
              edition_id: r.edition_id,
              collection_id: r.collection_id,
              fmv_usd: fmv,
              floor_price_usd: r.floor_price_usd,
              asp_usd: r.asp_usd,
              asp_without_outliers: r.asp_without_outliers,
              liquidity_rating: r.liquidity_rating,
              // Volume-tier gate (Trevor 2026-08-07: "HIGH stays >=7 sales/30d").
              // Every row here matched `rt.edition_id IS NULL` — i.e. ZERO sales
              // in the recent 30d window — so a preserved HIGH is a fossil: the
              // edition was hot when last priced, went cold, and this liveness
              // re-stamp carried its HIGH forward unchanged, bypassing the gate
              // the main-loop write applies. Pass 0 (the true recent count for a
              // re-stamped edition) so HIGH demotes to MEDIUM; MEDIUM/others pass
              // through untouched. Display-neutral (the confidence enum never
              // renders; see lib/fmv-basis.ts) — this only stops a cold edition
              // from counting as HIGH in the confidence-share metric.
              // 1.8.2: the same re-stamp also carried a cold MEDIUM forward; with 0 recent
              // sales it now lands on LOW (gateMediumToRecentSale, lib/fmv-confidence.ts).
              // Unknown (null) for a collection whose sales `recent_traded` cannot see —
              // both gates then carry that engine's own grade forward unchanged.
              confidence: gateMediumToRecentSale(
                gateHighToRecentVolume(String(r.confidence), SALES_OUTSIDE_SALES_TABLE.has(String(r.collection_id)) ? null : 0),
                SALES_OUTSIDE_SALES_TABLE.has(String(r.collection_id)) ? null : 0,
              ),
              ask_proxy_fmv: r.ask_proxy_fmv,
              // ⚠ 2026-09-25 — a re-stamp is a NEW ROW dated NOW, so its facts
              // must be true NOW. Every row here has ZERO sales in the last 30
              // days (`rt.edition_id IS NULL`), yet carrying `r.sales_count_30d`
              // forward kept the ORIGINAL count alive ("7 sales / 30d") and
              // carrying `r.days_since_sale` forward FROZE the age — 426 latest
              // rows sat at exactly `days_since_sale = 30`, one short of the
              // fmv_snapshots_zero_stale_sales_count trigger's `> 30`, so the
              // self-contradiction the trigger exists to zero was never seen by
              // it. Count 0; age from the true last sale, else the prior age
              // advanced by the days since that row was written.
              sales_count_7d: 0,
              sales_count_30d: 0,
              days_since_sale: staleTouchDaysSinceSale(r, now),
              algo_version: ALGO_VERSION,
            }))

          if (touchRows.length > 0) {
            // Insert first, then purge today's OTHER rows for the editions written (the
            // R123 order Step 4 uses since 2026-10-23): a failed insert leaves an edition
            // on its previous row, never on none.
            const w = await writeTodaySnapshots(touchRows, todayStart.toISOString(), CHUNK_SIZE, runStartedAt.toISOString())
            staleTouchCount += w.written
            if (w.error) { staleTouchError = staleTouchError ?? w.error; console.warn("[FMV-RECALC] Stale touch write error:", w.error) }
            console.log(`[FMV-RECALC] Stale touch complete: ${staleTouchCount} editions refreshed`)
          }
        }
      } catch (err) {
        staleTouchError = err instanceof Error ? err.message : String(err)
        console.warn("[FMV-RECALC] Stale touch error:", staleTouchError)
      }
    }

    // ── Step 6b: Candy ask-CEILING sweep (2026-09-26) ─────────────────────────
    // The ceiling (Step 2a-ter(b')) reaches an edition only when this run PRICES
    // it (Step 1) or RE-STAMPS it (Step 6, HIGH/MEDIUM only, once per 24 h). A
    // Candy edition that does neither kept a pre-ceiling FMV above a live,
    // confirmed ask indefinitely — Murakami Blue: $175.45 LOW, off sales all
    // older than 30 days, against a $66.83 ask, listed on the Deals board as
    // "62% off". That is the fabricated deal the rule exists to refuse (Trevor
    // 2026-08-07: a base FMV must not exceed the cheapest current ask).
    //
    // So: every tick, cap any Candy edition whose LATEST row sits above its
    // confirmed ask. It writes ONLY where the cap binds — after a cap the row is
    // at or under the ask, so a stale edition is not kept fake-fresh (the
    // 2026-06-09 concern); it is re-written only if the ask falls again.
    // Facts on the new row are re-derived NOW (the 09-25 fossil lesson): true
    // last sale, true 30-day count, HIGH gated on that count. Insert FIRST, then
    // delete only today's OLDER rows, so no moment exists with no row.
    let candyCeilingSweepCaps = 0
    try {
      const candyCollectionId = COLLECTION_UUID_BY_SLUG["candy-mlb"]
      // 2026-11-22: PAGED. It read ONE page (.range(0, 999)) and flagged "full page — sweep is
      // partial" on 243 of 243 runs in 3 days: 3,067 priced Candy editions, so the 2,067 past the
      // first 1,000 edition_ids were never swept. Measured 11-22 ~4 PM PT: 0 of the swept 1,000 sat
      // above a confirmed ask, 33 of the unswept 2,067 did (6 above 1.5×). Each page is ~16 ms.
      const latestPaged = await fetchAllPaged<{ edition_id: unknown; fmv_usd: unknown }>(
        (from, to) =>
          supabaseAdmin
            .from("candy_fmv_current")
            .select("edition_id, fmv_usd")
            .order("edition_id", { ascending: true })
            .range(from, to),
        { pageSize: 1000, maxPages: CANDY_CEILING_SWEEP_MAX_PAGES },
      )
      if (latestPaged.error) throw new Error(`candy_fmv_current: ${latestPaged.error}`)
      const latestRows = latestPaged.rows
      // Still partial past the page cap: say so rather than sweep part silently.
      if (latestPaged.truncated) {
        candyCeilingError = candyCeilingError ??
          `sweep candy_fmv_current hit ${CANDY_CEILING_SWEEP_MAX_PAGES} pages (${latestRows.length.toLocaleString("en-US")} rows) — sweep is partial`
      }
      const sweepAsks = await fetchCandyConfirmedFloors(supabaseAdmin, latestRows.map((r) => String(r.edition_id)))
      if (sweepAsks.error) candyCeilingError = candyCeilingError ?? `sweep ${sweepAsks.error}`
      const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      const overIds = latestRows
        .filter((r) => {
          const ask = sweepAsks.floors.get(String(r.edition_id))
          const fmv = Number(r.fmv_usd)
          return ask != null && Number.isFinite(fmv) && fmv > ask
        })
        .map((r) => String(r.edition_id))
        .filter((id) => UUID_RE.test(id))

      if (overIds.length > 0) {
        const { data: prevRows, error: prevErr } = await supabaseAdmin.rpc("query_sql", {
          query: `
            -- candy_ceiling_sweep: latest snapshot + the TRUE sale facts, per edition
            SELECT l.*,
              (SELECT max(s.sold_at) FROM sales s
                WHERE s.edition_id = e.id AND s.price_usd > 0) AS last_sold_at,
              (SELECT count(*) FROM sales s
                WHERE s.edition_id = e.id AND s.price_usd > 0
                  AND s.sold_at >= now() - interval '30 days')::int AS sales_30d
            FROM unnest(ARRAY[${overIds.map((id) => `'${id}'`).join(",")}]::uuid[]) AS e(id)
            CROSS JOIN LATERAL (
              SELECT fs.edition_id, fs.collection_id, fs.fmv_usd, fs.floor_price_usd, fs.asp_usd,
                     fs.asp_without_outliers, fs.liquidity_rating, fs.confidence::text AS confidence,
                     fs.ask_proxy_fmv, fs.days_since_sale, fs.computed_at
              FROM fmv_snapshots fs
              WHERE fs.collection_id = '${candyCollectionId}' AND fs.edition_id = e.id
              ORDER BY fs.computed_at DESC
              LIMIT 1
            ) l
          `,
        })
        if (prevErr) throw new Error(`sweep read: ${prevErr.message}`)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const r of (prevRows as any[] | null) ?? []) {
          const edId = String(r.edition_id)
          const ask = sweepAsks.floors.get(edId)
          const carried = Number(r.fmv_usd)
          const capped = capFmvAtCheapestAsk(carried, ask ?? null)
          if (!(capped < carried)) continue
          const sales30 = Number(r.sales_30d) || 0
          const sweepAt = new Date()
          const row = applyAllFmvGuards({
            edition_id: r.edition_id,
            collection_id: r.collection_id,
            fmv_usd: capped,
            floor_price_usd: r.floor_price_usd,
            asp_usd: r.asp_usd,
            asp_without_outliers: r.asp_without_outliers,
            liquidity_rating: r.liquidity_rating,
            confidence: gateMediumToRecentSale(gateHighToRecentVolume(String(r.confidence), sales30), sales30),
            ask_proxy_fmv: r.ask_proxy_fmv,
            sales_count_7d: sales30,
            sales_count_30d: sales30,
            days_since_sale: staleTouchDaysSinceSale(r, sweepAt),
            algo_version: ALGO_VERSION,
            computed_at: sweepAt.toISOString(),
          })
          const { error: insErr } = await supabaseAdmin.from("fmv_snapshots").insert(row)
          if (insErr) {
            candyCeilingError = candyCeilingError ?? `sweep insert ${edId}: ${insErr.message}`
            continue
          }
          candyCeilingSweepCaps++
          const { error: delErr } = await supabaseAdmin
            .from("fmv_snapshots")
            .delete()
            .eq("collection_id", candyCollectionId)
            .eq("edition_id", edId)
            .gte("computed_at", todayStart.toISOString())
            .lt("computed_at", sweepAt.toISOString())
          if (delErr) candyCeilingError = candyCeilingError ?? `sweep delete ${edId}: ${delErr.message}`
        }
      }
      if (candyCeilingSweepCaps > 0) console.log(`[FMV-RECALC] Candy ceiling sweep capped ${candyCeilingSweepCaps} editions`)
    } catch (err) {
      candyCeilingError = candyCeilingError ?? `sweep ${err instanceof Error ? err.message : String(err)}`
      console.warn("[FMV-RECALC] Candy ceiling sweep error (non-fatal):", err instanceof Error ? err.message : err)
    }

    // ── Step 8: Thin-sale haircut on freshly-recalc'd collections ────────────
    // fmv_apply_thin_sale_haircut filters internally to LOW + ASK_ONLY, so
    // HIGH/MEDIUM rows we just wrote are untouched. Calling it inline here
    // means newly-computed ASK-only FMVs get haircut on the same run instead
    // of drifting back to floor between recalcs. Scope to the collection set
    // we actually saw sales for; if the batch was empty (early-return path
    // wouldn't reach here), fall back to NULL = all collections.
    // 2026-08-30: SCOPED TO THE EDITIONS THIS RUN WROTE. The per-collection call
    // did a DISTINCT ON over EVERY snapshot of the collection (twice) to touch the
    // ~130 rows just written — 38 s / 2.6M buffers per collection, every ~10 min,
    // the #1 DB consumer in a quiet-hour window (ledger 2026-08-29, saturation).
    // fmv_apply_thin_sale_haircut_for_editions applies the identical rules to an
    // explicit id list (a few k buffers). The daily full-scope job
    // (/api/admin/apply-fmv-haircut, 15:35 PT) keeps the catch-all semantics, so
    // an empty page now does nothing here instead of a NULL = all-collections pass.
    let haircutRowsTotal = 0
    let haircutCollectionsRun = 0
    // `_error` siblings for Steps 8–10 (2026-11-07 review): their failures went
    // to console only, so a 100%-failing clamp read as "nothing to clamp".
    let haircutError: string | null = null
    let thinSalesGuardError: string | null = null
    let clampError: string | null = null
    try {
      const haircutEditionIds = [...editionSalesMap.keys()]
      if (haircutEditionIds.length > 0) {
        const { data: hc, error: hcErr } = await supabaseAdmin.rpc(
          "fmv_apply_thin_sale_haircut_for_editions",
          { p_edition_ids: haircutEditionIds, p_dry_run: false }
        )
        if (hcErr) {
          haircutError = hcErr.message
          console.warn(
            `[FMV-RECALC] Haircut RPC error (editions=${haircutEditionIds.length}): ${hcErr.message}`
          )
        } else {
          const row = Array.isArray(hc) && hc.length > 0 ? hc[0] : null
          const haircut = Number(row?.rows_haircut ?? 0)
          haircutRowsTotal += haircut
          haircutCollectionsRun += 1
          console.log(
            `[FMV-RECALC] Haircut applied editions=${haircutEditionIds.length} examined=${row?.rows_examined ?? 0} haircut=${haircut} dollars_removed=${row?.dollars_removed ?? 0}`
          )
        }
      }
    } catch (err) {
      haircutError = haircutError ?? (err instanceof Error ? err.message : String(err))
      console.warn(
        "[FMV-RECALC] Haircut pass error:",
        err instanceof Error ? err.message : err
      )
    }

    // ── Step 9: Thin-sales guard post-pass ───────────────────────────────────
    // apply_fmv_thin_sales_guard is the SECDEF cleanup that detects mis-
    // calibrated FMVs (thin-sales-with-high-fmv, stale-30d-no-ask, etc.)
    // and writes capped replacement rows into fmv_snapshots. Calling it
    // immediately after the recalc keeps the cap audit trail aligned with
    // each run's writes. Failures are non-fatal — the run is still useful
    // even if the guard times out or errors.
    let thinSalesCaps: {
      thin_sales_count?: number
      stale_count?: number
      common_outlier_count?: number
      total_caps_applied?: number
    } | null = null
    try {
      const { data: guardResult, error: guardErr } = await supabaseAdmin.rpc(
        "apply_fmv_thin_sales_guard",
        { p_mode: "live" }
      )
      if (guardErr) {
        thinSalesGuardError = guardErr.message
        console.warn(
          "[FMV-RECALC] thin-sales guard error (non-fatal):",
          guardErr.message
        )
      } else {
        const row =
          Array.isArray(guardResult) && guardResult.length > 0
            ? (guardResult[0] as Record<string, unknown>)
            : (guardResult as Record<string, unknown> | null)
        if (row) {
          thinSalesCaps = {
            thin_sales_count: Number(row.thin_sales_count ?? 0),
            stale_count: Number(row.stale_count ?? 0),
            common_outlier_count: Number(row.common_outlier_count ?? 0),
            total_caps_applied: Number(row.total_caps_applied ?? 0),
          }
          console.log(
            `[FMV-RECALC] thin-sales guard applied — thin=${thinSalesCaps.thin_sales_count} stale=${thinSalesCaps.stale_count} commonOutlier=${thinSalesCaps.common_outlier_count} totalCaps=${thinSalesCaps.total_caps_applied}`
          )
        }
      }
    } catch (err) {
      thinSalesGuardError = thinSalesGuardError ?? (err instanceof Error ? err.message : String(err))
      console.warn(
        "[FMV-RECALC] thin-sales guard threw (non-fatal):",
        err instanceof Error ? err.message : err
      )
    }

    // ── Step 10: Disconnected-ASK / bimodal p90 clamp ────────────────────────
    // fmv_clamp_disconnected_ask clamps LOW/ASK_ONLY FMVs that are disconnected
    // from actual trading — fmv > 3x median AND > 1.5x p90 of the edition's
    // >$0.10 90d sales — down to GREATEST(p90x1.5, median). This is the bimodal
    // fake-deal class (e.g. Derrick White 218:8204 fmv $23.80 vs a $0.29 median /
    // $0.95 p90, 92 sales) that the max-sale display guard cannot catch, because
    // these FMVs sit BELOW the edition's own max sale (the max IS the stale
    // outlier that inflated the WAP). Run INLINE here — after EVERY snapshot
    // write this run, including the Step 8 haircut — so a freshly repriced
    // edition is born clamped instead of headlining a fake -98% deal on the
    // Market/Sniper boards for ~23h until the daily rpc-fmv-clamp-disconnected
    // -ask cron catches up (the cron fires at 08:55Z, BEFORE the big recalc
    // sweep, so it was always a day behind). LOW/ASK_ONLY only — HIGH/MEDIUM
    // confident pricing and genuine wide editions (p90x1.5 headroom) are never
    // touched. Non-fatal — a clamp error never fails the recalc run.
    //
    // SCOPED PER COLLECTION, exactly like the Step 8 haircut above. Until
    // 2026-08-04 this was gated on `sawTopShot` AND called a function that
    // hardcoded the Top Shot UUID in both its CTEs, so All Day was never clamped
    // at all — two COMMON base moments (circ 10,000) were publishing $24.75 and
    // $14.30 against $0.37 / $0.25 real order books. Fixing only the SQL would
    // not have been enough: the `sawTopShot` gate would still have skipped any
    // page that wrote no Top Shot editions.
    //
    // Scoping rather than one NULL = all-collections call is deliberate. Measured
    // live 2026-08-03: one collection is 4.0s / 823k buffers, full scope is 15.7s
    // / 1,240k buffers — and this route already averages 181s against a 300s wall
    // with ~23.6% of invocations killed there, so a blanket +11.7s inline would
    // buy All Day's correctness by pushing more runs over the wall. The daily
    // pg_cron backstop is the one that runs full scope. When the page wrote
    // nothing we skip entirely rather than falling back to NULL: there is no
    // freshly-written row to be born clamped, so a full-scope scan would be pure
    // cost. Pinnacle short-circuits to zero inside the function (its FMV is
    // render-keyed in pinnacle_fmv_history, not fmv_snapshots).
    //
    // 2026-08-30: SCOPED TO THE EDITIONS THIS RUN WROTE (same reason as Step 8).
    // The per-collection call ran a 90-day sales aggregate over every edition of
    // the collection plus a DISTINCT ON over all its snapshots — 56 s / 1.3M
    // buffers per collection every ~10 min, and it timed out outright on All Day
    // under load. fmv_clamp_disconnected_ask_for_editions applies the identical
    // rules to the explicit id list and skips Pinnacle editions inside; the daily
    // pg_cron backstop (jobid 69) still runs the full scope.
    let clampRows = 0
    try {
      const clampEditionIds: string[] = []
      for (const [editionId, { collectionId }] of editionSalesMap.entries()) {
        if (collectionId && collectionId !== PINNACLE_COLLECTION_ID) {
          clampEditionIds.push(editionId)
        }
      }
      if (clampEditionIds.length > 0) {
        const { data: clampRes, error: clampErr } = await supabaseAdmin.rpc(
          "fmv_clamp_disconnected_ask_for_editions",
          { p_edition_ids: clampEditionIds, p_dry_run: false },
        )
        if (clampErr) {
          clampError = clampErr.message
          console.warn(
            `[FMV-RECALC] disconnected-ask clamp error (editions=${clampEditionIds.length}, non-fatal): ${clampErr.message}`,
          )
        } else {
          const row = Array.isArray(clampRes) && clampRes.length > 0 ? clampRes[0] : null
          const clamped = Number(row?.rows_clamped ?? 0)
          clampRows += clamped
          if (clamped > 0) {
            console.log(
              `[FMV-RECALC] disconnected-ask clamp: editions=${clampEditionIds.length} rows_clamped=${clamped} dollars_removed=${row?.dollars_removed ?? 0}`,
            )
          }
        }
      }
    } catch (err) {
      clampError = clampError ?? (err instanceof Error ? err.message : String(err))
      console.warn(
        "[FMV-RECALC] disconnected-ask clamp threw (non-fatal):",
        err instanceof Error ? err.message : err,
      )
    }

    // hasMore is keyed on the distinct-edition page size — never the sales
    // count — since pagination unit is distinct editions.
    // `>=` not `===`: an exact-equality check silently reads false whenever the
    // page is truncated below the requested limit, which is precisely how the
    // 2026-08-03 stall hid (PostgREST returned 1000 against a limit of 2500).
    // With limit < the row cap this is equivalent, but it can no longer fail
    // silently in that direction.
    const hasMore = pageEditionIds.length >= limit
    const duration = Date.now() - startTime

    console.log(
      `[FMV-RECALC] Done — editions=${editionIds.length} snapshots=${snapshotsUpdated} washTradeFiltered=${washTradeEditionCount} backfill=${backfillCount} historicalFallback=${historicalBackfillCount}${historicalFallbackError ? ` historicalFallbackFAILED="${historicalFallbackError}"` : ""} askOffersFallback=${askOffersBackfillCount} allDayAskFallback=${allDayAskBackfillCount} staleTouch=${staleTouchCount} haircut=${haircutRowsTotal} thinSalesCaps=${thinSalesCaps?.total_caps_applied ?? 0} disconnectedAskClamp=${clampRows} hasMore=${hasMore} duration=${duration}ms`
    )

    // Surface the run + cap counts in pipeline_runs.extra so /admin
    // pipeline-health and the future fmv-health dashboard can read them
    // without parsing logs. Best-effort — never throw back into the run.
    try {
      await supabaseAdmin.rpc("log_pipeline_run", {
        p_pipeline: "fmv-recalc",
        p_started_at: new Date(startTime).toISOString(),
        p_rows_found: editionIds.length,
        p_rows_written: snapshotsUpdated,
        p_rows_skipped: step4RowsFailed,
        // A failed Step 4 insert or Step 3 replace-delete holds the cursor on this
        // page; the next tick re-prices it (and re-cleans any duplicate today rows).
        // A failed edition-meta read (2026-11-07) also holds the cursor: those
        // editions were left out unpriced, so the page re-runs next tick.
        p_ok: step4RowsFailed === 0 && !step3ReplaceDeleteError && metaFailedIds.size === 0,
        p_error: step4RowsFailed > 0
          ? `step4_insert_failed: ${step4InsertError ?? "unknown"}`
          : step3ReplaceDeleteError ? `step3_replace_delete_failed: ${step3ReplaceDeleteError}`
          : metaFailedIds.size > 0 ? `edition_meta_read_failed: ${metaFailedIds.size} editions left out (${editionMetaError ?? "unknown"})` : null,
        p_collection_slug: null,
        p_cursor_before: String(offset),
        p_cursor_after: step4RowsFailed > 0 || step3ReplaceDeleteError || metaFailedIds.size > 0 ? String(offset) : (hasMore ? String(offset + limit) : null),
        p_extra: {
          algo_version: ALGO_VERSION,
          duration_ms: duration,
          step4_insert_rows_failed: step4RowsFailed,
          step4_insert_error: step4InsertError,
          step3_replace_delete_error: step3ReplaceDeleteError,
          // 2026-08-03: extra recorded haircut/wash-trade/clamp counts but NOT
          // the pagination state, so a sweep that never advanced looked healthy
          // for 20 hours. These three are the ones that would have shown it.
          page_size: pageEditionIds.length,
          // 2026-11-12: editions priced from the hot lane on top of the page (count + its own error).
          hot_lane_editions: hotEditionIds.length,
          hot_lane_error: hotLaneError,
          // 2027-01-01: sales whose price at the sale was kept this run (null = the capture failed).
          price_at_sale_rows: priceAtSaleRows,
          price_at_sale_error: priceAtSaleError,
          edition_limit: limit,
          has_more: hasMore,
          wash_trade_filtered: washTradeEditionCount,
          burst_one_vote_editions: burstOneVoteEditionCount,
          // ⚠ EVERY per-step count below is paired with an `*_error` key, and the
          // pairing is the point. A count of 0 on its own is ambiguous — nothing
          // to do, or the step never ran — and that ambiguity hid a 100%-failing
          // historical fallback for at least 350 consecutive runs (2026-08-31):
          // `ok` was true, `rows_written` was healthy from the other steps, and
          // the only trace was a console.warn nobody reads. Same class as the
          // 2026-08-03 pagination-state gap noted above. Null = the step ran.
          // ⛔ Do NOT add a new step count here without its `_error` sibling.
          // null = skipped this tick because it succeeded within the hour.
          backfill: uncoveredRanRecently ? null : backfillCount,
          backfill_error: backfillError,
          // The census the backfill read now also returns (one anti-join, not two —
          // migration 20260905033723). It shares backfill_error deliberately: same
          // read, same failure. null means that read failed or the step was skipped
          // this tick (then backfill is null too); 0 means every edition
          // is priced. It was a console.log-only number until 2026-09-04.
          uncovered_census: uncoveredCensus,
          historical_fallback: historicalRanRecently ? null : historicalBackfillCount,
          historical_fallback_error: historicalFallbackError,
          ask_offers_fallback: askOffersBackfillCount,
          ask_offers_fallback_error: askOffersError,
          // parallel_ask_floor had NO count key at all until 2026-08-31 — the step
          // floors :: editions in production (3 on the 04:48Z run) and reported
          // nothing at all to pipeline_runs.
          parallel_ask_floor: parallelAskBackfillCount,
          parallel_ask_floor_error: parallelAskError,
          allday_ask_fallback: allDayAskBackfillCount,
          allday_ask_fallback_error: allDayAskError,
          stale_touch: staleTouchCount,
          stale_touch_candidates: staleTouchCandidates,
          stale_touch_error: staleTouchError,
          haircut_rows: haircutRowsTotal,
          haircut_error: haircutError,
          thin_sales_guard_error: thinSalesGuardError,
          disconnected_ask_clamp_error: clampError,
          edition_meta_skipped: metaFailedIds.size,
          edition_meta_error: editionMetaError,
          // 2026-12-19: thin editions left on their previous snapshot because the 90d widening
          // read failed. 0 + null = the read worked or there were no thin editions.
          ext_widen_skipped: extWidenSkipped,
          ext_widen_error: extWidenError,
          haircut_collections_run: haircutCollectionsRun,
          thin_sales_caps: thinSalesCaps,
          disconnected_ask_clamp_rows: clampRows,
          // Step 2a-ter(b'): Candy editions whose Step-4 FMV the confirmed ask
          // LOWERED this run, paired with its read error (null = the read ran).
          candy_ask_ceiling_caps: candyCeilingCaps,
          candy_corroboration_asks: candyCorroborationAsks,
          candy_ask_ceiling_sweep_caps: candyCeilingSweepCaps,
          candy_ask_ceiling_error: candyCeilingError,
        },
      })
    } catch (err) {
      console.warn(
        "[FMV-RECALC] log_pipeline_run failed (non-fatal):",
        err instanceof Error ? err.message : err
      )
    }

    console.log(
      `[FMV-RECALC] Summary — editionsProcessed=${editionIds.length} snapshotsUpdated=${snapshotsUpdated} washTradeFiltered=${washTradeEditionCount} backfill=${backfillCount} historicalFallback=${historicalBackfillCount} haircutRows=${haircutRowsTotal} haircutCollectionsRun=${haircutCollectionsRun} hasMore=${hasMore} nextOffset=${hasMore ? offset + limit : "null"} durationMs=${duration}`
    )
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : String(e)
      console.error("[FMV-RECALC] Fatal error:", errMsg)
      // Surface the failure in pipeline_runs so /admin/pipeline-health and
      // sentinel alerts can detect a silent stall. Before this, a throw in
      // after() left console.error as the only signal and the pipeline went
      // dark for 16h on 2026-05-24 with zero pipeline_runs evidence.
      try {
        await supabaseAdmin.rpc("log_pipeline_run", {
          p_pipeline: "fmv-recalc",
          p_started_at: new Date(startTime).toISOString(),
          // ⚠ NULL, not 0 (corrected 2026-08-29). This path is a THROW at an
          // unknown point in the run, so the counters are not zero — they are
          // UNKNOWN, and work may already have been written before it. A hard 0
          // here is the `?? 0` fabrication in telemetry: a number nobody took,
          // reading as a measured zero. Every other 0 in this file is on a path
          // that genuinely counted none, which is why only this one moved.
          // `log_pipeline_run` stopped COALESCEing an explicit NULL to 0 in
          // migration 20260829040000, so the NULL now survives the round trip.
          p_rows_found: null,
          p_rows_written: null,
          p_rows_skipped: null,
          p_ok: false,
          p_error: errMsg.slice(0, 500),
          p_collection_slug: null,
          p_cursor_before: String(offset),
          p_cursor_after: String(offset),
          p_extra: { algo_version: ALGO_VERSION, stage: "fatal_after_throw" },
        })
      } catch {
        // best-effort — main error already in console
      }
    }
    // No heartbeat finalize: kills are detected by the NOT-EXISTS correlation
    // documented at the marker insert above (a finally is unreliable here, and a
    // normal run's terminal fmv-recalc row at the same started_at already proves
    // completion). The 'started' marker is left as-is.
  })

  return NextResponse.json({
    ok: true,
    message: "FMV recalc triggered",
    triggeredAt: new Date().toISOString(),
    haircut: "scheduled (LOW + ASK_ONLY only; row count in [FMV-RECALC] Summary log)",
  })
}

// Allow GET for browser testing
export async function GET(req: NextRequest) {
  return POST(req)
}