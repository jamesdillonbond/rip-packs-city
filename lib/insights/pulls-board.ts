// lib/insights/pulls-board.ts
//
// Shared fetch + shape for the public Pulls feed (/insights/pulls, 2026-12-20) and the
// one-rip share page (/insights/pulls/<collection>/<pack nft id>).
//
// Trevor, after the Refractor (refractorus.com) intel: "Do it all". Refractor's /pulls is a
// public feed of rips with a hit and a rarity tag and NO prices. RPC holds the on-chain opens
// and their current FMV, so every rip here is ranked against every other opened pack of the
// same drop ("better than 97 % of rips of this pack") and against the pack's price.
//
// WHERE THE NUMBERS COME FROM
//   public.public_pulls_board — ONE jsonb row, rewritten every 20 min by
//     refresh_public_pulls_board() (pg_cron rpc-public-pulls-board): the last 7 days of valued
//     opens on Top Shot, All Day, Pinnacle and Golazos, three lists ranked per collection.
//   public.pack_rip_value_quantiles — each drop's 1st..99th percentile of pulled value over ALL
//     its valued opens (daily, rpc-pack-rip-value-quantiles). `pct` is the share of that drop's
//     opens this rip beat; NULL when the drop has < 20 valued opens.
//   get_public_pack_rip(collection, pack) — one rip with every pull (service role only).
// Both are service_role only; the page and /api/public/... read them through supabaseAdmin.
//
// ⚠ Values are CURRENT fair-market value (pack_rips.pull_value_usd's basis), not value at open.
// ⚠ The pack price is the drop's retail when we hold it, else the pack's CURRENT market price
//   (`price_kind` says which) — the page names the kind, never presents one as the other.
// ⚠ Only OPENED packs exist in these tables, so a sealed pack's contents are never revealed.
// ⚠ `source` is "onchain" on every row today; physical rips logged by users join the same
//   shape later (Trevor 2026-12-20: "We want to add physical cards at some point").

import { fromDbSlug } from "@/lib/collections"
import { editionRouteHref } from "@/lib/entity-href"
import { usdSignFirst } from "@/lib/usd-format"

export type PullsList = "latest" | "biggest" | "best_24h"

export interface PullHit {
  name: string
  set: string | null
  tier: string | null
  serial: number | null
  circ: number | null
  thumb: string | null
  /** Edition external id (Pinnacle: render id) — the edition page key. */
  link_key: string | null
  fmv_usd: number | null
}

export interface PullRow {
  source: "onchain" | "physical"
  /** DB collection slug (nba_top_shot, nfl_all_day, disney_pinnacle, laliga_golazos). */
  collection: string
  pack_nft_id: string
  dist_id: string | null
  pack: string | null
  pack_image: string | null
  price_usd: number | null
  /** "drop" = the drop's retail price; "market" = the pack's current market price. */
  price_kind: "drop" | "market" | null
  opened_at: string
  username: string | null
  /** The raw wallet, only when there is no username. */
  wallet: string | null
  value_usd: number | null
  pulls: number | null
  /** Share (0..1) of the drop's valued opens this rip beat. Null under 20 opens. */
  pct: number | null
  drop_opens: number | null
  /** Pulled value ÷ pack price. Null when the drop has no price. */
  mult: number | null
  hit: PullHit | null
}

export interface PullsStats {
  rips_24h: number
  rips_7d: number
  value_7d_usd: number
  best_usd: number | null
}

export interface PullsBoard {
  computed_at: string | null
  stats: Record<string, PullsStats>
  lists: Record<PullsList, PullRow[]>
}

export const EMPTY_PULLS_BOARD: PullsBoard = {
  computed_at: null,
  stats: {},
  lists: { latest: [], biggest: [], best_24h: [] },
}

const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null)

export function shapeHit(raw: any): PullHit | null {
  if (!raw || typeof raw !== "object") return null
  const name = strOrNull(raw.name)
  if (!name) return null
  return {
    name,
    set: strOrNull(raw.set),
    tier: strOrNull(raw.tier),
    serial: numOrNull(raw.serial),
    circ: numOrNull(raw.circ),
    thumb: strOrNull(raw.thumb),
    link_key: strOrNull(raw.link_key),
    fmv_usd: numOrNull(raw.fmv_usd),
  }
}

