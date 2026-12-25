// lib/pinnacle/moment-detail.ts
//
// The read behind /pinnacle/moment/[id] — the platform's shareable PINNACLE pin
// URL, and the sister surface to /moment/[id].
//
// ⚠ WHY THIS IS IN lib/. It lived in a `page.tsx`, which neither coverage gate
// measures, and it is the densest such page on the repo: thirteen query sites,
// six of them fired in one `Promise.all`. Every honesty property below —
// which failures 404, which degrade, which must NOT be published as a number —
// was pinned only by source greps that prove a string is present, never that
// the branch resolves the way the comment claims.
//
// ⚠ THE DEFECT THAT MOTIVATED THE MOVE: `holders` was
// `Number(holdersRes.count ?? 0)`. supabase-js RETURNS errors rather than
// throwing, so a failed count — a 57014 statement timeout is the realistic case
// on this instance — leaves `count` null, and the `??` published a hard **0**
// under "Tracked holders / in RPC wallet cache". That is a claim about OUR OWN
// data manufactured from OUR OWN outage, on a public page a collector shares.
// It now carries null, which the page already renders as an em-dash. Same
// `?? 0`-on-a-supabase-count shape as /api/rewards/summary.

import { supabaseAdmin } from "@/lib/supabase"
import { asksAscending, type PinnacleAskPoint } from "@/lib/pinnacle/ask-history"
import {
  pinnacleSerialLadder,
  toMultiplierMap,
  type PinnacleMultiplierRow,
} from "@/lib/pinnacle/serial-fmv"
import type { PinnacleFmvPoint } from "@/components/pinnacle/PinnacleFmvChart"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { isStudioTwinOf, normFlowAddr } from "@/lib/pinnacle/studio-twin"

/**
 * Wall-clock budget for the WHOLE of `load()`, shared across every read in it.
 *
 * ⚠ Shared, not per-read, because `load()` is a CHAIN: catalog read → (numeric
 * resolve, up to two more reads) → catalog re-read → a six-way `Promise.all` →
 * a usernames read. Six per-read budgets would let a saturated DB spend the
 * budget six times over, and the bound would multiply the worst case it exists
 * to cap.
 *
 * ⚠ And a read that is merely SLOW errors nowhere — supabase-js resolves
 * `{ data, error }` only when the query finishes — so without this the page
 * hangs on a streaming shell that Vercel logs as a 200.
 */
/** Sales the pin page reads (newest first). lib/pinnacle/price-drop.ts needs it to know when the list may be cut. */
export const PIN_PAGE_SALES_LIMIT = 25

const PIN_LOAD_TIMEOUT_MS = 8_000

/**
 * A PostgREST row as this module has always handled it — loosely, because the
 * shape guarantee lives in the `RenderData` / `LegacyData` types the function
 * returns rather than at each query. Declared once so the bounded reads below do
 * not each need their own escape hatch.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any

/** The `{ data, error }` envelope every bounded read here resolves with. */
type Envelope = { data: Row; error: { message: string } | null }

/** Bound one read against a deadline shared by the whole `load()` call. */
function bounded<T>(p: PromiseLike<T>, label: string, deadline: number): Promise<T> {
  return withBoardBudget(
    Promise.resolve(p),
    label,
    Math.max(1, deadline - Date.now()),
    "pinnacle/moment/",
  )
}


export const PINNACLE_COLLECTION_ID = "7dd9dd11-e8b6-45c4-ac99-71331f959714"

// render_id never contains ':'; the legacy set-level key (royalty:variant:printing)
// always does. That's the discriminator between the two URL shapes.
export function isLegacyKey(id: string): boolean {
  return id.includes(":")
}

