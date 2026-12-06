// lib/sniper/pinnacle.ts
//
// Shared Pinnacle sniper compute — extracted from /api/pinnacle-sniper so
// that /api/sniper-feed can dispatch `collection=disney-pinnacle` through
// the same code path as the dedicated route. Returns deals shaped to match
// the unified SniperDeal contract used by the other compute functions in
// /api/sniper-feed/route.ts.

import { supabaseAdmin } from "@/lib/supabase"
import { pinnacleRenderImageUrl } from "@/lib/pinnacle/pinnacleFlowty"
import { PINNACLE_MARKETPLACE_URL, type PinnacleSniperDeal } from "@/lib/pinnacle/pinnacleTypes"
import { pinnacleSerialFmv, pinnacleSerialFmvData, toMultiplierMap } from "@/lib/pinnacle/serial-fmv"
import { isSerialisedEditionType } from "@/lib/pinnacle/serialisation"
import { applyFmvStalenessPenalty, fmvCannotAnchorDiscount } from "@/lib/sniper/fmv-staleness"
import { textIncludes } from "@/lib/filter-match"
import { momentSubjectName } from "@/lib/entity-href"
import { PINNACLE_MIN_PRICE_DISCOUNT_PCT, PINNACLE_MIN_PRICE_DROP_PCT } from "@/lib/pinnacle/price-drop"

/** Pinnacle LOW = at most one sale in 30 days: too thin to anchor a discount. */
export function pinnacleLowIsThin(confidence: string | null | undefined): boolean {
  return String(confidence ?? "").toUpperCase() === "LOW"
}

/** Oldest live-listing sweep the Sniper will publish. The sweep runs 5×/day
 *  (vercel.json: 45 1,7,13,19 UTC + the 21:37 daily), so > 13 h means at least
 *  two consecutive sweeps failed — the board says so rather than show old asks. */
export const PINNACLE_LIVE_LISTINGS_MAX_AGE_HOURS = 13

/** Rows the Sniper reads per request (best base discount first). */
const LIVE_READ_LIMIT = 2000

interface LiveListingRow {
  nft_id: string
  render_id: string
  serial_number: number | null
  price_usd: number | string
  seen_at: string
  character_name: string | null
  set_name: string | null
  series_name: string | null
  variant: string | null
  total_minted: number | null
  edition_type: string | null
  is_chaser: boolean | null
  legacy_edition_key: string | null
  franchises: string[] | null
  fmv_usd: number | string
  fmv_confidence: string | null
  fmv_days_since_sale?: number | null
  fmv_sales_count_30d?: number | null
  /** Median of the pin's sales in the last 30 days; set only for a HIGH / MEDIUM pin with 3+ sales in
   *  30 days and one in the last 14 (get_pinnacle_recent_sales_medians). */
  recent_sales_median_usd?: number | string | null
}

// The two thresholds live with the one-pin rule (lib/pinnacle/price-drop.ts) so the Sniper and the pin
// page cannot disagree about what a price drop is.
export { PINNACLE_MIN_PRICE_DISCOUNT_PCT, PINNACLE_MIN_PRICE_DROP_PCT }

/**
 * The live Pinnacle listings, as deals.
 *
 * ⚠ 2026-09-27 — THIS USED TO READ FLOWTY, whose marketplace shut down
 * 2026-05-13: the board was built from 96 Flowty NFTs whose newest listing was
 * 2026-08-21 and showed 2 deals (the same pin twice). It now reads
 * `pinnacle_live_listings` — every listing Disney's own Studio GraphQL returned
 * on the catalog sweep's last COMPLETE pass — through
 * `get_pinnacle_live_listings_for_sniper`, already joined to each pin's render
 * (its own FMV, art, page) in pinnacle_catalog.
 *
 * Throws on a failed read AND on a live set older than
 * PINNACLE_LIVE_LISTINGS_MAX_AGE_HOURS (or never written): the sniper-feed
 * route turns a throw into a degraded response, so a dead sweep reads as a
 * failure rather than as "no deals right now".
 */
