// lib/insights/pack-calendar.ts
//
// The week's Dapper pack drops — Top Shot and All Day, plus Golazos and Pinnacle once the book
// walks them (`laliga` / `disney`, migration audit_20261108_atlas_pack_book_adds_golazos_and_pinnacle) —
// from the Atlas pack book
// (`atlas_pack_market`, walked every 15 min by `atlas_pack_market_tick`, migration
// 20261101022135). Built 2026-11-08 for the @RipPacksCity "drops this week" post
// (docs/social/x-calendar.md): no other RPC table lists a drop before its first pack sells.
//
// HONESTY. The book is only published from its last COMPLETE pass — the same rule as
// `atlas_pack_book()` — so a pass caught half-way never reads as "fewer drops". With no
// complete pass the calendar is `complete: false` and has no rows; the caller says so rather
// than posting an empty week. A drop's window is Dapper's own `start_time` / `end_time`; for an
// RSVP drop that window is the RSVP, so `kind` carries the distinction and copy must not call
// an RSVP close a sale.
//
// WHICH PRODUCTS. The book's own state rows decide: a product is read when it has a
// `atlas_pack_market_state` row, so adding one in the DB widens the calendar with no code change.
// `complete` is true only when EVERY walked product has a complete pass; drops come only from
// products that do, and `complete_at` names the one that does not, so a half-walked product is
// reported as unread, never as a week without drops.
//
// PANINI (2026-11-08): `panini_pack_drops` — Panini's own release date per pack, from the store
// `packs` / `packsTimeline` lists the residential runner captures (lib/panini/pack-drops.ts). Its
// `panini_products.first_seen_at` is NOT used: that is when our runner discovered a product. The
// table is "read" only while the runner has refreshed it in the last PANINI_FRESH_HOURS.
//
// CANDY MLB (2026-11-08): Candy's own store has been offline since its October wallet migration
// (candy.io: "The new candy.io is on its way"), so no store lists a drop. Candy announces drops on
// its blog, so the calendar carries `announcements` — drop-titled posts from blog.candy.io's RSS in
// the window, linked — never a fabricated date or price.
//
// PINNACLE OPEN EDITIONS (2026-11-08): not packs — no PackNFT, no Atlas book row. While an Open
// Edition is on sale its pins are minted straight into buyers' wallets, so the only record is
// `pinnacle_mint_events` (get_pinnacle_open_edition_drops). It is seen only once it is MINTING:
// no announced start, no price, no end. "open" = a pin minted in the last OE_MINTING_HOURS; a set
// that stopped minting has "ended" (Gargoyles Vol.1 stopped on the minute its drop closed). The
// source is unread unless the mint lane is at the chain head (`lane_as_of`), because only then does
// "nothing minting" mean nothing is on sale.
//
// UFC STRIKE: market closed; not read. Say so; never imply it had no drops.

import { slugifyName } from "@/lib/entity-labels"
import { COLLECTION_UUID_BY_SLUG } from "@/lib/collections"
import { applyDropCorrections, buildManualDrops, DROP_CORRECTIONS, MANUAL_DROPS, openLeftoverSales, releaseBookCorrections, releaseBookDrops, type DropCorrection, type ManualDrop, type ReleaseBookRow, type ReleaseStockRow } from "@/lib/insights/manual-drops"
import { errorKeepingCode } from "@/lib/error-keeping-code"

export type PackCalendarProduct = "nba" | "nfl" | "laliga" | "disney"

export interface PackCalendarSourceRow {
  product: string
  dist_id: string
  title: string | null
  tier: string | null
  pack_type: string | null
  dist_type: string | null
  slots: number | null
  retail_usd: number | string | null
  start_time: string | null
  end_time: string | null
  image_url: string | null
}

export type DropStatus = "upcoming" | "open" | "ended"

