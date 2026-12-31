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
// The two fetchers live in lib/insights/pulls-fetch.ts (async; kept apart from the formatters so the
// usd-negative-sign-first walker, which calls every export with a number, never fires a DB read).
// Both are service_role only; the page and /api/public/... read them through supabaseAdmin.
//
// ⚠ Values are CURRENT fair-market value (pack_rips.pull_value_usd's basis), not value at open.
// ⚠ The pack price is the drop's retail when we hold it, else the pack's CURRENT market price
//   (`price_kind` says which) — the page names the kind, never presents one as the other.
// ⚠ Only OPENED packs exist in these tables, so a sealed pack's contents are never revealed.
// ⚠ PANINI has no per-pack open record (no opener, no pack contents), so it has no rips. The board's
//   `panini` block is the cards SEEN PULLED from packs over 7 days: a rise in an edition's pulled
//   count between two walks of panini_edition_supply_obs (walk gap ~3 days at the median). Each
//   card carries both ends of that window; the page says "between", never an exact time.
// ⚠ `source` is "onchain" on every row today; physical rips logged by users join the same
//   shape later (Trevor 2026-12-20: "We want to add physical cards at some point").

import { fromDbSlug } from "@/lib/collections"
import { isTicketPricedPack } from "@/lib/packs/ticket-price"
import { editionRouteHref } from "@/lib/entity-href"
import { usdSignFirst } from "@/lib/usd-format"
import { proxyIpfsImageUrl, thumbWidthFor } from "@/lib/ipfs-media"

export type PullsList = "latest" | "biggest" | "best_24h" | "best_roi"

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

/** A Panini card seen pulled from a pack between two walks (no opener, no pack). */
export interface PaniniPullHit {
  name: string
  set: string | null
  /** Panini product (e.g. "2022 Panini NFT Mosaic Road to World Cup FIFA Soccer"). */
  product: string | null
  tier: string | null
  circ: number | null
  /** Copies of this card seen pulled in the window. */
  pulled: number
  fmv_usd: number | null
  /** The walk before the rise (the earliest it can have been pulled). */
  since: string | null
  /** The walk that saw the rise (the latest it can have been pulled). */
  seen: string | null
  thumb: string | null
  link_key: string | null
}

export interface PaniniPulls {
  cards_7d: number
  editions_7d: number
  value_7d_usd: number
  hits: PaniniPullHit[]
}

export interface PullsBoard {
  computed_at: string | null
  stats: Record<string, PullsStats>
  lists: Record<PullsList, PullRow[]>
  /** Null when the board predates the Panini block, never a fabricated zero. */
  panini: PaniniPulls | null
}

export const EMPTY_PULLS_BOARD: PullsBoard = {
  computed_at: null,
  stats: {},
  lists: { latest: [], biggest: [], best_24h: [], best_roi: [] },
  panini: null,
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
  // A Trade Ticket pack's drop price is a ticket count: no dollar price, so no multiple of one (lib/packs/ticket-price.ts).
  const ticketPrice = r.price_kind === "drop" && isTicketPricedPack(strOrNull(r.pack))
  return {
    source: r.source === "physical" ? "physical" : "onchain",
    collection,
    pack_nft_id,
    dist_id: strOrNull(r.dist_id),
    pack: strOrNull(r.pack),
    pack_image: strOrNull(r.pack_image),
    price_usd: ticketPrice ? null : numOrNull(r.price_usd),
    price_kind: ticketPrice ? null : r.price_kind === "drop" || r.price_kind === "market" ? r.price_kind : null,
    opened_at,
    username: strOrNull(r.username),
    wallet: strOrNull(r.wallet),
    value_usd: numOrNull(r.value_usd),
    // The board carries the count as `pulls`; the one-rip read carries it as `pulls_count` (its `pulls` is the list).
    pulls: Array.isArray(r.pulls) ? numOrNull(r.pulls_count) : numOrNull(r.pulls ?? r.pulls_count),
    pct: numOrNull(r.pct),
    drop_opens: numOrNull(r.drop_opens),
    mult: ticketPrice ? null : numOrNull(r.mult),
    hit: shapeHit(r.hit),
  }
}

