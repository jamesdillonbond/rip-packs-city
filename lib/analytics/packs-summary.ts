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
// So the route asks for ALL collections, keeps that answer ten minutes, and
// picks the requested collections out of it.
//
// EQUIVALENCE, proven on production 11:50 AM PT 2026-12-24, not assumed: for
// every key in the all-collections answer (allday, golazos, pinnacle, topshot)
// the single-collection call equalled the picked entry; a two-key call equalled
// the two picked entries; a key the function does not answer ('ufc',
// 'nba_top_shot') gave `{}` both ways.
//
// Three things this file must keep true:
//  - A FAILED READ THROWS. `unstable_cache` stores a resolved value and never a
//    rejection, so a failure is never kept for ten minutes as an answer.
//  - `minutes_since_refresh` is derived when the answer is SERVED, from each
//    collection's own `last_refresh`. Kept as the database computed it, it
//    would read up to ten minutes young on every cache hit.
//  - A kept answer has a last day. `unstable_cache` goes on serving the old
//    value while a background refresh fails, with nothing to say so; past
//    MAX_KEPT_AGE_MS the route answers an error instead of an old count.

import { unstable_cache } from "next/cache"
import { supabaseAdmin } from "@/lib/supabase"
import { rpcWithRetry } from "@/lib/analytics/rpc-with-retry"

export type PacksSummaryStats = Record<string, unknown>

export interface PacksSummaryPayload {
  collections: Record<string, PacksSummaryStats>
  as_of?: string
  note?: string
}

export const PACKS_SUMMARY_KEEP_SECONDS = 600
export const MAX_KEPT_AGE_MS = 60 * 60 * 1000

function isPayload(v: unknown): v is PacksSummaryPayload {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false
  const c = (v as { collections?: unknown }).collections
  return !!c && typeof c === "object" && !Array.isArray(c)
}

async function readAllCollections(): Promise<PacksSummaryPayload> {
  const t0 = Date.now()
  const { data, error } = await rpcWithRetry<unknown>(supabaseAdmin, "analytics_packs_summary", {
    p_collections: null,
  })
  if (error) {
    const code = (error as { code?: string }).code
    throw new Error(`analytics_packs_summary failed${code ? ` (${code})` : ""}: ${error.message}`)
  }
  if (!isPayload(data)) {
    throw new Error("analytics_packs_summary answered without a collections object")
  }
  console.log(
    `[analytics/packs/summary] shared read ok elapsed=${Date.now() - t0}ms keys=${Object.keys(data.collections).join(",")}`
  )
  return data
}

const keptRead = unstable_cache(readAllCollections, ["analytics-packs-summary-all-v1"], {
  revalidate: PACKS_SUMMARY_KEEP_SECONDS,
})

// Requests that arrive together on one instance share one read instead of
// starting one each (the post-deploy case: five panels, one cold cache).
let inFlight: Promise<PacksSummaryPayload> | null = null

export function readPacksSummaryAll(): Promise<PacksSummaryPayload> {
  if (!inFlight) {
    inFlight = keptRead().finally(() => {
      inFlight = null
    })
  }
  return inFlight
}

/** How old the kept answer is, or null when it carries no readable `as_of`. */
export function keptAgeMs(all: PacksSummaryPayload, nowMs: number): number | null {
  const at = typeof all.as_of === "string" ? Date.parse(all.as_of) : NaN
  return Number.isFinite(at) ? nowMs - at : null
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
