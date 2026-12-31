// lib/insights/manual-drops.ts — drops that no feed carries, entered by hand.
//
// Top Shot This trade-in packs (and similar) are not in the Atlas pack book, Panini's store or any
// chain lane, so the pack calendar cannot see them. Trevor, 11-08: the week's post, image, page and
// link card must all name the SAME drops ("I thought there were 9, like the post we did?"). An
// entry here flows into /api/public/insights/pack-calendar, /insights/drops, its OG card and the
// daily X draft.
//
// Rules for an entry:
//   - Every field comes from the drop's OFFICIAL page (nbatopshot.com …), never memory or a blog.
//     `source` records where it was read; `verified_at` when.
//   - `start_time`: the real open time if known, otherwise when it was verified (it only orders the
//     list and puts the drop in this week's window; no copy shows it for a trade-in).
//   - `end_time` is required: an entry without a close would read as "open" forever.
//   - Remove entries a week or so after they close (they render as "ended this week" until then).
import { textIncludes } from "@/lib/filter-match"
import type { DropStatus, PackCalendarDrop } from "@/lib/insights/pack-calendar"

const DAY_MS = 86_400_000

export interface ManualDrop {
  id: string
  collection: PackCalendarDrop["collection"]
  title: string
  /**
   * "trade_in" (Top Shot This), or "rsvp" / "sale" for an announced Dapper drop the pack book has not
   * listed yet (2026 WNBA Finals, read 11-15 from blog.nbatopshot.com four days before it opened).
   */
  kind: "trade_in" | "rsvp" | "sale"
  /** One phrase of what you give for a pack, in the app's words. */
  detail: string
  slots?: number | null
  /**
   * Case-insensitive text of the FEED's title for this drop. Once a feed drop of the same collection
   * carries it, the feed row wins and this entry is skipped, so the drop is never listed twice.
   */
  feed_match?: string
  retail_usd: number | null
  start_time: string
  end_time: string
  detail_href: string
  source: string
  verified_at: string
}

export const MANUAL_DROPS: ManualDrop[] = [
  {
    id: "manual-tst-luka-2026-11",
    collection: "nba_top_shot",
    title: "Top Shot This: Luka Dončić",
    kind: "trade_in",
    detail: "trade in $10 of Luka Moments per pack",
    retail_usd: null,
    start_time: "2026-11-08T08:00:00Z",
    // Mon 11-09 3 PM ET = 12 PM PT (nbatopshot.com, read 11-08).
    end_time: "2026-11-09T20:00:00Z",
    detail_href: "/insights/trade-in",
    source: "nbatopshot.com Top Shot This page",
    verified_at: "2026-11-08",
  },
  // 2026 WNBA Finals (blog.nbatopshot.com/posts/2026-wnba-finals-drop-guide, read 2026-11-15; times ET
  // there). Early access opens Mon 11/16 3 PM ET (start below); public pre-orders Tue 11/17 3 PM ET.
  {
    id: "manual-wnba-finals-2026-case",
    collection: "nba_top_shot",
    title: "2026 WNBA Finals Case",
    kind: "rsvp",
    detail: "30 made · 12 packs, 78 Moments",
    slots: 78,
    retail_usd: 1250,
    start_time: "2026-11-16T20:00:00Z",
    end_time: "2026-11-18T20:00:00Z", // Wed 3 PM ET
    detail_href: "/insights/drops",
    feed_match: "Finals Case",
    source: "blog.nbatopshot.com 2026 WNBA Finals Drop Guide",
    verified_at: "2026-11-15",
  },
  {
    id: "manual-wnba-finals-2026-box",
    collection: "nba_top_shot",
    title: "2026 WNBA Finals Box",
    kind: "rsvp",
    detail: "200 made · 6 packs, 36 Moments",
    slots: 36,
    retail_usd: 195,
    start_time: "2026-11-16T20:00:00Z",
    end_time: "2026-11-18T21:00:00Z", // Wed 4 PM ET
    detail_href: "/insights/drops",
    feed_match: "Finals Box",
    source: "blog.nbatopshot.com 2026 WNBA Finals Drop Guide",
    verified_at: "2026-11-15",
  },
  {
    id: "manual-wnba-finals-2026-collector",
    collection: "nba_top_shot",
    title: "2026 WNBA Finals Collector Pack",
    kind: "rsvp",
    detail: "7 Moments, no duplicates",
    slots: 7,
    retail_usd: 25,
    start_time: "2026-11-16T20:00:00Z",
    end_time: "2026-11-18T22:00:00Z", // Wed 5 PM ET
    detail_href: "/insights/drops",
    feed_match: "Finals Collector",
    source: "blog.nbatopshot.com 2026 WNBA Finals Drop Guide",
    verified_at: "2026-11-15",
  },
  {
    id: "manual-wnba-finals-2026-trade-ticket",
    collection: "nba_top_shot",
    title: "2026 WNBA Finals Trade Ticket Pack",
    kind: "sale",
    detail: "10 trade tickets · 4 Moments",
    slots: 4,
    retail_usd: null,
    start_time: "2026-11-18T20:30:00Z", // Wed 3:30 PM ET
    // Official: "until Thursday, December 31 or until sold out". Trade Ticket Packs sell out within
    // minutes of opening (Trevor, 11-15: "always sell out in a few minutes unless there's technical
    // issues"), and RPC cannot see a sell-out, so the entry closes an hour after it opens rather than
    // reading "on sale" for six weeks.
    end_time: "2026-11-18T21:30:00Z",
    detail_href: "/insights/drops",
    feed_match: "Finals Trade Ticket",
    source: "blog.nbatopshot.com 2026 WNBA Finals Drop Guide",
    verified_at: "2026-11-15",
  },
]

