// Throttle-immune default-payload cache for the hottest public /insights boards.
//
// WHY THIS EXISTS (nc1 PUBLIC-BOARD-CACHING, 2026-08-09). The public board SERVER
// pages (`app/insights/<board>/page.tsx`, ISR `revalidate = 300`) fetch heavy
// queries against multi-GB backing views directly from supabaseAdmin on every
// revalidation. When Supabase's disk-IO budget depletes the DB throttles to
// ~22 MB/s and those views 500 / time out (57014) — the hottest public read paths
// fail first. The failing revalidation then caches an EMPTY page for the next 300s.
// The Aug-9 board-status work made that failure HONEST; this layer makes it RARE:
//
//   1. A background cron (/api/cron/refresh-insights-cache) runs each board's heavy
//      default query and writes the JSON payload into public_board_snapshots — ONE
//      writer, off the user-facing render path.
//   2. The pages/routes READ that snapshot. A fresh snapshot is served directly (a
//      single tiny PK-keyed row lookup survives IO throttling that the full views
//      cannot), so the heavy query never runs during a page render.
//   3. If the snapshot is stale/absent the consumer runs the live query as before;
//      and if THAT fails, it serves the last-good snapshot (marked stale) instead of
//      an empty page — a stale-but-honest render beats a blank one for a public board.
//
// Every operation is FAIL-OPEN: any cache error returns null / no-ops, so the worst
// case is exactly the pre-cache behavior (a live query, empty on failure). Consumers
// never WRITE (no DB side-effect during render); only the cron writes. Rollout is
// strictly non-regressive — before the first cron tick the boards behave as today,
// then gain resilience once warm. The table is service_role only (anon/authenticated
// SELECT-revoked); all access is via supabaseAdmin.

import { startDeadline } from "@/lib/analytics/late-deadline"
import { supabaseAdmin } from "@/lib/supabase"

/** How long a snapshot counts as "fresh" for the fast path. MUST stay above the
 *  warm cron's interval (vercel.json `/api/cron/refresh-insights-cache`), so a page
 *  read almost always hits a fresh row, while a few dropped cron ticks still fall
 *  back to a live re-warm rather than serving wildly stale data.
 *
 *  ⚠ 2026-10-10: 10 → 20 min. The cron went from every 5 to every 15 minutes on
 *  08-30 (`235e1d55e`, vercel.json only) and this window stayed at 10. For ~5 of
 *  every 15 minutes each cached board then read as stale, and the next render ran
 *  the heavy live query this cache exists to keep off the render path.
 *  `__tests__/board-cache-fresh-window-exceeds-the-warm-interval.test.ts` now
 *  derives the interval from vercel.json and fails if the two drift apart again. */
export const BOARD_CACHE_FRESH_MS = 20 * 60 * 1000

/**
 * Ceiling on the LIVE query inside readBoardOrLive's ladder.
 *
 * WHY (measured 2026-08-12, deploy dpl_FwbnxURHqSbbYRqCQus44Cxxgyhc, state ERROR):
 *
 *     Failed to build /insights/first-mint/page: /insights/first-mint (attempt 2 of 3)
 *     because it took more than 60 seconds. Retrying again shortly.
 *     ...after 3 attempts.
 *     Export encountered an error on /insights/first-mint/page, exiting the build.
 *     Error: Command "npm run build" exited with 1
 *
 * A DISK-IO SATURATION SPELL FAILED THE WHOLE PRODUCTION DEPLOY. The five callers
 * of readBoardOrLive are all prerendered board pages, and **the build is a render
 * too** — but there a slow board is not degraded, it is FATAL: Next gives each page
 * 60s, retries 3×, then exits the build. Every other consumer of this ladder can
 * afford to wait; the build cannot, and it is the one nobody had thought about.
 *
 * The stale rung already existed for exactly this board — first-mint's snapshot was
 * ~85 minutes old at build time, i.e. present and usable. It never got a chance,
 * because the ladder only falls back when the live query ERRORS, and a query that is
 * merely SLOW errors nowhere. So the fallback that would have saved the deploy sat
 * one line below a query nobody was timing.
 *
 * 8s is far below the 60s export budget and far above a healthy board (candy/rookies
 * warm in well under it). Exceeding it means the DB is throttling, which is precisely
 * when a stale-but-complete snapshot is the better answer.
 *
 * ⚠ The abandoned query keeps running server-side — supabase-js has no cancel. We
 * stop WAITING on it; we do not stop it. That is the intended trade: the page (or
 * the build) proceeds on last-good data instead of blocking on a throttled DB.
 */