export function decodeId(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export type CatalogRow = {
  render_id: string
  edition_id: string | null
  character_name: string | null
  set_name: string | null
  franchises: string[] | null
  /** The Characters trait — the character-page keys (character_name is the pin's name). */
  characters: string[] | null
  variant: string | null
  parallel_type: string | null
  printing: number | null
  total_minted: number | null
  edition_type: string | null
  limited_edition: boolean | null
  series_name: string | null
  is_chaser: boolean | null
  color: string | null
  effects: string | null
  materials: string | null
  size: string | null
  thickness: string | null
  thumbnail_url: string | null
  fmv_usd: number | null
  fmv_wap_usd: number | null
  fmv_confidence: string | null
  fmv_sales_count_30d: number | null
  fmv_days_since_sale: number | null
  fmv_computed_at: string | null
  floor_ask: number | null
}

export type SaleRow = {
  sale_price_usd: number | null
  sold_at: string | null
  serial_number: number | null
  buyer_address: string | null
  seller_address: string | null
  source?: string | null
  nft_id?: string | null
}

const STUDIO_HISTORY_SOURCE = "pinnacle_studio_history_v1"

/**
 * PURE. Drop a studio-history sale that an on-chain row already records: same NFT and
 * price, dated within ±2 days (buyers equal where both known), or up to 30 days EARLY with
 * equal known buyers and no other sale of the NFT between. 2026-10-20 live sweep: /pinnacle/moment/LEV1-EP4S-REBE-S6
 * listed #62 $29 twice (Feb 25 studio, Mar 5 on-chain), #278 and #201 likewise. The
 * 09-28 cleanup (#159) removed twins a median 0.34 h apart; these are DAYS apart (the
 * studio feed's dates run early), ~5,033 pairs on 1,633 pins, all > 30 days old. The
 * data cleanup is a DELETE held for a human (known-issues #200); until then the page
 * does not show one purchase as two. The on-chain row wins: it carries the seller.
 */
export function dedupeStudioTwinSales<T extends SaleRow>(rows: T[]): T[] {
  // 10-20 review: matched at ANY distance (and two missing buyers as equal). Now the backfill's
  // rule (lib/pinnacle/studio-twin.ts): ±2 days, or a studio row up to 30 days EARLY with equal
  // known buyers and no other sale of the nft between the two dates.
  const sale = (r: T) => ({ price: Number(r.sale_price_usd ?? NaN), ms: r.sold_at ? Date.parse(r.sold_at) : NaN, buyer: normFlowAddr(r.buyer_address) })
  const byNft = new Map<string, T[]>()
  for (const r of rows) if (r.nft_id) byNft.set(r.nft_id, [...(byNft.get(r.nft_id) ?? []), r])
  return rows.filter((r) => {
    if (r.source !== STUDIO_HISTORY_SOURCE || !r.nft_id) return true
    const same = byNft.get(r.nft_id) ?? []
    const others = same.map((o) => sale(o).ms)
    const studio = sale(r)
    return !same.some((o) => o.source !== STUDIO_HISTORY_SOURCE && isStudioTwinOf(studio, sale(o), others))
  })
}

// A sibling printing of the SAME pin (same shape_render_id) — a different variant
// (Standard / Golden / Digital Display / …) or printing. Each is its own render
// with its own circulation + per-render FMV, and links to its own render page.
export type SiblingRow = {
  render_id: string
  character_name: string | null
  set_name: string | null
  variant: string | null
  printing: number | null
  total_minted: number | null
  thumbnail_url: string | null
  fmv_usd: number | null
  fmv_confidence: string | null
  floor_ask: number | null
  is_self: boolean
}

/**
 * Distinct wallets among a pin's cached copies — null when the page of rows is
 * not the whole population (a count above the rows returned), never a number
 * computed from a partial list.
 */
/**
 * The FMV chart reads the NEWEST rows (`computed_at` DESC, limit 400) and plots them oldest-first.
 * Re-sorts ascending by `computed_at`; does not mutate the input. (2026-11-04: an ascending + limit
 * read kept the OLDEST 400 and dropped the recent points on 139 pins.)
 */
export function newestHistoryAscending<T extends { computed_at: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => Date.parse(a.computed_at) - Date.parse(b.computed_at))
}

export function distinctHolders(res: { data?: unknown; count?: number | null }): number | null {
  const rows = Array.isArray(res.data) ? (res.data as { wallet_address?: string | null }[]) : []
  const total = Number(res.count ?? rows.length)
  if (total > rows.length) return null
  return new Set(rows.map((r) => r.wallet_address).filter((w): w is string => !!w)).size
}

