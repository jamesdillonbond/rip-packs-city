// app/api/rtr/picks/today/route.ts
//
// Returns tonight's recommended Road to the Ring pick — the single
// highest-implied-probability moneyline across nba_games rows whose odds
// were refreshed within the last 90 minutes. Reads from `nba_games`
// directly via supabaseAdmin, so the handler itself checks no session. It is
// not on proxy.ts's public list, though: a signed-out caller is answered 401
// by the proxy before this runs (read live 2026-12-24).
// When no fresh odds exist (off-night, off-season, sync-nba-odds outage)
// the route returns picks: [] with message: "no_fresh_odds" so the UI can
// render the graceful fallback card.
//
// 2026-12-24: when the READ fails the route answers through apiErrorResponse
// (a timeout is a retryable 503), never "no_fresh_odds". Before this, a failed
// read and a quiet slate were the same 200, so the page said "No game odds
// available right now" out of a database timeout.

import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { pickTonightsBest } from "@/lib/rtr-picks"
import { apiErrorResponse } from "@/lib/api-error"

export const dynamic = "force-dynamic"

const ROUTE_HEADERS: Record<string, string> = { "X-RPC-Route": "rtr-picks-today" }

export async function GET() {
  let top: Awaited<ReturnType<typeof pickTonightsBest>>
  try {
    top = await pickTonightsBest(supabaseAdmin, { freshnessMin: 90 })
  } catch (e) {
    return apiErrorResponse(e, "rtr/picks/today", "Tonight's pick isn't available right now.")
  }
  if (!top) {
    return NextResponse.json(
      {
        picks: [],
        message: "no_fresh_odds",
        note:
          "No game odds in the last 90 minutes. Cron pulls every 60 min during NBA active hours; check back closer to tipoff.",
      },
      { headers: ROUTE_HEADERS },
    )
  }
  return NextResponse.json(
    {
      picks: [
        {
          gameId: top.gameId,
          homeTeam: top.homeTeam,
          awayTeam: top.awayTeam,
          recommendedSide: top.recommendedSide,
          impliedProbability: top.impliedProbability,
          rationale: top.rationale,
          homeML: top.homeML,
          awayML: top.awayML,
          tipoffAt: top.tipoffAt,
          bookmaker: top.bookmaker,
          oddsLastSyncedAt: top.oddsLastSyncedAt,
        },
      ],
    },
    { headers: ROUTE_HEADERS },
  )
}