export interface PackCalendarDrop {
  collection: "nba_top_shot" | "nfl_all_day" | "laliga_golazos" | "disney_pinnacle" | "panini_blockchain"
  dist_id: string
  title: string
  tier: string | null
  pack_type: string | null
  /**
   * "rsvp" when Dapper sells it by reservation (the window is the RSVP), "open_edition" for a Pinnacle
   * Open Edition seen minting (no price, no announced end), "trade_in" for a pack you trade Moments
   * in for (Top Shot This; hand-entered in lib/insights/manual-drops.ts), "capsule" for a Pinnacle
   * mystery-capsule sale (set by a DROP_CORRECTIONS entry), else "sale".
   */
  kind: "rsvp" | "sale" | "open_edition" | "trade_in" | "capsule"
  slots: number | null
  retail_usd: number | null
  start_time: string
  end_time: string | null
  status: DropStatus
  /** RPC's own pack page; it 404s until the dist has a pack_distributions row. */
  detail_href: string
  /** Panini only: the store's sport ("BASKETBALL", "ENTERTAINMENT", …). */
  sport?: string | null
  /** Panini only: fewer than LOW_STOCK_SHARE of the pack's supply is left (store counts). */
  low_stock?: boolean
  /**
   * Pinnacle draws only (2026-12-24): `end_time` is the pack book's, which is the leftover sale's close, not the
   * draw's (Friends-Giving Vol.2 11-13 vs 11-20; Holiday 2026 12-29 vs 1-4). Copy must not say when requests close.
   * Cleared by a DROP_CORRECTIONS entry read from the official page.
   */
  close_unconfirmed?: boolean
  /** Pinnacle capsule sales: the set's own RPC page, which carries the capsule's odds and value. */
  set_href?: string
  /** Hand-entered drops only: what you give for a pack ("trade in $10 of Luka Moments per pack"). */
  detail?: string
  /**
   * Pinnacle pack drops only: pins minted for the release's set (pinnacle_catalog.total_minted
   * summed over the set whose name ends "• <title>"). Pinnacle mints a Limited Edition's supply
   * into its own account before the release opens (11-19: Frozen Seasonal Harvest Vol.1, 490;
   * Winnie the Pooh: Friends-Giving Vol.2, 790), so it is known before the official page lists
   * it. MINTED, not capsules on offer: some pins ride other releases (98 Friends-Giving Vol.2 LE
   * pins were hidden in Mugs Vol.1 capsules). Absent when the set is not in the catalog or a row
   * has no count — never 0.
   */
  minted?: number
  /**
   * The pack's own art (2026-11-29, Trevor: "can we include pack art on these graphics?"): Dapper's
   * pack image from the book (atlas_pack_market.image_url), Panini's from its store (`pack_img`).
   * Absent when the source has none (Golazos rows carry no image) — the drops image then shows the
   * card without art, never a stand-in.
   */
  image_url?: string | null
  /**
   * What the pack holds, in the publisher's own words: Dapper's pack description
   * (pack_distributions.metadata.description, seeded from the book — "Freshman Gems and Metallic Gold
   * LE rookies, four Mojo Legendaries…"), Panini's guarantee list (`pack_label`). The daily X draft
   * names a pack's notable contents from THIS, never from a guess at the players (11-29: the draft
   * labelled Rare Air "Kon Knueppel" from the official page's day label; it is a multi-player pack).
   */
  description?: string | null
  /**
   * Panini only, an OPEN drop whose store counts are both known (2026-12-07): packs left and the
   * pack's total supply, from panini_pack_drops.remaining_qty / total_qty. Absent when either count
   * is missing, the total is 0, or none are left (the store's "in stock" with 0 left is not a count to
   * publish) — never a guessed number.
   */
  supply_left?: number
  supply_total?: number
  /**
   * Panini only (2026-12-07): the pack's page on Panini's own store, https://nft.paniniamerica.net/<url_key>
   * — the form Panini's home page links (verified in Chrome: the Rolling Stones page renders the pack,
   * a made-up key lands on Panini's 404; the earlier "<url_key>.html" guess rendered only a generic
   * landing). Absent unless url_key is the store's own "pack-…" key.
   */
  store_url?: string
  /**
   * Pinnacle only (2026-12-07, Trevor: "We need the pack images"): Pinnacle's pack book carries no
   * pack art, so a drop shows up to three real pins from ITS OWN set (pinnacle_catalog rows whose
   * set_name ends "• <title>"), served by our pin-image route. Chasers first. Absent when the set is
   * not in the catalog — never a pin from another set.
   */
  pin_art?: PinArt[]
  /** Pinnacle only: how many pins (catalog rows) the release's set holds. Absent when unknown. */
  set_pins?: number
}

export interface PinArt {
  render_id: string
  src: string
  chaser: boolean
}

const COLLECTION: Record<PackCalendarProduct, PackCalendarDrop["collection"]> = {
  nba: "nba_top_shot",
  nfl: "nfl_all_day",
  laliga: "laliga_golazos",
  disney: "disney_pinnacle",
}
const URL_SLUG: Record<PackCalendarProduct, string> = {
  nba: "nba-top-shot",
  nfl: "nfl-all-day",
  laliga: "laliga-golazos",
  disney: "disney-pinnacle",
}
const isProduct = (p: string): p is PackCalendarProduct => Object.prototype.hasOwnProperty.call(COLLECTION, p)

const DAY_MS = 86_400_000
/** A drop that started before the week is listed only if it CLOSES within this many days. */
export const OPEN_CLOSE_DAYS = 14

/**
 * Which drops belong on "this week": anything starting within `daysBack` before now and
 * `daysAhead` after it, plus anything that started earlier and closes within OPEN_CLOSE_DAYS. A row with no
 * start time, or Atlas's year-2000 placeholder, is not a drop we can date and is left out.
 */
export function buildPackCalendar(
  rows: PackCalendarSourceRow[],
  now: Date,
  opts: { daysBack?: number; daysAhead?: number } = {},
): PackCalendarDrop[] {
  const back = now.getTime() - (opts.daysBack ?? 7) * DAY_MS
  const ahead = now.getTime() + (opts.daysAhead ?? 7) * DAY_MS
  const out: PackCalendarDrop[] = []
  for (const r of rows) {
    if (!isProduct(r.product)) continue
    if (!r.start_time || !/^[0-9]+$/.test(r.dist_id)) continue
    const start = Date.parse(r.start_time)
    if (!Number.isFinite(start) || new Date(start).getUTCFullYear() < 2015) continue
    const end = r.end_time ? Date.parse(r.end_time) : NaN
    const retail = r.retail_usd == null ? null : Number(r.retail_usd)
    const priced = retail != null && Number.isFinite(retail) && retail > 0
    // NOT A PUBLIC DROP (2026-11-15). A REWARD dist (challenge / leaderboard reward, Top Shot This
    // pack) is earned, never sold: the 11-15 draft listed Metallic Silver Week 1 & 2 Reward and the
    // Luka Top Shot This pack as "on sale now" a week after they went out. Trade-in drops come from
    // MANUAL_DROPS with their official window instead.
    if ((r.dist_type ?? "").toUpperCase() === "REWARD") continue
    // A dist with NO price and NO close that has already started has no window and no price we can
    // state (Rookie Debut Trade Ticket Pack: 72% opened by 11-15, still "on sale now"); it may be listed
    // only while upcoming, when its start is the one true fact.
    if (!priced && !Number.isFinite(end) && start <= now.getTime()) continue
    // An earlier start counts only with a real closing time still ahead and within OPEN_CLOSE_DAYS:
    // a dist with no end (reward packs, standing offers) or a year-long sale (Pinnacle's
    // "Star Wars Halloween Vol.1" closes 2027-10) would otherwise read as "open this week" every week.
    const stillOpen = start <= now.getTime() && Number.isFinite(end) && end > now.getTime() && end <= now.getTime() + OPEN_CLOSE_DAYS * DAY_MS
    const inWindow = start >= back && start <= ahead
    if (!inWindow && !(stillOpen && start >= now.getTime() - 60 * DAY_MS)) continue
    const status: DropStatus =
      start > now.getTime() ? "upcoming" : Number.isFinite(end) && end <= now.getTime() ? "ended" : "open"
    out.push({
      collection: COLLECTION[r.product],
      dist_id: r.dist_id,
      title: (r.title ?? "").trim() || `Pack #${r.dist_id}`,
      tier: r.tier,
      pack_type: r.pack_type,
      kind: (r.dist_type ?? "").toUpperCase() === "RSVP" ? "rsvp" : "sale",
      slots: r.slots,
      retail_usd: priced ? retail : null,
      start_time: new Date(start).toISOString(),
      end_time: Number.isFinite(end) ? new Date(end).toISOString() : null,
      status,
      detail_href: `/${URL_SLUG[r.product]}/pack/dist/${r.dist_id}`,
      image_url: r.image_url && /^https:\/\//.test(r.image_url) ? r.image_url : null,
      ...(r.product === "disney" && (r.dist_type ?? "").toUpperCase() === "RSVP" ? { close_unconfirmed: true } : {}),
    })
  }
  return out.sort((a, b) => a.start_time.localeCompare(b.start_time) || a.dist_id.localeCompare(b.dist_id))
}

