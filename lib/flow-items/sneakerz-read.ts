// lib/flow-items/sneakerz-read.ts
//
// Server reads for BALLERZ Sneakerz (Gaia set 7, 2026-12-11): the catalog (sneakerz_templates), a
// Sneaker's profile, catalog facets and the holder summary. Same three states as read.ts — a
// failed read is { ok: false }, an empty one is { ok: true } with nothing in it, never a made-up
// zero. Sneakerz are not priced: no sale has been recorded and the market is the same quiet one
// as Ballerz'.

import { supabaseAdmin } from "@/lib/supabase"
// Every bounded read in this file is the LOGGED one: these readers hand a failure back as
// `{ ok: false }` and their callers do not log it (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead as boundedRead } from "@/lib/api/logged-bounded-read"
import { BALLERZ_COLLECTION_ID } from "@/lib/flow-items/registry"
import { isPageBeyondTheEnd } from "@/lib/api/page-beyond-the-end"
import type { Read } from "@/lib/flow-items/read"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as any

/** Gaia's six official Sneakerz rarities, rarest first (counts read 2026-12-11). */
export const SNEAKERZ_RARITIES = ["Iconic", "Custom", "Legendary", "Rare", "Uncommon", "Common"] as const

export interface SneakerRow {
  template_id: number
  sneaker_number: number | null
  title: string | null
  rarity: string | null
  design: string | null
  style: string | null
  enhancement: string | null
  accessory: string | null
  background: string | null
  /** The team of a team colorway; null otherwise. */
  team: string | null
  dripfactor: number | null
  jump: number | null
  image_url: string | null
  /** Trait rarity (2026-12-11, refresh_sneakerz_rarity): rank 1 = rarest of all minted Sneakerz. */
  rarity_score?: number | null
  rarity_rank?: number | null
}

const SNEAKER_COLS = "template_id,sneaker_number,title,rarity,design,style,enhancement,accessory,background,team,dripfactor,jump,image_url,rarity_score,rarity_rank"

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))

export function sneakerRow(r: Record<string, unknown>): SneakerRow {
  return {
    ...(r as unknown as SneakerRow),
    template_id: Number(r.template_id),
    sneaker_number: num(r.sneaker_number),
    dripfactor: num(r.dripfactor),
    jump: num(r.jump),
    rarity_score: num(r.rarity_score),
    rarity_rank: num(r.rarity_rank),
  }
}

export function sneakerTitle(s: Pick<SneakerRow, "sneaker_number" | "title">): string {
  return s.sneaker_number != null ? `Sneaker #${s.sneaker_number}` : (s.title ?? "Sneaker")
}

// The page URL lives in format.ts (pure) so client modules never load lib/supabase through this file.
export { sneakerHref } from "@/lib/flow-items/format"

export const SNEAKERZ_SORTS = ["number", "rarity", "traits", "jump", "drip"] as const
export type SneakerzSort = (typeof SNEAKERZ_SORTS)[number]

export interface SneakerzQuery {
  rarity?: string | null
  design?: string | null
  enhancement?: string | null
  team?: string | null
  number?: number | null
  sort?: SneakerzSort
  limit?: number
  offset?: number
}