export const BOARD_LIVE_TIMEOUT_MS = 8_000

/** Board keys — one per cached board. Keep in sync with WARM_BOARDS + the pages. */
export type BoardCacheKey =
  | "deals"
  | "rookies"
  | "first-mint"
  | "candy-mlb"
  | "panini-squeeze"
  | "panini-boards"
  | "pack-drops"
  | "squeeze"
  | "pack-sniper"
  | "autographs"
  | "parallel-premiums"
  | "allday-squeeze"
  | "drops"
  | "market-cap"
  | "allday-serial-premiums"
  | "allday-version-premiums"
  | "allday-set-squeeze"
  | "rookie-edition-board"
  | "serial-premiums"
  | "underpriced-serials"
  | "allday-scarcity"
  | "set-squeeze"
  | "pinnacle-pack-reality"
  | "trade-in"
  | "mfl-player-prices"
  | "mfl-player-comps"

/** The hot boards the cron proactively warms. `label` feeds the cron's per-board
 *  telemetry; `key` is the snapshot row + the value each page passes to the cache. */
export const WARM_BOARDS: { key: BoardCacheKey; label: string; warmEveryMs?: number }[] = [
  { key: "deals", label: "Below FMV" },
  { key: "rookies", label: "Rookie Index" },
  { key: "first-mint", label: "First-Mint Trophies" },
  { key: "candy-mlb", label: "Candy MLB ICONs" },
  { key: "panini-squeeze", label: "Panini WC Squeeze" },
  // ⚠ HOURLY, not every tick (2026-09-25). Its four views cost ~270k buffers per
  // warm (deal board seq-scans panini_card_serials), their data moves only on
  // Panini's ~4-hourly walk, and at the 5-minute cadence that is ~290 GB/day of
  // buffer traffic for no fresher answer. See lib/insights/panini-more-boards.ts.
  { key: "panini-boards", label: "Panini boards (deals, packs, serials, players)", warmEveryMs: 60 * 60 * 1000 },
  // 2026-10-10 (#33): every tick (15 min), not hourly. Drop sale-state moves during a
  // live drop, and one warm is ~6 drops × 3 Vaultopolis GETs plus one pricing RPC each.
  { key: "pack-drops", label: "Pack drops" },
  // 2026-11-26: the Top Shot lock-rate squeeze board's default view (~72k buffers per read). Every tick:
  // lock counts move hourly (badge_editions) and asks continuously, so 15 min is the right staleness bound.
  { key: "squeeze", label: "Squeeze board" },
  // 2026-11-30: the Pack Sniper's crawlable default (Top Shot, 200 rows, high-variance included). Read
  // LIVE-FIRST by its page (see readBoardOrLive's `liveFirst`): asks move by the minute, so this snapshot is
  // only the last-good fallback for a cold regeneration that overruns the budget (10 in 24 h, #33's class).
  { key: "pack-sniper", label: "Pack Sniper" },
  // 2026-12-04: the Autographs board's default view (Top Shot, cheapest ask first). ~9.8k buffers and
  // 47 ms warm, 5.6 s+ cold — and its page revalidates hourly, so every regeneration met it cold and three
  // in two days overran the 8 s budget, each caching "Couldn't load this view" for the hour. Every tick:
  // the warm keeps the view's pages hot, which is what makes it cheap. See lib/insights/autographs-default.ts.
  { key: "autographs", label: "Autographs" },
  // 2026-12-04: the Parallel Premiums board's default view (~76k buffers; 0.6 s warm, 11.5 s cold, 29.9 s
  // worst seen). Its page read it directly under 25 s, and a deploy's build prerender that overran served the
  // degraded notice as the whole board. Every tick, like the squeeze board at ~72k: the warm keeps the view's
  // pages hot, and FMV behind it moves all day. See lib/insights/parallel-premiums-default.ts.
  { key: "parallel-premiums", label: "Parallel premiums" },
  // 2026-12-04: NFL All Day's lock-rate squeeze board (~16.7k buffers, 0.7 s with a cold tail). Its page read
  // the view directly on every 5-minute regeneration and overran the 8 s budget 6 times in a week, each one
  // served as "couldn't load" for the window. Every tick, like Top Shot's `squeeze` above and for the same
  // reason: lock counts move hourly and asks continuously. See fetchAllDaySqueezeDefault.
  { key: "allday-squeeze", label: "All Day squeeze board" },
  // 2026-12-06: /insights/drops ("Pack drops this week"). Its page read the pack calendar live,
  // and two consecutive production builds baked its "could not be loaded" notice (board-census,
  // 5:04 and 5:16 PM PT). Every tick: drop status moves during a live drop, and the page's own
  // revalidate is 15 min. See lib/insights/drops-default.ts.
  { key: "drops", label: "Pack drops this week" },
  // 2026-12-07: /insights/market-cap (three reads: collection totals, Top Shot players, issuer split).
  // The 5:23 PM PT build baked "Collection market caps could not be loaded" (board-census);
  // get_market_cap_board('collection') is 5.0 s warm and 29.8 s on a busy disk against the 8 s live
  // budget. Every tick: the page revalidates every 15 min. See lib/insights/market-cap-default.ts.
  { key: "market-cap", label: "Market cap" },
  // 2026-12-09: /insights/allday-serial-premiums (#1-mint premiums, 90 days). Its page read the view live, and
  // board-census named it on the 4:05 PM PT 12-08 deploy (one failed regeneration; the next census was clean).
  // Cheap (1,464 buffers, 0.42 s cold), so every tick. See lib/insights/allday-serial-premiums-default.ts.
  { key: "allday-serial-premiums", label: "All Day serial premiums" },
  // 2026-12-12: /insights/allday-version-premiums (versions of a play, 180 days of sales). Its page read
  // get_allday_version_premiums live (3.5 s mean, 15.9 s worst, ~9.5k buffers) and the 11:28 AM PT 12-12
  // regeneration overran the 8 s budget. Every tick keeps its pages hot. See lib/insights/allday-version-premiums-default.ts.
  { key: "allday-version-premiums", label: "All Day version premiums" },
  // 2026-12-12: /insights/allday-set-squeeze (set-level lock-rate squeeze, 100 sets). Its page read the view live
  // under the 8 s budget and overran twice in a week (12-07, 12-10); ~46k buffers, 0.55 s mean, 15 s worst. Every
  // tick, like `allday-squeeze`. See lib/insights/allday-set-squeeze-default.ts.
  { key: "allday-set-squeeze", label: "All Day set squeeze" },
  // 2026-12-12: three Top Shot boards whose pages read their view live under the 8 s budget, and each
  // overran it once in the week to 12-12 (rookie board 12-11 4:02 AM PT, serial premiums 12-10 6:02 PM,
  // underpriced serials 12-10 10:46 AM — pgss worst 28–30 s). All cheap per read (~7.2k, ~1.6k, ~2.9k
  // buffers), so every tick. ⚠ `rookie-edition-board` is /insights/rookie-board, NOT `rookies` (the Index).
  { key: "rookie-edition-board", label: "Rookie board" },
  { key: "serial-premiums", label: "Serial premiums" },
  { key: "underpriced-serials", label: "Underpriced serials" },
  // 2026-12-14: two boards board-census named on production deploys (allday-scarcity on 12-12 and 12-14, Top Shot
  // set-squeeze on 12-14), each baking "could not be loaded" into the build prerender in the evening band. Their pages
  // read the views live (scarcity ~28.6k buffers, 1.4 s mean; set squeeze ~98.7k, 0.9 s mean; both ~30 s worst).
  // Every tick. See lib/insights/allday-scarcity-default.ts and lib/insights/set-squeeze-default.ts.
  { key: "allday-scarcity", label: "All Day scarcity" },
  { key: "set-squeeze", label: "Set squeeze" },
  // 2026-12-21: /insights/pinnacle-pack-reality. board-census named it on two consecutive production deploys (3:49 and
  // 3:54 PM PT) while get_pinnacle_pack_reality measured 1.9 s that hour (~53k buffers). Every tick, like the other
  // census boards: the warm keeps the function's pages hot. See lib/insights/pinnacle-pack-reality-default.ts.
  { key: "pinnacle-pack-reality", label: "Pinnacle pack reality" },
  // 2026-12-25: the Top Shot This trade-in finder's default view (~34k buffers; 473 ms on average, 20.8 s
  // worst seen). Its page read it directly under 8 s, and the 4:09 PM PT build prerender that overran served
  // the degraded notice as the whole board. Read LIVE-FIRST by its page, so this snapshot is only the
  // last-good fallback; HOURLY because Top Shot refreshes the figures about daily and one build in 60 has
  // needed it. See lib/insights/trade-in-default.ts.
  { key: "trade-in", label: "Trade-In Finder", warmEveryMs: 60 * 60 * 1000 },
  // 2026-12-26: /insights/mfl-player-prices (three MFL price ladders, ~30k buffers between them; the age
  // ladder alone averages 1.65 s). Its page read them live under 8 s, and the 11:08 AM PT build served the
  // board with "prices by rating and age" unread (board-census, red). HOURLY, and the page reads the stored
  // copy first: these are 30-day medians, so an hour is fresh enough and a render no longer runs the
  // ladders. See lib/insights/mfl-player-prices-default.ts.
  { key: "mfl-player-prices", label: "MFL Player prices", warmEveryMs: 60 * 60 * 1000 },
  // 2026-12-26: NOT a board. The three MFL price ladders every Player page, the holdings read and the
  // concierge price from (65 to 93 three-ladder reads an hour at ~28,600 blocks each, measured 2:37 PM PT).
  // Stored HOURLY and read first by readPlayerComps; a 30-day ladder moves little in an hour. Nothing
  // renders this row directly. See lib/flow-items/player-comps-store.ts.
  { key: "mfl-player-comps", label: "MFL price ladders", warmEveryMs: 60 * 60 * 1000 },
]

