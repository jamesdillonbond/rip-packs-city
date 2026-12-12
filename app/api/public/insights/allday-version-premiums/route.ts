// app/api/public/insights/allday-version-premiums/route.ts
//
// PUBLIC INSIGHTS — NFL All Day Version Premiums (2026-12-11): JSON twin of /insights/allday-version-premiums.
// Each scarcer version of a play priced by its median sale over 180 days against the widest-mint version's
// median (both sides ≥ 3 sales). The read lives in lib/insights/allday-version-premiums.ts. A failed read is
// boardUnavailable, never an empty board.
//
// CACHE: 1-hour s-maxage.

import { NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boardUnavailable } from "@/lib/insights/board-error"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import {
  ALLDAY_VERSION_PREMIUMS_DAYS,
  ALLDAY_VERSION_PREMIUMS_METHOD,
  ALLDAY_VERSION_PREMIUMS_MIN_SALES,
  fetchAllDayVersionPremiums,
} from "@/lib/insights/allday-version-premiums"

export async function GET() {
  const startedAt = Date.now()
  let payload
  try {
    payload = await withBoardBudget(fetchAllDayVersionPremiums(supabase), "allday-version-premiums")
  } catch (e) {
    return boardUnavailable(e, "insights/allday-version-premiums")
  }
  const res = NextResponse.json({
    meta: {
      fetched_at: payload.fetchedAt,
      source: "get_allday_version_premiums",
      elapsed_ms: Date.now() - startedAt,
      rows_total: payload.rows.length,
      window_days: ALLDAY_VERSION_PREMIUMS_DAYS,
      min_sales_each_side: ALLDAY_VERSION_PREMIUMS_MIN_SALES,
      method: ALLDAY_VERSION_PREMIUMS_METHOD,
    },
    summary: payload.summary,
    rows: payload.rows,
  })
  res.headers.set("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=600")
  return res
}
