// lib/packs/old-sale-share.ts
//
// How much of a pack's rip EV rests on Moments with no sale in over 60 days and nothing listed (FMV confidence STALE):
// their price is simply the last sale, however long ago. (2026-12-30)
//
// Two packs read as the best buys on the site for that reason alone. Toronto Raptors Fit Check (Diced) (dist 3158):
// EV $525 against a $99 ask, all of it one May 2023 sale. All Day Holo Icon Legendary - December (dist 4341): $490 against
// $350, 97 % one Caleb Williams sale from January 2025. The price itself stays (Trevor, 11-26: a rare Moment is not marked
// down for selling rarely). What changes is the CLAIM: an EV like that is not a reason to buy the pack.
//
// Only ever used beside a POSITIVE verdict, and only ever withdraws one. A failed read withdraws nothing and is logged.

import { boundedRead } from "@/lib/api/bounded-read"

export const OLD_SALE_SHARE_MIN = 50
const TOPSHOT_ID = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
const READ_MS = 4_000
const MAX_ROWS = 1000 // PostgREST's clamp: a pool that fills it was not read whole
const FMV_CHUNK = 200
// A page holds a handful of packs above their ask (3 on all of Top Shot, 12-30). Past this many, something else is wrong.
const MAX_DISTS = 25

/** A whole percent when at least half the EV rests on old sales, else null. */
export function oldSaleHeavyPct(share: number | string | null | undefined): number | null {
  const n = share == null ? NaN : Number(share)
  return Number.isFinite(n) && n >= OLD_SALE_SHARE_MIN ? Math.round(n) : null
}

export function oldSaleNote(pct: number): string {
  return `${pct}% of this EV rests on Moments that haven't sold in over 60 days`
}

type PoolRow = { edition_id: string | null; drop_weight: number | string | null }
type FmvRow = { edition_id: string; fmv_usd: number | string | null; confidence: string | null }

/** Weighted share of priced pool value on STALE prices, in percent. NULL when nothing in it is priced. */
export function oldSaleShareOf(pool: PoolRow[], fmv: Map<string, FmvRow>): number | null {
  let total = 0
  let old = 0
  for (const p of pool) {
    const f = p.edition_id ? fmv.get(p.edition_id) : undefined
    const v = Number(p.drop_weight ?? 0) * Number(f?.fmv_usd ?? 0)
    if (!Number.isFinite(v) || v <= 0) continue
    total += v
    if (f?.confidence === "STALE") old += v
  }
  return total > 0 ? (100 * old) / total : null
}

/**
 * dist_id → percent, for the packs where it is at least half. Pass only packs whose EV beats their ask.
 * Top Shot is read from its pool; NFL All Day's figure is already on the view. Any other collection answers empty.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readOldSaleHeavy(db: any, collection: string, distIds: Array<string | number>): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  const slug = collection.replace(/_/g, "-")
  const ids = [...new Set(distIds.map(String))].slice(0, MAX_DISTS)
  if (ids.length === 0) return out
  const keep = (dist: string, share: number | string | null | undefined) => {
    const pct = oldSaleHeavyPct(share)
    if (pct != null) out.set(dist, pct)
  }
  try {
    if (slug === "nfl-all-day") {
      const { data, error } = await boundedRead(
        db.from("v_allday_pack_detail_ev").select("dist_id, stale_value_share_pct").in("dist_id", ids), "packs/old-sale-share/allday", READ_MS)
      if (error) throw error
      for (const r of (data ?? []) as Array<{ dist_id: string | number; stale_value_share_pct: number | string | null }>) keep(String(r.dist_id), r.stale_value_share_pct)
      return out
    }
    if (slug !== "nba-top-shot") return out
    await Promise.all(ids.map(async (dist) => {
      const { data: pool, error } = await boundedRead(
        db.from("pack_drop_pool").select("edition_id, drop_weight").eq("collection_id", TOPSHOT_ID).eq("dist_id", dist).gt("drop_weight", 0).limit(MAX_ROWS),
        "packs/old-sale-share/pool", READ_MS)
      if (error) throw error
      const rows = (pool ?? []) as PoolRow[]
      if (rows.length === 0 || rows.length >= MAX_ROWS) return
      const editions = [...new Set(rows.map((r) => r.edition_id).filter((e): e is string => !!e))]
      const fmv = new Map<string, FmvRow>()
      for (let i = 0; i < editions.length; i += FMV_CHUNK) {
        const { data: f, error: fErr } = await boundedRead(
          db.from("edition_fmv_current").select("edition_id, fmv_usd, confidence").in("edition_id", editions.slice(i, i + FMV_CHUNK)),
          "packs/old-sale-share/fmv", READ_MS)
        if (fErr) throw fErr
        for (const r of (f ?? []) as FmvRow[]) fmv.set(r.edition_id, r)
      }
      keep(dist, oldSaleShareOf(rows, fmv))
    }))
  } catch (err) {
    console.error("[packs/old-sale-share]", (err as { message?: string } | null)?.message ?? String(err))
  }
  return out
}