/**
 * How old a board's snapshot may be before the READER treats it as stale and
 * runs the live query. Every board uses BOARD_CACHE_FRESH_MS except one warmed
 * less often than the cron ticks: its window is its warm interval plus 30 min,
 * so a healthy hourly board is never "stale" between warms (which would push its
 * heavy query onto the render path — the thing the cache exists to prevent).
 */
export function freshMsFor(key: BoardCacheKey): number {
  const every = WARM_BOARDS.find((b) => b.key === key)?.warmEveryMs
  return every ? Math.max(BOARD_CACHE_FRESH_MS, every + 30 * 60 * 1000) : BOARD_CACHE_FRESH_MS
}

/** What a board's live-fetch closure returns. `ok` is true ONLY when every backing
 *  query succeeded — an errored/partial fetch must never be cached and must trigger
 *  the stale fallback. `rowCount` is stored for cron telemetry / observability. */
export interface BoardLiveResult<T extends Record<string, unknown>> {
  payload: T
  ok: boolean
  rowCount: number | null
  /**
   * WHY a fetch reported ok:false — for the CRON'S TELEMETRY ONLY.
   *
   * Measured 2026-08-12 over 6h / 68 warm runs: `deals` warmed 19% of the time and
   * `first-mint` 16%, and every pipeline_runs row read exactly
   * `"deals; first-mint; panini-squeeze"` — the failing board KEYS with no reason,
   * because warmBoard only carried an error when the closure THREW, and these
   * fetchers do not throw: they reduce a PostgrestError to `ok: !error` and drop it.
   * So the estate had recorded 68 times that a board failed and zero times why.
   *
   * ⚠ This is the LOG side of the same rule lib/api-error.ts enforces on the
   * response side: classify what you publish, but keep the real detail where an
   * operator can read it. It lands in `pipeline_runs.error`, a service-role-only
   * table — it is NOT user-facing, so a driver message belongs here. Do not
   * "fix" this into a classified string, and do not surface it on a board.
   *
   * readBoardOrLive deliberately ignores it: consumers must never publish it.
   */
  error?: string
}