export interface PackCalendarAnnouncement {
  collection: "candy_mlb"
  title: string
  url: string
  published_at: string
}

export type PackCalendarSource = PackCalendarProduct | "panini" | "candy" | "pinnacle_oe"

export interface PackCalendarResult {
  /** Every source read (Top Shot + All Day always expected). */
  complete: boolean
  /** As-of per source; null = that source is UNREAD (its drops are missing, not absent). */
  complete_at: Partial<Record<PackCalendarSource, string | null>>
  /** Drops from the sources that were read. */
  drops: PackCalendarDrop[]
  /** Candy MLB: drop announcements from its blog (no store lists Candy drops). */
  announcements: PackCalendarAnnouncement[]
  /**
   * Top Shot This trade-in packs the book carries (as REWARD dists, so never listed as drops) that
   * no MANUAL_DROPS entry covers. They ARE public drops — you trade Moments in — but their terms
   * live only on the official page, so each needs a hand entry. 11-16's Stephen Curry Top Shot
   * This Pack went out with none and was on no report.
   */
  needs_hand_entry: { dist_id: string; title: string; start_time: string }[]
}

const nameKey = (t: string) =>
  t.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/top shot this|\bpack\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim()

/**
 * Top Shot This dists in the book (REWARD rows, started within 7 days back / 7 ahead) with no
 * Top Shot `trade_in` MANUAL_DROPS entry naming the same player.
 */
export function topShotThisNeedingEntry(rows: PackCalendarSourceRow[], now: Date, manual: ManualDrop[]): { dist_id: string; title: string; start_time: string }[] {
  const t = now.getTime()
  const covered = manual.filter((m) => m.collection === "nba_top_shot").map((m) => nameKey(m.title))
  const out: { dist_id: string; title: string; start_time: string }[] = []
  const seen = new Set<string>()
  for (const r of rows) {
    // A "Top Shot This Challenge Reward Pack" (WNBA, 11-18) is a challenge reward, not a trade-in pack.
    if (r.product !== "nba" || !/top shot this/i.test(r.title ?? "") || /challenge|reward/i.test(r.title ?? "") || seen.has(r.dist_id)) continue
    const start = Date.parse(r.start_time ?? "")
    if (!Number.isFinite(start) || start < t - 7 * DAY_MS || start > t + 7 * DAY_MS) continue
    const key = nameKey(r.title ?? "")
    if (!key || covered.some((c) => c === key)) continue
    seen.add(r.dist_id)
    out.push({ dist_id: r.dist_id, title: (r.title ?? "").trim(), start_time: new Date(start).toISOString() })
  }
  return out
}

// ── Panini ────────────────────────────────────────────────────────────────────────────
export const PANINI_FRESH_HOURS = 36

export interface PaniniDropSourceRow {
  pack_id: string
  name: string
  sport?: string | null
  price_usd: number | string | null
  cards_per_pack: number | null
  start_at: string | null
  end_at: string | null
  in_stock: boolean | null
  is_available: boolean | null
  remaining_qty?: number | string | null
  total_qty?: number | string | null
  url_key?: string | null
  image_url?: string | null
  description?: string | null
  last_seen_at: string
}

/** A Panini pack started in the last STILL_ON_SALE_DAYS and still in stock is live this week. */
export const STILL_ON_SALE_DAYS = 60
/** Under this share of supply left reads "almost sold out". */
export const LOW_STOCK_SHARE = 0.05

/** Panini's own store page for a pack, from its url_key ("pack-2026_Panini_NFT_…"); null for anything else. */
export function paniniStoreUrl(urlKey: string | null | undefined): string | null {
  const k = (urlKey ?? "").trim()
  return /^pack-[A-Za-z0-9_-]{3,200}$/.test(k) ? `https://nft.paniniamerica.net/${k}` : null
}

