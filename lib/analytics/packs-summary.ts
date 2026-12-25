// The Analytics pack summary, read ONCE for every collection.
//
// analytics_packs_summary(p_collections) walks every pack in every collection
// and filters to the requested ones at the very end (`WHERE p_collections IS
// NULL OR coll = ANY(p_collections)` on the grouped key), so a call for one
// collection costs what a call for all of them does: 80,743 buffers for
// '{topshot}' against 85,993 for NULL (read 11:52 AM PT 2026-12-24). The
// Analytics tab asks per collection, so five collections were five full walks,
// and after a deploy each of them was a cold one (6.6 s, 11,284 blocks from
// disk; 13 timeouts in 5.5 hours on 12-24).
//
// So the route asks for ALL collections, keeps that answer two minutes, and
// picks the requested collections out of it.
//
// SINCE THE STORED COPY (2026-12-25): the route no longer starts that walk. It
// calls analytics_packs_summary_stored(), which answers from a one-row table
// that pg_cron refreshes every 15 minutes (minutes 10, 25, 40, 55), and falls
// back to the walk only when that row is more than 30 minutes old. Why: the keep
// below is per server instance, and after a deploy the five collection
// Analytics pages landed on five instances that each started the walk within
// seconds of each other (22 walks killed at 30 s between noon and 9 PM PT on
// 2026-12-24). The answer carries `source`: "stored" or "walk". `as_of` is when
// the WALK ran, so the age checks below still measure the data's own age.
//
// EQUIVALENCE, proven on production 11:50 AM PT 2026-12-24, not assumed: for
// every key in the all-collections answer (allday, golazos, pinnacle, topshot)
// the single-collection call equalled the picked entry; a two-key call equalled
// the two picked entries; a key the function does not answer ('ufc',
// 'nba_top_shot') gave `{}` both ways.
//
// Three things this file must keep true:
//  - A FAILED READ THROWS, and so does an answer with no collections object.
//    Nothing but a real answer is ever kept.
//  - `minutes_since_refresh` is derived when the answer is SERVED, from each
//    collection's own `last_refresh`. Kept as the database computed it, it
//    would read up to an hour young on a kept answer.
//  - A kept answer has a last day (MAX_KEPT_AGE_MS). Past it the request waits
//    for a fresh read; it is neither served nor answered with an error. An
//    answer with no readable `as_of` cannot say how old it is and is treated the
//    same way. How, and the 12-24 mistake that rule comes from:
//    lib/analytics/kept-read.ts.
//  - 2026-12-25: when that fresh read FAILS, the last answer is served for up
//    to LAST_ANSWER_MS with its own `as_of`. Both surfaces print that time (the
//    Analytics page footer and the collection tab's Pack EV card), and each
//    collection's "minutes since refresh" is derived at serve time as above, so
//    the answer says how old it is twice. The route keeps it one minute at the
//    CDN. Why: lib/analytics/kept-read.ts.

import { keptReader } from "@/lib/analytics/kept-read"
import { supabaseAdmin } from "@/lib/supabase"
import { rpcWithRetry } from "@/lib/analytics/rpc-with-retry"

export type PacksSummaryStats = Record<string, unknown>

export interface PacksSummaryPayload {
  collections: Record<string, PacksSummaryStats>
  as_of?: string
  note?: string
  /** "stored": the 15-minute stored copy answered. "walk": it was too old and the full walk ran. */
  source?: string
}

// Two minutes, down from ten: the read is one row now, and the stored copy is
// already up to 15 minutes behind the pack-EV writers.
export const PACKS_SUMMARY_KEEP_SECONDS = 120
export const MAX_KEPT_AGE_MS = 60 * 60 * 1000
/** How old the last answer may be when it stands in for a failed read. */
export const LAST_ANSWER_MS = 6 * 60 * 60 * 1000

function isPayload(v: unknown): v is PacksSummaryPayload {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false
  const c = (v as { collections?: unknown }).collections
  return !!c && typeof c === "object" && !Array.isArray(c)
}

/** When the answer was read, or null: an answer that cannot say is never served from the kept copy. */
function readAtMs(v: PacksSummaryPayload): number | null {
  const at = typeof v.as_of === "string" ? Date.parse(v.as_of) : NaN
  return Number.isFinite(at) ? at : null
}

async function readAllCollections(): Promise<PacksSummaryPayload> {
  const t0 = Date.now()
  const { data, error } = await rpcWithRetry<unknown>(supabaseAdmin, "analytics_packs_summary_stored", {})
  if (error) {
    const code = (error as { code?: string }).code
    throw new Error(`analytics_packs_summary_stored failed${code ? ` (${code})` : ""}: ${error.message}`)
  }
  if (!isPayload(data)) {
    throw new Error("analytics_packs_summary_stored answered without a collections object")
  }
  // `source=walk` in this line means the stored copy was over 30 minutes old: the
  // refresher (pg_cron rpc-analytics-packs-summary-store) has missed two ticks.
  console.log(
    `[analytics/packs/summary] shared read ok elapsed=${Date.now() - t0}ms source=${data.source ?? "unstated"} keys=${Object.keys(data.collections).join(",")}`
  )
  return data
}

const ALL = "all"

const reader = keptReader<PacksSummaryPayload>({
  cacheKey: "analytics-packs-summary-all-v2",
  label: "analytics/packs/summary",
  keepSeconds: PACKS_SUMMARY_KEEP_SECONDS,
  maxAgeMs: MAX_KEPT_AGE_MS,
  read: () => readAllCollections(),
  readAtMs,
  lastAnswerMs: LAST_ANSWER_MS,
})

/** True for an answer past its last day: the reader only hands one back when the fresh read failed. */
export function isLastAnswer(v: PacksSummaryPayload, nowMs: number): boolean {
  const at = readAtMs(v)
  return at !== null && nowMs - at > MAX_KEPT_AGE_MS
}

/**
 * Every collection's summary: kept up to MAX_KEPT_AGE_MS, freshly read past it. When that read fails: the
 * last answer if it is inside LAST_ANSWER_MS (see `isLastAnswer`), otherwise it throws.
 */
export function readPacksSummaryAll(): Promise<PacksSummaryPayload> {
  return reader(ALL)
}

function restamp(stats: PacksSummaryStats, nowMs: number): PacksSummaryStats {
  const last = typeof stats.last_refresh === "string" ? Date.parse(stats.last_refresh) : NaN
  // No readable timestamp: say the age is unknown. The database's own figure is
  // as old as the kept answer, and "Updated 3m ago" off a ten-minute-old read is
  // a number nobody measured.
  if (!Number.isFinite(last)) return { ...stats, minutes_since_refresh: null }
  return { ...stats, minutes_since_refresh: Math.max(0, Math.floor((nowMs - last) / 60_000)) }
}

/**
 * The answer the database would have given for `collections`: the same keys,
 * matched the same way (`coll = ANY(p_collections)`, exact and lowercase), and
 * every collection when none is named.
 */
export function pickPacksSummary(
  all: PacksSummaryPayload,
  collections: string[] | null,
  nowMs: number
): PacksSummaryPayload {
  const out: Record<string, PacksSummaryStats> = {}
  for (const key of Object.keys(all.collections)) {
    if (collections && !collections.includes(key)) continue
    out[key] = restamp(all.collections[key], nowMs)
  }
  return { ...all, collections: out }
}
