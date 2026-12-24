// lib/pinnacle/set-locks.ts
//
// The read behind /insights/pinnacle-set-locks, its public JSON twin and the concierge (2026-12-24). The registry of
// events and qualifying sets, and everything pure, is lib/pinnacle/set-locks-view.ts (client-safe).

import { supabaseAdmin } from "@/lib/supabase"
import { COLLECTION_UUID_BY_SLUG } from "@/lib/collections"
import { LOCK_EVENTS, shapeSetLocks, type LockCatalogPin, type SetLocksPayload } from "@/lib/pinnacle/set-locks-view"

export * from "@/lib/pinnacle/set-locks-view"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any
const PINNACLE = COLLECTION_UUID_BY_SLUG["disney-pinnacle"]
const PAGE = 1000

/** Reads and shapes the board. THROWS on a failed or cut read: a missing set must never read as "not qualifying". */
export async function fetchSetLocks(db: Db = supabaseAdmin, opts: { wallet?: string | null; now?: number } = {}): Promise<SetLocksPayload> {
  const keys = [...new Set(LOCK_EVENTS.flatMap((e) => e.sets.map((s) => s.key)))]
  const { data, error } = await db
    .from("pinnacle_catalog")
    .select("render_id, set_name, variant, floor_ask, edition_id")
    .or(keys.map((k) => `render_id.like.${k}-*`).join(","))
    .order("render_id", { ascending: true })
    .limit(PAGE)
  if (error) throw new Error(`pinnacle set locks: ${error.message}`)
  const pins = (data ?? []) as LockCatalogPin[]
  if (pins.length === 0 || pins.length >= PAGE) throw new Error(`pinnacle set locks: ${pins.length} catalog rows, a cut or empty read`)

  // One complete sweep replaces the whole table, so its newest row is the sweep's stamp (the catalog floors' source).
  const { data: sw, error: swErr } = await db
    .from("pinnacle_live_listings").select("seen_at").order("seen_at", { ascending: false }).limit(1)
  if (swErr) throw new Error(`pinnacle set locks sweep: ${swErr.message}`)
  const sweptAt = ((sw ?? []) as { seen_at: string | null }[])[0]?.seen_at ?? null

  // Disney Pinnacle's own locked count per pin. An extra beside the prices: unread, the column says so and the board stands.
  let locked: Map<string, number> | null = new Map()
  let lockedAt: string | null = null
  const editionIds = pins.map((p) => p.edition_id).filter((x): x is string => !!x)
  for (let i = 0; i < editionIds.length && locked; i += 200) {
    const { data: sup, error: supErr } = await db
      .from("atlas_edition_supply").select("edition_id, locked, fetched_at").eq("product", "disney").in("edition_id", editionIds.slice(i, i + 200))
    if (supErr) {
      console.warn(`[pinnacle-set-locks] locked counts unread: ${supErr.message}`)
      locked = null
      break
    }
    for (const r of (sup ?? []) as { edition_id: string; locked: number | string | null; fetched_at: string | null }[]) {
      if (r.locked != null) locked.set(String(r.edition_id), Number(r.locked))
      if (r.fetched_at && (lockedAt === null || r.fetched_at < lockedAt)) lockedAt = r.fetched_at
    }
  }

  const wallet = opts.wallet ?? null
  let copies: Map<string, number> | null = null
  if (wallet) {
    const { data: any1, error: e1 } = await db
      .from("wallet_moments_cache").select("moment_id").eq("collection_id", PINNACLE).eq("wallet_address", wallet).limit(1)
    if (e1) throw new Error(`pinnacle set locks wallet: ${e1.message}`)
    if ((any1 ?? []).length) {
      copies = new Map()
      const ids = pins.map((p) => p.render_id)
      for (let i = 0; i < ids.length; i += 150) {
        for (let from = 0; ; from += PAGE) {
          const { data: held, error: e2 } = await db
            .from("wallet_moments_cache")
            .select("moment_id, render_id")
            .eq("collection_id", PINNACLE)
            .eq("wallet_address", wallet)
            .in("render_id", ids.slice(i, i + 150))
            .order("moment_id", { ascending: true })
            .range(from, from + PAGE - 1)
          if (e2) throw new Error(`pinnacle set locks wallet: ${e2.message}`)
          for (const h of (held ?? []) as { render_id: string }[]) copies.set(h.render_id, (copies.get(h.render_id) ?? 0) + 1)
          if ((held ?? []).length < PAGE) break
        }
      }
    }
  }
  return shapeSetLocks(pins, opts.now ?? Date.now(), { wallet, copies, sweptAt, locked, lockedAt })
}