/**
 * One live listing of this pin from the latest COMPLETE catalog floor sweep (pinnacle_live_listings,
 * written ~5×/day, every listing Disney's Studio GraphQL returned). `nft_id` is the listed pin; Disney
 * Pinnacle's own page for it is disneypinnacle.com/pin/<nft_id> (verified 2026-10-26 in a browser: a
 * listed nft_id renders that pin with its Listings tab; a render_id renders "Page not found").
 */
export type ListingRow = { nft_id: string; serial_number: number | null; price_usd: number }

/**
 * ⚠ null = the read FAILED (the page says it could not load the listings) — never "no listings".
 * `total` is the exact count of this pin's listings in the sweep; `seenAt` is the sweep's own stamp.
 */
export type ListingsData = { rows: ListingRow[]; total: number; seenAt: string | null }

/** Pulls of this pin RPC has seen per pack distribution (mv_pinnacle_render_pack_pulls) — a lower bound. */
export type PackPullRow = {
  dist_id: string
  title: string | null
  pulls: number
  first_opened_at: string | null
  last_opened_at: string | null
}

/**
 * Current owners of this pin (get_pinnacle_pin_top_owners over mv_pinnacle_render_owners, every
 * 3 h). Only mints since the spork floor (Dec 2025) can be attributed, so `seenCopies` over
 * `totalMinted` is the coverage the page gates on; system accounts (custodian stock, NFTLocker) are
 * counted in `seenCopies`/`systemCopies` but never listed.
 */
export type TopOwnersData = {
  totalMinted: number | null
  seenCopies: number
  systemCopies: number
  holders: number
  owners: { wallet: string; username: string | null; copies: number }[]
}

/** The share of minted copies whose owner must be known before Top Owners is published as a list. */
export const PIN_OWNERS_MIN_COVERAGE = 0.95

/**
 * PURE. Which Top Owners state a pin page renders. ⚠ "thin" is not "none": a pin minted before the
 * Dec 2025 spork floor has no mint events to attribute, and listing the few owners RPC can see as
 * if they were the top holders would be a partial list published as the whole.
 */
export function topOwnersState(d: TopOwnersData | null): "failed" | "thin" | "system_only" | "list" {
  if (d == null) return "failed"
  const coverage = d.totalMinted && d.totalMinted > 0 ? d.seenCopies / d.totalMinted : 0
  if (coverage < PIN_OWNERS_MIN_COVERAGE) return "thin"
  return d.owners.length === 0 ? "system_only" : "list"
}

/**
 * PURE. The "thin" Top Owners note (2026-11-26). It used to read "RPC can name the current owner of
 * 0 of 3,012 copies", directly under a Tracked holders card that read "34 of the wallets RPC indexes ·
 * 174 copies" for the same pin (/disney-pinnacle/edition/OEV1-SWSA-LUKE-S2). Both were true of
 * different instruments: the count is the on-chain OWNER MAP (mint events since the Dec 2025 floor),
 * and the card is the wallet cache. The note now names its instrument so the page does not contradict
 * itself.
 */
export function topOwnersThinNote(d: Pick<TopOwnersData, "seenCopies" | "totalMinted">, fmt: (n: number | null) => string): string {
  return `RPC's on-chain owner map covers ${fmt(d.seenCopies)} of ${fmt(d.totalMinted)} copies of this pin, too few to rank owners; pins minted before December 2025 are not in it yet. The holder count above comes from the wallets RPC indexes.`
}