/** Shape one raw jsonb board. Exported for tests. */
export function shapePaniniHit(h: any): PaniniPullHit | null {
  if (!h || typeof h !== "object") return null
  const name = strOrNull(h.name)
  const pulled = numOrNull(h.pulled)
  if (!name || pulled == null || pulled <= 0) return null
  const set = strOrNull(h.set)
  const product = strOrNull(h.product)
  return {
    name,
    set,
    // The board takes the product from the set's "Product · Set" name; a set named without a product
    // prefix yields the set name again ("Color Blast" / "Color Blast"), which is no product at all.
    product: product && product !== set ? product : null,
    tier: strOrNull(h.tier),
    circ: numOrNull(h.circ),
    pulled,
    fmv_usd: numOrNull(h.fmv_usd),
    since: strOrNull(h.since),
    seen: strOrNull(h.seen),
    thumb: strOrNull(h.thumb),
    link_key: strOrNull(h.link_key),
  }
}

export function shapePaniniPulls(raw: any): PaniniPulls | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const cards = numOrNull(raw.cards_7d)
  const editions = numOrNull(raw.editions_7d)
  const value = numOrNull(raw.value_7d_usd)
  if (cards == null || editions == null || value == null) return null
  const hits = Array.isArray(raw.hits) ? raw.hits.map(shapePaniniHit).filter((x: PaniniPullHit | null): x is PaniniPullHit => x !== null) : []
  return { cards_7d: cards, editions_7d: editions, value_7d_usd: value, hits }
}

const PT_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/Los_Angeles" })
/** "Dec 9 – Dec 17" (PT) — the window a Panini card was seen pulled in. */
export function paniniWindowLabel(since: string | null, seen: string | null): string | null {
  const a = since ? new Date(since) : null
  const b = seen ? new Date(seen) : null
  const ok = (d: Date | null) => d != null && !Number.isNaN(d.getTime())
  if (!ok(b)) return null
  const bs = PT_DAY.format(b!)
  if (!ok(a)) return `by ${bs}`
  const as = PT_DAY.format(a!)
  return as === bs ? bs : `${as} – ${bs}`
}

export function paniniHitHref(h: Pick<PaniniPullHit, "link_key">): string | null {
  const urlSlug = fromDbSlug("panini_blockchain")
  return h.link_key && urlSlug ? editionRouteHref(urlSlug, h.link_key) : null
}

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
      best_roi: list(raw?.lists?.best_roi).filter((r) => r.mult !== null),
    },
    panini: shapePaniniPulls(raw?.panini),
  }
}

export interface PackRip extends PullRow {
  pull_list: PullHit[]
}

/** Collections the rip page can read (the opens tables behind get_public_pack_rip). */
export const PULLS_COLLECTIONS = ["nba_top_shot", "nfl_all_day", "disney_pinnacle", "laliga_golazos"] as const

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

/**
 * The rip page for a pack opened in the user's own binder (the Opened tab's "See the rip" link).
 * Null for a collection without per-pack opens here, a non-numeric id (a reconstructed custodial
 * rip carries a delivery-burst id, not a pack NFT id), or an unknown slug.
 */
export function ripPageHref(collectionUrlSlug: string, packNftId: string): string | null {
  const urlOk = ["nba-top-shot", "nfl-all-day", "disney-pinnacle", "laliga-golazos"].includes(collectionUrlSlug)
  if (!urlOk || !/^[0-9]{1,20}$/.test(packNftId)) return null
  return `/insights/pulls/${collectionUrlSlug}/${encodeURIComponent(packNftId)}`
}

/** A pack opens its detail page (Trevor's rule), never the simulator. */
export function packHref(r: Pick<PullRow, "collection" | "dist_id">): string | null {
  if (!r.dist_id) return null
  const urlSlug = fromDbSlug(r.collection)
  return urlSlug ? `/${urlSlug}/pack/dist/${encodeURIComponent(r.dist_id)}` : null
}

/**
 * A pull's thumbnail at tile size. Top Shot's `assets.nbatopshot.com/media/<id>?type=hero` is the
 * 2880×2880 master unless asked for a width (measured 2026-12-20: `&width=144` returns 144×144), so a
 * 72 px tile asks for one; IPFS / Arweave art goes through the resizing proxies; other art passes through.
 */
export function pullThumb(url: string | null | undefined, cssPx: number): string | null {
  if (!url) return null
  const w = thumbWidthFor(cssPx * 2)
  try {
    const u = new URL(url)
    if (u.hostname === "assets.nbatopshot.com") {
      u.searchParams.set("width", String(w))
      return u.toString()
    }
  } catch {
    // a relative url (e.g. /api/public/pinnacle-image/...) is already ours
  }
  return proxyIpfsImageUrl(url, w)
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
