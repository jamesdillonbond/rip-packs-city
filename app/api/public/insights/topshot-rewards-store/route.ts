// app/api/public/insights/topshot-rewards-store/route.ts
//
// PUBLIC INSIGHTS — What a Trade Ticket buys (NBA Top Shot rewards store). Editions sold for Trade Tickets in the last 7 days:
// the latest ticket price, how many sold, lowest ask, average of the last 10 sales, and dollars of Moment per ticket. Backed by
// v_insights_topshot_store + _summary (service role only; migration 20261225052524). No buyer, no FMV, no confidence. Lives
// under /api/public/* so proxy.ts lets it through with no auth.
//
// Query params: sort=value|bought|recent (default value) · limit 1..200 (default 60)
// The two reads fail separately: no rows read = 503; no totals = `meta.totals: null` with `meta.totals_error: true`.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boundedRead } from "@/lib/api/bounded-read"
import { boardUnavailable } from "@/lib/insights/board-error"
import { STORE_LIST_SIZE, fetchStoreRows, fetchStoreSummary, parseStoreSort } from "@/lib/insights/topshot-rewards-store"

const LABEL = "insights/topshot-rewards-store"

export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams
  const sort = parseStoreSort(sp.get("sort"))
  const asked = Number.parseInt(sp.get("limit") ?? "", 10)
  const limit = Number.isFinite(asked) ? Math.min(Math.max(asked, 1), 200) : STORE_LIST_SIZE
  const [r, s] = await Promise.allSettled([
    boundedRead(fetchStoreRows(supabase as never, sort, limit), LABEL, 8000),
    boundedRead(fetchStoreSummary(supabase as never), `${LABEL}/totals`, 8000),
  ])
  if (r.status === "rejected") return boardUnavailable(r.reason, LABEL)
  if (!r.value.data) return boardUnavailable(r.value.error, LABEL)
  const totals = s.status === "fulfilled" ? s.value.data : null
  if (!totals) console.error(`[public/${LABEL}] totals read failed`, s.status === "rejected" ? s.reason : s.value.error)

  const res = NextResponse.json({
    meta: {
      fetched_at: new Date().toISOString(),
      sort,
      limit,
      window: "last 7 days",
      totals,
      totals_error: totals == null,
      basis: "tickets = the latest price paid in the store, a count of Trade Tickets. worth_usd = the lower of the lowest ask and the average of the last 10 sales, null when either is missing. usd_per_ticket = worth_usd / tickets. A collector's own shelf is personal, so a row is not an offer.",
    },
    rows: r.value.data,
  })
  res.headers.set("Cache-Control", totals ? "public, s-maxage=600, stale-while-revalidate=120" : "public, s-maxage=30")
  return res
}