export function shapeRow(r: any): PullRow | null {
  if (!r || typeof r !== "object") return null
  const collection = strOrNull(r.collection)
  const pack_nft_id = strOrNull(r.pack_nft_id)
  const opened_at = strOrNull(r.opened_at)
  if (!collection || !pack_nft_id || !opened_at) return null
  return {
    source: r.source === "physical" ? "physical" : "onchain",
    collection,
    pack_nft_id,
    dist_id: strOrNull(r.dist_id),
    pack: strOrNull(r.pack),
    pack_image: strOrNull(r.pack_image),
    price_usd: numOrNull(r.price_usd),
    price_kind: r.price_kind === "drop" || r.price_kind === "market" ? r.price_kind : null,
    opened_at,
    username: strOrNull(r.username),
    wallet: strOrNull(r.wallet),
    value_usd: numOrNull(r.value_usd),
    // The board carries the count as `pulls`; the one-rip read carries it as `pulls_count` (its `pulls` is the list).
    pulls: Array.isArray(r.pulls) ? numOrNull(r.pulls_count) : numOrNull(r.pulls ?? r.pulls_count),
    pct: numOrNull(r.pct),
    drop_opens: numOrNull(r.drop_opens),
    mult: numOrNull(r.mult),
    hit: shapeHit(r.hit),
  }
}

/** Shape one raw jsonb board. Exported for tests. */
export function shapePullsBoard(raw: any, computedAt: string | null): PullsBoard {
  const list = (rows: any): PullRow[] =>
    Array.isArray(rows) ? rows.map(shapeRow).filter((x): x is PullRow => x !== null) : []
  const stats: Record<string, PullsStats> = {}
  if (raw?.stats && typeof raw.stats === "object" && !Array.isArray(raw.stats)) {
    for (const [slug, s] of Object.entries(raw.stats as Record<string, any>)) {
      stats[slug] = {
        rips_24h: numOrNull(s?.rips_24h) ?? 0,
        rips_7d: numOrNull(s?.rips_7d) ?? 0,
        value_7d_usd: numOrNull(s?.value_7d_usd) ?? 0,
        best_usd: numOrNull(s?.best_usd),
      }
    }
  }
  return {
    computed_at: computedAt ?? strOrNull(raw?.computed_at),
    stats,
    lists: {
      latest: list(raw?.lists?.latest),
      biggest: list(raw?.lists?.biggest),
      best_24h: list(raw?.lists?.best_24h),
    },
  }
}

/**
 * Read the precomputed board. THROWS on a failed read AND on a missing row — the snapshot is
 * rewritten every 20 minutes, so "no row" means the writer never ran, which is not the same
 * answer as "nobody opened a pack" and must not render as one.
 */
export async function fetchPullsBoard(db: any): Promise<PullsBoard> {
  const { data, error } = await db.from("public_pulls_board").select("board, computed_at").eq("id", 1).maybeSingle()
  if (error) throw new Error(`public_pulls_board: ${error.message}`)
  if (!data?.board) throw new Error("public_pulls_board: no snapshot has been written")
  return shapePullsBoard(data.board, typeof data.computed_at === "string" ? data.computed_at : null)
}

export interface PackRip extends PullRow {
  pull_list: PullHit[]
}

/** Collections the rip page can read (the opens tables behind get_public_pack_rip). */
export const PULLS_COLLECTIONS = ["nba_top_shot", "nfl_all_day", "disney_pinnacle", "laliga_golazos"] as const

/**
 * One rip with every pull. Returns `{ rip: null }` for a pack we hold no open of (unknown, or
 * still sealed). THROWS on a failed read — a timeout must not render as "this pack was never
 * opened".
 */
