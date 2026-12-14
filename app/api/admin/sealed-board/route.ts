// app/api/admin/sealed-board/route.ts
//
// GET /api/admin/sealed-board?game=pokemon&minMarket=0&limit=200
// Authorization: Bearer <RPC_ADMIN_TOKEN | INGEST_SECRET_TOKEN>
//
// The sealed-product spread board for /admin/sealed (Trevor's sealed buying; internal only —
// 2026-12-13, Trevor: "Keep going and do it all"). Wraps get_sealed_spread_board (service_role
// only) and adds the ingest state per game, so the page can say how fresh each game's prices are
// and never show "nothing here" for a game the ingest has not reached.
//
// Both reads are required: a failed read of either is a 500 naming which one (an operator-gated
// route, so the driver message is acceptable — lib/admin/use-admin-resource.ts header).

import { NextRequest, NextResponse } from "next/server"
import { bearerMatches } from "@/lib/auth/bearer-secret"
import { supabaseAdmin } from "@/lib/supabase"
import { SEALED_GAMES } from "@/lib/sealed/release-alert"

export const maxDuration = 30
export const dynamic = "force-dynamic"

export async function GET(req: NextRequest) {
  if (!bearerMatches(req.headers.get("authorization"), "INGEST_SECRET_TOKEN", "RPC_ADMIN_TOKEN")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }

  const gameRaw = req.nextUrl.searchParams.get("game")
  if (gameRaw && !(SEALED_GAMES as readonly string[]).includes(gameRaw)) {
    return NextResponse.json({ error: `unknown game: ${gameRaw.slice(0, 40)}` }, { status: 400 })
  }
  const game = gameRaw || null
  const minRaw = Number(req.nextUrl.searchParams.get("minMarket") ?? 0)
  const minMarket = Number.isFinite(minRaw) && minRaw >= 0 ? minRaw : 0
  const limitRaw = Number(req.nextUrl.searchParams.get("limit") ?? 200)
  const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 200, 1), 500)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabaseAdmin as any
  const [board, states] = await Promise.all([
    db.rpc("get_sealed_spread_board", { p_game: game, p_min_market: minMarket, p_limit: limit }),
    db
      .from("sealed_tcgcsv_categories")
      .select("game, category_name, category_id, enabled, sealed_ingest_state(snapshot_date, status, group_cursor, groups_total, last_error, updated_at)")
      .order("game"),
  ])
  if (board.error) {
    return NextResponse.json({ error: `board: ${board.error.message}` }, { status: 500 })
  }
  if (states.error) {
    return NextResponse.json({ error: `ingest state: ${states.error.message}` }, { status: 500 })
  }

  const rows = Array.isArray(board.data) ? board.data : []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const games = (Array.isArray(states.data) ? states.data : []).map((c: any) => {
    const s = Array.isArray(c.sealed_ingest_state) ? c.sealed_ingest_state[0] : c.sealed_ingest_state
    return {
      game: c.game,
      category_name: c.category_name,
      resolved: c.category_id != null,
      enabled: c.enabled,
      snapshot_date: s?.snapshot_date ?? null,
      status: s?.status ?? null,
      group_cursor: s?.group_cursor ?? null,
      groups_total: s?.groups_total ?? null,
      last_error: s?.last_error ?? null,
      updated_at: s?.updated_at ?? null,
    }
  })

  return NextResponse.json({
    generated_at: new Date().toISOString(),
    game,
    min_market: minMarket,
    limit,
    rows,
    games,
  })
}
