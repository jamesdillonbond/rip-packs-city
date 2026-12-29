// The Analytics sales summary, kept per window and collection.
//
// analytics_sales_summary(p_start_at, p_end_at, p_collections) is quick while the
// database has served it recently and runs into the statement timeout when it
// has not: 6 failed reads in the 23 hours to 11:55 AM PT 2026-12-25, each a
// "canceling statement due to statement timeout" a few minutes after a deploy,
// on five different deployments. The visitor got a failed Sales panel.
//
// Each answer the Analytics pages ask for is now kept: served at once for up to
// an hour, refreshed behind the request once it is ten minutes old, and, when a
// fresh read fails, served for up to six hours with its own time. The kept copy
// survives a deploy. The mechanics and their reasons: lib/analytics/kept-read.ts.
//
// What this file must keep true:
//  - A FAILED READ THROWS, and so does an answer with no numeric `total_sales`
//    (the function builds it from COUNT(*), so a real answer always has one).
//    Nothing else is ever kept, so an empty stand-in cannot become the market.
//  - The answer carries `as_of`, the time it was READ, stamped here once and
//    never again. The Sales dashboard prints it ("Sales figures as of ..."),
//    which is the condition kept-read.ts sets for serving a last answer at all.
//  - A window that ends "now" ends at the time of the read. A kept answer for
//    the last 7 days is the 7 days before its `as_of`, which is what the stamp
//    on screen says.
//  - The windows longer than 90 days (2026-12-28) come from the database's own
//    stored answers first (analytics_answer_store, refreshed by pg_cron every
//    twelve hours; a closed year every three days). Read live they are one to
//    four million sales: "All time" took 55.6 s against a 30 s limit, so it
//    failed every time. A stored answer carries the time it was read, and is
//    not a "last answer": nothing failed. With none young enough the read is
//    live, as before.
//  - Only what the Analytics pages ask for is kept: a known window, and every
//    collection or ONE collection key the registry knows. Anything else is read
//    directly, so made-up keys cannot fill the cache. 7 windows by 10 = 70 keys
//    at most.

import { keptReader } from "@/lib/analytics/kept-read"
import { supabaseAdmin } from "@/lib/supabase"
import { rpcWithRetry } from "@/lib/analytics/rpc-with-retry"
import {
  ALLOWED_WINDOWS,
  priorPeriodPredatesSalesFloor,
  unknownAnalyticsCollections,
  windowRange,
  type LoanWindow,
} from "@/lib/analytics/window"
import type { SalesSummaryResponse } from "@/lib/analytics-types"

export const SALES_SUMMARY_KEEP_SECONDS = 600
export const MAX_KEPT_AGE_MS = 60 * 60 * 1000
/** How old the last answer may be when it stands in for a failed read. */
export const LAST_ANSWER_MS = 6 * 60 * 60 * 1000

const ALL = "all"
const SEP = "|"

function isPayload(v: unknown): v is SalesSummaryResponse {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false
  return typeof (v as { total_sales?: unknown }).total_sales === "number"
}

/** When the answer was read, or null: an answer that cannot say is never served from the kept copy. */
function readAtMs(v: { as_of?: unknown }): number | null {
  const at = typeof v.as_of === "string" ? Date.parse(v.as_of) : NaN
  return Number.isFinite(at) ? at : null
}