/**
 * Build a telemetry reason from a set of named sub-fetches. Boards assemble several
 * queries, so "which one failed" is the whole diagnostic value — a bare board key
 * (what we had) cannot distinguish a timed-out view from a dropped column.
 */
export function describeBoardFailures(
  parts: { label: string; ok: boolean; error?: string | null }[]
): string | undefined {
  const failed = parts.filter((p) => !p.ok)
  if (!failed.length) return undefined
  return failed.map((p) => (p.error ? `${p.label}: ${p.error}` : p.label)).join(", ")
}

export interface BoardSnapshot {
  payload: Record<string, unknown>
  ageMs: number
  stale: boolean
  refreshedAt: string
}

/** Where a served payload came from. `fresh-cache` = the fast path; `stale-cache` =
 *  the live query failed and we fell back to the last-good snapshot. */
export type BoardSource = "fresh-cache" | "live" | "stale-cache" | "live-degraded"

/**
 * Read a board's cached payload. Returns null when absent or on ANY error
 * (fail-open). Never throws. `stale` is informational — the caller serves a fresh
 * snapshot directly and only uses a stale one as a fallback when the live query fails.
 */
export async function readBoardSnapshot(
  key: BoardCacheKey
): Promise<BoardSnapshot | null> {
  try {
    const { data, error } = await (supabaseAdmin as any)
      .from("public_board_snapshots")
      .select("payload, refreshed_at")
      .eq("board_key", key)
      .maybeSingle()
    if (error || !data?.payload || !data?.refreshed_at) return null
    const refreshedMs = new Date(data.refreshed_at).getTime()
    if (!Number.isFinite(refreshedMs)) return null
    const ageMs = Date.now() - refreshedMs
    return {
      payload: data.payload as Record<string, unknown>,
      ageMs,
      stale: ageMs > freshMsFor(key),
      refreshedAt: data.refreshed_at as string,
    }
  } catch {
    return null
  }
}