export async function fetchPackRip(db: any, collectionDbSlug: string, packNftId: string): Promise<{ rip: PackRip | null }> {
  if (!(PULLS_COLLECTIONS as readonly string[]).includes(collectionDbSlug)) return { rip: null }
  if (!/^[0-9A-Za-z_-]{1,80}$/.test(packNftId)) return { rip: null }
  const { data, error } = await db.rpc("get_public_pack_rip", { p_collection_slug: collectionDbSlug, p_pack_nft_id: packNftId })
  if (error) throw new Error(`get_public_pack_rip: ${error.message}`)
  if (!data || data.found !== true) return { rip: null }
  const row = shapeRow(data)
  if (!row) return { rip: null }
  const pull_list = Array.isArray(data.pulls) ? data.pulls.map(shapeHit).filter((x: PullHit | null): x is PullHit => x !== null) : []
  return { rip: { ...row, hit: pull_list[0] ?? null, pull_list } }
}

const COLLECTION_LABEL: Record<string, string> = {
  nba_top_shot: "Top Shot",
  nfl_all_day: "All Day",
  disney_pinnacle: "Pinnacle",
  laliga_golazos: "Golazos",
}
export function pullsCollectionLabel(dbSlug: string): string {
  return COLLECTION_LABEL[dbSlug] ?? dbSlug
}

/** Display order for the collection chips. */
export const PULLS_COLLECTION_ORDER = ["nba_top_shot", "disney_pinnacle", "nfl_all_day", "laliga_golazos"] as const

/** Trevor's unit rule: Pinnacle pulls are Pins; Top Shot / All Day / Golazos are Moments. */
export function pullUnit(dbSlug: string, n: number): string {
  const one = dbSlug === "disney_pinnacle" ? "Pin" : "Moment"
  return n === 1 ? one : `${one}s`
}

/** The opener's name: a username, else a shortened wallet marked "…", else "A collector". */
export function openerName(r: Pick<PullRow, "username" | "wallet">): string {
  if (r.username) return r.username
  const k = r.wallet
  if (!k) return "A collector"
  if (k.length <= 12) return k
  return k.startsWith("0x") ? `${k.slice(0, 6)}…${k.slice(-4)}` : `${k.slice(0, 4)}…${k.slice(-4)}`
}

/**
 * "Top 1%" / "Top 4%" / "Better than 62%" — the rip score in words. Null when unranked.
 * pct is the share BEATEN, so the top share is 1 - pct (never shown as "Top 0%").
 */
export function pctLabel(pct: number | null): string | null {
  if (pct == null || !Number.isFinite(pct)) return null
  const top = Math.max(1, Math.round((1 - pct) * 100))
  if (top <= 25) return `Top ${top}%`
  return `Better than ${Math.round(pct * 100)}%`
}

/** 🔥 for a top-10 % rip, 💎 for a top-1 % one — Refractor's flames and gems, on real ranks. */
export function ripBadge(pct: number | null): "gem" | "fire" | null {
  if (pct == null) return null
  if (pct >= 0.99) return "gem"
  if (pct >= 0.9) return "fire"
  return null
}

export function ripHref(r: Pick<PullRow, "collection" | "pack_nft_id">): string | null {
  const urlSlug = fromDbSlug(r.collection)
  return urlSlug ? `/insights/pulls/${urlSlug}/${encodeURIComponent(r.pack_nft_id)}` : null
}

export function hitHref(collection: string, hit: Pick<PullHit, "link_key"> | null): string | null {
  if (!hit?.link_key) return null
  const urlSlug = fromDbSlug(collection)
  return urlSlug ? editionRouteHref(urlSlug, hit.link_key) : null
}

/** A pack opens its detail page (Trevor's rule), never the simulator. */
export function packHref(r: Pick<PullRow, "collection" | "dist_id">): string | null {
  if (!r.dist_id) return null
  const urlSlug = fromDbSlug(r.collection)
  return urlSlug ? `/${urlSlug}/pack/dist/${encodeURIComponent(r.dist_id)}` : null
}

export function fmtUsd(n: number | null | undefined): string {
  const neg = usdSignFirst(n, fmtUsd); if (neg !== null) return neg
  if (n == null || !Number.isFinite(n)) return "—"
  if (n >= 1000) return `$${Math.round(n).toLocaleString("en-US")}`
  return `$${n.toFixed(2)}`
}

export function priceLabel(r: Pick<PullRow, "price_usd" | "price_kind">): string | null {
  if (r.price_usd == null) return null
  return r.price_kind === "drop" ? `${fmtUsd(r.price_usd)} drop price` : `${fmtUsd(r.price_usd)} pack price now`
}
