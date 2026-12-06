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
import { bestHistoricLineup, discountUpgrades, keepChecks, projectedPoints, scoreHistoricNights, type HistoricLegend, type HistoricResult, type ScoredHistoricNight } from "@/lib/fast-break/historic"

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

type PoolRow = {
  player_name: string; rp: number; pts: number; reb: number; ast: number; stl: number | null; blk: number | null
  in_lineup: boolean | null; base_rp: number | null; discount_pct: number | null; started: boolean | null
  contest_id: string; captured_at: string; game_date?: string
}

function toLegend(r: PoolRow): HistoricLegend {
  return {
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
  }
}

/**
 * A legend in the saved lineup leaves Top Shot's card list, and his slot row shows no steals or
 * blocks. Career averages don't change, so take them from the newest earlier sync (any night,
 * any collector) that read him as a card. Best-effort: a failed read leaves the lower bound.
 */
async function fillStlBlk(pool: HistoricLegend[]): Promise<void> {
  const missing = [...new Set(pool.filter(p => p.stl == null || p.blk == null).map(p => p.name))]
  if (!missing.length) return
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

/**
 * The collector's finished nights (2026-11-28), each scored against what RPC projected for the five
 * fielded from that night's synced cards. Its own read: a failure is reported (`trackRecordFailed`),
 * never shown as "no finished nights", and never sinks tonight's lineup.
 */
async function loadTrackRecord(userId: string): Promise<{ nights: ScoredHistoricNight[]; failed: boolean }> {
  const { data, error } = await supabase
    .from("fast_break_historic_results")
    .select("game_date, rank, points, winner_points, best_possible, legends")
    .eq("user_id", userId)
    .order("game_date", { ascending: false })
    .limit(10)
    .abortSignal(AbortSignal.timeout(5000))
  if (error) {
    console.error("[fast-break-historic] results:", error.message)
    return { nights: [], failed: true }
  }
  type ResRow = { game_date: string; rank: number | null; points: number | null; winner_points: number | null; best_possible: number | null; legends: Array<{ name: string; points: number }> | null }
  const rows = (data ?? []) as unknown as ResRow[]
  if (!rows.length) return { nights: [], failed: false }
  const results: HistoricResult[] = rows.map(r => ({
    date: r.game_date,
    rank: r.rank == null ? null : Number(r.rank),
    points: r.points == null ? null : Number(r.points),
    winnerPoints: r.winner_points == null ? null : Number(r.winner_points),
    bestPossible: r.best_possible == null ? null : Number(r.best_possible),
    legends: (r.legends ?? []).map(l => ({ name: l.name, points: Number(l.points) })),
  }))
  const names = [...new Set(results.flatMap(r => r.legends.map(l => l.name)))]
  const { data: pr, error: prErr } = await supabase
    .from("fast_break_historic_pool")
    .select("player_name, rp, pts, reb, ast, stl, blk, in_lineup, base_rp, discount_pct, started, contest_id, captured_at, game_date")
    .eq("user_id", userId)
    .in("game_date", results.map(r => r.date))
    .in("player_name", names.length ? names : ["-"])
    .abortSignal(AbortSignal.timeout(5000))
  if (prErr) {
    console.error("[fast-break-historic] results pool:", prErr.message)
    return { nights: [], failed: true }
  }
  const poolByDate = new Map<string, HistoricLegend[]>()
  const all: HistoricLegend[] = []
  for (const r of (pr ?? []) as unknown as PoolRow[]) {
    const l = toLegend(r)
    all.push(l)
    const list = poolByDate.get(r.game_date as string) ?? []
    list.push(l)
    poolByDate.set(r.game_date as string, list)
  }
  await fillStlBlk(all)
  return { nights: scoreHistoricNights(results, poolByDate), failed: false }
}

/**
 * Does Top Shot run a Historic slate tonight? (2026-12-05) From the date strip the sync reader
 * stores (fast_break_historic_schedule). `true` = the strip lists tonight; `false` = the strip
 * lists nights on BOTH sides of tonight but not tonight; `null` = unknown (no strip around tonight,
 * or the read failed) — never "no slate" on a failed read.
 */
async function slateTonight(date: string): Promise<{ slate: boolean | null; next: string | null }> {
  const day = (d: string, n: number) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)) + n)).toISOString().slice(0, 10)
  const { data, error } = await supabase
    .from("fast_break_historic_schedule")
    .select("game_date")
    .gte("game_date", day(date, -14))
    .lte("game_date", day(date, 14))
    .order("game_date", { ascending: true })
    .abortSignal(AbortSignal.timeout(5000))
  if (error) {
    console.error("[fast-break-historic] schedule:", error.message)
    return { slate: null, next: null }
  }
  const dates = ((data ?? []) as Array<{ game_date: string }>).map(r => r.game_date)
  const next = dates.find(d => d > date) ?? null
  if (dates.includes(date)) return { slate: true, next }
  if (next && dates.some(d => d < date)) return { slate: false, next }
  return { slate: null, next: null }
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
  const rows = (data ?? []) as unknown as PoolRow[]
  const track = await loadTrackRecord(user.id)
  if (rows.length === 0) {
    const sched = await slateTonight(date)
    return NextResponse.json(
      { dataStatus: "not_synced", date, slateTonight: sched.slate, nextSlate: sched.next, trackRecord: track.nights, trackRecordFailed: track.failed },
      { headers: ROUTE_HEADERS },
    )
  }
  const pool: HistoricLegend[] = rows.map(toLegend)
  await fillStlBlk(pool)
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
      trackRecord: track.nights,
      trackRecordFailed: track.failed,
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