/** The Sneakerz catalog: every minted set-7 template (all 20,735 are minted, read 2026-12-11). */
export async function readSneakerz(q: SneakerzQuery = {}): Promise<Read<{ rows: SneakerRow[]; total: number | null }>> {
  try {
    let query = db.from("sneakerz_templates").select(SNEAKER_COLS, { count: "exact" }).gt("minted", 0)
    if (q.rarity) query = query.eq("rarity", q.rarity)
    if (q.design) query = query.eq("design", q.design)
    if (q.enhancement) query = query.eq("enhancement", q.enhancement)
    if (q.team) query = query.eq("team", q.team)
    if (q.number != null) query = query.eq("sneaker_number", q.number)
    const sort = q.sort ?? "number"
    // Rarity: rarest tier first (rarity_tier, a generated column: Iconic 1 … Common 6), then by number.
    query = sort === "rarity"
      ? query.order("rarity_tier", { ascending: true, nullsFirst: false }).order("sneaker_number", { ascending: true }).order("template_id", { ascending: true })
      : sort === "traits"
      ? query.order("rarity_rank", { ascending: true, nullsFirst: false }).order("template_id", { ascending: true })
      : sort === "jump"
      ? query.order("jump", { ascending: false, nullsFirst: false }).order("template_id", { ascending: true })
      : sort === "drip"
        ? query.order("dripfactor", { ascending: false, nullsFirst: false }).order("template_id", { ascending: true })
        : query.order("sneaker_number", { ascending: true }).order("template_id", { ascending: true })
    const limit = Math.min(Math.max(q.limit ?? 48, 1), 96)
    const offset = Math.max(q.offset ?? 0, 0)
    const { data, error, count } = await boundedRead(query.range(offset, offset + limit - 1), "flow-items/sneakerz", { isAnswer: (e) => isPageBeyondTheEnd(e, offset) })
    if (isPageBeyondTheEnd(error, offset)) return { ok: true, value: { rows: [], total: null } }
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    return { ok: true, value: { rows: (data as Array<Record<string, unknown>>).map(sneakerRow), total: typeof count === "number" ? count : null } }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface Facet { v: string; n: number }
export interface SneakerzFacets {
  total: number
  nfts: number
  rarities: Facet[]
  designs: Facet[]
  enhancements: Facet[]
  teams: Facet[]
}

export async function readSneakerzFacets(): Promise<Read<SneakerzFacets>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_sneakerz_facets"), "flow-items/sneakerz-facets")
    if (error || !data || typeof data !== "object") return { ok: false, error: String(error?.message ?? "no data") }
    const d = data as Record<string, unknown>
    const total = num(d.total)
    if (total === null || !Array.isArray(d.rarities)) return { ok: false, error: "sneakerz facets: unexpected shape" }
    const clean = (a: unknown) => (Array.isArray(a) ? (a as Facet[]).map((x) => ({ v: String(x.v), n: Number(x.n) })) : [])
    return { ok: true, value: { total, nfts: num(d.nfts) ?? total, rarities: clean(d.rarities), designs: clean(d.designs), enhancements: clean(d.enhancements), teams: clean(d.teams) } }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface SneakerProfile {
  sneaker: SneakerRow
  total: number
  jump_rank: number
  counts: { rarity: number; design: number; enhancement: number; accessory: number; background: number; dripfactor: number; team: number }
  nft: { nft_id: number; holder_address: string | null; holder_checked_at: string | null; username: string | null; label: string | null } | null
  /** Recorded sales of this Sneaker's NFT (2026-12-11); null when the profile carried none (no NFT known). */
  sales: { n: number; last_price_usd: number | null; last_sold_at: string | null; last_venue: string | null } | null
}

/** One Sneaker by template id, or { ok: true, value: null } when no minted Sneaker has that template. */
export async function readSneakerProfile(templateId: number): Promise<Read<SneakerProfile | null>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_sneaker_profile", { p_template_id: templateId }), "flow-items/sneaker-profile")
    if (error) return { ok: false, error: String(error.message ?? error) }
    if (data === null || data === undefined) return { ok: true, value: null }
    const d = data as Record<string, unknown>
    const s = d.sneaker as Record<string, unknown> | undefined
    const total = num(d.total)
    if (!s || total === null || !d.counts) return { ok: false, error: "sneaker profile: unexpected shape" }
    const nft = d.nft as Record<string, unknown> | null
    return {
      ok: true,
      value: {
        sneaker: sneakerRow(s),
        total,
        jump_rank: Number(d.jump_rank),
        counts: d.counts as SneakerProfile["counts"],
        nft: nft && nft.nft_id != null
          ? { nft_id: Number(nft.nft_id), holder_address: (nft.holder_address as string | null) ?? null, holder_checked_at: (nft.holder_checked_at as string | null) ?? null, username: (nft.username as string | null) ?? null, label: (nft.label as string | null) ?? null }
          : null,
        sales: d.sales && typeof d.sales === "object" && num((d.sales as Record<string, unknown>).n) !== null
          ? (() => { const x = d.sales as Record<string, unknown>; return { n: Number(x.n), last_price_usd: num(x.last_price_usd), last_sold_at: (x.last_sold_at as string | null) ?? null, last_venue: (x.last_venue as string | null) ?? null } })()
          : null,
      },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** A Sneaker a wallet holds: its NFT id and its catalog row. */
export type HeldSneaker = SneakerRow & { nft_id: number }

/**
 * Every Sneaker RPC has found in one Flow wallet (2026-12-11, for Streetball pairing on a Baller's
 * page), up to `cap`. `complete` is false when the wallet holds more than the cap or a page was short
 * of its catalog rows — the caller says so rather than calling the list the whole wallet.
 */
export async function readHeldSneakerz(holder: string, cap = 2000): Promise<Read<{ rows: HeldSneaker[]; complete: boolean }>> {
  try {
    const items: Array<{ nft_id: number; template_id: number }> = []
    let complete = true
    for (let from = 0; ; from += 1000) {
      const { data, error } = await boundedRead(
        db.from("flow_items").select("nft_id,template_id").eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", "sneaker").eq("holder_address", holder)
          .order("nft_id", { ascending: true }).range(from, from + 999),
        "flow-items/held-sneakerz",
      )
      if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
      for (const r of data as Array<Record<string, unknown>>) if (r.template_id != null) items.push({ nft_id: Number(r.nft_id), template_id: Number(r.template_id) })
      if (data.length < 1000) break
      if (from + 1000 >= cap) { complete = false; break }
    }
    const ids = [...new Set(items.map((i) => i.template_id))]
    const byTpl = new Map<number, SneakerRow>()
    for (let i = 0; i < ids.length; i += 300) {
      const { data, error } = await boundedRead(db.from("sneakerz_templates").select(SNEAKER_COLS).in("template_id", ids.slice(i, i + 300)), "flow-items/held-sneakerz-templates")
      if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
      for (const r of data as Array<Record<string, unknown>>) { const row = sneakerRow(r); byTpl.set(row.template_id, row) }
    }
    const rows: HeldSneaker[] = []
    for (const it of items) { const t = byTpl.get(it.template_id); if (t) rows.push({ ...t, nft_id: it.nft_id }); else complete = false }
    return { ok: true, value: { rows, complete } }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** The template of a Sneaker NFT RPC has read, or { ok: true, value: null } when it has not. */
export async function readSneakerTemplateForNft(nftId: number): Promise<Read<number | null>> {
  try {
    const { data, error } = await boundedRead(
      db.from("flow_items").select("template_id").eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", "sneaker").eq("nft_id", nftId).maybeSingle(),
      "flow-items/sneaker-template",
    )
    if (error) return { ok: false, error: String(error.message ?? error) }
    return { ok: true, value: data?.template_id != null ? Number(data.template_id) : null }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface SneakerzSummary {
  total: number
  located: number
  holders: number
  system_held: number
  oldest_check: string | null
  /** Bridged to Flow EVM (2026-12-11), not in located / holders / top. */
  evm_held: number
  evm_wallets: number
  by_rarity: Array<{ rarity: string; n: number; located: number }>
  top: Array<{ holder_address: string; username: string | null; sneakerz: number; iconic: number; legendary: number; team_colorways: number }>
}

export async function readSneakerzSummary(limit = 15): Promise<Read<SneakerzSummary>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_sneakerz_summary", { p_limit: limit }), "flow-items/sneakerz-summary")
    if (error || !data || typeof data !== "object") return { ok: false, error: String(error?.message ?? "no data") }
    const d = data as Record<string, unknown>
    const total = num(d.total)
    if (total === null || !Array.isArray(d.top) || !Array.isArray(d.by_rarity)) return { ok: false, error: "sneakerz summary: unexpected shape" }
    return {
      ok: true,
      value: {
        total,
        located: Number(d.located ?? 0),
        holders: Number(d.holders ?? 0),
        system_held: Number(d.system_held ?? 0),
        oldest_check: (d.oldest_check as string | null) ?? null,
        evm_held: Number(d.evm_held ?? 0),
        evm_wallets: Number(d.evm_wallets ?? 0),
        by_rarity: (d.by_rarity as Array<Record<string, unknown>>).map((r) => ({ rarity: String(r.rarity), n: Number(r.n), located: Number(r.located) })),
        top: (d.top as Array<Record<string, unknown>>).map((t) => ({
          holder_address: String(t.holder_address),
          username: (t.username as string | null) ?? null,
          sneakerz: Number(t.sneakerz),
          iconic: Number(t.iconic),
          legendary: Number(t.legendary),
          team_colorways: Number(t.team_colorways),
        })),
      },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
