// The database's own stored answers for four of the five Sales panels (2026-12-29).
//
// The volume series, top buyers, top sellers and biggest sales read one to four million
// sales on a window longer than 90 days: 16 to 30 s each at 9:22 PM PT 2026-12-28, and the
// buyers board failed outright. pg_cron keeps those answers in analytics_answer_store, the
// open windows once a day and a closed year every three days. The summary has its own reader
// (lib/analytics/sales-summary.ts).
//
// What this file must keep true:
//  - ONLY THE REQUEST THE DASHBOARD MAKES IS ANSWERED FROM THE STORE. The caller says whether
//    its other arguments (bucket, limit, minimum volume) are the stored ones; anything else is
//    read live, so a stored top 25 never stands in for a top 100.
//  - The answer carries `as_of`, the time it was READ. The dashboard prints the oldest one.
//  - null means "none young enough" or "could not read it": the caller reads live. It is never
//    an empty board.

import { supabaseAdmin } from "@/lib/supabase"
import { rpcWithRetry } from "@/lib/analytics/rpc-with-retry"
import { STORED_WINDOWS, keptKeyFor } from "@/lib/analytics/sales-summary"
import type { LoanWindow } from "@/lib/analytics/window"

export type StoredSalesPanel = "sales_timeseries" | "sales_buyers" | "sales_sellers" | "sales_top_moves"

export interface StoredPanelAnswer<Row> {
  rows: Row[]
  as_of: string
}

export async function readStoredSalesPanel<Row>(
  kind: StoredSalesPanel,
  window: LoanWindow,
  collections: string[] | null
): Promise<StoredPanelAnswer<Row> | null> {
  if (!STORED_WINDOWS.includes(window) || keptKeyFor(window, collections) === null) return null
  const { data, error } = await rpcWithRetry<unknown>(supabaseAdmin, "analytics_sales_answer_stored", {
    p_kind: kind,
    p_window: window,
    p_collection: collections?.[0] ?? "all",
  })
  if (error) {
    console.warn(`[analytics/sales] stored ${kind} unreadable, reading live: ${error.message}`)
    return null
  }
  const v = data as { rows?: unknown; as_of?: unknown } | null
  if (!v || !Array.isArray(v.rows) || typeof v.as_of !== "string" || !Number.isFinite(Date.parse(v.as_of))) return null
  return { rows: v.rows as Row[], as_of: v.as_of }
}
