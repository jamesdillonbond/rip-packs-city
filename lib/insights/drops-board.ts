// lib/insights/drops-board.ts — the data behind /insights/drops ("Pack drops this week").
//
// One read: the pack calendar (lib/insights/pack-calendar.ts — Atlas pack book, Pinnacle Open
// Editions, Panini's store, Candy MLB's blog), plus which drops already have an RPC pack page so
// the board links only pages that exist (a dist 404s until it has a pack_distributions row).
// The calendar's honesty rules carry through: an unread source is NAMED, never shown as "no
// drops"; a delivered pre-order / draw is ended; no price or time is invented.

import { fetchPackCalendar, type PackCalendarDrop, type PackCalendarResult } from "@/lib/insights/pack-calendar"
import { COLLECTION_UUID_BY_SLUG } from "@/lib/collections"
import { fetchContainerContents } from "@/lib/pack-dist/fetchers"
import { atlasTierCounts } from "@/lib/pack-dist/tier-counts"
import { getPackBookFreshness } from "@/lib/packs/pack-deals"
import { asOfObservedFloorsDetailed } from "@/lib/pack-dist/observed-as-of"
import { detectHoldingPack, isEvSnapshotStale, isSurvivorBiased } from "@/lib/pack-dist-verdict"
import { DROP_CORRECTIONS, MANUAL_DROPS, type DropCorrection, type ManualDrop } from "@/lib/insights/manual-drops"

export interface DropsBoardItem extends PackCalendarDrop {
  /** RPC's pack page for this drop exists (pack_distributions row). Atlas drops only. */
  page_live: boolean
  /**
   * Top Shot packs with a live RPC pack page (2026-12-07): the two values that page states,
   * under the same gates its unfurl uses. sealed_value = value of the Moments still sealed per pack
   * (pack_table_rows.gross_ev; withheld below 80 % FMV coverage, when survivor-biased, or a holding
   * pack); typical_pull = the weighted-median pull (typical_ev). No verdict against retail: the pack
   * page judges EV only against a live resale ask. Absent with no fresh (≤72 h) snapshot.
   */
  ev?: DropEv
  /**
   * Top Shot boxes and cases with a page (2026-12-07): the two totals that page's "What's inside"
   * panel states, from the same reader (fetchContainerContents): rip_ev = Σ count × inner pack EV,
   * withheld unless EVERY inner pack is priced; sealed_value = Σ count × inner pack lowest ask,
   * withheld unless every inner pack is listed. Absent when both are withheld or there is no recipe.
   */
  container?: ContainerValue
  /**
   * Top Shot drops with a page (2026-12-08): how many were minted and how many are still sealed, from
   * Dapper's own supply summary (topshot_atlas_dists) through atlasTierCounts — the pack page's gate,
   * which drops the payload WHOLE when the opens we watched on chain refute it or it disagrees with
   * itself (the Origins box family). Absent unless that summary is ≤ SUPPLY_MAX_AGE_HOURS old.
   */
  supply?: DropSupply
  /**
   * Top Shot drops with a page: the lowest live resale ask for a sealed pack (pack_ask_state), only when
   * listed, checked ≤ RESALE_MAX_AGE_HOURS ago, and the pack book is not frozen (#218: Dapper's index
   * stopped changing while sales went on, so the ask may be gone). A price, never a verdict.
   */
  resale?: DropResale
}

export interface DropSupply {
  minted: number
  sealed: number
  as_of: string
}

export interface DropResale {
  ask: number
  checked_at: string
}

export interface ContainerValue {
  rip_ev: number | null
  sealed_value: number | null
  packs: number
}

export interface DropEv {
  sealed_value: number | null
  typical_pull: number | null
  /** pack_table_rows.ev_snapshotted_at — the values are as of this, not the render clock. */
  as_of: string
}