// CORRECTIONS to a drop a feed DOES carry, read from the official page (Trevor, 11-08: "Double
// check and confirm the details"). Dapper's pack book (Atlas) marks Pinnacle's "Walt Disney Mugs
// Vol.1" mystery-capsule sale as a draw (dist_type RSVP), and a Pinnacle draw's end_time there is the
// waiting room's, not the draw's close (Friends-Giving Vol.2: book says 11/20, the draw closes 11/13).
// Only the fields given replace the feed's; same sourcing rules as MANUAL_DROPS.
export interface DropCorrection {
  dist_id: string
  title?: string
  kind?: "capsule" | "rsvp" | "sale"
  detail?: string
  /** The official open, where the feed's first sighting is not it (a capsule set is pre-minted to custody first). */
  start_time?: string
  end_time?: string
  /** The official price, for a feed row that carries none (a Pinnacle Open Edition read from mints). */
  retail_usd?: number
  /**
   * The official page has taken this drop's dates down. The row is removed from the calendar, because the pack book
   * keeps its old window and would go on saying a draw is open or opens on a day nobody has announced.
   */
  withheld?: true
  source: string
  verified_at: string
}

export const DROP_CORRECTIONS: DropCorrection[] = [
  {
    dist_id: "8922",
    title: "Walt Disney Mugs Vol.1",
    kind: "capsule",
    // Official wording (re-read 11-25, disneypinnacle.com/releases/f3454f08-8c70-4997-8827-16d1d324ff40):
    // 98 LE pins hidden in Mug capsules, "about 1 in 18 while they last". On chain all 98 were opened
    // 11-09 9:00 AM → 2:45 PM PT, so the odds held only for the first few hours of a two-week sale.
    detail: "6 Mickey & Friends mugs, 4 variants each · 98 Friends-Giving Vol.2 LE pins hidden inside (~1 in 18 while they last; all 98 were pulled the first day)",
    end_time: "2026-11-23T17:00:00Z",
    source: "disneypinnacle.com/releases/f3454f08-8c70-4997-8827-16d1d324ff40",
    verified_at: "2026-11-25",
  },
  {
    // Walt Disney Mugs Vol.2 is in no pack feed: the calendar sees it only as the "OEV2-WDMG" Open Edition minting
    // (buildPinnacleOpenEditionDrops), with no price or close, and starting at the custody pre-mint (11-15 2:24 PM
    // PT) instead of the sale's open. Official page, read 11-25: $4.99 mystery capsule, 1 pin, open edition set of
    // six, 11/16 9 AM PT → 11/30 9 AM PT; no hidden LE pins stated.
    dist_id: "OEV2-WDMG",
    title: "Walt Disney Mugs Vol.2",
    kind: "capsule",
    detail: "$4.99 mystery capsule · 1 of 6 Winnie the Pooh & friends mugs (open edition)",
    start_time: "2026-11-16T17:00:00Z",
    end_time: "2026-11-30T17:00:00Z",
    retail_usd: 4.99,
    source: "disneypinnacle.com/releases/e74c50f2-1564-44a6-81f0-91d428766d29",
    verified_at: "2026-11-25",
  },
  {
    // Winnie the Pooh Gingerbread Vol.1 is in no pack feed either (the "OEV1-WPGB" Open Edition minting row): the
    // calendar read "Minting now" with no price or close, and started at the custody pre-mint (11-30 8:20 PM PT).
    // Official page, read 2026-12-06: $4.99 mystery capsule, 1 pin, 15 designs in 4 finishes (60 pins),
    // 12/1 9 AM PT → 1/5/2027 9 AM PT; locking all 15 designs in one finish by the close earns a pinbook background.
    dist_id: "OEV1-WPGB",
    title: "Winnie the Pooh Gingerbread Vol.1",
    kind: "capsule",
    detail: "$4.99 mystery capsule · 1 of 60 pins (15 gingerbread designs in Standard, Silver Sparkle, Golden and Digital Display)",
    start_time: "2026-12-01T17:00:00Z",
    end_time: "2027-01-05T17:00:00Z",
    retail_usd: 4.99,
    source: "disneypinnacle.com/releases/80c62891-b1a1-4ecc-8877-18303649fe60",
    verified_at: "2026-12-06",
  },
  {
    dist_id: "8923",
    title: "Disney Mickey & Friends: Friends-Giving Vol.2",
    // Timed draw: requests Thu 11/12 9 AM PT → Fri 11/13 9 AM PT. The draw did NOT sell out (112 of
    // 734 by 11-15), and the release page sells the rest in its waiting room "through Nov 20, 9 AM PT
    // (or while supplies last)" — release JSON: isPurchasable true, queue ends 1795194000. So the
    // book's 11/20 end is REAL here; it was a leftover only for a draw that sold out (Stitch, 11-06).
    // As a capsule sale it is not "delivered" by its first open.
    kind: "capsule",
    detail: "Timed draw closed 11/13 · remaining capsules on sale in the waiting room while supplies last",
    end_time: "2026-11-20T17:00:00Z",
    source: "disneypinnacle.com/releases/bba1002e-142a-4aab-91ce-48368591dd31",
    verified_at: "2026-11-15",
  },
  // ── Holiday 2026 (disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules, read 2026-12-24) ──
  // Three drops, each with three timed draws. The pack book ends every one at the LEFTOVER sale's close (1/4, and
  // 1/9 for The Muppets), so the calendar told collectors the draws closed 1/4. The Princess and Pixar draws opened
  // Wed 12/23 noon PT and close Tue 12/29 9 AM PT.
  // The Muppets: dates came down 12/26 ("Date coming soon") and came back 12/30, different from the first set.
  ...holiday2026Draws(),
]

