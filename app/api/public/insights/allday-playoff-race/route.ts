// app/api/public/insights/allday-playoff-race/route.ts
//
// PUBLIC INSIGHTS — Road to the Super Bowl (NFL All Day). All 32 NFL teams: record, seed, status (champion | in | hunt |
// out), next playoff game, and their Moments' sales in the last 14 days beside the 14 before; plus past playoff runs.
// Backed by v_insights_allday_playoff_race + allday_playoff_runs (service role only; migration 20261225040954). No odds,
// no projection, no FMV, no confidence. Lives under /api/public/* so proxy.ts lets it through with no auth.
//
// Query params: sort=standings|momentum|sold (default standings) · alive=1 (only teams not yet out)
// The two reads fail separately: no teams = 503; no history = `runs: null` with `meta.runs_error: true`, never [].

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boundedRead } from "@/lib/api/bounded-read"
import { boardUnavailable } from "@/lib/insights/board-error"
import { fetchPlayoffRuns, fetchRaceTeams, isAlive, marketTotals, parseRaceSort, salesChange, sortTeams, statusLine } from "@/lib/insights/allday-playoff-race"

const LABEL = "insights/allday-playoff-race"

export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams
  const sort = parseRaceSort(sp.get("sort"))
  const aliveOnly = sp.get("alive") === "1"
  const [t, r] = await Promise.allSettled([
    boundedRead(fetchRaceTeams(supabase as never), LABEL, 8000),
    boundedRead(fetchPlayoffRuns(supabase as never), `${LABEL}/runs`, 8000),
  ])
  if (t.status === "rejected") return boardUnavailable(t.reason, LABEL)
  if (!t.value.data) return boardUnavailable(t.value.error, LABEL)
  const teams = t.value.data
  const runs = r.status === "fulfilled" ? r.value.data : null
  if (!runs) console.error(`[public/${LABEL}] past runs read failed`, r.status === "rejected" ? r.reason : r.value.error)

  const res = NextResponse.json({
    meta: {
      fetched_at: new Date().toISOString(),
      season: teams[0]?.season ?? null,
      standings_at: teams[0]?.standings_at ?? null,
      market_at: teams[0]?.market_at ?? null,
      alive: teams.filter(isAlive).length,
      market: marketTotals(teams),
      sales_change: "sales_14d ÷ sales_prev_14d − 1; null with fewer than 20 sales in the earlier fortnight",
      runs_error: runs == null,
      runs_basis: "NFL All Day editions that already sold in the 14 days before the Wild Card round, against the 14 days after the Super Bowl; price_ratio = median over editions with 2+ sales on each side. Past results, not a forecast.",
      filters: { sort, alive: aliveOnly },
    },
    rows: sortTeams(aliveOnly ? teams.filter(isAlive) : teams, sort).map((x) => ({ ...x, status_line: statusLine(x), sales_change: salesChange(x) })),
    runs,
  })
  // a missing panel is not cached for long: the next request should get it
  res.headers.set("Cache-Control", runs ? "public, s-maxage=900, stale-while-revalidate=120" : "public, s-maxage=30")
  return res
}
