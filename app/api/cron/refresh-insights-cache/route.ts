// app/api/cron/refresh-insights-cache/route.ts
//
// PUBLIC-BOARD-CACHING (nc1, 2026-08-09) — the single WRITER of public_board_snapshots.
//
// Runs each hot public /insights board's heavy default query in the background and
// upserts the JSON payload into the snapshot cache, so the ISR pages + API routes can
// serve it from a tiny PK-keyed row instead of re-running the multi-GB view query on
// every render. Moving the heavy query here means it never runs on a user-facing
// render during disk-IO saturation (the documented failure where a revalidation
// times out and caches an empty board).
//
// Auth: Bearer INGEST_SECRET_TOKEN (same as the other cron routes). Each board is
// warmed independently and best-effort — one board failing never blocks the others,
// and a failed warm just leaves the last-good snapshot in place (readBoardOrLive
// serves it stale). Logs one pipeline_runs row for monitoring.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import {
  WARM_BOARDS,
  warmBoard,
  readBoardSnapshotAges,
  stalestBoards,
  BOARD_SNAPSHOT_STALE_CEILING_MS,
  type BoardCacheKey,
} from "@/lib/insights/board-cache"
import {
  fetchDealsDefault,
  fetchRookiesDefault,
  fetchFirstMintDefault,
} from "@/lib/insights/boards"
import { fetchCandyMlbDefault } from "@/lib/insights/candy-board"
import { fetchPaniniSqueezeDefault } from "@/lib/insights/panini-board"
import { fetchPaniniMoreBoards } from "@/lib/insights/panini-more-boards"
import { fetchPackDropsDefault } from "@/lib/insights/pack-drops-default"
import { fetchAllDaySqueezeDefault, fetchSqueezeDefault } from "@/lib/insights/squeeze-board"
import { fetchPackSniperDefault } from "@/lib/insights/pack-sniper-default"
import { fetchAutographsDefault } from "@/lib/insights/autographs-default"
import { fetchDropsDefault } from "@/lib/insights/drops-default"
import { fetchMarketCapDefault } from "@/lib/insights/market-cap-default"
import { fetchParallelPremiumsDefault } from "@/lib/insights/parallel-premiums-default"
import { fetchAllDaySerialPremiumsDefault } from "@/lib/insights/allday-serial-premiums-default"
import { fetchPinnaclePackRealityDefault } from "@/lib/insights/pinnacle-pack-reality-default"
import { fetchTradeInDefault } from "@/lib/insights/trade-in-default"
import { fetchMflPlayerPricesDefault } from "@/lib/insights/mfl-player-prices-default"
import { fetchMflPlayerCompsDefault } from "@/lib/flow-items/player-comps-default"
import { fetchAllDayVersionPremiumsDefault } from "@/lib/insights/allday-version-premiums-default"
import { fetchAllDaySetSqueezeDefault } from "@/lib/insights/allday-set-squeeze-default"
import { fetchRookieEditionBoardDefault } from "@/lib/insights/rookie-edition-board-default"
import { fetchSerialPremiumsDefault } from "@/lib/insights/serial-premiums-default"
import { fetchUnderpricedSerialsDefault } from "@/lib/insights/underpriced-serials-default"
import { fetchAllDayScarcityDefault } from "@/lib/insights/allday-scarcity-default"
import { fetchSetSqueezeDefault } from "@/lib/insights/set-squeeze-default"
import { bearerMatches } from "@/lib/auth/bearer-secret"
import { runInLanes } from "@/lib/cron/run-in-lanes"
import { warmCollectionStatsSeeds, type SeedWarmResult } from "@/lib/collection-stats/seed-warm"

export const dynamic = "force-dynamic"
export const maxDuration = 180

const PIPELINE_NAME = "refresh-insights-cache"

// How long this job waits for the Drops board's "opens as of the summary's stamp" read
// (lib/pack-dist/observed-as-of.ts, "HOW LONG TO WAIT"). A page waits 8 s; this job is the only caller
// nobody is waiting on. 2026-12-26: that read ran past 8 s here 13 times in 23 hours, each time leaving a
// drop still being opened without its supply line in the stored board. On the runs where it failed the
// read began 4 to 7 s in (its failure line came 12.3 to 14.9 s after the request began), so one that uses
// all of this ends by about 27 s. It starts first (STARTS_FIRST below). Keep it at or under half of `maxDuration`
// (pinned in __tests__/drops-board-as-of-wait.test.ts).
const DROPS_AS_OF_WAIT_MS = 20_000