async function readFromDatabase(window: LoanWindow, collections: string[] | null): Promise<SalesSummaryResponse> {
  const t0 = Date.now()
  const range = windowRange(window)
  // Always an explicit end: for window=all windowRange has none, and the function
  // only computes the earlier period when both bounds are set.
  const endISO = range.endISO ?? new Date().toISOString()
  const { data, error } = await rpcWithRetry<unknown>(supabaseAdmin, "analytics_sales_summary", {
    p_start_at: range.startISO,
    p_end_at: endISO,
    p_collections: collections,
  })
  if (error) {
    const code = (error as { code?: string }).code
    throw new Error(`analytics_sales_summary failed${code ? ` (${code})` : ""}: ${error.message}`)
  }
  if (!isPayload(data)) {
    throw new Error("analytics_sales_summary answered without total_sales")
  }
  console.log(
    `[analytics/sales/summary] read ok window=${window} collections=${collections?.join(",") ?? ALL} elapsed=${Date.now() - t0}ms total_sales=${data.total_sales}`
  )
  // 2026-12-24: the function never reads `sales` before its floor, so an earlier
  // period that starts before it is not a baseline (WINDOW = 2025 published
  // "+129,999.7% sale count" against 2024). Drop the comparison, keep the
  // period's own figures. null is what the dashboard already draws as no chip.
  const body = priorPeriodPredatesSalesFloor(range.startISO, endISO) ? { ...data, prior_period: null } : data
  return { ...body, as_of: new Date().toISOString() }
}

/** Read whole years or more; the database keeps these answers (see the header). */
export const STORED_WINDOWS: readonly LoanWindow[] = ["ytd", "y2026", "y2025", "all"]

/** The database's stored answer for a long window, or null when it has none it would still serve. */
async function readStored(window: LoanWindow, collections: string[] | null): Promise<SalesSummaryResponse | null> {
  const { data, error } = await rpcWithRetry<unknown>(supabaseAdmin, "analytics_sales_summary_stored", {
    p_window: window,
    p_collection: collections?.[0] ?? ALL,
  })
  if (error) {
    console.warn(`[analytics/sales/summary] stored answer unreadable, reading live: ${error.message}`)
    return null
  }
  if (!isPayload(data) || readAtMs(data) === null) return null
  const range = windowRange(window)
  const endISO = range.endISO ?? data.as_of ?? null
  return priorPeriodPredatesSalesFloor(range.startISO, endISO) ? { ...data, prior_period: null } : data
}

const reader = keptReader<SalesSummaryResponse>({
  cacheKey: "analytics-sales-summary-v1",
  label: "analytics/sales/summary",
  keepSeconds: SALES_SUMMARY_KEEP_SECONDS,
  maxAgeMs: MAX_KEPT_AGE_MS,
  read: (key) => {
    const [window, collection] = key.split(SEP)
    return readFromDatabase(window as LoanWindow, collection === ALL ? null : [collection])
  },
  readAtMs,
  lastAnswerMs: LAST_ANSWER_MS,
})

/** True for an answer past its last day: the reader only hands one back when the fresh read failed. */
export function isLastAnswer(v: { as_of?: unknown; source?: unknown }, nowMs: number): boolean {
  if (v.source === "stored") return false
  const at = readAtMs(v)
  return at !== null && nowMs - at > MAX_KEPT_AGE_MS
}

/** The key a request is kept under, or null when its answer is not kept (see the header). */
export function keptKeyFor(window: LoanWindow, collections: string[] | null): string | null {
  if (!ALLOWED_WINDOWS.includes(window)) return null
  if (!collections) return `${window}${SEP}${ALL}`
  if (collections.length !== 1) return null
  const key = collections[0]
  // "all" as a collection key is not the all-collections request, and a key holding the separator names nothing.
  if (key === ALL || key.includes(SEP) || unknownAnalyticsCollections([key]).length > 0) return null
  return `${window}${SEP}${key}`
}

/**
 * Kept up to MAX_KEPT_AGE_MS for a request the Analytics pages make, freshly read otherwise. When the read
 * fails: the last answer if it is inside LAST_ANSWER_MS (see `isLastAnswer`), otherwise it throws.
 */
export async function readSalesSummary(window: LoanWindow, collections: string[] | null): Promise<SalesSummaryResponse> {
  const key = keptKeyFor(window, collections)
  if (key !== null && STORED_WINDOWS.includes(window)) {
    const stored = await readStored(window, collections)
    if (stored) return stored
  }
  return key === null ? readFromDatabase(window, collections) : reader(key)
}