/**
 * Age ceiling past which a board's snapshot is a REPORTABLE problem rather than a
 * dropped tick. Distinct from BOARD_CACHE_FRESH_MS, which decides what the READER
 * does; this decides what the WRITER admits to.
 *
 * ⚠ CHOSEN FROM THE MEASURED DISTRIBUTION, not from taste (2026-08-15, 869 cron
 * ticks / 3.2 days of pipeline_runs). Per-tick warm failure is not rare and not a
 * defect — it is the saturation condition this cache exists to survive:
 *
 *     deals 59.5% of ticks failed · first-mint 54.2% · panini-squeeze 51.0%
 *     rookies 15.1% · candy-mlb 4.4%
 *
 * so any threshold near one tick would be red most of the time — the cry-wolf
 * outcome ufc_fmv_stale_hours already cost this repo. Consecutive-failure streaks:
 *
 *     414 streaks total · >=30 min: 75 · >=1 h: 34 · >=2 h: 4 · longest 34 ticks
 *
 * 2 h therefore fires ~1.2x/day on the genuinely exceptional case (a PUBLIC board
 * serving two-hour-old data) and stays quiet through ordinary rotation. Move it
 * with a fresh measurement, not a hunch.
 */
export const BOARD_SNAPSHOT_STALE_CEILING_MS = 2 * 60 * 60 * 1000

/** One board's snapshot age, for the cron's own honesty check. */
export interface BoardSnapshotAge {
  key: BoardCacheKey
  ageMs: number | null
  refreshedAt: string | null
}