async function loadLiveDeals(nowMs: number): Promise<{ deals: PinnacleSniperDeal[]; listed: number; asOf: string }> {
  const db = supabaseAdmin as any
  const [newest, live, multRes] = await Promise.all([
    db.from("pinnacle_live_listings").select("seen_at", { count: "exact" }).order("seen_at", { ascending: false }).limit(1),
    db.rpc("get_pinnacle_live_listings_for_sniper", { p_limit: LIVE_READ_LIMIT }),
    // The #1 / perfect serial premium model. A failed read claims NO premium
    // (deals priced at base FMV) rather than failing the board.
    Promise.resolve(db.from("pinnacle_serial_fmv_multipliers").select("band, multiplier, is_reliable")).catch(() => ({ data: null, error: true })),
  ])
  const serialMults = toMultiplierMap(multRes?.error ? null : multRes?.data)
  if (newest?.error) throw new Error(`pinnacle_live_listings read failed: ${newest.error.message}`)
  if (live?.error) throw new Error(`get_pinnacle_live_listings_for_sniper failed: ${live.error.message}`)
  const asOf: string | null = newest?.data?.[0]?.seen_at ?? null
  if (!asOf) throw new Error("pinnacle_live_listings is empty — the listing sweep has not written a live set")
  const ageH = (nowMs - new Date(asOf).getTime()) / 3_600_000
  if (!(ageH <= PINNACLE_LIVE_LISTINGS_MAX_AGE_HOURS)) {
    throw new Error(`pinnacle live listings are ${ageH.toFixed(1)} h old (max ${PINNACLE_LIVE_LISTINGS_MAX_AGE_HOURS} h) — the listing sweep is not completing`)
  }

  const deals: PinnacleSniperDeal[] = []
  for (const r of (live?.data ?? []) as LiveListingRow[]) {
    const askPrice = Number(r.price_usd)
    const baseFmv = Number(r.fmv_usd)
    if (!(askPrice > 0) || !(baseFmv > 0)) continue
    const serial = r.serial_number != null && Number.isFinite(Number(r.serial_number)) ? Number(r.serial_number) : null
    const mintCount = r.total_minted != null ? Number(r.total_minted) : null
    const isSerialized = isSerialisedEditionType(r.edition_type) === true
    // ⚠ 2026-09-27 (Trevor): the shared pattern — a premium for #1 and PERFECT
    // (#N of N) only, over a HIGH/MEDIUM base (lib/pinnacle/serial-fmv.ts).
    // Replaces `1 + 0.08 × (1 − serial/mint)`, which bumped EVERY serial.
    const est = isSerialized
      ? pinnacleSerialFmv(serial, mintCount, baseFmv, serialMults, { applyMinMintGuard: true, baseConfidence: r.fmv_confidence })
      : null
    const premium = est && est.band !== "normal" ? est : null
    const serialMult = premium ? premium.multiplier : 1
    // The SAME display-time guard every other collection's Sniper applies
    // (lib/sniper/fmv-staleness.ts): a haircut when the FMV rests on one old
    // sale, and a cap at the ask for a weak confidence priced from stale sales.
    const daysSinceSale = r.fmv_days_since_sale != null ? Number(r.fmv_days_since_sale) : null
    const salesCount30d = r.fmv_sales_count_30d != null ? Number(r.fmv_sales_count_30d) : null
    const adjustedFmv = applyFmvStalenessPenalty(
      premium ? premium.estimate : baseFmv, askPrice, r.fmv_confidence ?? "LOW", daysSinceSale, salesCount30d,
    )
    const priceDiscount = Math.round(((adjustedFmv - askPrice) / adjustedFmv) * 1000) / 10
    // ⭐ 2026-12-06 — PRICE DROPS. Since the 12-02 ask cap a Pinnacle price is held to the pin's lowest
    // live ask, so "ask under the price" is reachable only through a #1 / perfect serial premium and
    // the board read 0 deals over 8,078 listings. A listing 10%+ under the MEDIAN of the pin's own
    // recent sales is a deal a collector can act on, and it is stated as exactly that: `priceAnchor`
    // tells every renderer to label the comparison "recent sales", never FMV. The median, not the
    // engine's average: one $40 sale among five $1 sales made a $1 ask read "76% under".
    const median = r.recent_sales_median_usd != null ? Number(r.recent_sales_median_usd) : NaN
    const dropPct = median > 0 ? Math.round(((median - askPrice) / median) * 1000) / 10 : NaN
    const isPriceDeal = priceDiscount >= PINNACLE_MIN_PRICE_DISCOUNT_PCT
    const isPriceDrop = !isPriceDeal && dropPct >= PINNACLE_MIN_PRICE_DROP_PCT
    if (!isPriceDeal && !isPriceDrop) continue
    const discount = isPriceDrop ? dropPct : priceDiscount
    const comparedTo = isPriceDrop ? median : adjustedFmv
    const isSpecial = premium != null
    const signal = premium ? (premium.band === "first" ? "#1 Serial" : "Perfect Serial") : null
    const serialFmvEstimate = pinnacleSerialFmvData(premium)
    const setName = r.set_name ?? ""
    // pinnacle_catalog has no studio column; the set name is "<Studio> • <Set>".
    const studio = setName.includes(" • ") ? setName.slice(0, setName.indexOf(" • ")) : "Unknown"
    const seriesYear = parseInt(r.series_name ?? "", 10)
    deals.push({
      flowId: r.nft_id,
      nftId: r.nft_id,
      editionKey: r.legacy_edition_key ?? r.render_id,
      // 2026-11-04: "" not "Unknown" — the row printed "· Unknown" as a franchise and a nameless
      // pin titled itself "Unknown". The renderers hide an empty franchise; the title falls back
      // to the set (momentSubjectName below).
      characterName: r.character_name?.trim() || "",
      franchise: r.franchises?.[0]?.trim() || "",
      studio,
      setName,
      seriesYear: Number.isFinite(seriesYear) ? seriesYear : null,
      variantType: (r.variant ?? "Standard") as PinnacleSniperDeal["variantType"],
      editionType: (isSerialized ? "Limited Edition" : "Open Edition"),
      serial,
      mintCount,
      askPrice,
      baseFmv,
      adjustedFmv: comparedTo,
      discount,
      ...(isPriceDrop ? { priceAnchor: "recent_sales" as const } : {}),
      confidence: r.fmv_confidence ?? "LOW",
      serialMult: isPriceDrop ? 1 : serialMult,
      isSpecialSerial: isSpecial,
      serialSignal: signal,
      thumbnailUrl: pinnacleRenderImageUrl(r.render_id, { thumb: true }),
      renderId: r.render_id,
      pinName: r.character_name ?? null,
      isChaser: r.is_chaser === true,
      isLocked: false,
      // When the sweep last SAW this listing live — not when it was listed; the
      // GraphQL sweep does not return a listing time.
      updatedAt: r.seen_at,
      buyUrl: PINNACLE_MARKETPLACE_URL,
      listingResourceID: null,
      listingOrderID: null,
      storefrontAddress: null,
      source: "pinnacle",
      offerAmount: null,
      offerFmvPct: null,
      serialFmvEstimate,
      // ASK_ONLY / STALE / SALES_ONLY cannot anchor a confident discount — the
      // shared caveat + verified-first demotion (fmvCannotAnchorDiscount).
      // ⛔ Pinnacle LOW too (2026-09-28): the Pinnacle engine's LOW means at
      // most ONE sale in 30 days (all 648 LOW pins, measured), so one print
      // sets the "FMV". A $55 one-off made $12 asks read "-78%" on a pin that
      // trades at $12–$22. Scoped to Pinnacle: other engines' LOW differs.
      // A price drop exists only for a HIGH / MEDIUM pin with 3+ recent sales, so it is never thin.
      lowConfidenceFmv: !isPriceDrop && (fmvCannotAnchorDiscount(r.fmv_confidence) || pinnacleLowIsThin(r.fmv_confidence)),
      daysSinceSale,
      salesCount30d,
    })
  }
  return { deals, listed: Number(newest?.count ?? 0), asOf }
}

