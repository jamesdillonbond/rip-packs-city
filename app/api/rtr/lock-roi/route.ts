// app/api/rtr/lock-roi/route.ts
//
// Authenticated. Returns up to ROW_CAP moments owned by the requested
// wallet, sorted by points-per-dollar descending. Source path:
//   wallet_moments_cache  → editions(external_id, collection_id)
//                         → fmv_snapshots (latest per edition)
//
// "currentFmvUsd" prefers the freshest fmv_snapshots row (joined via
// edition.id) and falls back to wallet_moments_cache.fmv_usd if no
// snapshot is found. Rows without any usable FMV (null or ≤ 0) are
// dropped — pointsPerDollar would be undefined/Infinity for those.
//
// Per-wallet result is cached in-process for 5 minutes so a noisy UI
// (mobile re-render storms, fast tab switches) doesn't hammer Supabase.

import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { requireUser } from "@/lib/auth/supabase-server"
import { estimatePlayoffPointsRaw } from "@/lib/rtr-lock-roi-weights"

export const dynamic = "force-dynamic"

const ROUTE_HEADERS: Record<string, string> = { "X-RPC-Route": "rtr-lock-roi" }
const NBA_TOP_SHOT_UUID = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
const ROW_CAP = 200
const CHUNK = 50
const CACHE_TTL_MS = 5 * 60 * 1000

// Playoff-points estimate model.
//
// v1 was estimatedPlayoffPoints = floor(fmv / 10). That made the ranking
// degenerate: points-per-dollar collapses to a constant 1/10 for every
// moment, so the only thing that ever separated two rows was the integer
// FLOOR — i.e. the board was sorted by rounding noise, and any moment under
// $10 rounded to 0 points and got dumped to the bottom regardless of quality.
//
// v2 folds in the two signals the v1 TODO called out — TIER and SERIAL
// SCARCITY — so points-per-dollar actually varies with moment quality
// instead of being flat. FMV still sets the base magnitude (a moment's market
// price already encodes desirability); tier and scarcity scale it.
//
// The weights + helpers now live in @/lib/rtr-lock-roi-weights (a documented,
// unit-tested calibration surface) so the interim heuristics can be tuned and
// pinned in one place once real Top Shot Run 2 scoring data is collected.
interface LockRoiRow {
  momentId: string
  playerName: string | null
  setName: string | null
  currentFmvUsd: number
  isLocked: boolean
  estimatedPlayoffPoints: number
  pointsPerDollar: number
  serialNumber: number | null
  tier: string | null
}

interface LockRoiPayload {
  walletAddr: string
  rowCount: number
  totalAvailable: number
  moments: LockRoiRow[]
  /**
   * true when the edition or FMV read failed (moments with no cached FMV fell
   * out of the ranking) or the wallet read hit its page ceiling (the ranking
   * covers a prefix of the wallet): the list is a partial one. Never cached.
   */
  degraded?: boolean
}

interface CacheEntry {
  expiresAt: number
  payload: LockRoiPayload
}

// Module-scoped cache survives across requests on the same lambda
// instance. Cold starts wipe it; that's fine for a 5-minute TTL.
const cache: Map<string, CacheEntry> = new Map()

const bodySchema = z.object({
  walletAddr: z.string().regex(/^0x[a-f0-9]{16}$/i, "walletAddr must be a 0x + 16 hex Flow address"),
})