/**
 * Ages of every warmed board's snapshot, in ONE read.
 *
 * WHY THIS EXISTS: the warm cron reports `ok` from the outcome of the tick it just
 * ran, and a tick's outcome says nothing about how long a board has actually gone
 * unrefreshed. Measured, those diverge hard — `deals` reached 34 consecutive failed
 * ticks (~2h50m) while every one of those runs logged `ok: true`, because
 * `okCount > 0` was satisfied by candy-mlb succeeding 95.6% of the time. The
 * per-tick rule is defensible; being unable to SEE the streak is not.
 *
 * Selects only the timestamp — never `payload`, which is multi-MB for panini.
 * Fail-open: an unreadable row reports `ageMs: null` (unknown), which callers must
 * treat as "cannot conclude", never as "fresh".
 */
export async function readBoardSnapshotAges(): Promise<BoardSnapshotAge[]> {
  const unknown = WARM_BOARDS.map(({ key }) => ({ key, ageMs: null, refreshedAt: null }))
  try {
    const { data, error } = await (supabaseAdmin as any)
      .from("public_board_snapshots")
      .select("board_key, refreshed_at")
    if (error || !Array.isArray(data)) return unknown
    const byKey = new Map<string, string>()
    for (const row of data) {
      if (typeof row?.board_key === "string" && typeof row?.refreshed_at === "string") {
        byKey.set(row.board_key, row.refreshed_at)
      }
    }
    const now = Date.now()
    return WARM_BOARDS.map(({ key }) => {
      const refreshedAt = byKey.get(key) ?? null
      const ms = refreshedAt ? new Date(refreshedAt).getTime() : NaN
      return {
        key,
        ageMs: Number.isFinite(ms) ? now - ms : null,
        refreshedAt,
      }
    })
  } catch {
    return unknown
  }
}

/**
 * The boards whose snapshot has aged past the reportable ceiling.
 *
 * ⚠ An UNKNOWN age (`null`) is deliberately NOT reported as stale. A board that has
 * never been warmed has no snapshot row at all, and a failed read is not evidence of
 * staleness — calling either one "stale" would manufacture the finding out of our own
 * missing data, which is the failure this repo keeps paying for. It is a real absence
 * worth seeing, so it is counted separately by the caller rather than folded in here.
 */
export function stalestBoards(
  ages: BoardSnapshotAge[],
  ceilingMs: number = BOARD_SNAPSHOT_STALE_CEILING_MS
): BoardSnapshotAge[] {
  return ages
    .filter((a) => a.ageMs != null && a.ageMs > ceilingMs)
    .sort((a, b) => (b.ageMs ?? 0) - (a.ageMs ?? 0))
}

/**
 * Write (upsert) a board's payload. Never throws, so a cache write can never fail
 * the caller. Only the cron calls this (single-writer model).
 *
 * Returns the write's error text, or null when it landed. Before 2026-10-09 it
 * returned nothing and the upsert's `error` was never read (supabase-js RETURNS
 * errors, so the catch could not see one), and `warmBoard` reported ok:true for a
 * snapshot that never landed.
 */
export async function writeBoardSnapshot(
  key: BoardCacheKey,
  payload: Record<string, unknown>,
  rowCount: number | null
): Promise<string | null> {
  try {
    const { error } = await (supabaseAdmin as any).from("public_board_snapshots").upsert(
      {
        board_key: key,
        payload,
        row_count: rowCount,
        refreshed_at: new Date().toISOString(),
      },
      { onConflict: "board_key" }
    )
    return error ? `snapshot write failed: ${error.message ?? "unknown"}` : null
  } catch (e) {
    return `snapshot write threw: ${e instanceof Error ? e.message : String(e)}`
  }
}

/**
 * Merge cache-provenance markers into a payload's `meta` before serving from the
 * cache. Pure — returns a new object, does not mutate the input.
 */
export function withCacheMeta(
  payload: Record<string, unknown>,
  snap: { ageMs: number; stale: boolean; refreshedAt: string }
): Record<string, unknown> {
  const meta = (payload.meta as Record<string, unknown> | undefined) ?? {}
  return {
    ...payload,
    meta: {
      ...meta,
      served_from_cache: true,
      cache_age_ms: snap.ageMs,
      cache_stale: snap.stale,
      cache_refreshed_at: snap.refreshedAt,
    },
  }
}