/** The Muppets, from the official rules as re-read 2026-12-30, 5 PM PT. The LE Pack is a first-come sale, not a draw. */
function muppetsDrops(source: string): DropCorrection[] {
  const verified_at = "2026-12-30"
  const start_time = "2026-12-30T20:00:00Z"
  const end_time = "2027-01-05T17:00:00Z"
  const locked = (what: string) =>
    `Requests need a ${what} entry from a locked qualifying set. Anything left after the draw goes on sale Tue 1/5 9:15 AM PT, until Mon 1/11 9 AM PT, to collectors with that entry.`
  return [
    { dist_id: "9089", kind: "rsvp", start_time, end_time, detail: locked("Collector Pack"), source, verified_at },
    { dist_id: "9087", kind: "rsvp", start_time, end_time, detail: locked("Collector Box"), source, verified_at },
    {
      dist_id: "9088", kind: "sale", start_time: end_time, end_time: "2027-01-11T17:00:00Z",
      detail: "First come, first served, one per purchase. Early Access starts Mon 1/4 9 AM PT for collectors who locked a qualifying set by then.",
      source, verified_at,
    },
    // The first Daily Chance entry, replaced by one entry per day (below); the pack book still carries it to 1/11.
    { dist_id: "9091", withheld: true, source, verified_at },
    ...(["9099", "9101", "9098", "9100", "9102", "9103"] as const).map((dist_id, i): DropCorrection => ({
      dist_id, kind: "rsvp",
      start_time: new Date(Date.UTC(2026, 11, 31 + i, 11)).toISOString(), // 3 AM PT
      end_time: new Date(Date.UTC(2026, 11, 31 + i, 21)).toISOString(), // 1 PM PT
      detail: "A draw for up to 100 packs, open to everyone from 3 AM to 1 PM PT; no locked set needed.", source, verified_at,
    })),
  ]
}