/** Same window rule as buildPackCalendar; a pack Panini no longer has in stock has ENDED (sold out). */
export function buildPaniniDrops(rows: PaniniDropSourceRow[], now: Date, opts: { daysBack?: number; daysAhead?: number } = {}): PackCalendarDrop[] {
  const back = now.getTime() - (opts.daysBack ?? 7) * DAY_MS
  const ahead = now.getTime() + (opts.daysAhead ?? 7) * DAY_MS
  const out: PackCalendarDrop[] = []
  for (const r of rows) {
    if (!r.start_at || !/^[0-9]+$/.test(r.pack_id)) continue
    const start = Date.parse(r.start_at)
    if (!Number.isFinite(start)) continue
    const end = r.end_at ? Date.parse(r.end_at) : NaN
    const stillOpen = start <= now.getTime() && Number.isFinite(end) && end > now.getTime() && end <= now.getTime() + OPEN_CLOSE_DAYS * DAY_MS && r.in_stock !== false
    // Panini packs have no end date: one released in the last STILL_ON_SALE_DAYS that the store still
    // has in stock is on sale THIS week (2026 Prizm WNBA, released 9-30, 228 of 23,512 left on 11-08).
    // Older stock (2022-23 packs the store still lists at $0) is left out.
    const stillOnSale = start <= now.getTime() && start >= now.getTime() - STILL_ON_SALE_DAYS * DAY_MS && r.in_stock === true && !Number.isFinite(end)
    if (!(start >= back && start <= ahead) && !stillOpen && !stillOnSale) continue
    const remaining = r.remaining_qty == null ? NaN : Number(r.remaining_qty)
    const total = r.total_qty == null ? NaN : Number(r.total_qty)
    const status: DropStatus =
      start > now.getTime() ? "upcoming" : r.in_stock === false || (Number.isFinite(end) && end <= now.getTime()) ? "ended" : "open"
    const price = r.price_usd == null ? null : Number(r.price_usd)
    out.push({
      collection: "panini_blockchain",
      dist_id: r.pack_id,
      title: r.name.replace(/^\d{4}(?:-\d{2})? Panini NFT /, "").trim() || r.name,
      tier: null,
      pack_type: null,
      kind: "sale",
      slots: r.cards_per_pack,
      retail_usd: price != null && Number.isFinite(price) && price > 0 ? price : null,
      start_time: new Date(start).toISOString(),
      end_time: Number.isFinite(end) ? new Date(end).toISOString() : null,
      status,
      detail_href: "/panini-blockchain/packs",
      sport: r.sport ?? null,
      image_url: r.image_url && /^https:\/\//.test(r.image_url) ? r.image_url : null,
      description: r.description ?? null,
      ...(paniniStoreUrl(r.url_key) ? { store_url: paniniStoreUrl(r.url_key)! } : {}),
      low_stock: status === "open" && Number.isFinite(remaining) && Number.isFinite(total) && total > 0 && remaining / total < LOW_STOCK_SHARE,
      ...(status === "open" && Number.isInteger(remaining) && Number.isInteger(total) && total > 0 && remaining > 0 && remaining <= total
        ? { supply_left: remaining, supply_total: total }
        : {}),
    })
  }
  return out
}

// ── Pinnacle Open Editions ──────────────────────────────────────────────────────────
/** A set with a pin minted this recently is "minting now". */
export const OE_MINTING_HOURS = 24

export interface PinnacleOpenEditionSet {
  set_key: string
  set_name: string | null
  edition_type: string | null
  pins: number | string
  first_mint_at: string
  last_mint_at: string
}

// ONE RELEASE, NOT TWO (2026-11-15). A Pinnacle mystery-capsule sale mints its pins straight into
// buyers' wallets, so its pins ARE the "Open Edition" set seen minting: Gargoyles Vol.1's OE minted
// 11-01 → 11-06 17:00 UTC, exactly its capsule sale's close on disneypinnacle.com/releases. Where the
// capsule sale is also on the calendar (Walt Disney Mugs Vol.1 via its DROP_CORRECTIONS entry), the
// 11-15 draft listed it twice. The capsule line carries the official price and window, so the OE line
// with the same name goes. An OE with no matching capsule (Gargoyles: no book row) stays.
export function dropOpenEditionsSoldAsCapsules(drops: PackCalendarDrop[]): void {
  const norm = (t: string) => t.replace(/\s*\([^)]*\)\s*$/, "").trim().toLowerCase()
  const capsules = new Set(drops.filter((d) => d.collection === "disney_pinnacle" && d.kind === "capsule").map((d) => norm(d.title)))
  for (let i = drops.length - 1; i >= 0; i--) {
    const d = drops[i]
    if (d.kind === "open_edition" && capsules.has(norm(d.title))) drops.splice(i, 1)
  }
}

/** "Disney • Gargoyles Vol.1" + "Open Edition" → "Gargoyles Vol.1 (Open Edition)". */
export function openEditionTitle(setName: string | null, editionType: string | null, setKey: string): string {
  const name = (setName ?? "").split("•").pop()?.trim() || setKey
  return `${name} (${(editionType ?? "").trim() || "Open Edition"})`
}

// A brand-new Open Edition mints before RPC's catalog (pinnacle_catalog) has its set name — the
// 11-08 "Walt Disney Mugs Vol.1" showed as its raw key "OEV1-WDMG". Read the name from the Pinnacle
// contract itself: one edition of the set (from pinnacle_mint_events) → its shape → its set.
const PINNACLE_CONTRACT = "0xedf9df96c92f4595"
const FLOW_REST = "https://rest-mainnet.onflow.org/v1/scripts"
const SET_NAME_SCRIPT = `import Pinnacle from ${PINNACLE_CONTRACT}
access(all) fun main(id: Int): [String] {
  let e = Pinnacle.getEdition(id: id)!
  let shape = Pinnacle.getShape(id: e.shapeID)!
  return [Pinnacle.getSet(id: shape.setID)!.name, Pinnacle.getEditionType(id: e.editionTypeID)!.name]
}`
/** Fills set_name / edition_type for sets the catalog has not named yet. A failed read leaves them null. */
export async function resolveUnnamedOpenEditionSets(
  sb: any, // eslint-disable-line @typescript-eslint/no-explicit-any
  sets: PinnacleOpenEditionSet[],
  fetchImpl: typeof fetch,
): Promise<void> {
  for (const s of sets) {
    if (s.set_name || !s.set_key) continue
    try {
      // Bounded by the set's own mint window (idx_pinnacle_mint_events_minted_at): ~1 ms, not a table scan.
      const { data } = await sb
        .from("pinnacle_mint_events")
        .select("edition_id")
        .gte("minted_at", s.first_mint_at)
        .lte("minted_at", s.last_mint_at)
        .like("render_id", `${s.set_key}-%`)
        .not("edition_id", "is", null)
        .limit(1)
      const id = (data ?? [])[0]?.edition_id
      if (id == null) continue
      const arg = Buffer.from(JSON.stringify({ type: "Int", value: String(id) })).toString("base64")
      const r = await fetchImpl(FLOW_REST, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ script: Buffer.from(SET_NAME_SCRIPT).toString("base64"), arguments: [arg] }),
        signal: AbortSignal.timeout(5000),
      })
      if (!r.ok) continue
      const v = JSON.parse(Buffer.from(JSON.parse(await r.text()), "base64").toString())
      const [setName, editionType] = (v?.value ?? []).map((x: { value?: unknown }) => (typeof x?.value === "string" ? x.value : null))
      if (setName) s.set_name = setName
      if (editionType && !s.edition_type) s.edition_type = editionType
    } catch {
      /* the key stays the title; never block the calendar on this read */
    }
  }
}