export type RenderData = {
  kind: "render"
  ed: CatalogRow
  sales: SaleRow[]
  /**
   * ⚠ null when the COUNT FAILED, never 0. A supabase-js count returns `null`
   * on error just as it would if you asked and got nothing, so `?? 0` — which
   * is what this was — publishes "Tracked holders 0" out of a statement
   * timeout. A genuinely-zero count is still 0 and must keep rendering as 0;
   * the page prints null as an em-dash.
   */
  holders: number | null
  /**
   * Copies of this pin in the wallet cache (rows). `holders` is DISTINCT
   * wallets — before 2026-09-28 the card showed this row count as "holders"
   * (41,262 cached copies across 14,584 wallet+pin pairs). null = read failed.
   */
  copies: number | null
  variant_avg_mint: number | null
  scarcity_pct: number | null
  /** Copies burned so far and copies left (issuer count + chain burns since); null = unknown or a failed read. */
  burned_count: number | null
  copies_left: number | null
  siblings: SiblingRow[]
  fmvHistory: PinnacleFmvPoint[]
  /**
   * Lowest-ask changes for this pin (pinnacle_floor_ask_history, change-only, tracked since
   * 2026-10-19), ascending. null = the read FAILED (the chart then says so); [] = none recorded.
   */
  askHistory: PinnacleAskPoint[] | null
  nameByAddr: Record<string, string>
  // P4: serial-premium value ladder — what different serial tiers of THIS render
  // are worth, from the render-keyed Pinnacle serial-FMV model (overlay on the
  // flat render FMV). Null for un-numbered / unpriced renders.
  serialLadder: { label: string; note: string; estimate: number; mult: number }[] | null
  /** null = read failed (see ListingsData). Added 2026-10-26 (Top Shot parity: "Listed Now"). */
  listings: ListingsData | null
  /** null = read failed; [] = RPC has seen no named pull of this pin from any pack. */
  packPulls: PackPullRow[] | null
  /** null = read failed (or the RPC returned nothing for a pin it should know). */
  topOwners: TopOwnersData | null
}

export type LegacyRender = {
  render_id: string
  character_name: string | null
  set_name: string | null
  variant: string | null
  total_minted: number | null
  fmv_usd: number | null
  thumbnail_url: string | null
}

export type LegacyData = { kind: "legacy"; key: string; renders: LegacyRender[] }

export const CATALOG_COLS =
  "render_id, edition_id, character_name, set_name, franchises, characters, variant, parallel_type, printing, total_minted, edition_type, limited_edition, series_name, is_chaser, color, effects, materials, size, thickness, thumbnail_url, fmv_usd, fmv_wap_usd, fmv_confidence, fmv_sales_count_30d, fmv_days_since_sale, fmv_computed_at, floor_ask"

// A render_id (OEV1-WINN-GOPH-S3) is the canonical key, but the page is also
// reached with two other legitimate numeric id shapes that must resolve, not
// 404: the catalog edition_id (3-digit, e.g. 2156 — links from older catalog
// references) and the on-chain moment NFT id (~15-digit, e.g. 111050675472028 —
// links from a held pin / wallet surface). Both map 1:1 to a render_id, so we
// redirect them onto the canonical render before loading. wmc has 100% render_id
// coverage for Pinnacle, so any held pin resolves.
/** Sentinel distinguishing "this numeric id maps to no render" (null — a real
 *  answer) from "we could not ask" (this — must not become a 404). A sentinel
 *  rather than a third `ok` field keeps the two call sites' branching readable. */
const RESOLVE_FAILED = Symbol("resolve_failed")