/** The Holiday 2026 timed draws and sales. */
function holiday2026Draws(): DropCorrection[] {
  const source = "disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules"
  const verified_at = "2026-12-24"
  const end_time = "2026-12-29T17:00:00Z"
  const leftover = "Anything left after the draw goes on sale Tue 12/29 9:15 AM PT, until Mon 1/4 9 AM PT"
  const le = `Until Sat 12/26 9 AM PT, requests need Early Access from a locked qualifying set; after that they are open to everyone. ${leftover}.`
  const locked = (what: string) => `Requests need a ${what} entry from a locked qualifying set. ${leftover}, to collectors with that entry.`
  const drops: { le: string; pack: string; box: string; start_time: string }[] = [
    { le: "9068", pack: "9082", box: "9074", start_time: "2026-12-23T20:00:00Z" }, // Disney Princess
    { le: "9064", pack: "9084", box: "9076", start_time: "2026-12-23T20:00:00Z" }, // Pixar
  ]
  return [
    ...drops.flatMap(({ le: leId, pack, box, start_time }) => [
      { dist_id: leId, kind: "rsvp" as const, start_time, end_time, detail: le, source, verified_at },
      { dist_id: pack, kind: "rsvp" as const, start_time, end_time, detail: locked("Collector Pack"), source, verified_at },
      { dist_id: box, kind: "rsvp" as const, start_time, end_time, detail: locked("Collector Box"), source, verified_at },
    ]),
    // Disney Princess Daily Chance Pack: sold direct to 12/30 5 PM PT, then a timed draw for 100 more.
    {
      dist_id: "9071", kind: "rsvp", start_time: "2026-12-31T01:00:00Z", end_time: "2026-12-31T20:00:00Z",
      detail: "Timed draw for 100 packs, open to everyone; no locked set needed.", source, verified_at: "2026-12-30",
    },
    ...muppetsDrops(source),
  ]
}

// ── Corrections read from Disney Pinnacle's own release book (2026-12-06) ───────────────────────────
// `pinnacle_releases` holds what disneypinnacle.com/releases publishes for every release (the
// `pinnacle-releases` lane, every 3 h): title, price, purchase window, the PackNFT pools it sells and,
// for a mystery capsule, its odds table. A capsule sale used to reach the calendar as a bare "Minting
// now" Open Edition row (or as a draw, where it also sells a packed pool) until someone read the page
// and typed an entry above. This builds the same correction from the book, so the next capsule sale is
// priced and dated the first time the lane reads it.
// Capsule releases ONLY (a release with an odds table). A timed draw is left to the feed and to the
// hand entries above: the book's window for a draw is the waiting room's, not the draw's (11-08).
export interface ReleaseBookRow {
  release_id: string
  title: string | null
  set_key: string | null
  price_usd: number | string | null
  purchase_start: string | null
  purchase_end: string | null
  dist_ids: string[] | null
  last_seen_at: string | null
  /** Pins in the capsule's odds table; 0 / null for a release that is not a capsule sale. */
  capsule_pins: number | null
}

export function releaseBookCorrections(rows: ReleaseBookRow[]): DropCorrection[] {
  const out: DropCorrection[] = []
  for (const r of rows) {
    const pins = Number(r.capsule_pins ?? 0)
    const price = r.price_usd != null ? Number(r.price_usd) : NaN
    const title = (r.title ?? "").trim()
    if (!(pins > 0) || !title || !(price > 0)) continue
    const start = r.purchase_start ? Date.parse(r.purchase_start) : NaN
    const end = r.purchase_end ? Date.parse(r.purchase_end) : NaN
    // A window the book does not state is not guessed: the feed's own times stay.
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue
    const seen = r.last_seen_at && Number.isFinite(Date.parse(r.last_seen_at)) ? new Date(r.last_seen_at).toISOString().slice(0, 10) : null
    if (!seen) continue
    // ONE calendar row per release. A capsule release that also sells a PackNFT pool is in the pack
    // book under that pool's id (Walt Disney Mugs Vol.1 = 8922): correct that row, and the Open Edition
    // row of the same title is then folded into it (dropOpenEditionsSoldAsCapsules). With no pool, the
    // release's only row is the Open Edition one, keyed by the set ("OEV1-WPGB").
    const pools = (r.dist_ids ?? []).filter((k) => typeof k === "string" && k.trim().length > 0)
    const keys = pools.length > 0 ? pools : [r.set_key].filter((k): k is string => typeof k === "string" && k.trim().length > 0)
    for (const dist_id of new Set(keys)) {
      out.push({
        dist_id,
        title,
        kind: "capsule",
        detail: `$${price.toFixed(2)} mystery capsule · 1 of ${pins} pins`,
        start_time: new Date(start).toISOString(),
        end_time: new Date(end).toISOString(),
        retail_usd: price,
        source: `disneypinnacle.com/releases/${r.release_id}`,
        verified_at: seen,
      })
    }
  }
  return out
}