export interface DropsBoard {
  complete: PackCalendarResult["complete"]
  complete_at: PackCalendarResult["complete_at"]
  drops: DropsBoardItem[]
  announcements: PackCalendarResult["announcements"]
  /** false when the pack-value read failed: the page says values were not loaded, never "no value". */
  ev_read_ok?: boolean
}

export interface DropsBoardOptions {
  /**
   * How long to wait for each "opens as of the summary's stamp" read, in ms (lib/pack-dist/observed-as-of.ts,
   * "HOW LONG TO WAIT"). Unset: that read's default, the budget for a read a visitor is waiting on. Set only
   * by the refresh job, which nobody waits on.
   */
  asOfTimeoutMs?: number
}

const ATLAS_COLLECTIONS = new Set<PackCalendarDrop["collection"]>(["nba_top_shot", "nfl_all_day", "laliga_golazos", "disney_pinnacle"])
const onPackBook = (d: PackCalendarDrop) => ATLAS_COLLECTIONS.has(d.collection) && d.kind !== "open_edition" && d.kind !== "trade_in"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchDropsBoard(sb: any, now = new Date(), fetchImpl: typeof fetch = fetch, manual: ManualDrop[] = MANUAL_DROPS, corrections: DropCorrection[] = DROP_CORRECTIONS, opts: DropsBoardOptions = {}): Promise<DropsBoard> {
  const cal = await fetchPackCalendar(sb, now, fetchImpl, manual, corrections)
  const ids = cal.drops.filter(onPackBook).map((d) => d.dist_id)
  const live = new Set<string>()
  if (ids.length) {
    const { data, error } = await sb.from("pack_distributions").select("dist_id").in("dist_id", ids).limit(1000)
    if (error) throw new Error(`pack_distributions: ${error.message}`)
    for (const r of (data ?? []) as { dist_id: string }[]) live.add(String(r.dist_id))
  }
  const drops: DropsBoardItem[] = cal.drops.map((d) => ({ ...d, page_live: d.kind === "trade_in" ? true : onPackBook(d) && live.has(d.dist_id) }))
  const [packEvOk, containerOk, factsOk] = await Promise.all([
    attachTopShotEv(sb, drops, now),
    attachContainerValues(sb, drops),
    attachSupplyAndResale(sb, drops, now, undefined, opts),
  ])
  const evReadOk = packEvOk && containerOk && factsOk
  return {
    complete: cal.complete,
    complete_at: cal.complete_at,
    announcements: cal.announcements,
    drops,
    ev_read_ok: evReadOk,
  }
}

const COVERAGE_FLOOR = 80 // the pack page's coverageOk floor (app/(collections)/[collection]/pack/dist/[distId]/page.tsx)

export interface PackEvRow {
  dist_id: string
  title: string | null
  gross_ev: number | string | null
  typical_ev: number | string | null
  pack_ev: number | string | null
  edition_count: number | null
  fmv_coverage_pct: number | string | null
  ev_depletion_pct: number | string | null
  secondary_available: boolean | null
  secondary_ask: number | string | null
  retail_price_usd: number | string | null
  ev_snapshotted_at: string | null
}

const n = (v: unknown): number | null => {
  if (v == null || v === "") return null
  const x = Number(v)
  return Number.isFinite(x) ? x : null
}

/** The publishable values for one pack row, or null when nothing passes the gates. */
export function dropEvFromRow(r: PackEvRow, title: string, now: Date): DropEv | null {
  if (!r.ev_snapshotted_at || isEvSnapshotStale({ snapshottedAt: r.ev_snapshotted_at, now: now.getTime() })) return null
  const editions = n(r.edition_count)
  const coverage = n(r.fmv_coverage_pct)
  // A no-pool row is a sentinel (edition_count 0 / no coverage) — not a measured $0.
  if (!editions || editions <= 0 || !coverage || coverage <= 0) return null
  if (detectHoldingPack({ title, packEvNet: n(r.pack_ev), prices: [n(r.retail_price_usd)] })) return null
  const gross = n(r.gross_ev)
  const typical = n(r.typical_ev)
  const biased = isSurvivorBiased({
    useCorrectedEv: false,
    depletionPct: n(r.ev_depletion_pct),
    secondaryAvailable: r.secondary_available,
    secondaryAsk: n(r.secondary_ask),
    grossEv: gross,
    editionCount: editions,
  })
  const sealed = gross != null && gross >= 0 && coverage >= COVERAGE_FLOOR && !biased ? gross : null
  const pull = typical != null && typical >= 0 ? typical : null
  if (sealed == null && pull == null) return null
  return { sealed_value: sealed, typical_pull: pull, as_of: r.ev_snapshotted_at }
}

