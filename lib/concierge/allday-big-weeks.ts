// lib/concierge/allday-big-weeks.ts
//
// The concierge's read of NFL All Day Big Weeks (/insights/allday-big-weeks, 2026-12-24). Same reader as the page
// (lib/insights/nfl-weeks-board.ts), so an answer and the board cannot disagree.
//
// ── HONESTY ────────────────────────────────────────────────────────────────
//   · A failed read is an ERROR payload, never an empty week.
//   · A malformed date is an error; a week not held is not_held — never the latest week under the asked-for date.
//   · A player named but absent played no counted game that week in RPC's box scores: the payload says that, so the
//     model cannot read "no rows" as "his Moments did not sell".
//   · Counts of sales, never a price move; no FMV, no confidence, no projection.

import { safeApiError } from "@/lib/api-error"
import { ALLDAY_ISSUANCE_ENDED_LABEL } from "@/lib/allday-final-supply"
import {
  MIN_BASELINE_SALES,
  fetchBigWeeks,
  matchesWeekQuery,
  nflWeekName,
  parseWeekDate,
  sortWeek,
  weekDemandLift,
  weekEditionHref,
  weekLine,
  weekMarketTotals,
  weekPlayerHref,
  weekSpan,
  type WeekBoardClient,
  type WeekSort,
} from "@/lib/insights/nfl-weeks-board"
import { errorKeepingCode } from "@/lib/error-keeping-code"

const LISTS: Record<string, WeekSort> = { offense: "offense", defense: "defense", lift: "lift", floor: "floor" }

export async function readAllDayBigWeeksForConcierge(
  db: WeekBoardClient,
  input: { date?: unknown; player?: unknown; list?: unknown; limit: number },
): Promise<string> {
  const rawDate = typeof input.date === "string" && input.date.trim() ? input.date : null
  const date = parseWeekDate(rawDate)
  if (rawDate && !date) return JSON.stringify({ status: "error", message: "date must be YYYY-MM-DD (any day of the game week)." })
  const sort = (typeof input.list === "string" && Object.hasOwn(LISTS, input.list) && LISTS[input.list]) || "offense"
  try {
    const r = await fetchBigWeeks(db, date)
    if (!r.data) throw errorKeepingCode(r.error, "big weeks read failed")
    const { week, weeks, rows, notHeld } = r.data
    const q = typeof input.player === "string" ? input.player.trim() : ""
    const matched = q ? rows.filter((x) => matchesWeekQuery(x, q)) : rows
    const cur = weeks.find((w) => w.week_start === week) ?? null
    return JSON.stringify({
      status: "ok",
      board: "allday_big_weeks",
      url: `/insights/allday-big-weeks${week ? `?week=${week}` : ""}`,
      week_start: week,
      week_name: cur ? nflWeekName(cur) : null,
      game_days: cur ? weekSpan(cur) : null,
      not_held: notHeld,
      weeks_held: weeks.map((w) => ({ week_start: w.week_start, name: nflWeekName(w), game_days: weekSpan(w) })),
      all_players_market: weekMarketTotals(rows),
      ranked_by: sort,
      rows_total: matched.length,
      ...(q && matched.length === 0 && !notHeld
        ? { player_note: `RPC's box scores hold no line for "${q}" that week (bye, injury, inactive, or not an NFL player). It says nothing about his Moments' sales.` }
        : {}),
      rows: sortWeek(matched, sort).slice(0, input.limit).map((x) => ({
        player: x.allday_name ?? x.player_name, position: x.position, team: x.team_abbr, opponent: x.opp_abbr, home: x.is_home,
        game_date: x.game_date, line: weekLine(x), fantasy_half_ppr: x.fp_half_ppr, defensive_big_plays: x.def_big_plays,
        allday_moments: x.editions, player_page: weekPlayerHref(x), cheapest_ask_usd: x.floor_ask,
        cheapest_edition: x.floor_external_id ? weekEditionHref(x.floor_external_id) : null,
        sales_7d_before: x.sales_before_7d, sales_48h_after: x.sales_after_48h, after_complete: x.after_complete, demand_lift: weekDemandLift(x),
      })),
      how_to_read: `Lines are official box-score facts; fantasy_half_ppr is the offensive line scored half-PPR (0 for a defender), defensive_big_plays = sacks + interceptions + defensive touchdowns. allday_moments 0 = no NFL All Day Moment, and none is coming there: issuance ended ${ALLDAY_ISSUANCE_ENDED_LABEL}. cheapest_ask_usd is today's lowest live listing across his editions, whichever week is asked for; null = none listed. demand_lift = sales_48h_after ÷ (sales_7d_before ÷ 7 × 2); null with fewer than ${MIN_BASELINE_SALES} sales in the week before, because the counts are too small for a multiple — give the counts instead. Compare it with all_players_market.lift, the same multiple for everyone who played. after_complete false = the 48 hours are not over, so say 'so far'. These are sale COUNTS, often a handful: never call a reaction a price move or a trend.`,
    })
  } catch (err) {
    return JSON.stringify({ status: "error", message: safeApiError(err, "Big Weeks could not be loaded").error })
  }
}