// How long this job waits for each of the three MFL price ladders (lib/flow-items/read.ts, LiveLadderOptions).
// Both MFL boards below read the same three, so they pass the SAME wait and share one read. Under a page's
// 8 s the hourly copy failed to refresh on 15 of 31 attempts (3:30 PM PT 12-26 to 10:22 AM PT 12-27), up to
// four ticks running, and while the copy is past its fresh line every MFL Player page reads the ladders
// itself. The reads begin when the run does, so one that uses all of this ends by about 21 s. Same ceiling
// as the wait above: at or under half of `maxDuration` (pinned in __tests__/mfl-ladders-job-wait.test.ts).
const MFL_LADDERS_WAIT_MS = 20_000

// How many boards are built at once (2026-12-31). Until then all of them started in the same second, 25 boards
// and about 45 database reads, four times an hour. Over the 7 hours to 7 PM PT that day a visitor's read was
// about four times as likely to take over 3 s in the minutes this job runs (:07, :22, :52) as in an average
// minute, and the boards slowed each other: reads of 1 to 2 s on their own took 8 s here. Nobody waits on this
// job, so it can take longer. After LANES_OPEN_AFTER_MS whatever is still waiting starts at once, so a slow
// spell costs the last boards at most that long (snapshots are fresh for 20 minutes, the tick is 15).
const LANES = 5
const LANES_OPEN_AFTER_MS = 40_000

// The boards with a long wait inside them, above. They start when the run does, which is what the waits assume,
// and the two MFL ones must be in flight together to share one read of the ladders.
const STARTS_FIRST: readonly BoardCacheKey[] = ["drops", "mfl-player-prices", "mfl-player-comps"]

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const BUILDERS: Record<BoardCacheKey, () => Promise<any>> = {
  deals: () => fetchDealsDefault(),
  rookies: () => fetchRookiesDefault(),
  "first-mint": () => fetchFirstMintDefault(),
  "candy-mlb": () => fetchCandyMlbDefault(),
  "panini-squeeze": () => fetchPaniniSqueezeDefault(),
  "panini-boards": () => fetchPaniniMoreBoards(),
  "pack-drops": () => fetchPackDropsDefault(),
  squeeze: () => fetchSqueezeDefault(),
  "pack-sniper": () => fetchPackSniperDefault(),
  autographs: () => fetchAutographsDefault(),
  "parallel-premiums": () => fetchParallelPremiumsDefault(),
  "allday-squeeze": () => fetchAllDaySqueezeDefault(),
  drops: () => fetchDropsDefault({ asOfTimeoutMs: DROPS_AS_OF_WAIT_MS }),
  "market-cap": () => fetchMarketCapDefault(),
  "allday-serial-premiums": () => fetchAllDaySerialPremiumsDefault(),
  "allday-version-premiums": () => fetchAllDayVersionPremiumsDefault(),
  "allday-set-squeeze": () => fetchAllDaySetSqueezeDefault(),
  "rookie-edition-board": () => fetchRookieEditionBoardDefault(),
  "serial-premiums": () => fetchSerialPremiumsDefault(),
  "underpriced-serials": () => fetchUnderpricedSerialsDefault(),
  "allday-scarcity": () => fetchAllDayScarcityDefault(),
  "set-squeeze": () => fetchSetSqueezeDefault(),
  "pinnacle-pack-reality": () => fetchPinnaclePackRealityDefault(),
  "trade-in": () => fetchTradeInDefault(),
  "mfl-player-prices": () => fetchMflPlayerPricesDefault({ laddersTimeoutMs: MFL_LADDERS_WAIT_MS }),
  "mfl-player-comps": () => fetchMflPlayerCompsDefault({ laddersTimeoutMs: MFL_LADDERS_WAIT_MS }),
}