/**
 * Run the live fetch with a wall-clock ceiling. Returns null when it fails OR when
 * it outlasts the budget, so BOTH collapse into the same "fall back to the stale
 * snapshot" branch — a slow board and a broken board are equally unservable, and
 * before 2026-08-12 only the broken one was handled (see BOARD_LIVE_TIMEOUT_MS).
 */
async function liveWithinBudget<T extends Record<string, unknown>>(
  live: () => Promise<BoardLiveResult<T>>,
  ms: number
): Promise<BoardLiveResult<T> | null> {
  return withinBudget(live, ms)
}

/**
 * Wall-clock ceiling for a SNAPSHOT read.
 *
 * ⚠ WHY THE FALLBACK NEEDS A BOUND OF ITS OWN. `readBoardSnapshot` cannot throw —
 * it try/catches to null — so it looked safe, and that is exactly what hid this:
 * it is UNBOUNDED, and `readBoardOrLive` calls it up to TWICE (once for the fresh
 * check, once for the stale fallback) around the 8s live bound. Under the pool
 * saturation this cache exists to survive, a single-row lookup can sit in an
 * acquire queue for tens of seconds, so the ladder's own worst case could exceed
 * Next's 60s per-page export budget and fail the whole production build — on a
 * page whose reads were all "bounded" as far as
 * `insights-server-pages-bound-their-reads` could see.
 *
 * ⚠ That guard is not weak: it checks the PAGE for an approved primitive, and
 * `readBoardOrLive` is one. The unbounded leg was INSIDE the primitive, a level
 * below anywhere the guard looks — the same guard-scope shape this repo keeps
 * paying for. With this, the ladder's worst case is 3 + 8 + 3 = 14s.
 *
 * 3s is deliberately generous for a single-row `maybeSingle()` on a table with one
 * row per board: if it has not answered in 3s we are in exactly the saturation the
 * stale rung is for, and waiting longer buys a fresher answer at the price of the
 * whole build.
 */
export const BOARD_SNAPSHOT_TIMEOUT_MS = 3_000

/** Shared race. Resolves `null` on failure OR on exceeding the budget, so a slow
 *  path and a broken path collapse into one branch — the property the live bound
 *  was added for, now available to every leg of the ladder. */
async function withinBudget<T>(run: () => Promise<T | null>, ms: number): Promise<T | null> {
  let stopDeadline = () => {}
  // Catch INSIDE, so the raced promise can never reject — an abandoned query that
  // fails later would otherwise surface as an unhandled rejection long after we
  // stopped listening.
  const attempt = (async () => {
    try {
      return await run()
    } catch {
      return null
    }
  })()
  try {
    return await Promise.race([
      attempt,
      new Promise<null>((resolve) => {
        stopDeadline = startDeadline(ms, () => resolve(null))
      }),
    ])
  } finally {
    stopDeadline()
  }
}

/**
 * Consumer entry point (pages + routes). Resolve a board's default payload with the
 * fresh-snapshot → live → stale-snapshot ladder. Never writes.
 *
 *   fresh snapshot present  → serve it            (source: "fresh-cache")
 *   else live query ok      → serve it            (source: "live")
 *   else stale snapshot     → serve it, marked    (source: "stale-cache")
 *   else                    → serve live's payload (source: "live-degraded", may be empty)
 *
 * `liveFirst` (2026-11-30, the Pack Sniper) SKIPS the fresh rung: live → last-good →
 * degraded. For a board whose numbers are live PRICES, a 20-minute snapshot served
 * ahead of a healthy live read would make every render staler than the ISR window;
 * the snapshot's job there is only to stand in when live fails or overruns.
 */