export interface PinnacleSniperOpts {
  /** UI alias for variant filter — accepts "tier" or "variant". */
  variantFilter?: string
  maxPrice?: number
  minDiscount?: number
  playerFilter?: string
  /** The page's studio tabs: "Disney" | "Pixar" | "Star Wars" (anything else = all). */
  franchiseFilter?: string
  chaserOnly?: boolean
  sortBy?: string
}

/**
 * Whether a deal belongs under one of the Sniper page's studio tabs. Matched on
 * the Studios trait AND the set-name prefix ("Pixar Animation Studios • …"),
 * because the trait is often absent where the set name still says it. A joint
 * "Walt Disney & Pixar" set belongs to both tabs; 20th Century is under neither.
 * An unknown tab value filters nothing rather than emptying the board.
 */
export function matchesPinnacleStudioTab(tab: string, studio: string | null | undefined, setName: string | null | undefined): boolean {
  const hay = `${studio ?? ""} ${setName ?? ""}`
  switch (tab.trim().toLowerCase()) {
    case "disney":
      return /disney/i.test(hay)
    case "pixar":
      return /pixar/i.test(hay)
    case "star wars":
      return /lucasfilm|star wars/i.test(hay)
    default:
      return true
  }
}

export interface PinnacleSniperResult {
  count: number
  tsCount: number
  flowtyCount: number
  fmvCoverage: number
  lastRefreshed: string
  deals: Array<Record<string, unknown>>
}

