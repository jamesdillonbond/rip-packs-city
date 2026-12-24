// lib/trophy/mfl-trophy.ts
//
// Server side of MFL trophies (2026-12-24): what a collector may pin, and what the slab stores.
//
// Like a Panini card (lib/trophy/panini-card.ts), an MFL item has no live `editions` row for the public slab to
// coalesce to, so whatever a pin STORES is what the profile SHOWS. Nothing display-bearing is taken from the request:
// ownership and every field are read from the Flow blockchain, from the wallets THIS user saved.
//
// Three outcomes, never two: ok + item · ok + null (every wallet was read, none holds it) · ok:false (a read failed).
//
// Ratings and divisions move, so refreshMflTrophies re-reads every pinned item once a day from the contract
// (no holder needed) and rewrites the rows that changed. It never unpins: a sold Player stays until its owner removes it.

import { readFromHolders, type HolderRead } from "@/lib/flow-items/chain"
import type { CensusChain } from "@/lib/flow-items/census"
import { mflOgArt } from "@/lib/flow-items/format"
import { readHoldings } from "@/lib/flow-items/holdings"
import { MFL_PLAYER_DATA_SCRIPT, catalogRow } from "@/lib/flow-items/mfl-catalog"
import { MFL_CLUB_DATA_SCRIPT, clubRow } from "@/lib/flow-items/mfl-clubs"
import { countryLabel } from "@/lib/flow-items/mfl-browse"
import { intTrait, parsePositions } from "@/lib/flow-items/registry"
import { MFL_TROPHY_COLLECTION_ID, mflTrophyId, parseMflTrophyId, type MflTrophyKind } from "@/lib/trophy/mfl-item"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

export interface MflTrophyItem {
  momentId: string
  playerName: string
  setName: string | null
  tier: string
  thumbnailUrl: string | null
}

export interface MflItemRead {
  kind: MflTrophyKind
  id: string
  name: string | null
  image: string | null
  traits: Record<string, unknown>
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null)

/** Pure: what the slab stores for one item. */
export function mflTrophyItem(r: MflItemRead): MflTrophyItem {
  const country = (v: unknown) => { const c = text(v); return c ? countryLabel(c) : null }
  // MFL writes a Player's nationalities as "BRAZIL, ITALY".
  const nations = text(r.traits.nationalities)?.split(",").map((c) => country(c)).filter(Boolean).join(" / ") || null
  const overall = intTrait(r.traits.overall)
  const division = intTrait(r.traits.division)
  const line = r.kind === "player"
    ? [parsePositions(r.traits.positions)?.join("/") || null, nations].filter(Boolean).join(" · ")
    : [text(r.traits.city), country(r.traits.country)].filter(Boolean).join(", ")
  return {
    momentId: mflTrophyId(r.kind, r.id),
    playerName: text(r.name) ?? `${r.kind === "player" ? "Player" : "Club"} #${r.id}`,
    setName: line || null,
    // The slab prints this word as it is; without one it would print "COMMON".
    tier: r.kind === "player" ? (overall !== null ? `${overall} OVR` : "PLAYER") : division !== null ? `DIV ${division}` : "CLUB",
    // PNG, not a Club's WebP: the share cards cannot decode WebP.
    thumbnailUrl: mflOgArt(r.image),
  }
}

const FLOW_ADDRESS = /^0x[0-9a-f]{16}$/
/** More saved Flow wallets than this are not read for one request (one per account is the product rule). */
const MAX_WALLETS = 5

/** The user's saved Flow wallets. Throws when the read failed. */
async function savedFlowWallets(db: Db, userId: string): Promise<string[]> {
  const { data, error } = await db.from("saved_wallets").select("wallet_addr").eq("user_id", userId)
  if (error || !Array.isArray(data)) throw new Error(`saved wallets: ${error?.message ?? "no data"}`)
  const all = (data as Array<{ wallet_addr: unknown }>).map((r) => String(r.wallet_addr ?? "").trim().toLowerCase()).filter((a) => FLOW_ADDRESS.test(a))
  return [...new Set(all)].slice(0, MAX_WALLETS)
}

export type MflTrophyResolution = { ok: true; item: MflTrophyItem | null } | { ok: false; error: unknown }

/** One item, read from the chain in the wallets this user saved. */
export async function resolveMflTrophy(db: Db, userId: string, momentId: string, read: (items: Parameters<typeof readFromHolders>[0]) => Promise<HolderRead[]> = readFromHolders): Promise<MflTrophyResolution> {
  const p = parseMflTrophyId(momentId)
  if (!p) return { ok: true, item: null }
  try {
    const wallets = await savedFlowWallets(db, userId)
    if (wallets.length === 0) return { ok: true, item: null }
    const reads = await read(wallets.map((holder) => ({ holder, kind: p.kind, id: p.id })))
    const hit = reads.find((r) => r.found)
    if (!hit) return { ok: true, item: null }
    return { ok: true, item: mflTrophyItem({ kind: p.kind, id: p.id, name: hit.name ?? null, image: hit.img ?? null, traits: hit.traits ?? {} }) }
  } catch (error) {
    return { ok: false, error }
  }
}

export interface MflPoolRow {
  moment_id: string
  collection_id: string
  collection_slug: "mfl"
  wallet_address: string
  player_name: string
  set_name: string | null
  tier: string
  serial_number: null
  mint_count: null
  fmv_usd: null
  image_url: string | null
  is_locked: false
  series_number: null
  edition_key: null
}

