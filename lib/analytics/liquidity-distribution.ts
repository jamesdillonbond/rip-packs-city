// The Analytics liquidity panel, kept per collection.
//
// analytics_liquidity_distribution(p_collections) asks the snapshot history for
// the newest row of every edition in the collection: 54,020 blocks a call on
// average over 14,017 calls, 4.1 s mean (pg_stat_statements, read 12-24), and a
// cold call after a deploy often ran into the statement timeout (8 in 5.5 hours
// on 12-24; the only error-level path in the 25 minutes to 1:24 PM that day).
//
// Unlike the pack summary (lib/analytics/packs-summary.ts) it filters to the
// collection BEFORE it probes, so one all-collections read would cost the sum of
// them and gain nothing. Instead each collection's answer is kept: served at
// once for up to four hours and refreshed behind the request once it is ten minutes
// old, so a reader waits for the walk only when nothing young enough is kept.
// The kept copy is shared across regions and survives a deploy (seen on the pack
// summary: kept 1:09 PM, served from two other regions on the next deployment at
// 1:16 PM with no new read). The mechanics: lib/analytics/kept-read.ts.
//
// 2026-12-28: the read is now analytics_liquidity_distribution_stored, one stored
// row refreshed hourly by pg_cron (analytics_answer_store). It serves an answer up
// to three hours old and otherwise does the walk itself, so MAX_KEPT_AGE_MS is
// that limit plus the hour an answer may then be kept here.
//
// What this file must keep true:
//  - A FAILED READ THROWS, and so does an answer with no `rows` list. Until
//    12-24 a null answer became
//    `{ rows: [] }`, which the panel renders as "this collection has no
//    editions": an empty market out of an answer nobody could read.
//  - The answer carries the database's own `as_of`, the time it was READ. It is
//    never restamped, so a kept answer says how old it is; one with no readable
//    `as_of` cannot, and is read fresh every time instead of served from the
//    kept copy.
//  - 2026-12-25: when the fresh read FAILS, the last answer is served for up to
//    LAST_ANSWER_MS, with its own `as_of`. The heatmap card prints that time
//    ("As of ..."), which is the condition for doing this at all, and the route
//    keeps such an answer one minute at the CDN. Why: lib/analytics/kept-read.ts.
//  - Only what the Analytics tab asks for is kept: every collection, or ONE
//    collection key the registry knows. Any other request is read directly, so a
//    stream of made-up keys cannot fill the cache.

import { keptReader } from "@/lib/analytics/kept-read"
import { supabaseAdmin } from "@/lib/supabase"
import { rpcWithRetry } from "@/lib/analytics/rpc-with-retry"
import { unknownAnalyticsCollections } from "@/lib/analytics/window"
import type { LiquidityDistributionResponse } from "@/lib/analytics-types"

export const LIQUIDITY_KEEP_SECONDS = 600
export const MAX_KEPT_AGE_MS = 4 * 60 * 60 * 1000
/** How old the last answer may be when it stands in for a failed read. The bands move with repricing, a few editions an hour. */
export const LAST_ANSWER_MS = 6 * 60 * 60 * 1000

const ALL = "all"

function isPayload(v: unknown): v is LiquidityDistributionResponse {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false
  return Array.isArray((v as { rows?: unknown }).rows)
}

/** When the answer was read, or null: an answer that cannot say is never served from the kept copy. */
function readAtMs(v: LiquidityDistributionResponse): number | null {
  const at = typeof v.as_of === "string" ? Date.parse(v.as_of) : NaN
  return Number.isFinite(at) ? at : null
}

async function readFromDatabase(collections: string[] | null): Promise<LiquidityDistributionResponse> {
  const t0 = Date.now()
  const { data, error } = await rpcWithRetry<unknown>(supabaseAdmin, "analytics_liquidity_distribution_stored", {
    p_collections: collections,
  })
  if (error) {
    const code = (error as { code?: string }).code
    throw new Error(`analytics_liquidity_distribution failed${code ? ` (${code})` : ""}: ${error.message}`)
  }
  if (!isPayload(data)) {
    throw new Error("analytics_liquidity_distribution answered without rows")
  }
  console.log(
    `[analytics/fmv/liquidity-distribution] read ok collections=${collections?.join(",") ?? ALL} elapsed=${Date.now() - t0}ms rows=${data.rows.length}`
  )
  return data
}

const reader = keptReader<LiquidityDistributionResponse>({
  cacheKey: "analytics-liquidity-distribution-v1",
  label: "analytics/fmv/liquidity-distribution",
  keepSeconds: LIQUIDITY_KEEP_SECONDS,
  maxAgeMs: MAX_KEPT_AGE_MS,
  read: (key) => readFromDatabase(key === ALL ? null : [key]),
  readAtMs,
  lastAnswerMs: LAST_ANSWER_MS,
})

/** True for an answer past its last day: the reader only hands one back when the fresh read failed. */
export function isLastAnswer(v: LiquidityDistributionResponse, nowMs: number): boolean {
  const at = readAtMs(v)
  return at !== null && nowMs - at > MAX_KEPT_AGE_MS
}

/** The key a request is kept under, or null when its answer is not kept (see the header). */
export function keptKeyFor(collections: string[] | null): string | null {
  if (!collections) return ALL
  if (collections.length !== 1) return null
  const key = collections[0]
  // "all" as a collection key is not the all-collections request.
  if (key === ALL || unknownAnalyticsCollections([key]).length > 0) return null
  return key
}

/**
 * Kept up to MAX_KEPT_AGE_MS for a request the Analytics tab makes, freshly read otherwise. When the read
 * fails: the last answer if it is inside LAST_ANSWER_MS (see `isLastAnswer`), otherwise it throws.
 */
export function readLiquidityDistribution(collections: string[] | null): Promise<LiquidityDistributionResponse> {
  const key = keptKeyFor(collections)
  return key === null ? readFromDatabase(collections) : reader(key)
}
