// app/api/fast-break/today/route.ts
//
// Reads the active Fast Break run plus today's NBA slate (games + DraftKings
// projections). No auth — the run + slate are public surface and the optimizer
// page calls this without a wallet attached.

import { NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { nbaFeedAnsweredRecently } from "@/lib/fast-break/nba-feed"

export const dynamic = "force-dynamic"

const ROUTE_HEADERS: Record<string, string> = { "X-RPC-Route": "fast-break-today" }

function todayInET(): string {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
  const parts = Object.fromEntries(fmt.formatToParts(new Date()).map(p => [p.type, p.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

export async function GET() {
  try {
    const { data: run, error: runErr } = await supabase
      .from("fast_break_runs")
      .select("id, name, lineup_size, has_captain, start_date, end_date")
      .eq("is_active", true)
      .maybeSingle()

    if (runErr) {
      console.error("[fast-break-today] run lookup:", runErr.message)
      return NextResponse.json({ error: "internal_error" }, { status: 500, headers: ROUTE_HEADERS })
    }
    if (!run) {
      return NextResponse.json(
        { runId: null, message: "no_active_run" },
        { headers: ROUTE_HEADERS },
      )
    }

    const gameDate = todayInET()

    const { data: games, error: gamesErr } = await supabase
      .from("nba_games")
      .select("id, external_game_id, game_date, home_team_abbr, away_team_abbr, tipoff_at, status")
      .eq("game_date", gameDate)
      .order("tipoff_at", { ascending: true })

    if (gamesErr) {
      console.error("[fast-break-today] games lookup:", gamesErr.message)
      return NextResponse.json({ error: "internal_error" }, { status: 500, headers: ROUTE_HEADERS })
    }

    const baseRunPayload = {
      runId: run.id,
      runName: run.name,
      lineupSize: run.lineup_size,
      hasCaptain: run.has_captain,
      gameDate,
    }

    if (!games || games.length === 0) {
      // ⚠ An empty slate is the NBA's schedule only when an nba_games writer
      // answered recently (known-issues #8: dead since 2026-08-04). Otherwise it
      // is our outage, in the optimize route's own vocabulary.
      const fresh = await nbaFeedAnsweredRecently(supabase, "[fast-break-today]")
      return NextResponse.json(
        { ...baseRunPayload, games: [], projections: [], message: fresh ? "no_games_today" : "slate_unavailable" },
        { headers: ROUTE_HEADERS },
      )
    }

    const gameIds = games.map(g => g.id)

    // The rankable projection per player, any source — see the matching read in
    // /api/fast-break/optimize: the DB guarantees one proj_fp_dk NOT NULL row per
    // (player, game_date), so this no longer pins `source = 'draftkings'`, which
    // hid the free ESPN lane (known-issues #8, 2026-10-23).
    const { data: projRows, error: projErr } = await supabase
      .from("nba_player_projections")
      .select("nba_player_id, game_id, proj_fp_dk, proj_minutes, injury_status")
      .in("game_id", gameIds)
      .eq("game_date", gameDate)
      .not("proj_fp_dk", "is", null)

    if (projErr) {
      console.error("[fast-break-today] projections lookup:", projErr.message)
      return NextResponse.json({ error: "internal_error" }, { status: 500, headers: ROUTE_HEADERS })
    }

    const playerIds = Array.from(new Set((projRows ?? []).map(r => r.nba_player_id)))
    const playerMetaMap = new Map<string, { full_name: string; current_team_abbr: string | null; position: string | null }>()
    if (playerIds.length > 0) {
      // ⚠ The only read in this route whose error was not destructured, on a
      // route that 500s honestly for run/games/projections. A failed name join
      // left playerRows undefined, `?? []` emptied the map, and every projection
      // went out at HTTP 200 with fullName, teamAbbr, position AND opponentTeam
      // all null — the "read ok + unrenderable" third state, published as data
      // and logged nowhere. Same treatment as its three siblings.
      //
      // NOTE ON REACH, stated rather than implied: no in-repo caller fetches
      // /api/fast-break/today (the clients call /optimize, /uses, /lineup), and
      // the NBA season ended 2026-08-04 so `games` is empty and this branch is
      // unreachable until ~October. Fixed because it is three lines and the
      // branch comes back, not because it is burning today.
      const { data: playerRows, error: playerErr } = await supabase
        .from("nba_players")
        .select("id, full_name, current_team_abbr, position")
        .in("id", playerIds)
      if (playerErr) {
        console.error("[fast-break-today] player meta lookup:", playerErr.message)
        return NextResponse.json({ error: "internal_error" }, { status: 500, headers: ROUTE_HEADERS })
      }
      for (const r of playerRows ?? []) {
        playerMetaMap.set(r.id, {
          full_name: r.full_name,
          current_team_abbr: r.current_team_abbr,
          position: r.position,
        })
      }
    }

    const gameLookup = new Map(games.map(g => [g.id, g]))

    const projections = (projRows ?? []).map(r => {
      const meta = playerMetaMap.get(r.nba_player_id)
      const game = gameLookup.get(r.game_id)
      let opponentTeam: string | null = null
      const teamAbbr = meta?.current_team_abbr ?? null
      if (game && teamAbbr) {
        if (game.home_team_abbr === teamAbbr) opponentTeam = game.away_team_abbr
        else if (game.away_team_abbr === teamAbbr) opponentTeam = game.home_team_abbr
      }
      return {
        nbaPlayerId: r.nba_player_id,
        fullName: meta?.full_name ?? null,
        teamAbbr,
        gameId: r.game_id,
        opponentTeam,
        projFp: r.proj_fp_dk == null ? null : Number(r.proj_fp_dk),
        injuryStatus: r.injury_status,
        position: meta?.position ?? null,
      }
    })

    return NextResponse.json(
      {
        ...baseRunPayload,
        games: games.map(g => ({
          gameId: g.id,
          externalGameId: g.external_game_id,
          homeTeam: g.home_team_abbr,
          awayTeam: g.away_team_abbr,
          tipoffAt: g.tipoff_at,
          status: g.status,
        })),
        projections,
      },
      { headers: ROUTE_HEADERS },
    )
  } catch (err: any) {
    console.error("[fast-break-today]", err?.message ?? err)
    return NextResponse.json(
      // No `detail`: the caught text is the database's own and goes to the log line above only (2026-12-26).
      { error: "internal_error" },
      { status: 500, headers: ROUTE_HEADERS },
    )
  }
}