// Top Shot drops with a pack page: attach the values that page states. Returns false when the read
// failed (the drops still list; the page says values were not loaded). Box / case EV lives in the
// container lane, not this row, so they get none here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function attachTopShotEv(sb: any, drops: DropsBoardItem[], now: Date): Promise<boolean> {
  const want = drops.filter(
    (d) => d.collection === "nba_top_shot" && d.page_live && d.kind !== "trade_in" && !/^(box|case)$/i.test(d.pack_type ?? ""),
  )
  if (!want.length) return true
  try {
    const { data, error } = await sb
      .from("pack_table_rows")
      .select("dist_id, title, gross_ev, typical_ev, pack_ev, edition_count, fmv_coverage_pct, ev_depletion_pct, secondary_available, secondary_ask, retail_price_usd, ev_snapshotted_at")
      .eq("collection_slug", "nba-top-shot")
      .in("dist_id", want.map((d) => d.dist_id))
      .limit(1000)
    if (error) {
      console.warn(`[drops-board] pack_table_rows: ${error.message}`)
      return false
    }
    const byId = new Map<string, PackEvRow>()
    for (const r of (data ?? []) as PackEvRow[]) byId.set(String(r.dist_id), r)
    for (const d of want) {
      const r = byId.get(d.dist_id)
      const ev = r ? dropEvFromRow(r, d.title, now) : null
      if (ev) d.ev = ev
    }
    return true
  } catch (e) {
    console.warn(`[drops-board] pack_table_rows: ${e instanceof Error ? e.message : String(e)}`)
    return false
  }
}

/** Display order: open and upcoming first (priciest first), then what ended this week. */
export function orderDrops(drops: DropsBoardItem[]): { live: DropsBoardItem[]; ended: DropsBoardItem[] } {
  const byPrice = (a: DropsBoardItem, b: DropsBoardItem) =>
    (b.retail_usd ?? 0) - (a.retail_usd ?? 0) || a.start_time.localeCompare(b.start_time)
  return {
    live: drops.filter((d) => d.status !== "ended").sort(byPrice),
    ended: drops.filter((d) => d.status === "ended").sort((a, b) => (b.end_time ?? b.start_time).localeCompare(a.end_time ?? a.start_time)),
  }
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
/** "Wed 12:30 PM PT" — always Pacific, the house rule for every RPC time. */
// A weekday alone names THIS week's day: "until Thu 8:59 PM PT" for a 12/31 close read as this
// Thursday (2026-11-15, the WNBA Finals Trade Ticket Pack). Past ~6 days out the date is added, and
// past 14 days only the date is given (an official "sale ends Dec 31" has no time to state).
export function whenPT(iso: string, now: number = Date.now()): string {
  const d = new Date(iso)
  const f = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]))
  const mins = p.minute === "00" ? "" : `:${p.minute}`
  const day = DAY_NAMES.includes(p.weekday) ? p.weekday : p.weekday.slice(0, 3)
  const ahead = d.getTime() - now
  if (ahead > 14 * 86_400_000) return `${day} ${p.month}/${p.day}`
  if (ahead > 6 * 86_400_000) return `${day} ${p.month}/${p.day} ${p.hour}${mins} ${p.dayPeriod} PT`
  return `${day} ${p.hour}${mins} ${p.dayPeriod} PT`
}