export interface MflPool {
  rows: MflPoolRow[]
  hasMore: boolean
  /** Items the chain listed and RPC could not read, or did not ask for (a wallet past the read limit). */
  unread: number
}

/**
 * The picker's MFL list: Clubs (best division first), then Players (highest rated first), searched by every word.
 * Packs are not trophies. Throws when a wallet could not be read: a partial list would read as "you don't hold it".
 */
export async function readMflTrophyPool(db: Db, userId: string, opts: { query: string | null; limit: number; offset: number }, read: typeof readHoldings = readHoldings): Promise<MflPool> {
  const wallets = await savedFlowWallets(db, userId)
  const held = await Promise.all(wallets.map((w) => read(w, "mfl")))
  const found: Array<{ row: MflPoolRow; sort: [number, number, number]; hay: string }> = []
  let unread = 0
  for (const h of held) {
    const total = (h.counts.player ?? 0) + (h.counts.club ?? 0) + (h.counts.pack ?? 0)
    unread += h.unread + Math.max(0, total - h.items.length)
    for (const it of h.items) {
      if (!it.read || (it.kind !== "player" && it.kind !== "club")) continue
      const t = mflTrophyItem({ kind: it.kind, id: it.nft_id, name: it.name, image: it.image_url, traits: it.traits ?? {} })
      found.push({
        row: { moment_id: t.momentId, collection_id: MFL_TROPHY_COLLECTION_ID, collection_slug: "mfl", wallet_address: h.wallet, player_name: t.playerName, set_name: t.setName, tier: t.tier, serial_number: null, mint_count: null, fmv_usd: null, image_url: t.thumbnailUrl, is_locked: false, series_number: null, edition_key: null },
        sort: it.kind === "club" ? [0, it.division ?? 99, Number(it.nft_id)] : [1, -(it.overall ?? 0), Number(it.nft_id)],
        hay: `${t.playerName} ${t.setName ?? ""} ${t.tier} ${it.kind}`.toLowerCase(),
      })
    }
  }
  const words = (opts.query ?? "").toLowerCase().split(/\s+/).filter(Boolean)
  const hits = found.filter((f) => words.every((w) => f.hay.includes(w))).sort((a, b) => a.sort[0] - b.sort[0] || a.sort[1] - b.sort[1] || a.sort[2] - b.sort[2])
  const page = hits.slice(opts.offset, opts.offset + opts.limit)
  return { rows: page.map((f) => f.row), hasMore: hits.length > opts.offset + page.length, unread }
}

export interface MflTrophyRefresh { pinned: number; updated: number; missing: number }

/** Re-reads every pinned MFL item from the contract and rewrites the rows whose words or art changed. Throws on a failed read or write. */
export async function refreshMflTrophies(db: Db, chain: Pick<CensusChain, "runScript">): Promise<MflTrophyRefresh> {
  const { data, error } = await db.from("trophy_moments").select("id,moment_id,player_name,set_name,tier,thumbnail_url").eq("collection_id", MFL_TROPHY_COLLECTION_ID).order("id", { ascending: true }).limit(1000)
  if (error || !Array.isArray(data)) throw new Error(`pinned MFL trophies: ${error?.message ?? "no data"}`)
  if (data.length >= 1000) throw new Error("pinned MFL trophies: more than one page")
  const rows = data as Array<{ id: number; moment_id: string; player_name: string | null; set_name: string | null; tier: string | null; thumbnail_url: string | null }>
  if (rows.length === 0) return { pinned: 0, updated: 0, missing: 0 }

  const now = new Map<string, MflTrophyItem>()
  for (const kind of ["player", "club"] as const) {
    const ids = [...new Set(rows.map((r) => parseMflTrophyId(r.moment_id)).filter((p) => p?.kind === kind).map((p) => p!.id))]
    for (let i = 0; i < ids.length; i += 500) {
      const batch = ids.slice(i, i + 500)
      const res = (await chain.runScript(kind === "player" ? MFL_PLAYER_DATA_SCRIPT : MFL_CLUB_DATA_SCRIPT, [{ type: "Array", value: batch.map((value) => ({ type: "UInt64", value })) }], 45_000)) as Record<string, unknown>
      if (!res || typeof res !== "object" || Array.isArray(res)) throw new Error(`pinned MFL ${kind} read: not a dictionary`)
      for (const [id, v] of Object.entries(res)) {
        const row = kind === "player" ? catalogRow(Number(id), v) : clubRow(Number(id), v)
        if (!row) throw new Error(`pinned MFL ${kind} read: unreadable ${id}`)
        now.set(mflTrophyId(kind, id), mflTrophyItem({ kind, id, name: row.name, image: row.image_url, traits: row.traits }))
      }
    }
  }
  let updated = 0, missing = 0
  for (const r of rows) {
    const t = now.get(r.moment_id)
    if (!t) { missing++; continue }
    if (t.playerName === r.player_name && t.setName === r.set_name && t.tier === r.tier && t.thumbnailUrl === r.thumbnail_url) continue
    // moment_id is matched too: the owner may have pinned something else in this slot since the read.
    const w = await db.from("trophy_moments").update({ player_name: t.playerName, set_name: t.setName, tier: t.tier, thumbnail_url: t.thumbnailUrl }).eq("id", r.id).eq("moment_id", r.moment_id).select("id")
    if (w.error || !Array.isArray(w.data)) throw new Error(`pinned MFL trophy write: ${w.error?.message ?? "no data"}`)
    updated += w.data.length
  }
  return { pinned: rows.length, updated, missing }
}