/** What `pinnacle_releases` says about stock, beside get_pinnacle_release_book's rows. */
export interface ReleaseStockRow {
  release_id: string
  is_purchasable: boolean | null
  max_total: number | string | null
  total_purchase_count: number | string | null
}

/**
 * Releases on sale that NO feed carries, from the release book (2026-12-24). The calendar only ever CORRECTED rows
 * the pack book or the Open Edition mint lane had, so a sale neither sees was missing: the three $5 Holiday 2026
 * capsules (a new edition type, "Limited Release", whose render ids start LRV, not OE) and every Pin-Mas advent
 * calendar (in the pack book with no price, a 12/8 start and a 2027 close). Added only when the book states a price
 * and a window, the release is open now or opens within 7 days, and it is not sold out. A capsule release is a
 * "capsule"; anything else is a "sale", and only while the book says it is purchasable — never a dist the pack book
 * marks as a draw (`drawDistIds`), whose window in this book is the waiting room's.
 */
export function releaseBookDrops(
  rows: ReleaseBookRow[],
  stock: ReleaseStockRow[],
  drops: PackCalendarDrop[],
  now: Date,
  drawDistIds: ReadonlySet<string> = new Set(),
): PackCalendarDrop[] {
  const t = now.getTime()
  const norm = (x: string) => x.replace(/\s*\([^)]*\)\s*$/, "").trim().toLowerCase()
  const mine = drops.filter((d) => d.collection === "disney_pinnacle")
  const haveIds = new Set(mine.map((d) => d.dist_id))
  const haveTitles = new Set(mine.map((d) => norm(d.title)))
  const byId = new Map(stock.map((s) => [s.release_id, s]))
  const out: PackCalendarDrop[] = []
  for (const r of rows) {
    const title = (r.title ?? "").trim()
    const price = r.price_usd != null ? Number(r.price_usd) : NaN
    const start = r.purchase_start ? Date.parse(r.purchase_start) : NaN
    const end = r.purchase_end ? Date.parse(r.purchase_end) : NaN
    if (!title || !(price > 0) || !Number.isFinite(start) || !Number.isFinite(end) || end <= t || start > t + 7 * DAY_MS) continue
    const pools = (r.dist_ids ?? []).filter((k) => typeof k === "string" && k.trim().length > 0)
    const key = pools[0] ?? r.set_key
    if (!key || haveIds.has(key) || pools.some((p) => haveIds.has(p) || drawDistIds.has(p)) || haveTitles.has(norm(title))) continue
    const s = byId.get(r.release_id)
    const cap = s?.max_total != null ? Number(s.max_total) : NaN
    const sold = s?.total_purchase_count != null ? Number(s.total_purchase_count) : NaN
    if (Number.isFinite(cap) && cap > 0 && Number.isFinite(sold) && sold >= cap) continue
    const pins = Number(r.capsule_pins ?? 0)
    const capsule = pins > 0
    if (!capsule && s?.is_purchasable !== true) continue
    haveIds.add(key)
    haveTitles.add(norm(title))
    out.push({
      collection: "disney_pinnacle",
      dist_id: key,
      title,
      tier: null,
      pack_type: null,
      kind: capsule ? "capsule" : "sale",
      slots: null,
      retail_usd: price,
      start_time: new Date(start).toISOString(),
      end_time: new Date(end).toISOString(),
      status: start > t ? "upcoming" : "open",
      detail_href: pools[0] ? `/disney-pinnacle/pack/dist/${pools[0]}` : "/disney-pinnacle/sets",
      ...(capsule ? { detail: `$${price.toFixed(2)} mystery capsule · 1 of ${pins} pins` } : {}),
    })
  }
  return out
}