export async function computePinnacleSniperFeed(opts: PinnacleSniperOpts = {}): Promise<PinnacleSniperResult> {
  const variantFilter = opts.variantFilter ?? "all"
  const maxPrice = Number(opts.maxPrice ?? 0)
  const minDiscount = Number(opts.minDiscount ?? 0)
  const playerFilter = opts.playerFilter ?? ""
  const franchiseFilter = opts.franchiseFilter ?? "all"
  const chaserOnly = opts.chaserOnly === true
  const sortBy = opts.sortBy ?? "discount"

  const { deals: liveDeals, listed, asOf } = await loadLiveDeals(Date.now())
  let deals = liveDeals

  if (variantFilter !== "all") {
    deals = deals.filter((d) => d.variantType.toLowerCase() === variantFilter.toLowerCase())
  }
  if (maxPrice > 0) {
    deals = deals.filter((d) => d.askPrice <= maxPrice)
  }
  if (minDiscount > 0) {
    deals = deals.filter((d) => d.discount >= minDiscount)
  }
  // ⚠ Both of these were SENT by /disney-pinnacle/sniper (its studio tabs and
  // "Chasers only" box) and read by nothing until 2026-09-26, so the page showed
  // a filter as applied while listing every deal.
  if (franchiseFilter !== "all") {
    deals = deals.filter((d) => matchesPinnacleStudioTab(franchiseFilter, d.studio, d.setName))
  }
  if (chaserOnly) {
    deals = deals.filter((d) => d.isChaser === true)
  }
  if (playerFilter) {
    const q = playerFilter.toLowerCase()
    deals = deals.filter((d) =>
      textIncludes(d.characterName, q) ||
      textIncludes(d.pinName, q) ||
      textIncludes(d.franchise, q) ||
      textIncludes(d.setName, q)
    )
  }

  switch (sortBy) {
    case "price_asc":
      deals.sort((a, b) => a.askPrice - b.askPrice)
      break
    case "price_desc":
      deals.sort((a, b) => b.askPrice - a.askPrice)
      break
    case "fmv_desc":
      deals.sort((a, b) => b.adjustedFmv - a.adjustedFmv)
      break
    case "listed_desc":
      deals.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      break
    case "discount":
    default:
      deals.sort((a, b) => b.discount - a.discount)
      break
  }

  // Map PinnacleSniperDeal to the SniperDeal shape the sniper page expects.
  // playerName = characterName, teamName = franchise, tier = variantType.
  const mappedDeals = deals.slice(0, 200).map((d) => ({
    flowId: d.flowId,
    momentId: d.nftId,
    editionKey: d.editionKey,
    // The exact catalog render (null when unresolved). Consumers link the per-pin
    // page and art on this; `editionKey` stays the legacy key that owned-matching
    // (wallet_moments_cache.edition_key) uses.
    renderId: d.renderId ?? null,
    intEditionKey: null,
    // The pin's own name ("Just Keep Swimming"), as the catalog and the per-pin
    // page call it; the Characters trait ("Dory") is the fallback.
    playerName: momentSubjectName(d.pinName || d.characterName, null, d.setName),
    teamName: d.franchise,
    studio: d.studio,
    isChaser: d.isChaser === true,
    setName: d.setName,
    seriesName: d.seriesYear ? String(d.seriesYear) : "",
    tier: d.variantType,
    parallel: "",
    parallelId: 0,
    serial: d.serial ?? 0,
    circulationCount: d.mintCount ?? 0,
    askPrice: d.askPrice,
    baseFmv: d.baseFmv,
    adjustedFmv: d.adjustedFmv,
    aspUsd: null,
    daysSinceSale: d.daysSinceSale ?? null,
    salesCount30d: d.salesCount30d ?? null,
    discount: d.discount,
    confidence: d.confidence.toLowerCase(),
    confidenceSource: "rpc_fmv",
    hasBadge: false,
    badgeSlugs: [] as string[],
    badgeLabels: [] as string[],
    badgePremiumPct: 0,
    serialMult: d.serialMult,
    isSpecialSerial: d.isSpecialSerial,
    isJersey: false,
    serialSignal: d.serialSignal,
    serialFmvEstimate: d.serialFmvEstimate ?? undefined,
    lowConfidenceFmv: d.lowConfidenceFmv === true,
    ...(d.priceAnchor ? { priceAnchor: d.priceAnchor } : {}),
    thumbnailUrl: d.thumbnailUrl,
    isLocked: d.isLocked,
    updatedAt: d.updatedAt,
    packListingId: null,
    packName: null,
    packEv: null,
    packEvRatio: null,
    buyUrl: d.buyUrl,
    listingResourceID: d.listingResourceID,
    listingOrderID: d.listingOrderID,
    storefrontAddress: d.storefrontAddress,
    source: "pinnacle" as const,
    paymentToken: "DUC" as const,
    offerAmount: d.offerAmount,
    offerFmvPct: d.offerFmvPct,
    dealRating: d.discount,
    isLowestAsk: false,
  }))

  return {
    count: mappedDeals.length,
    tsCount: 0,
    // Kept for the response shape: now the number of live listings in the last
    // complete sweep (Flowty is no longer read).
    flowtyCount: listed,
    fmvCoverage: liveDeals.length,
    // When the live listing set was last swept, not when this request ran.
    lastRefreshed: asOf,
    deals: mappedDeals,
  }
}