export async function readBoardOrLive<T extends Record<string, unknown>>(
  key: BoardCacheKey,
  live: () => Promise<BoardLiveResult<T>>,
  timeoutMs: number = BOARD_LIVE_TIMEOUT_MS,
  opts: { liveFirst?: boolean } = {}
): Promise<{ payload: T; source: BoardSource }> {
  // ⚠ BOUNDED. See BOARD_SNAPSHOT_TIMEOUT_MS: this leg cannot throw but it can
  // HANG, and it runs before the live bound gets a say. An unbounded fresh-check
  // is the ladder's own worst case, not the live query's.
  const fresh = opts.liveFirst
    ? null
    : await withinBudget(() => readBoardSnapshot(key), BOARD_SNAPSHOT_TIMEOUT_MS)
  if (fresh && !fresh.stale) {
    return { payload: withCacheMeta(fresh.payload, fresh) as T, source: "fresh-cache" }
  }

  const res = await liveWithinBudget(live, timeoutMs)
  if (res && res.ok) {
    return { payload: res.payload, source: "live" }
  }

  // 2026-12-25: RECORD the failed live read. From here down the visitor is served the
  // stored copy under its own time, which is right, and until today that was also the
  // end of the evidence: nothing was logged, so once a board was on this ladder nobody
  // could count how often its live read fails (a build log read that day found one such
  // failure in 17 builds only because that board was not on the ladder yet). Warn level:
  // the page did not fail, and an error-level line would open an error group for a
  // board that is doing what it was built to do. Grep `[board-cache]` in the runtime
  // and build logs. `withinBudget` folds a timeout and a throw into null, so those two
  // cannot be told apart here; a read that ANSWERED not-ok carries its own reason.
  const whyLiveFailed =
    res === null
      ? `no answer inside ${timeoutMs} ms, or the read threw`
      : (res.error ?? "the read answered not ok")

  // Live query errored/threw — fall back to the last-good snapshot at any age.
  // ⚠ Also bounded, and this is the leg that matters most: it only runs when the
  // instance is ALREADY struggling, so it is the likeliest of the three to sit in
  // an acquire queue. A timed-out fallback degrades to `live-degraded`, which the
  // page renders with the honest notice — the outcome the ladder was built for.
  const stale =
    fresh ?? (await withinBudget(() => readBoardSnapshot(key), BOARD_SNAPSHOT_TIMEOUT_MS))
  if (stale) {
    console.warn(
      `[board-cache] ${key}: live read failed (${whyLiveFailed}); serving the stored copy written ${stale.refreshedAt} (${Math.round(stale.ageMs / 60_000)} min old)`
    )
    return { payload: withCacheMeta(stale.payload, stale) as T, source: "stale-cache" }
  }
  // Nothing cached at all — hand back whatever live produced (typically empty), so
  // behavior is identical to the pre-cache code path.
  // "none was served", not "none exists": readBoardSnapshot answers null for a missing row, a failed read
  // and (through withinBudget) a read past its time alike, and the last two are the likelier ones here.
  console.warn(
    `[board-cache] ${key}: live read failed (${whyLiveFailed}); no stored copy was served (none stored, or its read failed or ran past ${BOARD_SNAPSHOT_TIMEOUT_MS} ms)`
  )
  return { payload: (res?.payload ?? ({} as T)), source: "live-degraded" }
}

/**
 * Cron entry point. Run the board's live query and write the snapshot when it
 * succeeded. Returns a telemetry summary; never throws.
 */
export async function warmBoard<T extends Record<string, unknown>>(
  key: BoardCacheKey,
  live: () => Promise<BoardLiveResult<T>>
): Promise<{ key: BoardCacheKey; ok: boolean; rowCount: number | null; error?: string }> {
  let res: BoardLiveResult<T> | null = null
  try {
    res = await live()
  } catch (e) {
    return { key, ok: false, rowCount: null, error: e instanceof Error ? e.message : String(e) }
  }
  if (!res.ok) {
    // Carry the fetcher's reason through. Before 2026-08-12 this dropped it, so a
    // board failing 84% of the time produced telemetry that said only that it failed.
    return { key, ok: false, rowCount: res.rowCount, error: res.error }
  }
  const writeError = await writeBoardSnapshot(key, res.payload, res.rowCount)
  if (writeError) return { key, ok: false, rowCount: res.rowCount, error: writeError }
  return { key, ok: true, rowCount: res.rowCount }
}
