// The rookie boards' header figures (cohort stats) for the API route, read from the stored board copy.
//
// /api/public/insights/rookies answers a sort or class change on /insights/rookies. It read two views side by
// side on every request: the ranked list (`*_rookie_index`) and one row of header figures
// (`*_rookie_cohort_stats`). The header view is an aggregate over the list view, so the database built the same
// list twice at once: 22,873 blocks and 4.5 s a call on average for the 2025 class, up to 29.9 s
// (pg_stat_statements, 18,303 calls since 08-11). In the 7 days to 2026-12-25 the header read passed the 8 s
// bound 11 times for 5 visitors, and each time the whole answer was "This board isn't available right now"
// though the list had been read. It was always the header read that failed, never the list.
//
// The header figures are the class's totals. They do not depend on the sort. And they are already read every
// 15 minutes: `refresh-insights-cache` stores the default board (`public_board_snapshots`, key `rookies`) with
// the 2025 class's figures at `payload.cohort_stats` and the 2026 class's at `payload.class_2026.cohort_stats`
// (lib/insights/boards.ts, `fetchRookiesDefault`). That refresh ran clean 192 times out of 192 in the 48 hours
// to 12-25, so the stored figures are normally under 16 minutes old.
//
// So the route asks for those first: three small values out of one row, not the view.
//   - stored figures read no longer ago than STORED_STATS_MAX_AGE_MS: they are the header, and the request
//     builds the list once;
//   - no stored figures, figures older than that, a class the stored copy does not hold (the NFL class), a
//     stored value that is not an object, a time that cannot be read, or a failed read of the stored copy:
//     `null`, and the route reads the view live exactly as it did before. A failure there is a failed answer,
//     as before. Nothing older is ever put in a failure's place.
//
// ⚠ An earlier build of this (12-25, never shipped) kept the figures with `unstable_cache` instead. An
// independent review found that nothing warmed that copy: a visitor's first sort after a quiet half hour read
// the view exactly as before. The stored board copy is warmed by a schedule, which is the point.
//
// THE TIME. The route stamps `meta.fetched_at` ("Updated ..." on the page) with `readAt`, the time the refresh
// read the views, so the time shown is never newer than the figures beside it. The rows under them are read at
// request time and can be up to STORED_STATS_MAX_AGE_MS newer: "Rookies tracked 61" can sit over 62 rows for
// that long after a rookie's first edition mints. The page computes nothing across the two.

// The LOGGED bounded read: this file hands a failed read back as an empty answer and its callers do not log it
// (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead as boundedRead } from "@/lib/api/logged-bounded-read"
import { supabaseAdmin } from "@/lib/supabase"

/** Two refresh ticks: one may be missed before the route goes back to reading the view. */
export const STORED_STATS_MAX_AGE_MS = 30 * 60_000
/** The stored copy is one small row; past this the request is better off reading the view. */
export const STORED_STATS_TIMEOUT_MS = 3_000

/** Where each class's header figures sit in the stored `rookies` board. A class not listed is never stored. */
const STORED_AT = {
  topshot_2025_rookie_cohort_stats: "stats_2025",
  topshot_2026_rookie_cohort_stats: "stats_2026",
} as const
export type StoredStatsView = keyof typeof STORED_AT
export const STORED_STATS_VIEWS = Object.keys(STORED_AT) as StoredStatsView[]

export interface StoredCohortStats {
  /** The view's one row, as the refresh read it. */
  stats: Record<string, unknown>
  /** When the refresh read it, ms. */
  readAt: number
}

function isRow(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v)
}

/**
 * The stored header figures for `view`, or null when there are none to use (see the header for every case).
 * Never throws, and never reads a view.
 */
export async function readStoredRookieCohortStats(view: string, nowMs: number = Date.now()): Promise<StoredCohortStats | null> {
  if (!Object.prototype.hasOwnProperty.call(STORED_AT, view)) return null
  const field = STORED_AT[view as StoredStatsView]
  try {
    const { data, error } = await boundedRead(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabaseAdmin as any)
        .from("public_board_snapshots")
        .select(
          "stats_2025:payload->cohort_stats, stats_2026:payload->class_2026->cohort_stats, fetched_at:payload->meta->>fetched_at, refreshed_at"
        )
        .eq("board_key", "rookies")
        .maybeSingle(),
      "api/public/insights/rookies/stored-cohort-stats",
      STORED_STATS_TIMEOUT_MS
    )
    if (error || !isRow(data)) return null
    const stats = data[field]
    if (!isRow(stats)) return null
    // Both times must read, and the OLDER one is the figures' time: `fetched_at` is when the views were read,
    // `refreshed_at` when the copy was written a moment later.
    const fetched = typeof data.fetched_at === "string" ? Date.parse(data.fetched_at) : NaN
    const written = typeof data.refreshed_at === "string" ? Date.parse(data.refreshed_at) : NaN
    if (!Number.isFinite(fetched) || !Number.isFinite(written)) return null
    const readAt = Math.min(fetched, written)
    if (nowMs - readAt > STORED_STATS_MAX_AGE_MS) return null
    return { stats, readAt }
  } catch {
    return null
  }
}