/**
 * A draw that did not sell out: Disney Pinnacle sells what is left on the same release page, first come, first served
 * (2026-12-30: the Pixar $50 LE Pack was filed under "Ended" with 193 of 335 left). The release book then carries a
 * window that starts AT OR AFTER the draw's close, which is what tells a leftover sale from the draw's own waiting
 * room (11-08), and its count is of the leftovers. Only while purchasable, unsold and freshly read; a sale kept for
 * collectors with an entry stays a closed draw. In place; run it once the draws are marked closed.
 */
export function openLeftoverSales(drops: PackCalendarDrop[], rows: ReleaseBookRow[], stock: ReleaseStockRow[], now: Date): void {
  const t = now.getTime()
  const byId = new Map(stock.map((s) => [s.release_id, s]))
  for (const d of drops) {
    if (d.collection !== "disney_pinnacle" || d.kind !== "rsvp" || d.status !== "ended" || !d.end_time) continue
    if (/with that entry/.test(d.detail ?? "")) continue
    const closed = Date.parse(d.end_time)
    for (const r of rows) {
      if (!(r.dist_ids ?? []).includes(d.dist_id)) continue
      const start = r.purchase_start ? Date.parse(r.purchase_start) : NaN
      const end = r.purchase_end ? Date.parse(r.purchase_end) : NaN
      const seen = r.last_seen_at ? Date.parse(r.last_seen_at) : NaN
      const s = byId.get(r.release_id)
      const cap = s?.max_total != null ? Number(s.max_total) : NaN
      const sold = s?.total_purchase_count != null ? Number(s.total_purchase_count) : NaN
      if (!(start >= closed && start <= t && end > t) || !(t - seen <= 12 * 3_600_000)) continue
      if (s?.is_purchasable !== true || !(cap > 0) || !(sold < cap)) continue
      d.kind = "sale"
      d.status = "open"
      d.start_time = new Date(start).toISOString()
      d.end_time = new Date(end).toISOString()
      d.detail = "Left over from the draw: on sale to everyone while they last."
      delete d.close_unconfirmed
      break
    }
  }
}

/** Applies DROP_CORRECTIONS in place (matched by dist_id within the collection's feed); a withheld drop is removed. */
export function applyDropCorrections(drops: PackCalendarDrop[], now: Date, corrections: DropCorrection[] = DROP_CORRECTIONS): void {
  const t = now.getTime()
  for (let i = drops.length - 1; i >= 0; i--) {
    const d = drops[i]
    const c = corrections.find((x) => x.dist_id === d.dist_id)
    if (!c) continue
    if (c.withheld) {
      drops.splice(i, 1)
      continue
    }
    if (c.title) d.title = c.title
    if (c.kind) d.kind = c.kind
    if (c.detail) d.detail = c.detail
    if (c.start_time) d.start_time = new Date(c.start_time).toISOString()
    if (c.end_time) {
      d.end_time = new Date(c.end_time).toISOString()
      delete d.close_unconfirmed
    }
    if (c.kind && c.kind !== "rsvp") delete d.close_unconfirmed
    if (c.retail_usd != null && d.retail_usd == null) d.retail_usd = c.retail_usd
    const start = Date.parse(d.start_time)
    const end = d.end_time ? Date.parse(d.end_time) : NaN
    d.status = start > t ? "upcoming" : Number.isFinite(end) && end <= t ? "ended" : "open"
  }
}

/** The manual entries that belong on this week's calendar: open, upcoming within 7 days, or closed in the last 7. */
export function buildManualDrops(now: Date, entries: ManualDrop[] = MANUAL_DROPS, feed: PackCalendarDrop[] = []): PackCalendarDrop[] {
  const t = now.getTime()
  const out: PackCalendarDrop[] = []
  for (const m of entries) {
    if (m.feed_match) {
      const needle = m.feed_match
      if (feed.some((d) => d.collection === m.collection && textIncludes(d.title, needle))) continue
    }
    const start = Date.parse(m.start_time)
    const end = Date.parse(m.end_time)
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue
    if (start > t + 7 * DAY_MS || end < t - 7 * DAY_MS) continue
    const status: DropStatus = start > t ? "upcoming" : end <= t ? "ended" : "open"
    out.push({
      collection: m.collection,
      dist_id: m.id,
      title: m.title,
      tier: null,
      pack_type: null,
      kind: m.kind,
      slots: m.slots ?? null,
      retail_usd: m.retail_usd,
      start_time: new Date(start).toISOString(),
      end_time: new Date(end).toISOString(),
      status,
      detail_href: m.detail_href,
      detail: m.detail,
    })
  }
  return out
}
