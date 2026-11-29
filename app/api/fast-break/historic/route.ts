// app/api/fast-break/historic/route.ts
//
// Fast Break HISTORIC (nbatopshot.com/fastbreak?league=simulation): the best five legends for
// tonight under 350 Roster Points, from the pool the collector synced off their own Top Shot page
// (fast_break_historic_pool — Roster Points carry THEIR collector discount). Scoring and the
// optimizer: lib/fast-break/historic.ts.
//
// Three states: a failed read is a named 500; nothing synced for tonight is `not_synced` (never
// "no legends"); otherwise the lineup.

import { NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { requireUser } from "@/lib/auth/supabase-server"
import { apiErrorResponse } from "@/lib/api-error"
import { bestHistoricLineup, discountUpgrades, keepChecks, projectedPoints, type HistoricLegend } from "@/lib/fast-break/historic"

export const dynamic = "force-dynamic"

const ROUTE_HEADERS: Record<string, string> = { "X-RPC-Route": "fast-break-historic" }

function todayInET(now: Date = new Date()): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(now)
      .map(p => [p.type, p.value]),
  )
  return `${parts.year}-${parts.month}-${parts.day}`
}

export async function GET() {
  let user
  try {
    user = await requireUser()
  } catch (res) {
    return res as Response
  }
  const date = todayInET()
  const { data, error } = await supabase
    .from("fast_break_historic_pool")
    .select("player_name, rp, pts, reb, ast, stl, blk, in_lineup, base_rp, discount_pct, started, contest_id, captured_at")
    .eq("user_id", user.id)
    .eq("game_date", date)
    .abortSignal(AbortSignal.timeout(8000))
  if (error) return apiErrorResponse(error, "fast-break-historic", "Couldn't load tonight's Historic pool.")
  type PoolRow = {
    player_name: string; rp: number; pts: number; reb: number; ast: number; stl: number | null; blk: number | null
    in_lineup: boolean | null; base_rp: number | null; discount_pct: number | null; started: boolean | null
    contest_id: string; captured_at: string
  }
  const rows = (data ?? []) as unknown as PoolRow[]
  if (rows.length === 0) {
    return NextResponse.json({ dataStatus: "not_synced", date }, { headers: ROUTE_HEADERS })
  }
  const pool: HistoricLegend[] = rows.map(r => ({
    name: r.player_name,
    rp: Number(r.rp),
    pts: Number(r.pts),
    reb: Number(r.reb),
    ast: Number(r.ast),
    stl: r.stl == null ? null : Number(r.stl),
    blk: r.blk == null ? null : Number(r.blk),
    inLineup: !!r.in_lineup,
    baseRp: r.base_rp == null ? null : Number(r.base_rp),
    discountPct: r.discount_pct == null ? null : Number(r.discount_pct),
    started: r.started == null ? null : !!r.started,
  }))
  // A legend in the saved lineup leaves Top Shot's card list, and his slot row shows no steals or
  // blocks. Career averages don't change, so take them from the newest earlier sync (any night,
  // any collector) that read him as a card. Best-effort: a failed read leaves the lower bound.
  const missing = pool.filter(p => p.stl == null || p.blk == null).map(p => p.name)
  if (missing.length) {
    const { data: hist, error: histErr } = await supabase
      .from("fast_break_historic_pool")
      .select("player_name, stl, blk, captured_at")
      .in("player_name", missing)
      .not("stl", "is", null)
      .not("blk", "is", null)
      .order("captured_at", { ascending: false })
      .limit(200)
      .abortSignal(AbortSignal.timeout(5000))
    if (histErr) console.error("[fast-break-historic] stl/blk fill:", histErr.message)
    const byName = new Map<string, { stl: number; blk: number }>()
    for (const h of (hist ?? []) as unknown as Array<{ player_name: string; stl: number; blk: number }>) if (!byName.has(h.player_name)) byName.set(h.player_name, { stl: Number(h.stl), blk: Number(h.blk) })
    for (const p of pool) {
      const f = byName.get(p.name)
      if (f && (p.stl == null || p.blk == null)) { p.stl = f.stl; p.blk = f.blk }
    }
  }
  const lineup = bestHistoricLineup(pool)
  const savedLineup = pool.filter(p => p.inLineup)
  const upgrades = lineup ? discountUpgrades(pool) : []
  const keep = lineup ? keepChecks(pool) : []
  // Started-state is known only from a reader that sends it; say so rather than imply "none started".
  const startedKnown = pool.some(p => p.started != null)
  const startedCount = pool.filter(p => p.started).length
  return NextResponse.json(
    {
      dataStatus: lineup ? "ok" : "pool_too_small",
      date,
      contestId: rows[0].contest_id,
      capturedAt: rows.reduce((a, r) => (r.captured_at > a ? r.captured_at : a), rows[0].captured_at),
      poolSize: pool.length,
      lineup,
      startedKnown,
      startedCount,
      upgrades,
      keepChecks: keep,
      saved: savedLineup.length
        ? {
            players: savedLineup.map(p => ({ name: p.name, rp: p.rp, projected: Math.round(projectedPoints(p) * 10) / 10, started: !!p.started })),
            rpUsed: savedLineup.reduce((a, p) => a + p.rp, 0),
            projected: Math.round(savedLineup.reduce((a, p) => a + projectedPoints(p), 0) * 10) / 10,
            isLowerBound: savedLineup.some(p => p.stl == null || p.blk == null),
          }
        : null,
    },
    { headers: ROUTE_HEADERS },
  )
}