/** The status line, in each app's own words (Top Shot "pre-orders", Pinnacle "draw requests"). */
export function dropStatusLine(d: PackCalendarDrop): string {
  const word = d.collection === "disney_pinnacle" ? "Draw requests" : "Pre-orders"
  if (d.kind === "open_edition") return d.status === "ended" ? "Stopped minting" : "Minting now"
  if (d.kind === "capsule") {
    if (d.status === "ended") return "Capsules sold out or closed"
    if (d.status === "upcoming") return `Capsules on sale ${whenPT(d.start_time)}`
    return "Capsules on sale now"
  }
  if (d.kind === "trade_in") {
    if (d.status === "ended") return "Trade-ins closed"
    if (d.status === "upcoming") return `Trade-ins open ${whenPT(d.start_time)}`
    return d.end_time ? `Trade-ins close ${whenPT(d.end_time)}` : "Trade-ins open now"
  }
  if (d.status === "ended") return d.kind === "rsvp" ? `${word} closed` : "Ended"
  // An upcoming Pinnacle "RSVP" the official page has not confirmed may be a timed draw OR a
  // mystery-capsule sale (Dapper's book marks both RSVP; $49.95 Limited Editions have been each:
  // Stitch a draw, Predator capsules). "Opens" is true of both; a DROP_CORRECTIONS entry sets
  // kind "capsule" once the page says so.
  if (d.status === "upcoming" && d.kind === "rsvp" && d.collection === "disney_pinnacle") return `Opens ${whenPT(d.start_time)}`
  if (d.status === "upcoming") return `${d.kind === "rsvp" ? `${word} open` : "Drops"} ${whenPT(d.start_time)}`
  // Pinnacle's pack book ends a draw at its leftover sale's close, so an unconfirmed close is not stated.
  if (d.kind === "rsvp" && d.close_unconfirmed) return "Draw open now · see Disney Pinnacle for the close"
  if (d.kind === "rsvp" && d.end_time) return `${word} close ${whenPT(d.end_time)}`
  const base = d.end_time ? `On sale until ${whenPT(d.end_time)}` : "On sale now"
  return d.low_stock ? `${base} · almost sold out` : base
}

// Pack facts for the /insights/drops cards (2026-12-07). From the calendar's own fields only.
const titleCase = (w: string) => w.toLowerCase().replace(/\b[a-z]/g, (m) => m.toUpperCase())

/**
 * "3 Moments", "6 packs", "5 Cards" — the pack's size in the collection's own unit (Panini sells
 * Cards; a Dapper box or case counts PACKS in `slots`, its Moments are in the description).
 * Null when the source gives no count.
 */
export function dropSizeLabel(d: DropsBoardItem): string | null {
  if (typeof d.slots !== "number" || !(d.slots > 0)) return null
  const n = d.slots
  const type = (d.pack_type ?? "").toLowerCase()
  if (type === "box" || type === "case") return `${n} ${n === 1 ? "pack" : "packs"}`
  if (d.collection === "panini_blockchain") return `${n} ${n === 1 ? "Card" : "Cards"}`
  if (d.collection === "disney_pinnacle") return `${n} ${n === 1 ? "Pin" : "Pins"}`
  return `${n} ${n === 1 ? "Moment" : "Moments"}`
}

/** Small facts beside the size: Box/Case, the Dapper tier, Panini's sport. Pinnacle's tier field
 *  holds the edition kind ("open_edition"), which the status line already says, so it is skipped. */
export function dropTags(d: DropsBoardItem): string[] {
  const out: string[] = []
  const type = (d.pack_type ?? "").toLowerCase()
  if (type === "box" || type === "case") out.push(titleCase(type))
  if (d.tier && d.collection !== "disney_pinnacle") out.push(titleCase(d.tier.replace(/_/g, " ")))
  if (d.sport) out.push(titleCase(d.sport))
  return out
}