// Pinnacle sometimes mints an Open Edition's supply into its OWN contract account first (11-08:
// "Walt Disney Mugs Vol.1", 1,980 pins, all to 0xedf9df96c92f4595). Nobody has received a pin, so
// it is staged supply, not a drop — "Minting now" would be false. A real Open Edition reaches
// collectors' wallets (Gargoyles Vol.1: 939 wallets). A set is listed only once one pin has.
/** The sets with at least one pin minted to a wallet other than the Pinnacle contract. A failed read throws. */
export async function deliveredOpenEditionSets(
  sb: any, // eslint-disable-line @typescript-eslint/no-explicit-any
  sets: PinnacleOpenEditionSet[],
): Promise<PinnacleOpenEditionSet[]> {
  const out: PinnacleOpenEditionSet[] = []
  for (const s of sets) {
    if (!s.set_key || !s.first_mint_at || !s.last_mint_at) continue
    const { data, error } = await sb
      .from("pinnacle_mint_events")
      .select("nft_id")
      .gte("minted_at", s.first_mint_at)
      .lte("minted_at", s.last_mint_at)
      .like("render_id", `${s.set_key}-%`)
      .neq("to_wallet", PINNACLE_CONTRACT)
      .limit(1)
    if (error) throw new Error(`pinnacle_mint_events(${s.set_key}): ${error.message}`)
    if ((data ?? []).length) out.push(s)
  }
  return out
}

/** Open Edition sets minting now, or that started minting this week and have stopped (ended). */
export function buildPinnacleOpenEditionDrops(sets: PinnacleOpenEditionSet[], now: Date, opts: { daysBack?: number } = {}): PackCalendarDrop[] {
  const back = now.getTime() - (opts.daysBack ?? 7) * DAY_MS
  const out: PackCalendarDrop[] = []
  for (const s of sets) {
    const first = Date.parse(s.first_mint_at)
    const last = Date.parse(s.last_mint_at)
    if (!s.set_key || !Number.isFinite(first) || !Number.isFinite(last)) continue
    const minting = last >= now.getTime() - OE_MINTING_HOURS * 3_600_000
    if (!minting && first < back) continue
    out.push({
      collection: "disney_pinnacle",
      dist_id: s.set_key,
      title: openEditionTitle(s.set_name, s.edition_type, s.set_key),
      tier: "open_edition",
      pack_type: null,
      kind: "open_edition",
      slots: null,
      retail_usd: null,
      start_time: new Date(first).toISOString(),
      // the last mint is when it stopped — only once it has stopped
      end_time: minting ? null : new Date(last).toISOString(),
      status: minting ? "open" : "ended",
      detail_href: "/disney-pinnacle/sets",
    })
  }
  return out
}

// ── Candy MLB ─────────────────────────────────────────────────────────────────────────
export const CANDY_FEED_URL = "https://blog.candy.io/rss/"
export const CANDY_FEED_REVALIDATE_S = 6 * 3600
const CANDY_DROP_TITLE = /\b(drops?|packs?|icons?|series)\b/i
const CANDY_NOT_A_DROP = /\b(wallet|community update|questions|connect|buyback)\b/i

/** Drop-titled posts from Candy's RSS published in the last `daysBack` days. */
export function parseCandyAnnouncements(xml: string, now: Date, daysBack = 7): PackCalendarAnnouncement[] {
  const out: PackCalendarAnnouncement[] = []
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const it = m[1]
    const title = (it.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/)?.[1] ?? "").trim()
    const link = (it.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? "").trim()
    const pub = Date.parse(it.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] ?? "")
    if (!title || !/^https:\/\/blog\.candy\.io\//.test(link) || !Number.isFinite(pub)) continue
    if (pub < now.getTime() - daysBack * DAY_MS || pub > now.getTime() + DAY_MS) continue
    if (!CANDY_DROP_TITLE.test(title) || CANDY_NOT_A_DROP.test(title)) continue
    out.push({ collection: "candy_mlb", title, url: link, published_at: new Date(pub).toISOString() })
  }
  return out.sort((a, b) => b.published_at.localeCompare(a.published_at))
}

async function readCandy(fetchImpl: typeof fetch, now: Date): Promise<{ ok: boolean; announcements: PackCalendarAnnouncement[] }> {
  try {
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), 6000)
    // Four reads a day, whatever the calendar's own 15 minutes (2026-12-24): a drop post goes up days ahead, and Candy's
    // terms are strict about automated reads. The permission note drafted for Candy says "a few times a day": keep it true.
    const r = await fetchImpl(CANDY_FEED_URL, { signal: ctl.signal, headers: { "user-agent": "RipPacksCity/1.0 (www.rippackscity.com)" }, next: { revalidate: CANDY_FEED_REVALIDATE_S } } as RequestInit)
    clearTimeout(t)
    if (!r.ok) return { ok: false, announcements: [] }
    const xml = await r.text()
    // A feed with no <item> at all is not Candy's blog answering — treat it as unread.
    if (!/<item>/.test(xml)) return { ok: false, announcements: [] }
    return { ok: true, announcements: parseCandyAnnouncements(xml, now) }
  } catch {
    return { ok: false, announcements: [] }
  }
}