async function resolveNumericToRenderId(
  supa: any,
  id: string,
  // ⚠ Takes the CALLER's deadline rather than starting its own. This helper runs
  // two more reads inside a chain that has already spent budget; giving it a
  // fresh allowance is how a "bound" quietly becomes three.
  deadline: number,
): Promise<string | null | typeof RESOLVE_FAILED> {
  if (!/^\d+$/.test(id)) return null
  // edition_id is the smaller (3-digit) space; check it first.
  let byEdition: Row
  try {
    const r = await bounded<Envelope>(
      supa.from("pinnacle_catalog").select("render_id").eq("edition_id", id).maybeSingle(),
      "resolve-by-edition",
      deadline,
    )
    if (r.error) {
      console.log("[pinnacle/moment] resolve_by_edition_error", r.error.message)
      return RESOLVE_FAILED
    }
    byEdition = r.data
  } catch (e) {
    // ⚠ RESOLVE_FAILED, not null. `null` here means "asked, and no such pin",
    // which the caller is entitled to render as a 404 — see PinLoad. A read we
    // could not finish must not become that answer.
    console.log("[pinnacle/moment] resolve_by_edition_bound", e instanceof Error ? e.message : e)
    return RESOLVE_FAILED
  }
  if (byEdition?.render_id) return byEdition.render_id as string
  // Otherwise treat it as an on-chain moment NFT id.
  try {
    const r = await bounded<Envelope>(
      supa
        .from("wallet_moments_cache")
        .select("render_id")
        .eq("collection_id", PINNACLE_COLLECTION_ID)
        .eq("moment_id", id)
        .not("render_id", "is", null)
        .limit(1)
        .maybeSingle(),
      "resolve-by-moment",
      deadline,
    )
    if (r.error) {
      console.log("[pinnacle/moment] resolve_by_moment_error", r.error.message)
      return RESOLVE_FAILED
    }
    return (r.data?.render_id as string) ?? null
  } catch (e) {
    console.log("[pinnacle/moment] resolve_by_moment_bound", e instanceof Error ? e.message : e)
    return RESOLVE_FAILED
  }
}

/**
 * Outcome of the pin read.
 *
 * ⚠ `ok` answers "did the READ succeed", NOT "is there such a pin". Before this
 * existed, NONE of the reads in `load` destructured `error` at all — supabase-js
 * RETURNS errors rather than throwing, so a statement timeout left `data`
 * undefined, fell through `renders.length === 0` / `if (!ed)`, and returned a
 * bare `null` that the caller answered with `notFound()`. This is the platform's
 * shareable Pinnacle pin URL: that told a collector who had just posted the link
 * that their pin does not exist, and handed a crawler a hard 404 for a real page.
 * Same class fixed on /moment/[id]; the Pinnacle sibling was never swept.
 */
export type PinLoad = { data: RenderData | LegacyData | null; ok: boolean }