const isContainer = (d: DropsBoardItem) => /^(box|case)$/i.test(d.pack_type ?? "")

// Top Shot boxes and cases with a page: the pack page's own container totals. Returns false when a
// read failed (the page says values were not loaded); a container with no recipe or no priced
// total gets nothing, which is not a failure.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function attachContainerValues(sb: any, drops: DropsBoardItem[], fetchImpl = fetchContainerContents): Promise<boolean> {
  const want = drops.filter((d) => d.collection === "nba_top_shot" && d.page_live && isContainer(d))
  let ok = true
  for (const d of want) {
    try {
      const r = await fetchImpl(COLLECTION_UUID_BY_SLUG["nba-top-shot"], "nba-top-shot", d.dist_id, sb)
      if (!r.ok) {
        ok = false
        continue
      }
      const c = r.data
      if (c && (c.ripEv != null || c.sealedValue != null)) d.container = { rip_ev: c.ripEv, sealed_value: c.sealedValue, packs: c.packCount }
    } catch (e) {
      console.warn(`[drops-board] container(${d.dist_id}): ${e instanceof Error ? e.message : String(e)}`)
      ok = false
    }
  }
  return ok
}

// ── Supply and resale (2026-12-08) ───────────────────────────────────────────────────────────────
export const SUPPLY_MAX_AGE_HOURS = 24
export const RESALE_MAX_AGE_HOURS = 6

export interface AtlasSupplyRow {
  dist_id: string
  summary_fetched_at: string | null
  unopened_count: number | string | null
  total_pack_count: number | string | null
  remaining_by_tier: unknown
  original_by_tier: unknown
}

/** Minted + still sealed, through the pack page's own gate; null when refuted, incomplete or stale. */
export function dropSupplyFrom(a: AtlasSupplyRow | undefined, observedOpened: number | string | null | undefined, now: Date): DropSupply | null {
  const c = atlasTierCounts(a ?? null, observedOpened)
  if (!c || !c.updatedAt) return null
  const minted = typeof c.totalPackCount === "number" ? c.totalPackCount : NaN
  const sealed = typeof c.totalUnopened === "number" ? c.totalUnopened : NaN
  if (!Number.isInteger(minted) || !Number.isInteger(sealed)) return null
  const at = Date.parse(c.updatedAt)
  if (!Number.isFinite(at) || now.getTime() - at > SUPPLY_MAX_AGE_HOURS * 3_600_000) return null
  if (!(minted > 0) || sealed < 0 || sealed > minted) return null
  return { minted, sealed, as_of: c.updatedAt }
}

export interface AskRow {
  dist_id: string
  lowest_ask: number | string | null
  is_listed: boolean | null
  last_checked_at: string | null
}

export function dropResaleFrom(r: AskRow | undefined, now: Date, bookFrozen: boolean): DropResale | null {
  if (!r || r.is_listed !== true || bookFrozen) return null
  const ask = n(r.lowest_ask)
  if (ask == null || !(ask > 0)) return null
  const at = r.last_checked_at ? Date.parse(r.last_checked_at) : NaN
  if (!Number.isFinite(at) || now.getTime() - at > RESALE_MAX_AGE_HOURS * 3_600_000) return null
  return { ask, checked_at: r.last_checked_at! }
}