// ── Delivered pre-orders / draws ──────────────────────────────────────────────────────
// A pre-order (Top Shot) or timed draw (Pinnacle) is OVER once its packs are being OPENED: only
// collectors who were delivered a pack can open one. Atlas's end_time does not say so — for
// Pinnacle it is the leftover WAITING ROOM's end (Stitch in Costume Vol.1: requests closed 11-06
// 9 AM PT and it sold out, yet end_time read 11-13; verified on disneypinnacle.com/releases
// 2026-11-08). ⛔ NOT pack MINTS: Pinnacle mints a release's whole supply when it OPENS
// (Stitch / Villains Vol.2: 614 PackNFT.Minted on 10-30 18:59 UTC, the first hour of the draw), so
// "minted" would end every draw on its first day.
//   Top Shot: pack_rips (opens) for the dist.   Pinnacle: pinnacle_pack_opens for the dist.
const TOP_SHOT_UUID = "95f28a17-224a-4025-96ad-adf8a4c63bfd"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function firstOpen(sb: any, d: PackCalendarDrop): Promise<{ any: boolean; at: string | null }> {
  if (d.collection === "disney_pinnacle") {
    const { data, error } = await sb
      .from("pinnacle_pack_opens")
      .select("opened_at")
      .eq("dist_id", d.dist_id)
      .order("opened_at", { ascending: true })
      .limit(1)
    if (error) throw new Error(`pinnacle_pack_opens(${d.dist_id}): ${error.message}`)
    const at = (data ?? [])[0]?.opened_at ?? null
    return { any: (data ?? []).length > 0, at }
  }
  if (d.collection === "nba_top_shot") {
    const { data, error } = await sb.from("pack_rips").select("dist_id").eq("collection_id", TOP_SHOT_UUID).eq("dist_id", d.dist_id).limit(1)
    if (error) throw new Error(`pack_rips(${d.dist_id}): ${error.message}`)
    return { any: (data ?? []).length > 0, at: null }
  }
  return { any: false, at: null }
}

type MintedRow = { set_name: string | null; total_minted: number | null; edition_type?: string | null }
/**
 * The set's pins minted, from catalog rows whose set_name ends "• <title>"; null if unknown. An
 * OPEN edition's count is minted-so-far and keeps growing while it sells (Mugs Vol.1 read 7,264
 * mid-sale), so a set with any Open row has no fixed supply to state: null.
 */
export function mintedForTitle(title: string, rows: MintedRow[]): number | null {
  const want = `• ${title.trim()}`.toLowerCase()
  const mine = rows.filter((r) => (r.set_name ?? "").trim().toLowerCase().endsWith(want))
  if (!mine.length) return null
  if (mine.some((r) => /open/i.test(r.edition_type ?? ""))) return null
  let sum = 0
  for (const r of mine) {
    const n = Number(r.total_minted)
    if (r.total_minted == null || !Number.isFinite(n) || n <= 0) return null
    sum += n
  }
  return sum
}

