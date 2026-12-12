// app/api/public/insights/big-nights/route.ts
//
// PUBLIC INSIGHTS — Top Shot Big Nights. One NBA game night: every player's box-score line beside his Top Shot
// market (Moments, cheapest live ask, Moment sales 7 days before tip-off vs 24 hours after). Backed by
// v_insights_topshot_nba_nights + v_insights_topshot_nba_night_dates (security_invoker = on, anon-granted;
// migrations 20261212154254 / 20261212154408), written hourly. No projections, no FMV, no confidence.
//
// Lives under /api/public/* so proxy.ts lets it through with no auth.
//
// Query params:
//   date=YYYY-MM-DD         a game night (ET). Absent: the latest night held. A date asked for but not held answers
//                           not_held: true with no rows — never another night's players.
//   sort=fantasy|pts|lift|floor   default fantasy (DraftKings scoring from the box score)
//   player=<text>           case- and accent-blind match on the player's name
//   limit=<1..500>          default 100
//
// CACHE: 10-minute s-maxage (the writer runs hourly; box scores land through the night).

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boundedRead } from "@/lib/api/bounded-read"
import { boardUnavailable } from "@/lib/insights/board-error"
import { textIncludes } from "@/lib/filter-match"
import { demandLift, fetchBigNights, parseNightDate, parseNightSort, sortNight, type BigNights } from "@/lib/insights/nba-nights-board"

export async function GET(req: NextRequest) {
  const startedAt = Date.now()
  const sp = new URL(req.url).searchParams
  const requested = parseNightDate(sp.get("date"))
  if (sp.get("date") && !requested) {
    return NextResponse.json({ error: "date must be YYYY-MM-DD", code: "bad_request" }, { status: 400 })
  }
  const sort = parseNightSort(sp.get("sort"))
  const player = String(sp.get("player") ?? "").trim().slice(0, 60)
  const limit = Math.max(1, Math.min(500, Number(sp.get("limit")) || 100))

  let result
  try {
    result = await boundedRead(fetchBigNights(supabase as never, requested), "insights/big-nights", 8000)
  } catch (e) {
    return boardUnavailable(e, "insights/big-nights")
  }
  if (result.error || !result.data) return boardUnavailable(result.error, "insights/big-nights")
  const { date, dates, rows: all, notHeld } = result.data as BigNights

  const matched = player ? all.filter((r) => textIncludes(r.player_name, player) || textIncludes(r.topshot_name ?? "", player)) : all
  const rows = sortNight(matched, sort).slice(0, limit).map((r) => ({ ...r, demand_lift: demandLift(r) }))

  const elapsedMs = Date.now() - startedAt
  console.log(`[public/insights/big-nights] date=${date ?? "-"} not_held=${notHeld} returned=${rows.length} sort=${sort} player=${player || "-"} elapsedMs=${elapsedMs}`)

  const res = NextResponse.json({
    meta: {
      fetched_at: new Date().toISOString(),
      source: "v_insights_topshot_nba_nights",
      date,
      not_held: notHeld,
      nights: dates.map((d) => ({ date: d.game_date, games: d.games, players: d.players, all_final: d.all_final, after_complete: d.after_complete })),
      demand_lift: "Moment sales in the 24 hours after tip-off ÷ the average day in the 7 days before; null with no sale before",
      // the night is read whole (≤ 1000), so the count is exact; truncated means the limit cut it
      total_rows: matched.length,
      returned_rows: rows.length,
      truncated: matched.length > rows.length,
      elapsed_ms: elapsedMs,
      filters: { date: requested, sort, player: player || null, limit },
    },
    rows,
  })
  res.headers.set("Cache-Control", "public, s-maxage=600, stale-while-revalidate=120")
  return res
}
