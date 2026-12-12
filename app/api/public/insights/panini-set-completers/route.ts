// app/api/public/insights/panini-set-completers/route.ts
//
// PUBLIC INSIGHTS — Panini Set Completers (2026-12-11): JSON twin of /insights/panini-set-completers. Every
// Panini set (one product's set name) ranked by collectors holding a card of every player in it. The read
// lives in lib/insights/panini-set-completers.ts. A failed read is boardUnavailable, never an empty board.
// Counts are FLOORS (owners read from Panini's serial pages; a serial not yet read cannot add to a holder).
//
// Query params: limit=<1..1000> (default 300; a malformed value is a 400); set=<set or product name, partial>; sport=<exact>.
// CACHE: 1-hour s-maxage (the table is rebuilt once a day, 3:11 AM PT).

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boardUnavailable } from "@/lib/insights/board-error"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import {
  PANINI_SET_COMPLETERS_LIMIT,
  PANINI_SET_COMPLETERS_METHOD,
  fetchPaniniSetCompleters,
} from "@/lib/insights/panini-set-completers"

export async function GET(req: NextRequest) {
  const startedAt = Date.now()
  const raw = new URL(req.url).searchParams.get("limit")
  let limit = PANINI_SET_COMPLETERS_LIMIT
  if (raw != null && raw !== "") {
    if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 1000) {
      return NextResponse.json({ error: "limit must be 1..1000" }, { status: 400 })
    }
    limit = Number(raw)
  }
  // 2026-12-11 evening: optional filters — set (set or product name, partial) and sport (exact, e.g. Soccer).
  const params = new URL(req.url).searchParams
  const set = (params.get("set") ?? "").trim().slice(0, 80) || null
  const sport = (params.get("sport") ?? "").trim().slice(0, 40) || null
  let payload
  try {
    payload = await withBoardBudget(fetchPaniniSetCompleters(supabase, limit, { set, sport }), "panini-set-completers")
  } catch (e) {
    return boardUnavailable(e, "insights/panini-set-completers")
  }
  const res = NextResponse.json({
    meta: {
      fetched_at: new Date().toISOString(),
      source: "panini_set_completers",
      elapsed_ms: Date.now() - startedAt,
      computed_at: payload.computedAt,
      sets_total: payload.setsTotal,
      counts_are_floors: true,
      method: PANINI_SET_COMPLETERS_METHOD,
      filters: { limit, set, sport },
    },
    rows: payload.rows,
  })
  res.headers.set("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=600")
  return res
}
