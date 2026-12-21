// app/api/admin/tcg-sets/route.ts
//
// GET /api/admin/tcg-sets?game=pokemon[&group=<groupId>]
// Authorization: Bearer <RPC_ADMIN_TOKEN | INGEST_SECRET_TOKEN>
//
// Internal (2026-12-20, Trevor: "Yes do it all"): per-set singles value for /admin/sealed —
// get_tcg_set_overview(game) and, with ?group=, get_tcg_set_rarity_values(game, group).
// Pack EV is NULL until pull rates are entered for a set (tcg_set_pull_rates, Trevor's choice of
// source); the page says so. A failed read is a 500 naming which read (operator-gated route).

import { NextRequest, NextResponse } from "next/server"
import { bearerMatches } from "@/lib/auth/bearer-secret"
import { supabaseAdmin } from "@/lib/supabase"

export const maxDuration = 30
export const dynamic = "force-dynamic"

const GAMES = ["pokemon"] as const

export async function GET(req: NextRequest) {
  if (!bearerMatches(req.headers.get("authorization"), "INGEST_SECRET_TOKEN", "RPC_ADMIN_TOKEN")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }
  const game = req.nextUrl.searchParams.get("game") || "pokemon"
  if (!(GAMES as readonly string[]).includes(game)) {
    return NextResponse.json({ error: `unknown game: ${game.slice(0, 40)}` }, { status: 400 })
  }
  const groupRaw = req.nextUrl.searchParams.get("group")
  const group = groupRaw && /^[0-9]{1,9}$/.test(groupRaw) ? Number(groupRaw) : null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabaseAdmin as any
  const [sets, rarities] = await Promise.all([
    db.rpc("get_tcg_set_overview", { p_game: game }),
    group != null ? db.rpc("get_tcg_set_rarity_values", { p_game: game, p_group_id: group }) : Promise.resolve({ data: null, error: null }),
  ])
  if (sets.error) return NextResponse.json({ error: `sets: ${sets.error.message}` }, { status: 500 })
  if (rarities.error) return NextResponse.json({ error: `rarities: ${rarities.error.message}` }, { status: 500 })
  return NextResponse.json({
    generated_at: new Date().toISOString(),
    game,
    group,
    sets: Array.isArray(sets.data) ? sets.data : [],
    rarities: Array.isArray(rarities.data) ? rarities.data : null,
  })
}