async function run(request: NextRequest) {
  // Vercel cron injects `Authorization: Bearer $CRON_SECRET`; a manual/backstop
  // run uses INGEST_SECRET_TOKEN. Accept EITHER — a route that accepts only the
  // ingest token 401s every Vercel-cron tick (the documented pinnacle-sync footgun).
  const auth = request.headers.get("authorization") ?? ""
  const cronSecret = process.env.CRON_SECRET
  const ingest = process.env.INGEST_SECRET_TOKEN
  const authorized =
    (!!cronSecret && bearerMatches(auth, "CRON_SECRET")) ||
    (!!ingest && bearerMatches(auth, "INGEST_SECRET_TOKEN"))
  if (!authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const startedAt = new Date().toISOString()
  const startedMs = Date.now()

  // Warm the boards a few at a time (LANES); each warmBoard is self-contained and never
  // throws, so one slow view holds one lane and no more.
  //
  // A board with `warmEveryMs` (panini-boards, hourly) is skipped while its
  // snapshot is younger than that interval. Its age is read first; an UNKNOWN age
  // (never warmed, or the read failed) warms it — never skip on missing evidence.
  const preAges = WARM_BOARDS.some((b) => b.warmEveryMs) ? await readBoardSnapshotAges() : []
  const notDue = new Set(
    WARM_BOARDS.filter((b) => {
      if (!b.warmEveryMs) return false
      const age = preAges.find((a) => a.key === b.key)?.ageMs
      // 2-minute slack so a board warmed on the previous hour's tick is due now.
      return age != null && age < b.warmEveryMs - 2 * 60 * 1000
    }).map((b) => b.key),
  )
  // 2026-12-26: beside the boards, the collection Overview pages' stored first frames
  // (lib/collection-stats/seed-warm.ts): a few due collections a tick, side by side with the boards.
  const due = WARM_BOARDS.filter(({ key }) => !notDue.has(key))
  const queue = [
    ...due.filter(({ key }) => STARTS_FIRST.includes(key)),
    ...due.filter(({ key }) => !STARTS_FIRST.includes(key)),
  ]
  const [results, seeds] = await Promise.all([
    runInLanes(
      queue.map(({ key }) => () => warmBoard(key, BUILDERS[key])),
      { lanes: LANES, openAfterMs: LANES_OPEN_AFTER_MS },
    ),
    warmSeedsSafely(),
  ])

  const okCount = results.filter((r) => r.ok).length
  const rowsWritten = okCount
  const failed = results.filter((r) => !r.ok)

  // ── Per-tick outcome ──────────────────────────────────────────────────────
  // A single board timing out under disk-IO saturation is EXPECTED (that is the
  // condition this cache exists to survive) — the unwarmed board just serves
  // live/stale, non-regressive. So the run is ok as long as it warmed at least one
  // board; only a total failure (0 warmed) is a real signal. Per-board outcomes go
  // in `extra` so a partial warm is still visible without reading as a red pipeline.
  const warmedSomething = okCount > 0

  // ── Cumulative outcome (2026-08-15) ───────────────────────────────────────
  // ⚠ The per-tick rule above is sound and MEASUREMENT SHOWED IT IS NOT ENOUGH.
  // Over 869 ticks / 3.2 days, `deals` failed 59.5% of ticks and once went 34
  // consecutive ticks (~2h50m) without a refresh — and every one of those runs
  // logged `ok: true`, because `okCount > 0` was satisfied by candy-mlb, which
  // succeeds 95.6% of the time. So the pipeline reported perfect health while the
  // flagship public board served hours-old data. The reasoning was right; its
  // premise (that failures are occasional and rotate) was not.
  //
  // A tick's outcome cannot express that, because the quantity that matters is
  // cumulative: how long has this board actually gone unrefreshed. So read it.
  const ages = await readBoardSnapshotAges()
  const stale = stalestBoards(ages)
  const neverWarmed = ages.filter((a) => a.ageMs == null)

  // ⚠ `ok` now also fails on a board past the 2h ceiling — measured at ~1.2
  // occurrences/day, i.e. rare enough to mean something. NOTE FOR WHOEVER WIRES
  // AN ALARM: nothing currently consumes pipeline_runs.ok for this pipeline
  // (get_pipeline_alerts_core reads silent_indexer_failures + event_cursor;
  // detect_stalled_pipelines watches CADENCE, and the cadence here is perfect —
  // the cron ticks reliably, it is the work inside that fails). So this makes the
  // row honest and greppable; it does not yet page anyone. Adding a
  // pipeline_cadence_watchlist entry would NOT help for the same reason.
  // A stored Overview seed past its own two-hour line means its hourly write has stopped landing: the same
  // kind of fact as a board past the ceiling, so it fails the run the same way. A single failed seed read
  // does not (the page reads live when its copy ages out); it is named in p_error and `extra`.
  const ok = warmedSomething && stale.length === 0 && seeds.stale.length === 0

  try {
    await (supabaseAdmin as any).rpc("log_pipeline_run", {
      p_pipeline: PIPELINE_NAME,
      p_started_at: startedAt,
      p_rows_found: results.length,
      p_rows_written: rowsWritten,
      p_rows_skipped: results.length - rowsWritten,
      p_ok: ok,
      // The staleness verdict leads, because it is the one an operator can act
      // on; the per-tick reasons follow, since a single failed warm is routine.
      p_error:
        stale.length || failed.length || seeds.stale.length || seeds.failed.length
          ? [
              ...stale.map(
                (a) => `STALE ${a.key}: snapshot ${Math.round((a.ageMs ?? 0) / 60000)}min old`
              ),
              ...seeds.stale.map((r) => `STALE collection-stats:${r.slug}: stored copy ${r.age_min}min old`),
              ...failed.map((r) => `${r.key}${r.error ? `: ${r.error}` : ""}`),
              ...seeds.failed.map((r) => `collection-stats:${r.slug}: ${r.why}`),
            ].join("; ")
          : null,
      p_extra: {
        duration_ms: Date.now() - startedMs,
        warmed: okCount,
        total: results.length,
        // Boards on a slower warm interval that were not due this tick — not a
        // failure, and not counted in `total`.
        skipped_not_due: [...notDue],
        boards: results.map((r) => ({ key: r.key, ok: r.ok, row_count: r.rowCount })),
        // Cumulative view — queryable per board, so a streak is visible without
        // reconstructing it from per-tick rows (which prune at ~73h).
        stale_ceiling_min: Math.round(BOARD_SNAPSHOT_STALE_CEILING_MS / 60000),
        stale_boards: stale.map((a) => ({
          key: a.key,
          age_min: Math.round((a.ageMs ?? 0) / 60000),
        })),
        never_warmed: neverWarmed.map((a) => a.key),
        // The Overview seeds, whole: which were attempted, which writes were confirmed, which failed and why.
        collection_stats_seeds: seeds,
        snapshot_age_min: Object.fromEntries(
          ages.map((a) => [a.key, a.ageMs == null ? null : Math.round(a.ageMs / 60000)])
        ),
      },
    })
  } catch (logErr) {
    console.log(
      `[${PIPELINE_NAME}] log_pipeline_run err: ${logErr instanceof Error ? logErr.message : String(logErr)}`
    )
  }

  return NextResponse.json({
    ok,
    pipeline: PIPELINE_NAME,
    warmed: okCount,
    total: results.length,
    boards: results,
    stale_boards: stale.map((a) => ({ key: a.key, age_min: Math.round((a.ageMs ?? 0) / 60000) })),
    never_warmed: neverWarmed.map((a) => a.key),
    // Slugs only: the reasons can carry a driver's message and stay in pipeline_runs.
    collection_stats_seeds: {
      attempted: seeds.attempted,
      stored: seeds.stored,
      failed: seeds.failed.map((r) => r.slug),
      deferred: seeds.deferred,
      stale: seeds.stale.map((r) => r.slug),
    },
  })
}

/** The seed warm never throws by contract; if it ever does, the boards' run still logs, and says so. */
async function warmSeedsSafely(): Promise<SeedWarmResult> {
  try {
    return await warmCollectionStatsSeeds()
  } catch (e) {
    return {
      population: 0,
      ages_known: false,
      attempted: [],
      stored: [],
      failed: [{ slug: "*", why: `threw: ${e instanceof Error ? e.message : String(e)}` }],
      deferred: 0,
      oldest_age_min: null,
      stale: [],
      never_stored: [],
    }
  }
}

export async function POST(request: NextRequest) {
  return run(request)
}

export async function GET(request: NextRequest) {
  return run(request)
}