export async function POST(req: NextRequest) {
  // Auth — RTR Lock ROI is gated to logged-in users since it's a
  // pro-grade analysis. Unauthed requests bounce with the standard 401
  // shape from requireUser.
  try {
    await requireUser()
  } catch (res) {
    return res as Response
  }

  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return NextResponse.json({ error: "malformed_json" }, { status: 400, headers: ROUTE_HEADERS })
  }
  const parsed = bodySchema.safeParse(raw)
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_body", detail: parsed.error.format() },
      { status: 400, headers: ROUTE_HEADERS },
    )
  }
  const walletAddr = parsed.data.walletAddr.toLowerCase()

  const now = Date.now()
  const cached = cache.get(walletAddr)
  if (cached && cached.expiresAt > now) {
    return NextResponse.json(cached.payload, { headers: { ...ROUTE_HEADERS, "X-RPC-Cache": "hit" } })
  }

  try {
    // Fetch the wallet's full Top Shot moment set. An unbounded PostgREST select
    // silently caps at 1,000 rows, so a whale (5,000+ moments) would have its
    // lock-ROI ranking computed over only the first 1,000 and miss the rest —
    // page through with .range() windows (stable .order()) until a short page.
    type WmcRow = {
      moment_id: string
      edition_key: string | null
      player_name: string | null
      set_name: string | null
      tier: string | null
      is_locked: boolean | null
      fmv_usd: number | null
      serial_number: number | null
    }
    const rows: WmcRow[] = []
    const WMC_PAGE = 1000
    // The 60,000 ceiling is a runaway guard, not a wallet size: the largest Top
    // Shot wallet held 61,512 moments (2026-10-09). Leaving with every page full
    // means the ranking covers a PREFIX of the wallet, so it is flagged degraded
    // (and not cached) below instead of ranked as the whole wallet.
    let walletReadComplete = false
    for (let from = 0; from < 60000; from += WMC_PAGE) {
      const { data: page, error: cacheErr } = await supabase
        .from("wallet_moments_cache")
        .select("moment_id, edition_key, player_name, set_name, tier, is_locked, fmv_usd, serial_number")
        .eq("wallet_address", walletAddr)
        .eq("collection_id", NBA_TOP_SHOT_UUID)
        .order("moment_id", { ascending: true })
        .range(from, from + WMC_PAGE - 1)
      if (cacheErr) {
        console.error("[rtr-lock-roi] wallet_moments_cache:", cacheErr.message)
        return NextResponse.json(
          { error: "internal_error" },
          { status: 500, headers: ROUTE_HEADERS },
        )
      }
      const pageRows = (page ?? []) as WmcRow[]
      rows.push(...pageRows)
      if (pageRows.length < WMC_PAGE) { walletReadComplete = true; break }
    }
    if (rows.length === 0) {
      const empty: LockRoiPayload = { walletAddr, rowCount: 0, totalAvailable: 0, moments: [] }
      cache.set(walletAddr, { expiresAt: now + CACHE_TTL_MS, payload: empty })
      return NextResponse.json(empty, { headers: ROUTE_HEADERS })
    }

    const editionKeys = Array.from(new Set(rows.map(r => r.edition_key).filter(Boolean))) as string[]

    // A failed read here is NOT "no fresh FMV": moments without a cached FMV
    // would silently drop out of the ranking, and the partial list was then
    // cached for 5 minutes. Record it, flag the payload, and skip the cache.
    let degraded = !walletReadComplete
    const editionByExt = new Map<string, string>()
    for (let i = 0; i < editionKeys.length; i += CHUNK) {
      const slice = editionKeys.slice(i, i + CHUNK)
      const { data: editionRows, error: editionErr } = await supabase
        .from("editions")
        .select("id, external_id")
        .in("external_id", slice)
        .eq("collection_id", NBA_TOP_SHOT_UUID)
      if (editionErr) {
        console.error("[rtr-lock-roi] editions:", editionErr.message)
        degraded = true
      }
      for (const e of editionRows ?? []) {
        if (e.external_id && e.id) editionByExt.set(String(e.external_id), String(e.id))
      }
    }

    const editionUuids = Array.from(new Set(Array.from(editionByExt.values())))
    const fmvByUuid = new Map<string, number>()
    for (let i = 0; i < editionUuids.length; i += CHUNK) {
      const slice = editionUuids.slice(i, i + CHUNK)
      // fmv_current is DISTINCT ON (edition_id) latest-per-edition, so this
      // returns at most one row per edition (<= CHUNK rows). Reading raw
      // fmv_snapshots here instead returned the full daily history per edition;
      // for a ~50-edition chunk that can exceed PostgREST's 1000-row cap, which
      // silently drops the editions sorted last — losing their FMV, and with it
      // their moments (they fall out with fmv == null).
      const { data: fmvRows, error: fmvErr } = await supabase
        .from("fmv_current")
        .select("edition_id, fmv_usd")
        .in("edition_id", slice)
      if (fmvErr) {
        console.error("[rtr-lock-roi] fmv_current:", fmvErr.message)
        degraded = true
      }
      for (const s of fmvRows ?? []) {
        const eid = String(s.edition_id)
        if (s.fmv_usd != null) {
          const n = Number(s.fmv_usd)
          if (Number.isFinite(n) && n > 0) fmvByUuid.set(eid, n)
        }
      }
    }

    const moments: LockRoiRow[] = []
    for (const r of rows) {
      const editionUuid = r.edition_key ? editionByExt.get(String(r.edition_key)) : null
      const fmvFresh = editionUuid ? fmvByUuid.get(editionUuid) : null
      const fmvFallback = r.fmv_usd != null ? Number(r.fmv_usd) : null
      const fmv = (fmvFresh && fmvFresh > 0) ? fmvFresh : (fmvFallback && fmvFallback > 0 ? fmvFallback : null)
      if (fmv == null || fmv <= 0) continue

      // v2 estimate: FMV base scaled by tier and serial scarcity (see the
      // model note near the top of this file). Still an interim heuristic —
      // calibrate the absolute curve against real Top Shot Run 2 scoring data
      // once it's collected — but the ranking is now driven by moment quality
      // instead of the v1 floor's rounding noise.
      //
      // pointsPerDollar is computed from the UNROUNDED estimate so a cheap
      // moment keeps a meaningful (non-zero) ratio and isn't unfairly dumped;
      // it reduces to tierWeight * scarcity / 10, so it varies with quality
      // rather than being a constant. estimatedPlayoffPoints is rounded for a
      // clean integer display.
      const rawPlayoffPoints = estimatePlayoffPointsRaw(
        fmv,
        r.tier,
        r.serial_number != null ? Number(r.serial_number) : null,
      )
      const estimatedPlayoffPoints = Math.round(rawPlayoffPoints)
      const pointsPerDollar = rawPlayoffPoints / fmv
      moments.push({
        momentId: String(r.moment_id),
        playerName: r.player_name ?? null,
        setName: r.set_name ?? null,
        currentFmvUsd: fmv,
        isLocked: !!r.is_locked,
        estimatedPlayoffPoints,
        pointsPerDollar,
        serialNumber: r.serial_number != null ? Number(r.serial_number) : null,
        tier: r.tier ?? null,
      })
    }

    moments.sort((a, b) => b.pointsPerDollar - a.pointsPerDollar)
    const top = moments.slice(0, ROW_CAP)

    const payload: LockRoiPayload = {
      walletAddr,
      rowCount: top.length,
      totalAvailable: moments.length,
      moments: top,
      ...(degraded ? { degraded: true } : {}),
    }

    if (!degraded) cache.set(walletAddr, { expiresAt: now + CACHE_TTL_MS, payload })
    return NextResponse.json(payload, { headers: ROUTE_HEADERS })
  } catch (err: any) {
    console.error("[rtr-lock-roi]", err?.message ?? err)
    return NextResponse.json(
      // No `detail`: the caught text is the database's own and goes to the log line above only (2026-12-26).
      { error: "internal_error" },
      { status: 500, headers: ROUTE_HEADERS },
    )
  }
}
