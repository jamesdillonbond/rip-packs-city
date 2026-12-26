// lib/concierge/allday-playoff-race.ts
//
// The concierge's read of Road to the Super Bowl (/insights/allday-playoff-race, 2026-12-24). Same readers as the page.
// Honesty: a failed team read is an ERROR payload; a failed history read is `past_runs: null` with a note, never []; the
// history is past results and names no team to buy.

import { safeApiError } from "@/lib/api-error"
import { textIncludes } from "@/lib/filter-match"
import {
  changeWords, fetchPlayoffRuns, fetchRaceTeams, isAlive, marketTotals, parseRaceSort, priceTally, recordLine, runSeasons, salesChange, sortTeams,
  statusLine, teamHref, type RaceClient,
} from "@/lib/insights/allday-playoff-race"
import { errorKeepingCode } from "@/lib/error-keeping-code"

export async function readAllDayPlayoffRaceForConcierge(db: RaceClient, input: { team?: unknown; list?: unknown; limit: number }): Promise<string> {
  try {
    const [t, r] = await Promise.all([fetchRaceTeams(db), fetchPlayoffRuns(db)])
    if (!t.data) throw errorKeepingCode(t.error, "playoff race read failed")
    const q = typeof input.team === "string" ? input.team.trim().toLowerCase() : ""
    const abbr = q === "was" ? "wsh" : q
    const named = q ? t.data.filter((x) => x.team_abbr.toLowerCase() === abbr || textIncludes(x.team_name, q)) : null
    const rows = named ?? sortTeams(t.data.filter(isAlive), parseRaceSort(input.list)).slice(0, Math.max(input.limit, 14))
    const seasons = r.data ? runSeasons(r.data) : null
    const market = marketTotals(t.data)
    return JSON.stringify({
      status: "ok",
      board: "allday_playoff_race",
      url: "/insights/allday-playoff-race",
      season: t.data[0]?.season ?? null,
      standings_at: t.data[0]?.standings_at ?? null,
      teams_alive: t.data.filter(isAlive).length,
      // Both halves of the league: with only teams_alive the bot said "none has been eliminated" while 14 were out (12-24).
      teams_out: t.data.filter((x) => !isAlive(x)).length,
      rows_scope: named ? "the teams asked about" : "only teams still alive; the teams that are out are not listed",
      all_teams_market: market ? { ...market, change: market.change != null ? changeWords(market.change) : null } : null,
      ...(named && named.length === 0 ? { team_note: `No NFL team matches "${q}".` } : {}),
      rows: rows.map((x) => {
        const c = salesChange(x)
        return {
          team: x.team_name, record: recordLine(x), conference: x.conference, seed: x.seed, status: x.status, status_line: statusLine(x),
          moments_sold_14d: x.sales_14d, moments_sold_prev_14d: x.sales_prev_14d, change: c != null ? changeWords(c) : null, spent_usd_14d: x.volume_14d,
          cheapest_ask_usd: x.floor_ask, team_page: teamHref(x),
        }
      }),
      past_runs: seasons
        ? {
            measures: "price, not sales",
            champion_price_vs_teams_that_missed: priceTally(seasons, "champion", "missed"),
            other_playoff_teams_price_vs_teams_that_missed: priceTally(seasons, "playoff", "missed"),
            seasons: seasons.map((s) => ({ super_bowl: s.super_bowl, ...s.groups })),
          }
        : null,
      ...(seasons ? {} : { past_runs_note: "The past seasons could not be read; say so, and draw no conclusion about them." }),
      how_to_read: "Records, seeds and status are the league's; status 'hunt' = not decided, 'in' = a playoff place is clinched or still playing in January, 'out' = eliminated or beaten. A team's Moments are the ones showing that team, not its current roster. Compare a team's change with all_teams_market.change. past_runs: price_ratio is the median price change (1.14 = 14% higher) of Moments that already traded before the playoffs, from the 14 days before the Wild Card round to the 14 days after the Super Bowl; the tallies count seasons and are about price only. These are past results with small samples and nobody knows the champion beforehand: NEVER present them as a reason to buy a team, and never predict a winner or a price.",
    })
  } catch (err) {
    return JSON.stringify({ status: "error", message: safeApiError(err, "The playoff race could not be loaded").error })
  }
}
