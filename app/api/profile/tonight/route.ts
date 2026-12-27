// app/api/profile/tonight/route.ts
//
// GET /api/profile/tonight — today's NBA games with the signed-in member's NBA Top Shot Moments
// of players on those teams, across every Flow wallet they saved. Backs TonightCard on
// /dashboard and /my-teams (2026-12-27).
//
// Auth: Supabase session; the wallets are read from the caller's own saved_wallets rows and no
// key is taken from the request. Shapes and the states: lib/fan-teams/tonight-games.ts.
// The slate is Fast Break's own reader, so an empty table under a dead feed is "unavailable",
// never "no games today".

import { NextResponse } from "next/server"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { supabaseAdmin } from "@/lib/supabase"
import { requireUser } from "@/lib/auth/supabase-server"
import { fetchSlate } from "@/lib/fast-break/page-data"
import { buildTonightGames, flowWallets, parseHeld, slateDateET, type TonightResponse } from "@/lib/fan-teams/tonight-games"

export const dynamic = "force-dynamic"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb: any = supabaseAdmin
const LABEL = "api/profile/tonight"

const answer = (body: TonightResponse) => NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } })

export async function GET() {
  let user
  try {
    user = await requireUser()
  } catch (res) {
    return res as Response
  }
  try {
    const now = new Date()
    const [slate, saved] = await Promise.all([
      fetchSlate(slateDateET(now), sb),
      boundedRead(sb.from("saved_wallets").select("wallet_addr").eq("user_id", user.id).like("wallet_addr", "0x%"), `${LABEL}/saved_wallets`),
    ])
    if (!slate.ok) return answer({ state: "unavailable" })
    if (slate.games.length === 0) return answer({ state: "no_games" })
    if (saved.error) return apiErrorResponse(saved.error, LABEL)
    const wallets = flowWallets(saved.data)
    if (wallets.length === 0) return answer({ state: "no_wallet", games: slate.games.length })

    const teams = [...new Set(slate.games.flatMap((g) => [g.homeTeam, g.awayTeam]))]
    const { data, error } = await boundedRead(sb.rpc("get_tonight_players_held", { p_wallets: wallets, p_teams: teams }), `${LABEL}/get_tonight_players_held`)
    if (error) return apiErrorResponse(error, LABEL)
    const held = parseHeld(data)
    if (!held) return apiErrorResponse(new Error("get_tonight_players_held answered an unexpected shape"), LABEL)
    if (held.heldTotal === 0) return answer({ state: "no_moments", games: slate.games.length })

    const games = buildTonightGames(slate.games, held.players, now.getTime())
    return answer({ state: "ok", games, moments: games.reduce((n, g) => n + g.moments, 0) })
  } catch (err) {
    return apiErrorResponse(err, LABEL)
  }
}