// Top Shot drops with a page (packs, boxes, cases): attach supply and resale. Returns false when a read
// failed — the drops still list and the page says some figures were not loaded; nothing is guessed.
//
// 2026-12-26: that includes the read of a drop's opens up to its summary's own stamp. Until then a failed one
// kept the all-time floor (right: unknown never admits), the drop stated no supply, and this returned TRUE:
// a drop still being opened lost its supply line with nothing said. 13 times in 23 hours inside the
// refresh job, whose stored board is what the page serves until the next build. Now such a drop is
// counted and the answer is false, so the page's own line ("Some pack figures (values, supply or resale)
// were not loaded this time") is shown. What could be read is still attached.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function attachSupplyAndResale(sb: any, drops: DropsBoardItem[], now: Date, bookFrozen: () => Promise<boolean> = async () => (await getPackBookFreshness("nba-top-shot")).frozen, opts: DropsBoardOptions = {}): Promise<boolean> {
  const want = drops.filter((d) => d.collection === "nba_top_shot" && d.page_live && d.kind !== "trade_in")
  if (!want.length) return true
  const ids = want.map((d) => d.dist_id)
  try {
    const [atlas, meta, asks, frozen] = await Promise.all([
      sb.from("topshot_atlas_dists").select("dist_id, summary_fetched_at, unopened_count, total_pack_count, remaining_by_tier, original_by_tier").in("dist_id", ids).limit(1000),
      sb.from("pack_table_rows").select("dist_id, observed_packs_opened").eq("collection_slug", "nba-top-shot").in("dist_id", ids).limit(1000),
      sb.from("pack_ask_state").select("dist_id, lowest_ask, is_listed, last_checked_at").eq("collection_slug", "nba-top-shot").in("dist_id", ids).limit(1000),
      bookFrozen(),
    ])
    const err = atlas.error ?? meta.error ?? asks.error
    if (err) {
      console.warn(`[drops-board] supply/resale: ${err.message}`)
      return false
    }
    const atlasRows = (atlas.data ?? []) as AtlasSupplyRow[]
    const atlasBy = new Map(atlasRows.map((r) => [String(r.dist_id), r]))
    const askBy = new Map(((asks.data ?? []) as AskRow[]).map((r) => [String(r.dist_id), r]))
    // The refutation floor is the pack page's own (lib/pack-dist/observed-as-of.ts, 2026-11-02): the
    // all-time observed count, re-read as CONFIRMED opens up to the summary's own stamp wherever the
    // all-time count would refute it — packs keep opening after Dapper's summary is read, and an
    // open whose drop was only inferred must never overrule Dapper. A failed re-read keeps the
    // all-time count (unknown never admits).
    const observedAll = new Map(((meta.data ?? []) as { dist_id: string; observed_packs_opened: number | string | null }[]).map((r) => [String(r.dist_id), r.observed_packs_opened]))
    const { floors, unchecked } = await asOfObservedFloorsDetailed(sb, atlasRows, observedAll, 64, opts.asOfTimeoutMs === undefined ? {} : { timeoutMs: opts.asOfTimeoutMs })
    for (const d of want) {
      const sup = dropSupplyFrom(atlasBy.get(d.dist_id), floors.get(d.dist_id) ?? null, now)
      if (sup) d.supply = sup
      const rs = dropResaleFrom(askBy.get(d.dist_id), now, frozen)
      if (rs) d.resale = rs
    }
    if (unchecked.length > 0) {
      console.warn(`[drops-board] supply: ${unchecked.length} of ${want.length} drop(s) could not be checked against the opens seen by their summary's stamp; no supply stated for them`)
      return false
    }
    return true
  } catch (e) {
    console.warn(`[drops-board] supply/resale: ${e instanceof Error ? e.message : String(e)}`)
    return false
  }
}

/** "1,875 of 2,000 sealed" once some are opened; "60 cases minted" while all are sealed. */
export function supplyLabel(d: DropsBoardItem): string | null {
  if (!d.supply) return null
  const { minted, sealed } = d.supply
  const t = (d.pack_type ?? "").toLowerCase()
  const unit = t === "box" ? (minted === 1 ? "box" : "boxes") : t === "case" ? (minted === 1 ? "case" : "cases") : minted === 1 ? "pack" : "packs"
  const f = (x: number) => x.toLocaleString("en-US")
  return sealed < minted ? `${f(sealed)} of ${f(minted)} sealed` : `${f(minted)} ${unit} minted`
}