// Dapper pack drops: attach the pack's own description (pack_distributions.metadata.description,
// seeded from the book when the dist is discovered). Optional: a failed read leaves `description`
// absent and the drop listed — it decorates a drop, it never decides one. dist ids repeat across
// collections, so the read is scoped by collection_id.
const DAPPER_UUID: Partial<Record<PackCalendarDrop["collection"], string>> = {
  nba_top_shot: COLLECTION_UUID_BY_SLUG["nba-top-shot"],
  nfl_all_day: COLLECTION_UUID_BY_SLUG["nfl-all-day"],
  laliga_golazos: COLLECTION_UUID_BY_SLUG["laliga-golazos"],
  disney_pinnacle: COLLECTION_UUID_BY_SLUG["disney-pinnacle"],
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the supabase client, as every reader in this file
export async function attachDapperDescriptions(sb: any, drops: PackCalendarDrop[]): Promise<void> {
  for (const [collection, uuid] of Object.entries(DAPPER_UUID)) {
    const ids = drops.filter((d) => d.collection === collection && d.description == null).map((d) => d.dist_id)
    if (!uuid || !ids.length) continue
    try {
      const { data, error } = await sb.from("pack_distributions").select("dist_id, metadata").eq("collection_id", uuid).in("dist_id", ids)
      if (error) continue
      const byId = new Map<string, string>()
      for (const r of (data ?? []) as { dist_id: string; metadata: { description?: unknown } | null }[]) {
        const t = typeof r.metadata?.description === "string" ? r.metadata.description.trim() : ""
        if (t) byId.set(String(r.dist_id), t)
      }
      for (const d of drops) if (d.collection === collection && byId.has(d.dist_id)) d.description = byId.get(d.dist_id)!
    } catch {
      // decoration only — see above
    }
  }
}

// Pinnacle pack drops: attach the set's minted supply (see PackCalendarDrop.minted). An optional
// detail: a failed read leaves it ABSENT (no supply stated, never a number) and does not fail the
// calendar, whose drops and times come from other reads.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function attachPinnacleMinted(sb: any, drops: PackCalendarDrop[]): Promise<void> {
  for (const d of drops) {
    if (d.collection !== "disney_pinnacle" || d.status === "ended") continue
    if (d.kind !== "rsvp" && d.kind !== "sale" && d.kind !== "capsule") continue
    const pattern = `%• ${d.title.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}`
    try {
      const { data, error } = await sb.from("pinnacle_catalog").select("set_name, total_minted, edition_type").like("set_name", pattern).limit(200)
      if (error) {
        console.warn(`[pack-calendar] pinnacle_catalog minted(${d.dist_id}): ${error.message}`)
        continue
      }
      const n = mintedForTitle(d.title, (data ?? []) as MintedRow[])
      if (n != null) d.minted = n
    } catch (e) {
      console.warn(`[pack-calendar] pinnacle_catalog minted(${d.dist_id}): ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}

export interface PinArtRow {
  render_id: string | null
  set_name: string | null
  edition_type: string | null
  thumbnail_url: string | null
  is_chaser: boolean | null
}

/**
 * The pins of the set a Pinnacle drop sells: rows whose set_name ends "• <title>" (the same match as
 * mintedForTitle). An Open Edition title carries its edition type in brackets ("D23 2026 Vol.1
 * (Open Event Edition)"); then only that edition type's rows count. Art is our own pin-image route
 * keyed by render_id (Dapper's CDN serves only signed URLs), chasers first, then by render_id.
 */
export function pinArtForTitle(title: string, rows: PinArtRow[], max = 3): { art: PinArt[]; setPins: number | null } {
  const m = title.trim().match(/^(.*?)\s*\(([^)]*)\)\s*$/)
  const base = (m ? m[1] : title).trim().toLowerCase()
  const edition = m ? m[2].trim().toLowerCase() : null
  if (!base) return { art: [], setPins: null }
  const want = `• ${base}`
  const mine = rows.filter(
    (r) =>
      (r.set_name ?? "").trim().toLowerCase().endsWith(want) &&
      (edition == null || (r.edition_type ?? "").trim().toLowerCase() === edition),
  )
  if (!mine.length) return { art: [], setPins: null }
  const ids = new Set<string>()
  for (const r of mine) if (r.render_id) ids.add(r.render_id)
  const withArt = mine
    .filter((r) => r.render_id && r.thumbnail_url && /^[A-Za-z0-9-]+$/.test(r.render_id))
    .sort((a, b) => Number(!!b.is_chaser) - Number(!!a.is_chaser) || String(a.render_id).localeCompare(String(b.render_id)))
  // One pin per DESIGN first (render_id minus its last segment, the variant): D23 2026 Vol.1 showed
  // three Elsa variants side by side (2026-12-07). Repeats fill in only when the set has fewer designs.
  const design = (id: string) => id.replace(/-[^-]+$/, "")
  const art: PinArt[] = []
  const push = (r: PinArtRow) => art.push({ render_id: r.render_id!, src: `/api/public/pinnacle-image/${r.render_id}?v=thumb`, chaser: !!r.is_chaser })
  const seenDesigns = new Set<string>()
  for (const r of withArt) {
    if (art.length >= max) break
    if (seenDesigns.has(design(r.render_id!))) continue
    seenDesigns.add(design(r.render_id!))
    push(r)
  }
  for (const r of withArt) {
    if (art.length >= max) break
    if (art.some((x) => x.render_id === r.render_id)) continue
    push(r)
  }
  return { art, setPins: ids.size || null }
}

// Pinnacle drops with no pack art: attach pins from the release's own set (see PackCalendarDrop.pin_art).
// Decoration only — a failed read leaves the drop without art, never fails the calendar.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function attachPinnacleArt(sb: any, drops: PackCalendarDrop[]): Promise<void> {
  for (const d of drops) {
    if (d.collection !== "disney_pinnacle" || d.image_url) continue
    const base = d.title.trim().replace(/\s*\([^)]*\)\s*$/, "").trim()
    if (!base) continue
    const pattern = `%• ${base.replace(/[\\%_]/g, (c) => `\\${c}`)}`
    try {
      const { data, error } = await sb
        .from("pinnacle_catalog")
        .select("render_id, set_name, edition_type, thumbnail_url, is_chaser")
        .like("set_name", pattern)
        .limit(500)
      if (error) {
        console.warn(`[pack-calendar] pinnacle_catalog art(${d.dist_id}): ${error.message}`)
        continue
      }
      const rows = (data ?? []) as PinArtRow[]
      // A full page would undercount the set; show art but state no size.
      const { art, setPins } = pinArtForTitle(d.title, rows)
      if (art.length) d.pin_art = art
      if (setPins != null && rows.length < 500) d.set_pins = setPins
      if (d.kind === "capsule") {
        const setName = rows.find((r) => (r.set_name ?? "").trim().toLowerCase().endsWith(`• ${base.toLowerCase()}`))?.set_name?.trim()
        if (setName) d.set_href = `/disney-pinnacle/set/${encodeURIComponent(slugifyName(setName))}`
      }
    } catch (e) {
      console.warn(`[pack-calendar] pinnacle_catalog art(${d.dist_id}): ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function markDeliveredDraws(sb: any, drops: PackCalendarDrop[]): Promise<void> {
  for (const d of drops) {
    if (d.kind !== "rsvp" || d.status !== "open") continue
    const o = await firstOpen(sb, d)
    if (!o.any) continue
    // Packs opened before this draw began came from an earlier direct sale of the same pool (Disney Princess Daily
    // Chance Pack, 12-30), so they do not show the draw is over; its own close decides.
    if (o.at && Date.parse(o.at) < Date.parse(d.start_time)) continue
    d.status = "ended"
    // Pinnacle: the first open is when it was demonstrably over. Top Shot: keep Dapper's own close.
    if (o.at) d.end_time = new Date(o.at).toISOString()
  }
}

/**
 * Capsule-sale corrections from Disney Pinnacle's release book (lib/insights/manual-drops.ts,
 * releaseBookCorrections). A failed read returns NONE and is logged: the calendar then shows what it
 * showed before the book existed (an Open Edition "Minting now" row with no price), which is thinner
 * but not false, so it does not fail the week's drops for every collection.
 */
export async function readReleaseBookCorrections(
  sb: any, // eslint-disable-line @typescript-eslint/no-explicit-any
  now: Date,
): Promise<{ corrections: DropCorrection[]; rows: ReleaseBookRow[]; stock: ReleaseStockRow[] }> {
  try {
    const since = new Date(now.getTime() - 60 * DAY_MS).toISOString()
    const { data, error } = await sb.rpc("get_pinnacle_release_book", { p_since: since })
    if (error) throw errorKeepingCode(error)
    const rows = (data ?? []) as ReleaseBookRow[]
    const corrections = releaseBookCorrections(rows)
    // Stock decides only which UNLISTED releases are added (releaseBookDrops). Unread → none are added.
    const { data: st, error: stErr } = await sb
      .from("pinnacle_releases")
      .select("release_id, is_purchasable, max_total, total_purchase_count")
      .gte("purchase_end", now.toISOString())
      .limit(500)
    if (stErr) {
      console.warn(`[pack-calendar] pinnacle_releases stock unread, no release added from the book: ${stErr.message}`)
      return { corrections, rows: [], stock: [] }
    }
    return { corrections, rows, stock: (st ?? []) as ReleaseStockRow[] }
  } catch (e) {
    console.warn(`[pack-calendar] release book unread, no capsule corrections from it: ${e instanceof Error ? e.message : String(e)}`)
    return { corrections: [], rows: [], stock: [] }
  }
}

// Top Shot and All Day are always expected; a missing state row for them is an unread book.
const REQUIRED: PackCalendarProduct[] = ["nba", "nfl"]

export async function fetchPackCalendar(
  sb: any, // eslint-disable-line @typescript-eslint/no-explicit-any
  now = new Date(),
  fetchImpl: typeof fetch = fetch,
  manual: ManualDrop[] = MANUAL_DROPS,
  corrections: DropCorrection[] = DROP_CORRECTIONS,
): Promise<PackCalendarResult> {
  const { data: state, error: stateErr } = await sb
    .from("atlas_pack_market_state")
    .select("product, last_complete_pass_started_at, last_complete_at")
  if (stateErr) throw new Error(`atlas_pack_market_state: ${stateErr.message}`)

  const walked = new Set<PackCalendarProduct>(REQUIRED)
  for (const s of (state ?? []) as { product: string }[]) if (isProduct(s.product)) walked.add(s.product)

  const complete_at: Partial<Record<PackCalendarSource, string | null>> = {}
  const rows: PackCalendarSourceRow[] = []
  let complete = true
  for (const product of [...walked].sort()) {
    const st = (state ?? []).find((s: { product: string }) => s.product === product)
    complete_at[product] = st?.last_complete_pass_started_at ? (st.last_complete_at ?? null) : null
    if (!st?.last_complete_pass_started_at) {
      complete = false
      continue
    }
    // Only rows the last complete pass (or a newer one) saw — the atlas_pack_book() rule.
    const since = new Date(now.getTime() - 60 * DAY_MS).toISOString()
    const { data, error } = await sb
      .from("atlas_pack_market")
      .select("product, dist_id, title, tier, pack_type, dist_type, slots, retail_usd, start_time, end_time, image_url")
      .eq("product", product)
      .gte("pass_started_at", st.last_complete_pass_started_at)
      .gte("start_time", since)
      .order("start_time", { ascending: true })
      .order("dist_id", { ascending: true })
      .limit(1000)
    if (error) throw new Error(`atlas_pack_market(${product}): ${error.message}`)
    // A full page means the 60-day slice was cut: a partial list is not the week's drops.
    if ((data ?? []).length >= 1000) throw new Error(`atlas_pack_market(${product}): 1000-row page full`)
    rows.push(...((data ?? []) as PackCalendarSourceRow[]))
  }
  const drops = buildPackCalendar(rows, now)

  // Panini: read only while the runner keeps the table fresh; a stale table is UNREAD.
  const since = new Date(now.getTime() - 60 * DAY_MS).toISOString()
  const { data: pRows, error: pErr } = await sb
    .from("panini_pack_drops")
    .select("pack_id, name, sport, price_usd, cards_per_pack, start_at, end_at, in_stock, is_available, remaining_qty, total_qty, url_key, image_url, description, last_seen_at")
    .gte("start_at", since)
    .order("start_at", { ascending: true })
    .limit(1000)
  if (pErr) throw new Error(`panini_pack_drops: ${pErr.message}`)
  const paniniRows = (pRows ?? []) as PaniniDropSourceRow[]
  const newestSeen = paniniRows.reduce((m, r) => (r.last_seen_at > m ? r.last_seen_at : m), "")
  if (newestSeen && now.getTime() - Date.parse(newestSeen) <= PANINI_FRESH_HOURS * 3_600_000) {
    complete_at.panini = newestSeen
    drops.push(...buildPaniniDrops(paniniRows, now))
  } else {
    complete_at.panini = null
    complete = false
  }

  // Pinnacle Open Editions: unread unless the mint lane is at the chain head.
  const { data: oe, error: oeErr } = await sb.rpc("get_pinnacle_open_edition_drops", { p_days: 14 })
  if (oeErr) throw new Error(`get_pinnacle_open_edition_drops: ${oeErr.message}`)
  const oeAsOf = oe && typeof oe === "object" && typeof oe.lane_as_of === "string" ? oe.lane_as_of : null
  if (oeAsOf && Array.isArray(oe.sets)) {
    complete_at.pinnacle_oe = oeAsOf
    const delivered = await deliveredOpenEditionSets(sb, oe.sets as PinnacleOpenEditionSet[])
    await resolveUnnamedOpenEditionSets(sb, delivered, fetchImpl)
    drops.push(...buildPinnacleOpenEditionDrops(delivered, now))
  } else {
    complete_at.pinnacle_oe = null
    complete = false
  }

  const candy = await readCandy(fetchImpl, now)
  complete_at.candy = candy.ok ? now.toISOString() : null
  if (!candy.ok) complete = false

  // Official-page corrections first, so a capsule sale is never "delivered" as a draw. Hand entries
  // win (first match); the release book fills in every capsule sale nobody has typed up yet.
  const book = await readReleaseBookCorrections(sb, now)
  applyDropCorrections(drops, now, [...corrections, ...book.corrections])
  // Releases on sale that no feed carries (a new edition type's capsules, the Pin-Mas calendars).
  const drawDists = new Set(rows.filter((r) => r.product === "disney" && (r.dist_type ?? "").toUpperCase() === "RSVP").map((r) => r.dist_id))
  drops.push(...releaseBookDrops(book.rows, book.stock, drops, now, drawDists))
  dropOpenEditionsSoldAsCapsules(drops)
  await markDeliveredDraws(sb, drops)
  openLeftoverSales(drops, book.rows, book.stock, now)
  await attachPinnacleMinted(sb, drops)
  await attachDapperDescriptions(sb, drops)
  await attachPinnacleArt(sb, drops)
  // Drops no feed carries (Top Shot This trade-ins), hand-entered from the official page.
  drops.push(...buildManualDrops(now, manual, drops))

  drops.sort((a, b) => a.start_time.localeCompare(b.start_time) || a.dist_id.localeCompare(b.dist_id))
  return { complete, complete_at, drops, announcements: candy.announcements, needs_hand_entry: topShotThisNeedingEntry(rows, now, manual) }
}
