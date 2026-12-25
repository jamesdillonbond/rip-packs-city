// lib/collection/server-moment.ts
//
// Pure mapping from a server-paginated wallet moment (the /api/wallet-* row
// shape) to the client MomentRow the collection page renders. Extracted
// verbatim from app/(collections)/[collection]/collection/page.tsx (monolith
// Phase-2 slice) so the numeric-coercion, cost-basis, and confidence→method
// edge cases are a standalone, unit-tested surface. The only value the original
// closed over was collectionObj?.sport; it is now an explicit `sport` param so
// this is a pure function.

import { acquisitionMethodLabel } from "@/lib/analytics/shape"
import type { MomentRow } from "@/lib/collection/types"
import type { SerialFmvData } from "@/components/SerialFmvBadge"
import type { PriceBand30d } from "@/components/PriceBand30dBadge"
import { momentSubjectName } from "@/lib/entity-href"

// The row shape returned by the server-paginated moments endpoints.
export type ServerMoment = {
  moment_id: string
  edition_key: string | null
  /** The edition's catalogue name. Candy MLB spells a parallel INTO it
   *  ("Munetaka Murakami - GREEN"); editions.subedition_name is null there. */
  edition_name?: string | null
  serial_number: number | null
  fmv_usd: number | null
  confidence: string | null
  low_ask: number | null
  player_name: string | null
  set_name: string | null
  tier: string | null
  series_number: number | null
  circulation_count: number | null
  thumbnail_url: string | null
  team_name: string | null
  acquired_at: string | null
  last_seen_at: string | null
  buy_price: number | null
  acquisition_method: string | null
  acquisition_source: string | null
  acquisition_confidence: string | null
  loan_principal: number | null
  source_address: string | null
  /** null = never checked. ⛔ NOT the same as false — see register #112. */
  is_locked: boolean | null
  /** True only where the source recorded having checked (lock_checked_at). */
  lock_known?: boolean
  serial_fmv?: SerialFmvData
  /** Disney Pinnacle only (see /api/collection-moments). */
  render_id?: string | null
  is_serialised?: boolean | null
  price_band_30d?: PriceBand30d
}

/** "Munetaka Murakami - GREEN" + "Munetaka Murakami" → "Green"; otherwise null. */
export function parallelFromEditionName(editionName: string | null | undefined, playerName: string | null | undefined): string | null {
  if (!editionName || !playerName) return null
  const prefix = `${playerName.trim()} - `
  if (!editionName.startsWith(prefix)) return null
  const suffix = editionName.slice(prefix.length).trim()
  if (!suffix) return null
  return suffix.charAt(0).toUpperCase() + suffix.slice(1).toLowerCase()
}