export async function load(
  rawId: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any = supabaseAdmin,
): Promise<PinLoad> {
  const supa = db
  const id = decodeId(rawId)
  const deadline = Date.now() + PIN_LOAD_TIMEOUT_MS

  if (isLegacyKey(id)) {
    let data: unknown
    let error: { message: string } | null = null
    try {
      ;({ data, error } = await bounded<{ data: unknown; error: { message: string } | null }>(
        supa
          .from("pinnacle_catalog")
          .select(
            "render_id, character_name, set_name, variant, total_minted, fmv_usd, thumbnail_url",
          )
          .eq("legacy_edition_key", id)
          .order("fmv_usd", { ascending: false, nullsFirst: false }),
        "legacy-read",
        deadline,
      ))
    } catch (e) {
      console.log("[pinnacle/moment] legacy_read_bound", e instanceof Error ? e.message : e)
      return { data: null, ok: false }
    }
    if (error) {
      console.log("[pinnacle/moment] legacy_read_error", error.message)
      return { data: null, ok: false }
    }
    const renders = (data ?? []) as LegacyRender[]
    if (renders.length === 0) return { data: null, ok: true }
    return { data: { kind: "legacy", key: id, renders }, ok: true }
  }

  let ed: Row
  let edError: { message: string } | null = null
  try {
    ;({ data: ed, error: edError } = await bounded<Envelope>(
      supa.from("pinnacle_catalog").select(CATALOG_COLS).eq("render_id", id).maybeSingle(),
      "catalog-read",
      deadline,
    ))
  } catch (e) {
    console.log("[pinnacle/moment] catalog_read_bound", e instanceof Error ? e.message : e)
    return { data: null, ok: false }
  }
  if (edError) {
    console.log("[pinnacle/moment] catalog_read_error", edError.message)
    return { data: null, ok: false }
  }
  // Numeric id (edition_id or moment NFT id) → redirect onto its render_id.
  if (!ed) {
    const resolved = await resolveNumericToRenderId(supa, id, deadline)
    // A FAILED resolve is not an absent pin — see PinLoad.
    if (resolved === RESOLVE_FAILED) return { data: null, ok: false }
    if (resolved) {
      try {
        ;({ data: ed, error: edError } = await bounded<Envelope>(
          supa.from("pinnacle_catalog").select(CATALOG_COLS).eq("render_id", resolved).maybeSingle(),
          "catalog-reread",
          deadline,
        ))
      } catch (e) {
        console.log("[pinnacle/moment] catalog_reread_bound", e instanceof Error ? e.message : e)
        return { data: null, ok: false }
      }
      if (edError) {
        console.log("[pinnacle/moment] catalog_reread_error", edError.message)
        return { data: null, ok: false }
      }
    }
  }
  if (!ed) return { data: null, ok: true }
  // Canonical render_id — may differ from the incoming id when it arrived as a
  // numeric edition_id / moment NFT id and was redirected above.
  const renderId = ed.render_id as string

  // Sales history (per render) + tracked holders + variant scarcity. The
  // scarcity board already computes the per-variant average, so reuse it
  // rather than re-aggregating the catalog (and tripping the 1000-row cap on
  // big variant families).
  // ⚠ Bounded AS A GROUP, on the same shared deadline. Six separate budgets here
  // would each be measured from the moment this line runs, which is already
  // several reads deep — the chain above must count against them.
  let salesRes: Row, holdersRes: Row, boardRes: Row, siblingsRes: Row
  let fmvHistRes: Row, serialMultRes: Row, listingsRes: Row, packPullsRes: Row, ownersRes: Row, askHistRes: Row
  try {
    ;[salesRes, holdersRes, boardRes, siblingsRes, fmvHistRes, serialMultRes, listingsRes, packPullsRes, ownersRes, askHistRes] = await bounded<Row[]>(
      Promise.all([
    supa
      .from("pinnacle_sales")
      .select("sale_price_usd, sold_at, serial_number, buyer_address, seller_address, source, nft_id")
      .eq("render_id", renderId)
      .order("sold_at", { ascending: false, nullsFirst: false })
      .limit(PIN_PAGE_SALES_LIMIT),
    // Wallet per cached copy (max 159 copies of one pin, measured 09-28), so
    // distinct holders are counted here; the exact count says whether the
    // page is complete.
    supa
      .from("wallet_moments_cache")
      .select("wallet_address", { count: "exact" })
      .eq("collection_id", PINNACLE_COLLECTION_ID)
      .eq("render_id", renderId)
      .limit(1000),
    supa
      .from("pinnacle_scarcity_supply")
      .select("variant_avg_mint, scarcity_vs_variant_pct, burned_count, copies_left")
      .eq("render_id", renderId)
      .maybeSingle(),
    // Other printings of THIS pin (same shape_render_id) — the parallel ladder.
    supa.rpc("get_pinnacle_variant_siblings", { p_render_id: renderId }),
    // Per-render FMV history (engine pinnacle-2.0.0-render) — powers the chart.
    // ⚠ The NEWEST 400, re-sorted ascending below (2026-11-04). This read was ascending + limit 400, so
    // a pin past 400 rows (139 of 2,822 on 11-04, max 426, growing daily) charted its OLDEST 400 and
    // silently dropped every recent point — the chart froze at a past date.
    supa
      .from("pinnacle_fmv_history")
      .select("computed_at, fmv_usd, fmv_confidence, fmv_sales_count_30d")
      .eq("render_id", renderId)
      .order("computed_at", { ascending: false })
      .limit(400),
    // P4: global Pinnacle serial-premium bands (first/perfect/normal → multiplier; #1 + perfect only since 09-27).
      supa.from("pinnacle_serial_fmv_multipliers").select("band, multiplier, is_reliable"),
    // 2026-10-26: the cheapest live listings of THIS pin (latest complete sweep), with the exact count.
    // Ordered by price then nft_id so the page is deterministic between renders.
    supa
      .from("pinnacle_live_listings")
      .select("nft_id, serial_number, price_usd, seen_at", { count: "exact" })
      .eq("render_id", renderId)
      .order("price_usd", { ascending: true })
      .order("nft_id", { ascending: true })
      .limit(10),
    // 2026-10-26: which pack distributions this pin has come out of (refreshed every 3 h).
    supa
      .from("mv_pinnacle_render_pack_pulls")
      .select("dist_id, pulls, first_opened_at, last_opened_at")
      .eq("render_id", renderId)
      .order("pulls", { ascending: false })
      .order("dist_id", { ascending: true })
      .limit(12),
    // 2026-10-26 (pass 2): current owners of this pin (Top Shot's "Top Owners").
    supa.rpc("get_pinnacle_pin_top_owners", { p_render_id: renderId, p_limit: 10 }),
    // 2026-11-23: the lowest-ask line on the price chart. Change-only log (max 23 rows per pin on
    // 11-23), so the newest 400 is the whole history for a long time; PK (render_id, observed_at).
    supa
      .from("pinnacle_floor_ask_history")
      .select("observed_at, floor_ask")
      .eq("render_id", renderId)
      .order("observed_at", { ascending: false })
      .limit(400),
      ]),
      "detail-bundle",
      deadline,
    )
  } catch (e) {
    // ⚠ `ok: false`, NOT a 404. Every panel below is derived from this group, and
    // returning `{ data: null, ok: true }` would tell a visitor the pin does not
    // exist because our database was busy.
    console.log("[pinnacle/moment] detail_bundle_bound", e instanceof Error ? e.message : e)
    return { data: null, ok: false }
  }

  const siblings = Array.isArray(siblingsRes.data) ? (siblingsRes.data as SiblingRow[]) : []
  const sales = dedupeStudioTwinSales((salesRes.data ?? []) as SaleRow[])

  // Resolve buyer/seller usernames (best-effort) so Recent Sales matches the
  // TS/AllDay convention (@name vs truncated 0x…).
  const addrs = Array.from(
    new Set(
      sales
        .flatMap((s) => [s.buyer_address, s.seller_address])
        .filter((a): a is string => !!a)
        .map((a) => a.toLowerCase()),
    ),
  )
  const nameByAddr: Record<string, string> = {}
  if (addrs.length > 0) {
    // degrades-on-error: intentional — this is DECORATION. A failed username
    // lookup leaves nameByAddr empty and the buyer/seller columns render raw
    // addresses, which understates (the safe direction) rather than asserting
    // anything false. It must not participate in the ok/notFound decision.
    try {
      const { data: unames } = await bounded<{ data: unknown }>(
        supa.from("wallet_usernames").select("wallet_addr, username").in("wallet_addr", addrs),
        "usernames",
        deadline,
      )
      for (const u of (unames as { wallet_addr: string; username: string | null }[] | null) ?? []) {
        if (u.username) nameByAddr[u.wallet_addr.toLowerCase()] = u.username
      }
    } catch (e) {
      // ⚠ Swallowed on purpose, matching the note above: this is DECORATION, and
      // its failure leaves raw addresses, which understates rather than asserting
      // anything false. It must NOT flip ok/notFound. Logged rather than silent,
      // because a bound nobody can see is indistinguishable from one that never
      // fires.
      console.log("[pinnacle/moment] usernames_bound", e instanceof Error ? e.message : e)
    }
  }

  // Listings: an errored read is null (the page says so), a clean empty read is 0 rows.
  const listings: ListingsData | null = listingsRes.error
    ? null
    : {
        rows: ((listingsRes.data ?? []) as Row[]).map((r) => ({
          nft_id: String(r.nft_id),
          serial_number: r.serial_number != null ? Number(r.serial_number) : null,
          price_usd: Number(r.price_usd),
        })),
        total: Number(listingsRes.count ?? (listingsRes.data ?? []).length),
        seenAt: ((listingsRes.data ?? []) as Row[])[0]?.seen_at ?? null,
      }

  // Pack pulls, then their titles. The titles are DECORATION: a failed title read leaves the dist id.
  let packPulls: PackPullRow[] | null = null
  if (!packPullsRes.error) {
    const pulls = (packPullsRes.data ?? []) as Row[]
    const titleByDist: Record<string, string> = {}
    if (pulls.length > 0) {
      try {
        const { data: dists } = await bounded<{ data: unknown }>(
          supa
            .from("pack_distributions")
            .select("dist_id, title")
            .eq("collection_id", PINNACLE_COLLECTION_ID)
            .in("dist_id", pulls.map((p) => String(p.dist_id))),
          "pack-titles",
          deadline,
        )
        for (const d of (dists as { dist_id: string | number; title: string | null }[] | null) ?? []) {
          if (d.title?.trim()) titleByDist[String(d.dist_id)] = d.title.trim()
        }
      } catch (e) {
        console.log("[pinnacle/moment] pack_titles_bound", e instanceof Error ? e.message : e)
      }
    }
    packPulls = pulls.map((p) => ({
      dist_id: String(p.dist_id),
      title: titleByDist[String(p.dist_id)] ?? null,
      pulls: Number(p.pulls),
      first_opened_at: p.first_opened_at ?? null,
      last_opened_at: p.last_opened_at ?? null,
    }))
  }

  const ownersRaw = ownersRes?.error ? null : (ownersRes?.data as Row | null)
  const topOwners: TopOwnersData | null =
    ownersRaw && typeof ownersRaw === "object"
      ? {
          totalMinted: ownersRaw.total_minted != null ? Number(ownersRaw.total_minted) : null,
          seenCopies: Number(ownersRaw.seen_copies ?? 0),
          systemCopies: Number(ownersRaw.system_copies ?? 0),
          holders: Number(ownersRaw.holders ?? 0),
          owners: Array.isArray(ownersRaw.owners)
            ? (ownersRaw.owners as Row[]).map((o) => ({
                wallet: String(o.wallet),
                username: o.username ?? null,
                copies: Number(o.copies),
              }))
            : [],
        }
      : null

  // P4: the serial-premium value ladder for numbered renders. The band math,
  // the multiplier map and the mint>=25 display guard all live in
  // lib/pinnacle/serial-fmv.ts — the ONE implementation, shared with the wallet
  // view and cross-checked against the SQL pinnacle_serial_fmv_estimate.
  const mult = toMultiplierMap(serialMultRes.data as PinnacleMultiplierRow[] | null)
  const serialLadder = pinnacleSerialLadder(
    ed.total_minted != null ? Number(ed.total_minted) : null,
    ed.fmv_usd != null ? Number(ed.fmv_usd) : null,
    mult,
    // Same gate as the shared serial estimator: no premium over a LOW base.
    ed.fmv_confidence ?? null,
  )

  return {
    data: {
      kind: "render",
      ed: ed as CatalogRow,
      sales,
      // ⚠ Branch on the ERROR, not on the value: a successful count of zero and
      // a failed count are both `null` in `count`, and only one of them is an
      // answer. The other five reads in the Promise.all degrade to an omitted
      // section or an em-dash, which understates — the safe direction — so this
      // is the one that needed a flag.
      holders: holdersRes.error ? null : distinctHolders(holdersRes),
      copies: holdersRes.error ? null : Number(holdersRes.count ?? 0),
      variant_avg_mint: boardRes.data?.variant_avg_mint != null ? Number(boardRes.data.variant_avg_mint) : null,
      burned_count: boardRes.data?.burned_count != null ? Number(boardRes.data.burned_count) : null,
      copies_left: boardRes.data?.copies_left != null ? Number(boardRes.data.copies_left) : null,
      scarcity_pct: boardRes.data?.scarcity_vs_variant_pct != null ? Number(boardRes.data.scarcity_vs_variant_pct) : null,
      siblings,
      fmvHistory: newestHistoryAscending((fmvHistRes.data ?? []) as PinnacleFmvPoint[]),
      // Branch on the error: a failed read is null ("unavailable"), never an empty history.
      askHistory: !askHistRes || askHistRes.error ? null : asksAscending((askHistRes.data ?? []) as PinnacleAskPoint[]),
      nameByAddr,
      serialLadder,
      listings,
      packPulls,
      topOwners,
    },
    ok: true,
  }
}
