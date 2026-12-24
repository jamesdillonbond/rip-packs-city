// app/api/public/insights/allday-big-weeks/route.ts
//
// PUBLIC INSIGHTS — NFL All Day Big Weeks. One NFL game week (Tuesday–Monday): every player's box-score line beside his
// All Day market (Moments, cheapest live ask, Moment sales 7 days before kickoff vs 48 hours after). Backed by
// v_insights_allday_nfl_weeks + v_insights_allday_nfl_week_dates (service role only; migration 20261224155259),
// written hourly. No projections, no FMV, no confidence.
//
// Lives under /api/public/* so proxy.ts lets it through with no auth.
//
// Query params:
//   week=YYYY-MM-DD                 any day in a game week. Absent: the latest week held. A week asked for but not held
//                                   answers not_held: true with no rows — never another week's players.
//   sort=offense|defense|lift|floor default offense (half-PPR fantasy points of the line)
//   player=<text>                   case- and accent-blind match on the player's name, or a team abbreviation (KC)
//   with_moments=1                  only players who have an All Day Moment
//   limit=<1..1500>                 default 100
//
// CACHE: 10-minute s-maxage (the writer runs hourly).

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boundedRead } from "@/lib/api/bounded-read"
import { boardUnavailable } from "@/lib/insights/board-error"
import {
  fetchBigWeeks,
  matchesWeekQuery,
  nflWeekName,
  parseWeekDate,
  parseWeekSort,
  sortWeek,
  weekDemandLift,
  weekLine,
  weekMarketTotals,
  type BigWeeks,
} from "@/lib/insights/nfl-weeks-board"

export async function GET(req: NextRequest) {
  const startedAt = Date.now()
  const sp = new URL(req.url).searchParams
  const requested = parseWeekDate(sp.get("week"))
  if (sp.get("week") && !requested) {
    return NextResponse.json({ error: "week must be YYYY-MM-DD", code: "bad_request" }, { status: 400 })
  }
  const sort = parseWeekSort(sp.get("sort"))
  const player = String(sp.get("player") ?? "").trim().slice(0, 60)
  const withMoments = sp.get("with_moments") === "1"
  const limit = Math.max(1, Math.min(1500, Number(sp.get("limit")) || 100))

  let result
  try {
    result = await boundedRead(fetchBigWeeks(supabase as never, requested), "insights/allday-big-weeks", 8000)
  } catch (e) {
    return boardUnavailable(e, "insights/allday-big-weeks")
  }
  if (result.error || !result.data) return boardUnavailable(result.error, "insights/allday-big-weeks")
  const { week, weeks, rows: all, notHeld } = result.data as BigWeeks

  const matched = all.filter((r) => (!withMoments || r.editions > 0) && (!player || matchesWeekQuery(r, player)))
  const rows = sortWeek(matched, sort).slice(0, limit).map((r) => ({ ...r, line: weekLine(r), demand_lift: weekDemandLift(r) }))

  const elapsedMs = Date.now() - startedAt
  console.log(`[public/insights/allday-big-weeks] week=${week ?? "-"} not_held=${notHeld} returned=${rows.length} sort=${sort} player=${player || "-"} elapsedMs=${elapsedMs}`)

  const res = NextResponse.json({
    meta: {
      fetched_at: new Date().toISOString(),
      source: "v_insights_allday_nfl_weeks",
      week,
      not_held: notHeld,
      weeks: weeks.map((d) => ({ week: d.week_start, name: nflWeekName(d), first_game: d.first_game, last_game: d.last_game, games: d.games, players: d.players, after_complete: d.after_complete })),
      market: weekMarketTotals(all),
      demand_lift: "Moment sales in the 48 hours after kickoff ÷ two average days of the 7 before; null with fewer than 5 sales before",
      // the week is read whole, so the count is exact; truncated means the limit cut it
      total_rows: matched.length,
      returned_rows: rows.length,
      truncated: matched.length > rows.length,
      elapsed_ms: elapsedMs,
      filters: { week: requested, sort, player: player || null, with_moments: withMoments, limit },
    },
    rows,
  })
  res.headers.set("Cache-Control", "public, s-maxage=600, stale-while-revalidate=120")
  return res
}