export function serverMomentToRow(m: ServerMoment, sport?: string | null): MomentRow {
  // Ensure fmv_usd is a real number (Supabase numeric cols can arrive as strings)
  const fmvNum = m.fmv_usd != null ? Number(m.fmv_usd) : null
  const fmvVal = (fmvNum != null && Number.isFinite(fmvNum) && fmvNum > 0) ? fmvNum : null
  const lowAskNum = m.low_ask != null ? Number(m.low_ask) : null
  const lowAskVal = (lowAskNum != null && Number.isFinite(lowAskNum) && lowAskNum > 0) ? lowAskNum : null

  // Derive cost basis from RPC acquisition fields
  const acqMethod = m.acquisition_method ?? null
  const label = acquisitionMethodLabel(acqMethod)
  let basis: number | null = null
  if ((acqMethod === "marketplace" || acqMethod === "store_purchase") && m.buy_price != null) basis = Number(m.buy_price)
  else if (acqMethod === "loan_default" && m.loan_principal != null) basis = Number(m.loan_principal)

  // Map confidence to FMV method label.
  //
  // ⚠ CONFIDENCE AND DERIVATION ARE DIFFERENT AXES — do not re-collapse them.
  // The previous mapping inferred the METHOD from the confidence TIER
  // (HIGH→band, MEDIUM→low-ask-only, LOW→best-offer-only, everything else→none)
  // and got the two ends backwards, because CollectionMomentTable renders these
  // as plain English to the wallet owner:
  //   band | low-ask-only  → "Avg sales price"
  //   best-offer-only      → "Floor/Ask price"
  //   none                 → "—"
  // So LOW — which IS sale-derived, just off few/wide sales — was published as
  // "Floor/Ask price", asserting an ask basis that never existed; and ASK_ONLY,
  // the ONE tier that is literally 0.90 x a single seller's ask (see
  // lib/fmv-basis.ts), fell through to "—" and disclosed nothing at all on the
  // owner's own portfolio.
  //
  // Keyed off derivation instead: everything computed from sales reads as a
  // sales price, ASK_ONLY reads as an ask, and tiers that assert no current
  // basis (STALE / NO_DATA / unknown) stay "—" — absent, never wrong.
  const conf = m.confidence?.toUpperCase() ?? null
  const fmvMethodLabel: MomentRow["fmvMethod"] =
    conf === "HIGH" || conf === "MEDIUM" || conf === "LOW" || conf === "SALES_ONLY"
      ? "band"
      : conf === "ASK_ONLY"
        ? "best-offer-only"
        : "none"

  // ⛔ `low_ask` is get_wallet_moments_with_fmv's name for
  // fmv_snapshots.floor_price_usd, and that column is an ASK only on an ASK_ONLY
  // row (the one listing the price was derived from). On every sales-priced row
  // fmv-recalc writes `Math.min(...prices)` of the window's SALES into it -- a
  // historical low, not a listing (schema-truth: "NOT a live ask"; #143 renamed
  // the entity-surface label to "Recent Low"; the 10-03 team checklist fix was
  // the same defect). Until 2026-10-10 this mapper published it as lowAsk /
  // topshotAsk / bestAsk / bestMarket, so the binder told a Candy collector
  // "Ask $35.92" on an edition whose FMV was $296.56 -- a sale from a week
  // earlier dressed as a live listing -- and the LISTED filter matched every
  // edition that had ever sold. Ask semantics only where the row IS an ask.
  const isAskOnly = conf === "ASK_ONLY"
  const askVal = isAskOnly ? lowAskVal : null
  const recentLowVal = isAskOnly ? null : lowAskVal
  const bestMarketVal: MomentRow["bestMarket"] = askVal ? "Top Shot" : null

  return {
    momentId: m.moment_id,
    // The subject, never the word "Unknown": a team Moment names its team, then the set (lib/entity-href).
    playerName: momentSubjectName(m.player_name, m.team_name, m.set_name),
    team: m.team_name ?? undefined,
    league: sport ?? undefined,
    setName: m.set_name ?? "Unknown Set",
    editionKey: m.edition_key,
    fmv: fmvVal,
    serialNumber: m.serial_number ?? undefined,
    serial: m.serial_number ?? undefined,
    serialFmv: m.serial_fmv ?? null,
    priceBand30d: m.price_band_30d ?? null,
    mintCount: m.circulation_count ?? undefined,
    mintSize: m.circulation_count ?? undefined,
    tier: m.tier ? m.tier.replace(/^MOMENT_TIER_/i, "") : undefined,
    series: m.series_number != null ? String(m.series_number) : undefined,
    thumbnailUrl: m.thumbnail_url,
    renderId: m.render_id ?? null,
    isSerialised: m.is_serialised ?? null,
    acquiredAt: m.acquired_at ?? null,
    marketConfidence: (m.confidence?.toLowerCase() ?? "none") as MomentRow["marketConfidence"],
    fmvUsd: fmvVal,
    fmvMethod: fmvMethodLabel,
    lowAsk: askVal,
    topshotAsk: askVal,
    recentLow30d: recentLowVal,
    bestMarket: bestMarketVal,
    officialBadges: [],
    specialSerialTraits: [],
    // ⛔ `m.is_locked === true` collapsed null into false, which undid the
    // tri-state /api/collection-moments now sends. A moment nobody checked
    // must stay UNKNOWN all the way to the renderer, or the mapper quietly
    // re-publishes the false claim the route stopped making.
    isLocked: m.is_locked == null ? undefined : m.is_locked === true,
    lockKnown: m.lock_known === true,
    bestAsk: askVal,
    bestOffer: null,
    lastPurchasePrice: null,
    parallel: null,
    // 2026-09-24: Candy MLB parallels are the edition NAME's suffix ("Player -
    // GREEN"); with nothing here the analyzer showed five Murakami LEGENDARY
    // rows at $584 / $199 / $183 / $175 / $154 with an empty PARALLEL column,
    // reading as one edition priced five ways. Derive the parallel from the
    // name when it is "<player> - <X>"; every other collection's names carry
    // no such suffix, so they stay null.
    subedition: parallelFromEditionName(m.edition_name, m.player_name),
    flowId: m.moment_id,
    acquisitionMethod: acqMethod,
    acquisitionSource: m.acquisition_source ?? null,
    acquisitionConfidence: m.acquisition_confidence ?? null,
    sourceAddress: m.source_address ?? null,
    loanPrincipal: m.loan_principal != null ? Number(m.loan_principal) : null,
    costBasis: basis,
    costBasisLabel: label,
  }
}
