// app/(collections)/[collection]/edition/[slug]/page.tsx
// Phase 1B. Edition detail page for all 5 published collections.
//
// Data: get_edition_detail + get_edition_recent_sales + get_edition_fmv_history
// + get_edition_in_packs server-side. Special serials read directly from
// special_serial_holders for non-Pinnacle collections.

import { recentLowUsd } from "@/lib/entity/recent-low"
import { isTileVideoEnabled } from "@/lib/entity-editions-grid-format"
import type { Metadata } from "next"
import { normalizeAddress } from "@/lib/address"
import { Suspense } from "react"
import Link from "next/link"
import { notFound, permanentRedirect } from "next/navigation"
import SpecialSerialGlyph from "@/components/SpecialSerialGlyph"
import LoadingState from "@/components/ui/LoadingState"
import { getCollectionByUrlSlug, isPinnacleUrlSlug } from "@/lib/collection-slug"
import { fetchEntityDetailRaw, decodeSlugOrNull } from "@/lib/entity-detail-gate"
import { sectionRows, sectionRowsResult } from "@/lib/entity-section-rpc"
import { sectionEmptyCopy } from "@/lib/entity/section-empty-copy"
import {
  fetchMarketBundle,
  fetchInsightLinks,
  EMPTY_INSIGHT_LINKS,
  EMPTY_MARKET_BUNDLE,
} from "@/lib/entity/edition-market-fetchers"
import { fetchPackProvenance, fetchOwnerUsernames } from "@/lib/edition/fetchers"
import { fetchCandyFloorListing } from "@/lib/candy/edition-floor-listing"
import { fetchAllDayScarcityRow, allDayInsightChips } from "@/lib/allday/edition-insight-chips"
import { fetchAllDaySupplySince, supplySinceLine } from "@/lib/allday/edition-supply-since"
import { fetchPaniniChipFacts, paniniInsightChips } from "@/lib/panini/edition-insight-chips"
import { fetchPaniniPrintings } from "@/lib/panini/edition-printings"
import { fetchCandyPrintings } from "@/lib/candy/edition-printings"
import { fetchAllDayVersions, type AllDayVersion } from "@/lib/allday/edition-versions"
import { fetchUfcVersions } from "@/lib/ufc/edition-versions"
import { fmtMult, isPremiumShown } from "@/lib/entity-parallel-tier-format"
import { fetchCandyRarityLabel, nativeRarityChipText } from "@/lib/candy/edition-rarity-label"
import { fetchCandyMarketHistory, fetchCandyScarcityRow } from "@/lib/candy/edition-market-history"
import CandyMarketHistory from "@/components/entity/CandyMarketHistory"
import { readIssuePacks } from "@/lib/candy/issue-packs-server"
import { candyCardPack, issueCardPack } from "@/lib/candy/pack-odds"
import { perPackLabel } from "@/lib/candy/pack-pull-model"
import { readEditionOfficialValue, readEditionTradeInBid, tradeInSectionShows } from "@/lib/insights/trade-in-bid-edition"
import TradeInOfficialValue from "@/components/entity/TradeInOfficialValue"
import HideAfter from "@/components/ui/HideAfter"
import { editionDescriptionText } from "@/lib/edition/description"
import { lookupTopShotFossilRedirect } from "@/lib/edition/fossil-redirect"
import { lookupCandyEditionAliasRedirect, lookupTopShotEditionAliasRedirect } from "@/lib/edition/alias-redirect"
import { fetchTitleDisambiguator } from "@/lib/edition/title-twins"
import { editionPageMetadata, editionJsonLd, collectionDisplayName, NOT_FOUND_METADATA } from "@/lib/seo"
import Breadcrumbs from "@/components/entity/Breadcrumbs"
import MomentHeroMedia from "@/components/MomentHeroMedia"
import InteractiveSlab from "@/components/InteractiveSlab"
import { finishFromBadges } from "@/lib/slab-3d"
import { slabStatsFromContext } from "@/lib/slab-stats"
import { fetchSlabStats, fetchCardSlabStats, type SlabStatsRead, type CardSlabStatsRead } from "@/lib/moment-detail/slab-stats-fetch"
import { tierColorVar } from "@/lib/moment-detail-format"
import { ENTITY_HERO_SIZES } from "@/lib/hero-srcset"
import { proxyIpfsImageUrl, proxyIpfsUrl } from "@/lib/ipfs-media"
import PackThumb from "@/components/packs/PackThumb"
import { slugifyName } from "@/lib/entity-labels"
import { isExhibitionTeamSlug } from "@/lib/team-denylist"
import { editionHref, momentSubjectHref, momentSubjectName } from "@/lib/entity-href"
import IpfsThumb from "@/components/entity/IpfsThumb"
import MarketCapTile from "@/components/entity/MarketCapTile"
import { parallelFloorSubline, isTopShotFossilSlug, ASK_LABEL, notableTagLabel, sortNotableSerials } from "@/lib/edition-detail-format"
import { marketDayDelta } from "@/lib/entity/market-day-delta"
import { normalizeBadgeKey } from "@/lib/badges/normalize"
import { AUTOGRAPH_BADGE_TITLE } from "@/lib/autographs"
import { parallelLabelFromBadges } from "@/lib/edition-parallel"
import { fetchBadgeArt } from "@/lib/badges/server-art"
import {
  EM_DASH,
  FmvBasis,
  Section,
  StatCell,
  TierBadge,
  WalletLink,
  fmtCount,
  fmtPercent,
  fmtShare,
  fmtUsd,
  relTime,
} from "@/components/entity/_shared"
import { ASK_STALE_HOURS, askAgeHours, askAgeTitle, askStampKind, askVerifiedAt, fmtAskAge } from "@/lib/market/ask-freshness"
import FmvHistoryChart from "@/components/entity/FmvHistoryChart"
import ExplainButton from "@/components/ExplainButton"
import EditionActivity from "@/components/entity/EditionActivity"
import PaniniSalesChart from "@/components/entity/PaniniSalesChart"
import AnonCollectionValueCta from "@/components/auth/AnonCollectionValueCta"
import { anonValueCtaCopy } from "@/lib/auth/anon-value-cta-copy"
import { franchiseHubPath } from "@/lib/franchise-hub-path"
import { PaniniOffersSection, PaniniHoldersSection, PaniniProductPacksSection, PaniniAskHistorySection, PaniniSpecialSerialsSection } from "@/components/entity/PaniniEditionExtras"
import { fetchPaniniEditionOffers, fetchPaniniEditionHolders, fetchPaniniEditionPacks, fetchPaniniEditionAskHistory, fetchPaniniEditionTeams, fetchPaniniSpecialSerials, type PaniniEditionTeam } from "@/lib/panini/edition-extras"
import ParallelTierSwitcher from "@/components/entity/ParallelTierSwitcher"
import { MarketplaceStatusBanner } from "@/components/marketplace-status"
import { isMarketClosed } from "@/lib/market-closed"
import { isUfcAptosBinder } from "@/lib/ufc-aptos"
import UfcFightWeekNote from "@/components/ufc/UfcFightWeekNote"
import { fetchUfcAptosEditionFloor, ufcAptosPctListed, type UfcAptosFloor, type UfcAptosSupply } from "@/lib/ufc-aptos-floor"
import { fmvBasis, isAskDerivedFmv } from "@/lib/fmv-basis"
import { readCappedByExternalId } from "@/lib/fmv-capped"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import {
  fetchEditionFmvEstimate,
  estimateBasisText,
  fetchEditionComparableEstimate,
  comparableBasisText,
  COMPARABLE_ESTIMATE_COLLECTIONS,
  type EditionFmvEstimate,
  type EditionComparableEstimate,
} from "@/lib/fmv/edition-estimate"
import WatchEditionButton from "@/components/alerts/WatchEditionButton"
import TrackedOutboundLink from "@/components/TrackedOutboundLink"
import { dapperMarketEditionUrl } from "@/lib/collections"
import OnTheBlockLink from "@/components/entity/OnTheBlockLink"
import { fetchPaniniEditionSetSlug, type PaniniEditionSetSlug } from "@/lib/panini/edition-set-slug"
import { fetchPrintingAskChangedAt, isParallelExternalId, PRINTING_ASK_STAMP_KIND, type PrintingAskStamp } from "@/lib/market/printing-ask-stamp"
import {
  fetchPaniniEditionAsk,
  fetchPaniniEditionSerials,
  fetchPaniniEditionSales,
  summarizeEditionSales,
  PANINI_SALES_TABLE_ROWS,
  paniniEditionUrl,
  paniniSubjectIsPlayer,
  PANINI_ASK_CONFIRMED_DAYS,
  type PaniniEditionAsk,
  type PaniniSerialRow,
  type PaniniEditionSales,
} from "@/lib/panini/edition-market"
import { accentText } from "@/lib/accent-text"
import { staleTouchDaysSinceSale } from "@/lib/fmv-stale-touch"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import { jsonLdScript } from "@/lib/seo/json-ld-script"

// Rendered per request, kept 30 min by Vercel's CDN, not by ISR (2026-12-26, page cost):
// lib/routing/cdn-cached-pages.ts. ⛔ No cookies/headers/searchParams here: one copy serves everyone.
export const dynamic = "force-dynamic"

interface EditionDetail {
  id: string
  source: string | null
  collection_id: string
  collection_slug: string
  route_slug: string
  external_id: string | null
  name: string | null
  /**
   * editions.description — the upstream prose for the play (Top Shot / All Day
   * ingest). NULL where the ingest has none and on every Pinnacle arm; may be
   * an empty string. Read it through editionDescriptionText(), never raw.
   */
  description: string | null
  player_name: string | null
  /**
   * The name of the players row this edition is LINKED to (20261021040431), for the
   * player LINK only. player_name is the league's label and can be another person's
   * name: Marvin Harrison Jr.'s editions are labelled "Marvin Harrison". NULL when
   * unlinked (and on Pinnacle arms) — the link then falls back to player_name.
   */
  player_page_name?: string | null
  set_name: string | null
  set_slug: string | null
  tier: string | null
  series_label: string | null
  series_num: number | null
  edition_kind: string | null
  circulation_count: number | null
  badges: string[] | null
  thumbnail_url: string | null
  video_url: string | null
  team_name: string | null
  first_minted_at: string | null
  fmv: {
    fmv_usd: number | null
    floor_price_usd: number | null
    wap_usd: number | null
    confidence: string | null
    computed_at: string | null
    sales_count_30d: number | null
    days_since_sale: number | null
    cross_market_ask?: number | null
    // #215 (2026-10-29): an ASK_ONLY price capped at the edition's own sales (editions arm only).
    basis_capped?: boolean | null
    // 2026-11-12: an ASK_ONLY price held to the edition's comparable estimate (the All Day `_compcap`).
    basis_comparables?: boolean | null
    /** The Top Shot offer pull set this price (`_bidpull`): between the best open offer and the ask. */
    basis_offer?: boolean | null
    // PIN-FMV-REKEY Wave 2: per-render spread for Pinnacle set-level keys.
    fmv_min?: number | null
    fmv_max?: number | null
    render_count?: number | null
  } | null
  is_serialized?: boolean
  is_chaser?: boolean
  live_ask?: { price: number | null; source: string | null; updated_at: string | null } | null
}

interface SaleRow {
  serial_number: number | null
  price_usd: number | null
  marketplace: string | null
  source: string | null
  buyer_address: string | null
  seller_address: string | null
  nft_id: string | null
  transaction_hash: string | null
  sold_at: string | null
  // Top Shot only — which printing (Standard / Hexwave / ...) the sale belongs
  // to, resolved per-NFT server-side. NULL on other collections (column hidden).
  parallel?: string | null
  // Bought by the collection's buyback wallet (get_edition_recent_sales, 2026-10-25).
  buyback?: boolean | null
}

interface HistoryRow {
  day: string
  fmv_usd: number | null
  wap_usd: number | null
  floor_usd: number | null
  confidence: string | null
  sales_count_30d: number | null
  computed_at: string | null
}

interface PackRow {
  dist_id: string
  drop_weight: number | null
  slot_name: string | null
  last_refreshed_at: string | null
  pack_title: string | null
  pack_image_url: string | null
  total_minted: number | null
  total_sealed: number | null
  depletion_pct: number | null
}

interface ParallelEdition {
  id: string
  external_id: string | null
  set_name: string | null
  tier: string | null
  series: number | null
  circulation_count: number | null
  thumbnail_url: string | null
  set_id_onchain: number | null
  player_name: string | null
}

// NOTE: SubeditionSibling — same setID:playID base, different printing
// (Standard / Hexwave / Jukebox / …), each its OWN edition with its own
// circulation and per-parallel FMV — now lives in
// lib/entity/edition-market-fetchers.ts alongside the bundle that returns it.
// It is DISTINCT from ParallelEdition above (same-play / DIFFERENT-set); the two
// are easy to confuse and drive different sections.

const SALES_PAGE_SIZE = 30

// The ~6,404 inert UUID-keyed Top Shot fossil editions resolve through
// get_edition_detail but are thin near-duplicates of the canonical int-pair
// editions (NULL on-chain ids, no thumbnail, no FMV) — Google flags them as
// duplicate-canonical. isTopShotFossilSlug + ASK_LABEL + notableTagLabel are
// extracted to @/lib/edition-detail-format (measured by the coverage ratchet);
// imported below. Bodies are byte-identical.

// Routed through the shared cache()'d fetch so the segment layout's 404 gate,
// generateMetadata and this render collapse into ONE get_edition_detail call per
// request. See lib/entity-detail-gate.ts.
async function fetchDetail(collectionId: string, routeSlug: string): Promise<EditionDetail | null> {
  const { data, error } = await fetchEntityDetailRaw("edition", collectionId, routeSlug)
  if (error) {
    // Transient RPC failure (statement timeout under contention) must NOT render
    // as not-found — that soft-404s a real page, and edition is the largest of
    // the five SEO entity routes by URL count. Returning null fed the page's
    // `if (!detail) notFound()`, and it also defeated the layout gate, which
    // fails open precisely so "a transient pool blip must never emit a 404 and
    // invite Google to drop a real page".
    // Same fix already shipped on set / player / team (2026-07-14); edition and
    // series were missed (deep-audit D10). Throw -> retryable error boundary.
    console.error("[edition] get_edition_detail error", error.message)
    throw new Error(`edition detail unavailable: ${error.message}`)
  }
  if (!data) return null
  if (Array.isArray(data)) return (data[0] as EditionDetail) ?? null
  return data as EditionDetail
}

async function fetchSales(collectionId: string, routeSlug: string, limit: number, offset = 0): Promise<SaleRow[]> {
  return (await fetchSalesResult(collectionId, routeSlug, limit, offset)).rows
}

/**
 * The three-state form, for the Activity block. ⚠ `ok` has to survive BOTH
 * erasers: `sectionRows` degrading a decorative failure to `[]`, and the
 * `.catch(() => [])` in the section fan-out below. Either one alone puts an
 * empty array in front of the reader, and the table then says "No sales yet."
 */
async function fetchSalesResult(
  collectionId: string,
  routeSlug: string,
  limit: number,
  offset = 0,
): Promise<{ rows: SaleRow[]; ok: boolean }> {
  const { rows, ok } = await sectionRowsResult<SaleRow>("edition recent sales", "get_edition_recent_sales", {
    p_collection_id: collectionId,
    p_route_slug: routeSlug,
    p_limit: limit,
    p_offset: offset,
  })
  return { rows, ok }
}

// Feature 2 — open standing offers for the Activity section's "Offers" tab.
// public.offers (status=open), Top-Shot-only on-chain today; other collections
// return [] and the tab shows an empty state.
interface OfferRow {
  serial_number: number | null
  price_usd: number | null
  buyer_address: string | null
  offer_type: string | null
  made_at: string | null
}

async function fetchOffers(editionId: string, limit: number): Promise<{ rows: OfferRow[]; ok: boolean }> {
  return sectionRowsResult<OfferRow>("edition offers", "get_edition_offers", { p_edition_id: editionId, p_limit: limit })
}

// Three-state. ⚠ `ok` has to reach FmvHistoryChart: the 30-day view is
// SERVER-SEEDED, so a failed read arrives as `[]` with no provenance and the
// chart renders "not enough sales to chart" — a verdict on the market, out of a
// read we could not finish, on the highest-traffic public page in the product.
async function fetchHistory(collectionId: string, routeSlug: string, days: number): Promise<{ rows: HistoryRow[]; ok: boolean }> {
  return sectionRowsResult<HistoryRow>("edition FMV history", "get_edition_fmv_history", {
    p_collection_id: collectionId,
    p_route_slug: routeSlug,
    p_days: days,
  })
}

async function fetchPacks(collectionId: string, routeSlug: string): Promise<PackRow[]> {
  return sectionRows<PackRow>("edition in-packs", "get_edition_in_packs", {
    p_collection_id: collectionId,
    p_route_slug: routeSlug,
  })
}

// Pack provenance (Top Shot + All Day) — what share of this edition's circulation
// we've observed entering the market via pack opens. Reads the public
// v_topshot_edition_pull_provenance / v_allday_edition_pull_provenance views
// keyed by edition_id. Window-bounded (TS ~Apr 2026 →, AllDay ~Jun 2026 →) and
// undercounts because not every pulled NFT resolves to its edition, so this is a
// directional "pack-distributed" signal, not a precise fraction (copy reflects that).
// Item 3b — the deterministic notable-serial breakdown (tags + last sale) from
// get_edition_special_serials. Complements special_serial_holders (which carries
// the tracked OWNER, omitted from this RPC's v1 due to partial coverage) — the
// page merges the two by serial.
interface NotableSerialRow {
  serial: number
  tag: string
  last_sale_usd: number | null
  last_sold_at: string | null
  // Current holder from wallet_moments_cache where we've indexed that serial
  // (added 2026-06-13 — fills the owner column the empty special_serial_holders
  // table never could).
  holder_address: string | null
  nft_id: string | null
}

// Three-state: this section's empty copy CONCLUDES ("No notable serials … yet."),
// so a degraded read must not be published as a fact about the edition.
async function fetchNotableSerials(editionId: string): Promise<{ rows: NotableSerialRow[]; ok: boolean }> {
  return sectionRowsResult<NotableSerialRow>("edition special serials", "get_edition_special_serials", { p_edition_id: editionId })
}

// Top Owners (v2 "Most Owned") — the biggest holders of this edition from the
// Dune-sourced current-season ownership index (get_edition_top_owners). Returns
// [] for editions not yet covered by the index, so the section renders only
// where holder data is COMPLETE. Top Shot only.
interface TopOwnerRow {
  owner_address: string
  moment_count: number
  low_serial: number | null
  total_holders: number
  total_moments: number
  /** All Day: when the monthly on-chain census counted (ISO). */
  as_of?: string | null
}

async function fetchTopOwners(editionId: string): Promise<TopOwnerRow[]> {
  return sectionRows<TopOwnerRow>("edition top owners", "get_edition_top_owners", { p_edition_id: editionId, p_limit: 10 })
}

// Candy MLB (Top Shot parity, 2026-10-26): the same section from Candy's daily
// on-chain census (wallet_moments_cache holds every minted Candy card), with the
// issuer treasury and the Magic Eden listing escrow excluded. Same row shape.
async function fetchCandyTopOwners(editionId: string): Promise<TopOwnerRow[]> {
  return sectionRows<TopOwnerRow>("candy edition top owners", "get_candy_edition_top_owners", { p_edition_id: editionId, p_limit: 10 })
}

// UFC Strike (2026-12-24): exact, from every UFC Moment on Aptos (ufc_aptos_census, kept current by the change
// feed). UFC's own account is left out and a listed Moment counts for its seller; no rows while the census is stale.
async function fetchUfcTopOwners(editionId: string): Promise<TopOwnerRow[]> {
  return sectionRows<TopOwnerRow>("ufc edition top owners", "get_ufc_edition_top_owners", { p_edition_id: editionId, p_limit: 10 })
}

// ", last on Jan 18" in Pacific Time, or nothing when the date is missing or unreadable.
function allDayCensusDay(asOf: string | null | undefined): string {
  const t = asOf ? Date.parse(asOf) : NaN
  return Number.isNaN(t) ? "" : `, last on ${new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Los_Angeles" })}`
}

// NFL All Day (2026-12-24): the five biggest holders from the monthly on-chain census of every All Day Moment
// (lib/dune/top-collector-census.ts, editionTopN). No rows, so no section, until a census has returned editions.
async function fetchAllDayTopOwners(editionId: string): Promise<TopOwnerRow[]> {
  return sectionRows<TopOwnerRow>("allday edition top owners", "get_allday_edition_top_owners", { p_edition_id: editionId, p_limit: 5 })
}

// Resolve owner wallet addresses → @username so the Special Serials owner cell
// matches the Recent Sales rows (which resolve usernames client-side). The
// special-serials section is server-rendered, so we read wallet_usernames here.
// (Item 7, 2026-06-22 audit.)
// Market bundle — high_offer + subedition (parallel) ladder + IPFS assets in ONE
// pooled connection (get_edition_market_bundle composes the three SECDEF helpers
// server-side). Cuts the edition-page hero fan-out from 3 round-trips to 1,
// easing the PostgREST connection-pool pressure that dominates edition-page
// errors. (2026-07-01 fan-out reduction — continues the get_edition_insight_links
// bundling.) high_offer.low_ask now carries the live NFL All Day floor ask.
// The seven list-shaped section fetchers above go through
// lib/entity-section-rpc.ts: connection-class errors retry before surfacing, and
// a failure that survives them logs under a greppable `[entity-section]` prefix
// instead of being indistinguishable from a genuinely empty tab. None is marked
// structural — the edition hero carries the page, and these are tab contents.
//
// The two fetchers BELOW are deliberately NOT converted to sectionRows: each has
// a bespoke non-empty default (EMPTY_MARKET_BUNDLE / EMPTY_INSIGHT_LINKS) rather
// than [], so routing them through it would change their contract. They keep
// their own error handling.
//
// They DO go through rpcWithRetry directly (2026-08-13), which is a different
// thing and was the gap: both sit in this page's blocking shell Promise.all, and
// a bare .rpc() has no wall-clock bound at all, so a stuck connection-acquire
// parked the whole render on "SCANNING THE MARKETPLACE…" until Vercel killed the
// function at 300s. rpcWithRetry returns the same { data, error } shape these
// already destructure, so the contract is unchanged — it only adds the bound
// (and the retry the rest of the page had). market_bundle is the single most
// frequent edition error in production, so leaving it unbounded would have left
// the hang in place on the exact page that reported it.

async function fetchParallels(editionId: string): Promise<ParallelEdition[]> {
  return sectionRows<ParallelEdition>("edition parallels", "get_edition_parallels", { p_edition_id: editionId })
}

// "More from <player> / <set>" — up to 6 sibling editions (same player first,
// FMV desc; same set's scarcest to fill). Added 2026-09-07 (Search Console
// pass): the edition page is the canonical target of every /moment/<edition
// uuid> 308 and linked to ZERO other editions, so the site's entity-to-entity
// internal linking ran through the player page alone. Cost measured before the
// function was written: ≤ ~2,300 buffers on the worst set, ~1,000 on the worst
// player. Not Pinnacle (its editions live in pinnacle_editions).
interface RelatedEdition {
  id: string
  external_id: string | null
  player_name: string | null
  team_name: string | null
  set_name: string | null
  tier: string | null
  series: number | null
  circulation_count: number | null
  thumbnail_url: string | null
  fmv_usd: number | null
  relation: "player" | "set"
  /** editions.badges — the column a Candy Rainbow parallel lives in (2026-09-25). */
  badges: string[] | null
}
async function fetchRelated(editionId: string): Promise<RelatedEdition[]> {
  return sectionRows<RelatedEdition>("edition related", "get_edition_related", { p_edition_id: editionId, p_limit: 6 })
}

// "Featured in Insights" membership — Top Shot only. Reads the same public
// boards the /insights surfaces render (security_invoker views, anon SELECT):
// squeeze_pct (topshot_squeeze_board), discount_pct (topshot_deals_vs_fmv,
// keyed on external_id), and the first-mint multiplier
// (topshot_first_mint_trophies). Closes the entity → insights link direction.


// IPFS CID data still arrives on the market bundle (topshot_ipfs_assets) but
// is no longer rendered — the "Media Verified on IPFS" section was removed
// 2026-07-11 (Trevor: build-time plumbing, not front-end content). The type
// stays so the bundle shape remains documented.

const INSIGHT_CHIP_STYLE: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  padding: "6px 12px",
  border: "1px solid var(--rpc-red-border, var(--rpc-border))",
  background: "var(--rpc-red-bg, rgba(224,58,47,0.08))",
  borderRadius: 4,
  fontSize: 12,
  letterSpacing: "0.04em",
  color: "var(--rpc-red-text)",
  textDecoration: "none",
}

// ── Metadata ────────────────────────────────────────────────────────────────

export async function generateMetadata(
  props: { params: Promise<{ collection: string; slug: string }> }
): Promise<Metadata> {
  const { collection, slug: rawSlug } = await props.params
  // ⚠ decodeSlugOrNull, never a bare decodeURIComponent (2026-11-07 review): a
  // malformed escape (`%E0%A4`, a trailing `%`) threw URIError here — and no error
  // boundary wraps metadata, so the response was Next's unbranded 500. The layout
  // already lets that case through; a slug that cannot be decoded names nothing.
  const slug = decodeSlugOrNull(rawSlug)
  if (slug === null) return NOT_FOUND_METADATA
  const coll = getCollectionByUrlSlug(collection)
  if (!coll) return NOT_FOUND_METADATA
  // Pinnacle edition pages are retired in favor of the render-keyed per-pin
  // surface at /pinnacle/moment/<render_id> (which also disambiguates legacy
  // set-level keys). Funnel all Pinnacle edition URLs there. (Item 2, 2026-06-26.)
  if (isPinnacleUrlSlug(collection)) permanentRedirect(`/pinnacle/moment/${encodeURIComponent(slug)}`)
  if (isTopShotFossilSlug(collection, slug)) {
    // 2026-10-03 (Search Console): a purged UUID-form key with an UNAMBIGUOUS
    // canonical twin 308s to it (lib/edition/fossil-redirect.ts); every other
    // fossil keeps the 404. A failed lookup is the 404, never a guessed 308.
    const canonical = await lookupTopShotFossilRedirect(slug)
    if (canonical) permanentRedirect(`/${collection}/edition/${encodeURIComponent(canonical)}`)
    return NOT_FOUND_METADATA
  }
  if (collection === "nba-top-shot") {
    // #175 (2026-10-10): an ALIAS key (the API's `149:<play>::8` for the chain's
    // `152:<play>`) 308s to the canonical page that holds the sales and market.
    // A failed lookup renders the alias as before, never a guessed redirect.
    const canonical = await lookupTopShotEditionAliasRedirect(slug)
    if (canonical) permanentRedirect(`/${collection}/edition/${encodeURIComponent(canonical)}`)
  }
  if (collection === "candy-mlb") {
    // #247 (2026-11-13): a Candy alias key (one card stored under several keys) -> its canonical edition.
    const canonical = await lookupCandyEditionAliasRedirect(slug)
    if (canonical) permanentRedirect(`/${collection}/edition/${encodeURIComponent(canonical)}`)
  }
  // ⚠ BOUNDED (deep-audit R19). Measured over 7 days to 2026-08-23:
  // "edition detail unavailable: rpc get_edition_detail timed out after 45000ms"
  // threw 15,388 times across 2,963 DISTINCT USERS, and a large share of the
  // stacks are `at async Module.V [as generateMetadata]` — i.e. here.
  //
  // ⚠ A THROW IN generateMetadata IS THE WORST PLACE FOR ONE: no error boundary
  // wraps metadata generation, so it takes the whole response down to Next's
  // unbranded default 500 before the page ever renders.
  //
  // A transient failure must NOT return NOT_FOUND_METADATA — that tells a
  // crawler a real, indexed edition is gone. Generic non-404 title instead,
  // mirroring the set page.
  let detail: Awaited<ReturnType<typeof fetchDetail>> = null
  try {
    detail = await fetchDetail(coll.id, slug)
  } catch {
    // COULD-NOT-READ (2026-11-07 review): never indexed as content — the body is the
    // "unavailable" card — but `follow` stays on, so a transient does not read as
    // absent (the pack page's unavailable branch, same vocabulary).
    return {
      title: { absolute: `${slug} | ${coll.displayName} | Rip Packs City` },
      robots: { index: false, follow: true },
    }
  }
  if (!detail) return NOT_FOUND_METADATA
  const payload = detail as unknown as Record<string, unknown>
  const tieBreak = await fetchTitleDisambiguator(coll.id, payload, collection)
  return editionPageMetadata(payload, collection, tieBreak)
}

// ── Page ────────────────────────────────────────────────────────────────────

export default async function EditionPage(
  props: { params: Promise<{ collection: string; slug: string }> }
) {
  const { collection, slug: rawSlug } = await props.params
  const decodedSlug = decodeSlugOrNull(rawSlug)
  if (decodedSlug === null) notFound()
  const slug = decodedSlug
  const coll = getCollectionByUrlSlug(collection)
  if (!coll) notFound()
  // Pinnacle edition pages → the render-keyed per-pin page (Item 2, 2026-06-26).
  // The moment page resolves a render_id directly and a legacy set-level key to a
  // disambiguation list, so no Pinnacle edition URL ever shows an arbitrary pin.
  if (isPinnacleUrlSlug(collection)) permanentRedirect(`/pinnacle/moment/${encodeURIComponent(slug)}`)
  if (isTopShotFossilSlug(collection, slug)) {
    const canonical = await lookupTopShotFossilRedirect(slug)
    if (canonical) permanentRedirect(`/${collection}/edition/${encodeURIComponent(canonical)}`)
    notFound()
  }
  if (collection === "nba-top-shot") {
    // #175: alias key -> canonical page (see generateMetadata above).
    const canonical = await lookupTopShotEditionAliasRedirect(slug)
    if (canonical) permanentRedirect(`/${collection}/edition/${encodeURIComponent(canonical)}`)
  }
  if (collection === "candy-mlb") {
    // #247 (2026-11-13): a Candy alias key (one card stored under several keys) -> its canonical edition.
    const canonical = await lookupCandyEditionAliasRedirect(slug)
    if (canonical) permanentRedirect(`/${collection}/edition/${encodeURIComponent(canonical)}`)
  }

  // ⚠ BOUNDED (R19). Same read, same timeout. `!detail` means the RPC answered
  // and this edition does not exist (404 true); a THROW means we could not ask,
  // and 404-ing there de-indexes a real page.
  let detail: Awaited<ReturnType<typeof fetchDetail>> = null
  let detailFailed = false
  try {
    detail = await fetchDetail(coll.id, slug)
  } catch {
    detailFailed = true
  }
  if (detailFailed) return <EditionUnavailable collection={collection} slug={slug} />
  if (!detail) notFound()

  const isPinnacle = isPinnacleUrlSlug(collection)
  // Panini WC Prizm (entity pages opened 2026-09-27). Its market is NOT in
  // `sales` / `edition_offers` / `wallet_moments_cache` (zero rows in each) — it is
  // in panini_card_serials, read by lib/panini/edition-market.ts. Every section
  // below that would otherwise read an empty shared table and call it "no sales"
  // branches on this flag instead.
  const isPanini = collection === "panini-blockchain"

  // Fast shell — only the cheap single-row / aggregate RPCs the hero + FMV strip
  // need. The heavy bottom sections (recent sales, parallels, packs, special
  // serials + owner-username resolution) stream in below via <Suspense>, so the
  // headline FMV paints after ~1 RPC instead of waiting on the full fan-out. The
  // route loading.tsx ("SCANNING THE MARKETPLACE…") now only covers this shell.
  // (2026-06-23 — decouple FMV display from the slower market fetches.)
  // ⚠ BOUNDED (R19). Measured: this block runs 5 fetches with ZERO per-member
  // .catch(), unlike the streamed block further down which catches all 7. Any
  // one of them throwing costs the reader the whole page, and the CDN keeps that
  // error view for the page's window (under ISR, until 2026-12-26, it was a bare 500).
  //
  // ⚠ PER-SECTION, NOT PER-PAGE (R19, 2026-08-23) — the fifth page, after the
  // four entity routes. The catch used to return `EditionUnavailable`, so a
  // single unexpected throw among five reads cost the reader a hero, an FMV
  // strip and a badge row the DETAIL read had already paid for. It now degrades
  // every member to the SAME typed-empty each fetcher returns on its own error,
  // which the render sites below already handle (`!= null` / `length >= 2`), and
  // marks them failed so nothing downstream mistakes the absence for a zero.
  let history: Awaited<ReturnType<typeof fetchHistory>> = { rows: [], ok: false }
  let bundleRes: Awaited<ReturnType<typeof fetchMarketBundle>> = { data: EMPTY_MARKET_BUNDLE, ok: false }
  let insightRes: Awaited<ReturnType<typeof fetchInsightLinks>> = { data: EMPTY_INSIGHT_LINKS, ok: false }
  let badgeArt: Awaited<ReturnType<typeof fetchBadgeArt>> = new Map()
  let repSales: Awaited<ReturnType<typeof fetchSales>> = []
  // Panini's lowest confirmed ask. Defaults to a FAILED read on Panini (so an
  // unexpected throw below can never read as "no ask") and a non-applicable
  // success everywhere else.
  let paniniAskRes: { ask: PaniniEditionAsk | null; ok: boolean } = { ask: null, ok: !isPanini }
  // Thin-parallel value ESTIMATE (2026-09-30) — Top Shot `::` parallels only; a
  // separate labelled number, never the FMV (lib/fmv/edition-estimate.ts). A
  // failed or absent read renders nothing.
  const isTopShotParallel = collection === "nba-top-shot" && typeof detail.external_id === "string" && detail.external_id.includes("::")
  let estimateRes: { estimate: EditionFmvEstimate | null; ok: boolean } = { estimate: null, ok: !isTopShotParallel }
  // Comparable-edition ESTIMATE (2026-11-12) — for an edition with NO price at all, on the three
  // collections where it was measured usable. Read here, RENDERED only when the page has no FMV and
  // no parallel estimate (below). A failed or absent read renders nothing.
  const wantsComparable = COMPARABLE_ESTIMATE_COLLECTIONS.has(collection)
  let comparableRes: { estimate: EditionComparableEstimate | null; ok: boolean } = { estimate: null, ok: !wantsComparable }
  // Panini (2026-10-21, #204): the edition's OWN product's set page. Defaults to a failed read, so
  // an unexpected throw leaves the set name unlinked rather than linked to another product's set.
  let paniniSetSlug: PaniniEditionSetSlug = { slug: null, ok: !isPanini }
  // A parallel's ask stamp (2026-10-21, #206 f): the bundle's high_offer.updated_at dates the OFFER on a
  // `::` edition, so the ask is dated from its own printing row. Defaults to a failed read (no age).
  const isParallelPage = isParallelExternalId(detail.external_id)
  let printingAsk: PrintingAskStamp = { at: null, ok: !isParallelPage }
  // Panini (2026-10-25): the franchise(s) panini_edition_team_keys places this card on. A failed read
  // or an unplaced card renders no team chip — never "no team".
  let paniniTeams: { ok: boolean; teams: PaniniEditionTeam[] } = { ok: !isPanini, teams: [] }
  // UFC Strike (2026-11-25): the cheapest live Rarible ask on Aptos, UFC's only venue since the Flow
  // marketplace closed. Defaults to a FAILED read on UFC, so a throw below can never read as "no ask".
  const isUfc = isUfcAptosBinder(collection)
  let ufcFloorRes: { floor: UfcAptosFloor | null; supply: UfcAptosSupply | null; ok: boolean } = { floor: null, supply: null, ok: !isUfc }
  // The slab's back (2026-11-26, the slab on every collection): the player's line from this
  // edition's game and that season, where a feed exists (lib/moment-detail/slab-stats-fetch gates
  // the collections). Defaults to a FAILED read, so a throw renders a back with no stats, never "0".
  let slabStatsRes: SlabStatsRead = { ok: false, error: "not read" }
  // A Panini / Candy card: the season line for the season the card is from (no game on a card).
  let cardSlabRes: CardSlabStatsRead = { ok: false, error: "not read" }
  try {
    ;[history, bundleRes, insightRes, badgeArt, repSales, paniniAskRes, estimateRes, paniniSetSlug, printingAsk, paniniTeams, comparableRes, ufcFloorRes, slabStatsRes, cardSlabRes] = await Promise.all([
    fetchHistory(coll.id, slug, 30),
    // high_offer + subedition (parallel) ladder + IPFS assets in ONE round-trip.
    fetchMarketBundle(detail.id, detail.external_id),
    collection === "nba-top-shot"
      ? fetchInsightLinks(detail.id, detail.external_id)
      // ⚠ `ok: true` on the skip, deliberately. Insight links are Top Shot only,
      // so NOT APPLICABLE is not a failure — marking it `ok: false` would put
      // every non-Top-Shot edition page into a permanent degraded state, the
      // cry-wolf outcome lib/insights/board-status.ts warns about.
      : Promise.resolve({ data: EMPTY_INSIGHT_LINKS, ok: true }),
    // Real badge artwork (SVGs) keyed by normalized title; absent titles fall
    // back to the existing text pill. (2026-06-15)
    fetchBadgeArt(detail.badges ?? [], coll.id),
    // One representative sale → the resilient hero-media nft id (the
    // media/<nftId>/image form that survives the legacy-CDN 404s). The full
    // sales page is fetched in the streamed bottom block.
      isPanini ? Promise.resolve([] as SaleRow[]) : fetchSales(coll.id, slug, 1, 0),
    isPanini && detail.external_id
      ? fetchPaniniEditionAsk(detail.external_id)
      : Promise.resolve({ ask: null, ok: true }),
    isTopShotParallel
      ? fetchEditionFmvEstimate(detail.id)
      : Promise.resolve({ estimate: null, ok: true }),
    isPanini && detail.external_id
      ? fetchPaniniEditionSetSlug(detail.external_id)
      : Promise.resolve({ slug: null, ok: true }),
    isParallelPage
      ? fetchPrintingAskChangedAt(coll.id, detail.external_id as string)
      : Promise.resolve<PrintingAskStamp>({ at: null, ok: true }),
    isPanini && detail.external_id
      ? fetchPaniniEditionTeams(detail.external_id)
      : Promise.resolve({ ok: true, teams: [] as PaniniEditionTeam[] }),
    wantsComparable
      ? fetchEditionComparableEstimate(detail.id)
      : Promise.resolve({ estimate: null, ok: true }),
    isUfc
      ? fetchUfcAptosEditionFloor(detail.id)
      : Promise.resolve({ floor: null, supply: null, ok: true }),
    fetchSlabStats({ id: detail.id, collection_slug: coll.dbSlug, game_date: null, date_from_db: true }),
    fetchCardSlabStats({ id: detail.id, collection_slug: coll.dbSlug, set_name: detail.set_name, external_id: detail.external_id, player_names: [detail.player_page_name, detail.player_name] }),
    ])
  } catch (e) {
    // ⚠ Must NOT return a whole-page view. The declared defaults above are
    // already the failed state; this only records why they are in it. A throw here
    // would be the whole page's error view, kept by the CDN for its window.
    console.error("[edition] section fan-out threw outside the section policy", e instanceof Error ? e.message : String(e))
  }
  // `.data` only — see lib/entity/edition-market-fetchers.ts on why `ok` is not
  // consumed here: every render site below gates on `!= null` / `length >= 2`,
  // so a failed read degrades to an em-dash or a hidden section rather than a
  // fabricated 0. `ok` exists for the first consumer that wants to render a
  // figure unconditionally.
  const bundle = bundleRes.data
  const paniniAsk = paniniAskRes.ask
  const insightLinks = insightRes.data
  const highOffer = bundle.high_offer
  // Top Shot subedition (parallel) ladder — Standard + each ::sub printing.
  const subSiblings = bundle.subedition_siblings

  // The current edition's own parallel printing (Hexwave/Jukebox/… or Standard)
  // and whether a multi-printing ladder exists. Drives the hero chip + module.
  const currentSibling = subSiblings.find((s) => s.is_self) ?? null
  const hasParallelLadder = subSiblings.length >= 2
  // #215: which ladder cards carry a CAPPED ask-only price ("capped at sales",
  // not "from asks"). Bounded; a slow or failed read leaves every card unchecked.
  const siblingCapped: Map<string, boolean | "comparables" | "offers"> = hasParallelLadder
    ? await withBoardBudget(
        readCappedByExternalId(
          coll.id,
          subSiblings.map((s) => ({ key: s.external_id, fmv: s.fmv_usd, confidence: s.confidence })),
        ),
        "edition-sibling-capped",
        3000,
        "edition/",
      ).catch((e) => {
        // Logged so the "holds the hero for ≤ 3 s" cost is MEASURABLE (2026-11-08):
        // a bare catch made a budget trip and a fast read look the same in logs.
        console.warn("[edition] sibling-capped read degraded", e instanceof Error ? e.message : String(e))
        return new Map<string, boolean>()
      })
    : new Map<string, boolean>()

  // Feature 1 — "% Listed" = open listings ÷ supply. Supply is per-printing
  // honest: on a ::subID parallel page use that printing's own circulation.
  // active_listings is null when the collection has no fresh listing source
  // feeding `get_edition_market_bundle` → render em-dash, not a fake 0%.
  //
  // ⚠ This comment read "Top Shot's ts_listings feed is dead" until 2026-09-20.
  // It is not: the table was rewired to the Atlas firehose on 2026-09-07 and
  // carries ~60k open listings over ~2,377 editions, rebuilt every ~2 min.
  // Top Shot % Listed is LIVE and has been since that day — verified on
  // production 2026-09-20: edition 51:1997 renders "0.1% · 73 of 60,000
  // listed", matching get_edition_market_bundle exactly.
  //
  // ⭐ WHY IT SELF-HEALED, which is the transferable part: the bundle's Top Shot
  // arm gates on `max(ingested_at) > now() - interval '6 hours'` — a DERIVED
  // freshness test, not a hardcoded retirement date. When the feed came back the
  // metric simply started working, with nobody touching it. The analytics tab's
  // Order Book Depth card made the opposite choice and published a false
  // "retired on 2026-05-26" claim for 13 days; it now gates the same way.
  // Prefer this shape over a constant, every time.
  //
  // ⛔ 2026-09-26 (#149): the Top Shot arm now also returns NULL when the edition holds an
  // open listing the firehose has not re-observed in 24 h — ts_listings is a 24 h
  // re-observation window, not a census, and 10,871 editions read "0 of N listed" over
  // open listings (Tre Jones 124:5108: 69). Null here means "unknown", never "none".
  //
  // ⭐ 2026-12-18 (20261218214353): the Top Shot arm now answers Top Shot's OWN count first —
  // `numListed` from the editions page the catalogue walk already reads, kept in
  // topshot_atlas_edition_listed and used while it was read within 6 h. The 09-26 rule above is
  // what it falls back to. Before this, 13,408 of 15,679 canonical editions read an em-dash here.
  const listedSupply = currentSibling?.circulation_count ?? detail.circulation_count
  // Panini: serials listed AND re-read in the last 7 days — a LOWER bound on what
  // is listed (a listing the walk has not re-read this week is not counted).
  const activeListings = isPanini ? (paniniAsk?.listedCount ?? null) : bundle.active_listings
  // UFC Strike (2026-12-06): the Flow book is closed, so the bundle's count is null and this tile read a
  // permanent em-dash. UFC's book is Rarible on Aptos and its supply is what has MIGRATED there, not the mint.
  const ufcSupply = isUfc ? ufcFloorRes.supply : null
  const pctListed = isUfc
    ? ufcAptosPctListed(ufcSupply)
    : activeListings != null && listedSupply != null && listedSupply > 0
      ? (activeListings / listedSupply) * 100
      : null

  const hasInsightLinks =
    insightLinks.squeeze_pct != null ||
    insightLinks.deal_pct != null ||
    insightLinks.first_mint_x != null

  const fmv = detail.fmv
  const fmvAvailable = fmv && fmv.fmv_usd !== null
  // Did we actually LEARN the 30d sale count? `fmv == null` means
  // get_edition_detail returned no FMV row for this edition — a genuine absence
  // (the detail read itself plainly succeeded, or this page would not be
  // rendering), not a failure. But it does mean we learned nothing about sales,
  // so the copy below must not characterise the market in that case.
  const salesCountKnown = fmv != null && fmv.sales_count_30d != null
  // Market-closure honesty (2026-08-04). A closed market (UFC) carries the last
  // value forward with a fresh computed_at, so a "Current FMV $X / worth ~$X"
  // claim reads as live on a market frozen 400+ days ago. Suppress the hero
  // dollar + the crawlable "is worth $X" prose; the MarketplaceStatusBanner above
  // explains the closure and the "30d Sales · Nd since last" stat stays honest
  // (its count is zeroed at the data layer). Same fix as the /moment page + OG.
  const marketClosed = isMarketClosed(collection)

  // Outbound EDITION-grain marketplace link. The native marketplaces are
  // deep-linkable at MOMENT grain only (see the comment on marketplaceMomentUrl
  // in lib/collections.ts), which is why this page has carried no outbound CTA
  // at all; dapper.market publishes a real per-EDITION page keyed by the same
  // external_id we already hold, so this one link is honestly buildable.
  // Returns null for every collection without a verified edition-URL shape, so
  // the CTA self-hides rather than guessing. Suppressed on a closed market —
  // UFC is not in the seg map today, but a future entry must not resurrect a
  // "go buy this" CTA for a venue that stopped trading.
  const dapperEditionUrl = marketClosed
    ? null
    : dapperMarketEditionUrl(collection, detail.external_id)
  // Panini: a set name spans products, so the name slug is the 2026 catalog's page — the edition's
  // own product's set comes from panini_edition_set_slug, and a failed read leaves it unlinked.
  const setSlugForLink = isPanini ? (paniniSetSlug.ok ? paniniSetSlug.slug : null) : detail.set_slug
  const setHref = setSlugForLink ? `/${collection}/set/${encodeURIComponent(setSlugForLink)}` : null
  // A team Moment stores the team in player_name; momentSubjectHref sends it to /team, which
  // exists, instead of /player, which 404s for all 370 of them.
  // Panini: dual-player cards and the Team Badges / World Cup Posters sets have no
  // player page (the bridge links no `players` row for them) — no link, not a 404.
  const playerHref =
    isPanini && !paniniSubjectIsPlayer(detail.player_name, detail.set_name)
      ? null
      : momentSubjectHref(collection, detail.player_page_name || detail.player_name, detail.team_name)
  // ⚠ THE DENYLIST IS ENFORCED AT THE DESTINATION, SO IT MUST BE ENFORCED HERE.
  // /[collection]/team/[slug] (and its layout) notFound() the 12 exhibition
  // rosters, and the sitemap and PopularOnCollection both filter them -- but the
  // href builders did not. This one takes its team name from MOMENT METADATA,
  // an OPEN vocabulary that contains all-star rosters, so it rendered a link to
  // a guaranteed 404 on 100 Top Shot edition pages plus their player and moment
  // pages. Measured 2026-09-11. This is CLAUDE.md's "enumerate EVERY caller
  // before you gate a route" applied to inbound LINKS rather than to fetchers.
  const teamSlugCandidate = detail.team_name ? slugifyName(detail.team_name) : null
  const teamHref =
    teamSlugCandidate && !isExhibitionTeamSlug(teamSlugCandidate)
      ? `/${collection}/team/${encodeURIComponent(teamSlugCandidate)}`
      : null

  // 24h delta from history (latest day vs day prior); none on a day RPC corrected the price.
  const dayDelta = await marketDayDelta(history.rows, { collectionSlug: coll.dbSlug, externalId: detail.external_id })

  const isAllDay = collection === "nfl-all-day"
  // Candy MLB joined 2026-09-25: its clips are arweave mp4 (media-src allows
  // arweave.net + *.arweave.net), and MomentHeroMedia falls back to the image on
  // a video error, so a clip that fails to load still shows the card.
  // Panini joined 2026-09-27: its clips are mp4 on assets.paniniamerica.net
  // (15/15 sampled 200 video/mp4; the host is in media-src).
  // 2026-10-18: resolved through the tile registry (isTileVideoEnabled), not a
  // hand list. The list had dropped Golazos and UFC, whose grid tiles play the
  // same clips (575/575 and 617/617 editions carry a media-src-allowed
  // video_url), so their edition hero was a still image. Panini's tiles stay
  // poster-only, but its hero plays.
  const hasVideo = (isTileVideoEnabled(collection) || isPanini) && !!detail.video_url

  // Resilient hero media (Item E, 2026-06-13 audit — parity with the /moment
  // hero). detail.thumbnail_url / video_url are the constructed
  // assets.nbatopshot.com/editions/<set>/<play>/… URLs that 404 on the CDN for
  // many legacy (Series 1-4) Top Shot editions, leaving a blank box. The
  // per-moment media/<nftId>/image form works for any serial of the edition, so
  // we use a representative NFT id (a tracked special-serial holder, else a
  // recent sale) as the primary candidate, then fall back to the stored
  // thumbnail. MomentHeroMedia advances candidates on load error and hides a
  // 404ing video to reveal the image underneath.
  const isTopShotColl = collection === "nba-top-shot"
  const repNftId =
    repSales.find(s => s.nft_id && /^\d+$/.test(s.nft_id))?.nft_id ?? null
  const tsHeroImg =
    isTopShotColl && repNftId
      ? `https://assets.nbatopshot.com/media/${repNftId}/image?width=1080`
      : null
  // Route slow public ipfs.io gateway URLs (UFC, legacy) through our edge-cached
  // same-origin proxy so heavy assets paint reliably instead of timing out.
  const heroImageCandidates = [tsHeroImg, detail.thumbnail_url]
    .map((u) => proxyIpfsImageUrl(u, 960))
    .filter((u): u is string => !!u)

  // Team moments carry no player_name — the subject is the team. Fall back to
  // team_name before the raw edition name so the hero/breadcrumb never read
  // blank or generic. Item 3 (2026-06-11). (play_type isn't in get_edition_detail,
  // so the edition title is the team; the moment page adds "<team> <play>".)
  const editionTitle =
    (detail.player_name && detail.player_name.trim())
      ? detail.player_name
      : (detail.team_name && detail.team_name.trim())
        ? detail.team_name
        : (detail.name ?? "Edition")
  // The parallel printing this page IS, when the collection expresses it as a
  // badge (Candy Rainbow). Top Shot's ::subedition chip above is the other form.
  const parallelLabel = parallelLabelFromBadges(detail.badges)
  // Upstream prose (review E4, 2026-10-12). THREE states collapse to two
  // renders: content → the paragraph under the hero; NULL or a blank string →
  // nothing at all. The gate is the HELPER'S result, never the raw column — an
  // empty string is not a paragraph, and there is no stand-in copy, because a
  // sentence about the edition manufactured from a gap in our ingest is a claim.
  const editionDescription = editionDescriptionText(detail.description)

  // Ask cell (H2/H3): prefer the marketplace low_ask; fall back to the
  // V1-Dapper cross-market ask (populated for ~2.7K All Day editions where
  // badge_editions.low_ask is null). Label is collection-aware.
  // Panini's ask is its own: the lowest listed serial re-read in the last 7 days
  // (panini_market_board) — none of the shared ask sources carries Panini.
  const askValue = isPanini
    ? (paniniAsk?.lowAskUsd ?? null)
    : (highOffer?.low_ask ?? fmv?.cross_market_ask ?? null)
  const askLabel = ASK_LABEL[collection] ?? "Floor ask"
  // The edition's TRUE days since its last sale. `days_since_sale` is stamped when the
  // snapshot is computed, so read raw it understates the age by however long ago that
  // was; advance it to now with the same helper the stale re-stamp uses (2026-10-25).
  const daysSinceLastSale = fmv
    ? staleTouchDaysSinceSale({ computed_at: fmv.computed_at, days_since_sale: fmv.days_since_sale }, new Date())
    : null
  // #209 (decided 2026-10-25): a price with no sale in 30 days and no live ask states
  // how old its last sale is — the fact, never the internal tier word.
  // The AGE is the evidence (> 30 d means no sale in the 30-day window), not the count:
  // Panini tracks no 30-day count at all, so a null there must never read as "no recent sale".
  // The FMV sentence's "recent-sale low" is the tiles' Recent Low (#211, 2026-10-25): a floor above 3x FMV is an
  // old ask carried forward, not a low the market clears at, so it is dropped here too (Pinnacle exempt, as on the tiles).
  // UFC Strike: the cheapest live single ask on Aptos, for the answer sentence only (null when none is listed or the read failed).
  const ufcSentenceAsk = isUfc && ufcFloorRes.floor && ufcFloorRes.floor.floorUsd > 0 ? ufcFloorRes.floor.floorUsd : null
  const sentenceRecentLow = collection === "disney-pinnacle" ? (fmv?.floor_price_usd ?? null) : recentLowUsd(fmv?.floor_price_usd, fmv?.fmv_usd)
  // 2026-10-28: an ask-derived FMV's floor is the ask it came from — the FMV sentence names it an ask, not a sale.
  const floorIsTheAsk = isAskDerivedFmv(fmv?.confidence)
  const showLastSaleAge = !isPanini && !askValue && !fmv?.sales_count_30d && daysSinceLastSale != null && daysSinceLastSale > 30
  // ⚠ WHEN DID WE LAST CONFIRM THAT ASK? The cell below rendered a bare number
  // with no age while its NEIGHBOUR — the best-offer cell, twenty lines down —
  // already stamped `relTime(highOffer.updated_at)`. Same row, same object, same
  // timestamp: the offer side was qualified and the ask side was not. On
  // 2026-08-29 that unqualified number was a MEDIAN of 30.0 h old across 12,259
  // Top Shot editions, because `offers-sweep` (the ask column's only writer) had
  // been failing against a dead upstream for a day and a quarter.
  // ⚠ THE PROVENANCE CHECK IS LOAD-BEARING, NOT DEFENSIVE. `askValue` falls back
  // to `fmv.cross_market_ask`, which `highOffer.updated_at` says NOTHING about —
  // stamping that fallback with this timestamp would attach a real-looking age to
  // a different number, which is worse than no age at all. So the age is derived
  // ONLY from the branch the timestamp actually describes, and every other branch
  // renders no marker. Server component: the default clock is fine here (this is
  // never hydrated), same arrangement `relTime` itself uses.
  const askAt = isPanini
    ? (paniniAsk?.askConfirmedAt ?? null)
    : isParallelPage
      // The printing row's own stamp, and only when the ask shown IS that row's (low_ask present).
      ? (highOffer?.low_ask != null && printingAsk.ok ? printingAsk.at : null)
      : askVerifiedAt(highOffer)
  const askAge = askAgeHours(askAt)
  // A parallel's ask stamp is the printing row's CHECK time (lib/market/printing-ask-stamp.ts), not a change time.
  const askKind = isParallelPage ? PRINTING_ASK_STAMP_KIND : askStampKind(collection)
  // Best-offer cell (H1): only render when there's a real positive offer.
  // edition_offers is Top-Shot-only today, so an em-dash here would be a
  // permanent placeholder on every other collection.
  const hasBestOffer = typeof highOffer?.highest_offer === "number" && highOffer.highest_offer > 0

  return (
    <div>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdScript(editionJsonLd({ ...(detail as unknown as Record<string, unknown>), set_slug: setSlugForLink }, collection, isPanini ? askValue : (highOffer?.low_ask ?? null), askAt)) }}
      />
      <Breadcrumbs
        items={[
          { name: "Home", href: "/" },
          { name: collectionDisplayName(collection), href: `/${collection}/overview` },
          ...(setHref && detail.set_name ? [{ name: detail.set_name, href: setHref }] : []),
          { name: editionTitle },
        ]}
      />
      <div style={{ marginBottom: 14 }}>
        <MarketplaceStatusBanner collectionSlug={collection} />
      </div>

      {/* ── Hero ─────────────────────────────────────────────────────────── */}
      <section className="rpc-card" style={{ padding: 18 }}>
        <div className="rpc-entity-hero">
          {/* 2026-11-26 (Trevor: "enable this for all collections"): the edition hero is the same
              InteractiveSlab /moment uses — drag / flip / tilt, ?slab=0 opts out,
              NEXT_PUBLIC_MOMENT_SLAB_3D=0 is the kill switch. An edition has no serial, so the
              back carries the edition's label (set, printing, mint, FMV) and, where a stats feed
              exists, the player's line from that game and season. */}
          <div className="rpc-edition-slab">
          <InteractiveSlab
            frameColor={tierColorVar(detail.tier)}
            title={editionTitle}
            eyebrow={collectionDisplayName(collection)}
            subtitle={[detail.tier, detail.series_label].filter((x): x is string => !!x && x.trim() !== "").join(" · ") || null}
            serialLine={null}
            finish={finishFromBadges([])}
            stats={(slabStatsRes.ok ? slabStatsFromContext(slabStatsRes.ctx) : null) ?? (cardSlabRes.ok ? cardSlabRes.stats : null)}
            badges={detail.badges ?? []}
            rows={[
              detail.set_name ? { label: "Set", value: detail.set_name } : null,
              currentSibling?.subedition_name
                ? { label: "Printing", value: currentSibling.subedition_name }
                : parallelLabel ? { label: "Printing", value: parallelLabel } : null,
              detail.team_name && detail.team_name !== editionTitle ? { label: "Team", value: detail.team_name } : null,
              detail.circulation_count != null ? { label: "Minted", value: fmtCount(detail.circulation_count) } : null,
              // FMV only where the page itself shows one (never on a closed market); confidence never.
              !marketClosed && fmv?.fmv_usd != null ? { label: "FMV", value: fmtUsd(fmv.fmv_usd) } : null,
            ].filter((x): x is { label: string; value: string } => x != null && x.value !== "")}
          >
            <MomentHeroMedia
              imageCandidates={heroImageCandidates}
              // 2026-10-22: through the same-origin proxy, as the grid tiles already do.
              // UFC's (and legacy Series-1 Top Shot's) clips are bare ipfs.io URLs, and
              // ipfs.io now answers with Cross-Origin-Resource-Policy, so the browser
              // blocked the hero <video> (net::ERR_BLOCKED_BY_RESPONSE.NotSameOrigin on
              // 6 of 6 UFC editions swept at 390 px) and the hero fell back to the still
              // image the 10-18 registry change had meant to replace.
              videoUrl={hasVideo ? proxyIpfsUrl(detail.video_url) : null}
              alt={editionTitle}
              sizes={ENTITY_HERO_SIZES}
              placeholder={
                // Branded placeholder for artless editions (~54% TS thumbnail
                // coverage) so the empty media box reads as intentional, not broken.
                <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 6, background: "linear-gradient(135deg, rgba(224,58,47,0.08), transparent), var(--rpc-surface)" }}>
                  <div style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 28, letterSpacing: "0.08em", color: "var(--rpc-red-text)", opacity: 0.55 }}>RPC</div>
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)", textTransform: "uppercase", letterSpacing: "0.1em" }}>No preview</div>
                </div>
              }
            />
          </InteractiveSlab>
          </div>

          {/* 2026-12-25 (phone design pass): edition pages are where search lands (138 of the landings in
              the 30 days to 12-25; 119 of those visitors left after one page), and at phone width the first
              two screens were the site header and the clip: the name sat at the bottom of the second and the
              price on the fourth. The name, the set and the FMV are now one head block. At 640 px and under
              the info column dissolves (display: contents) and the head is ordered before the slab, so the
              page answers "what is this and what is it worth" before anything else. Layout rules:
              .rpc-edition-* in app/rpc-tokens.css. */}
          <div className="rpc-edition-info">
            <div className="rpc-edition-head">
            <h1 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 36, letterSpacing: "0.04em", color: "var(--rpc-text-primary)", lineHeight: 1.05, textTransform: "uppercase" }}>
              {playerHref ? (
                <Link href={playerHref} style={{ color: "inherit", textDecoration: "none" }}>{editionTitle}</Link>
              ) : editionTitle}
            </h1>

            {(detail.set_name || setHref) && (
              <div style={{ fontFamily: "var(--font-display)", fontSize: 18, fontWeight: 600, letterSpacing: "0.04em", color: "var(--rpc-text-secondary)" }}>
                {setHref ? (
                  <Link href={setHref} style={{ color: "inherit", textDecoration: "none" }}>{detail.set_name}</Link>
                ) : detail.set_name}
              </div>
            )}

            {/* The same gate as the FMV sentence and the "Current FMV" tile below: a real FMV, on an open
                market. The figure only; what it rests on is in the tile. */}
            {fmvAvailable && !marketClosed && (
              <div className="rpc-edition-price" data-testid="edition-hero-fmv">
                <span style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 30, lineHeight: 1, color: "var(--rpc-text-primary)" }}>{fmtUsd(fmv?.fmv_usd ?? null)}</span>
                <span className="rpc-mono" style={{ fontSize: 11, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>FMV</span>
              </div>
            )}
            </div>

            {/* 2026-11-02: the Trade Block — listings offering a copy of this edition or wanting
                it. Decorative, client-side; renders only on a successful read with ≥ 1 listing. */}
            <OnTheBlockLink collection={collection} name={detail.player_name ?? detail.name ?? ""} edition={detail.external_id ?? detail.id} />

            {/* 2026-11-08: Panini edition pages are the largest signed-out landing
                surface (32 visitors in two weeks, 0 sign-ups). Signed-out only.
                2026-11-16: on every collection's edition page (search lands on all of
                them), worded for each; Panini keeps its "panini_edition" surface. */}
            {(() => {
              const copy = anonValueCtaCopy(collection)
              return copy ? <AnonCollectionValueCta {...copy} /> : null
            })()}

            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              <TierBadge tier={detail.tier} />
              {/* 2026-11-13: Candy's OWN rarity name (Titan, Core, Unique …) beside the shared tier — its own
                  Suspense so the hero never waits; a failed read renders nothing (lib/candy/edition-rarity-label.ts). */}
              {collection === "candy-mlb" && detail.id && (
                <Suspense fallback={null}>
                  <CandyNativeRarityChip editionId={detail.id} tier={detail.tier ?? null} />
                </Suspense>
              )}
              {/* Parallel printing chip (Stage B) — names the subedition this
                  page is, e.g. "Hexwave · /24". Standard shows no chip. */}
              {currentSibling?.subedition_name && (
                <span className="rpc-mono" style={{ padding: "2px 8px", borderRadius: 4, fontSize: 10, letterSpacing: "0.08em", textTransform: "uppercase", fontWeight: 700, color: "var(--rpc-red-text)", background: "var(--rpc-red-bg, rgba(224,58,47,0.08))", border: "1px solid var(--rpc-red-border, var(--rpc-border))" }}>
                  {currentSibling.subedition_name}{currentSibling.circulation_count != null ? ` · /${currentSibling.circulation_count}` : ""}
                </span>
              )}
              {detail.series_label && (
                <span className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-secondary)" }}>{detail.series_label}</span>
              )}
              {detail.edition_kind && (
                <span className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-secondary)" }}>{detail.edition_kind}</span>
              )}
              {detail.circulation_count !== null && (
                <span className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-secondary)" }}>
                  Mint {fmtCount(detail.circulation_count)}
                </span>
              )}
              {/* ⚠ GATING THE LINK MUST NOT GATE THE LABEL. Until 2026-09-13 this
                  read `detail.team_name && teamHref &&`, so denylisting the 12
                  exhibition team hubs did not just drop the link -- it dropped the
                  TEAM NAME from 100 Top Shot edition pages. The sibling surfaces
                  (player, moment) already fall back to plain text; this one did not. */}
              {detail.team_name && (
                teamHref ? (
                  <Link href={teamHref} className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-primary)", textDecoration: "none" }}>{detail.team_name}</Link>
                ) : (
                  <span className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-primary)" }}>{detail.team_name}</span>
                )
              )}
              {/* Panini (2026-10-25): no team_name on Panini editions — the team map's franchise(s),
                  each linked to its cross-collection hub. */}
              {isPanini && paniniTeams.teams.map((t) => (
                <Link
                  key={`${t.league}:${t.slug}`}
                  href={franchiseHubPath(t.league, t.slug)}
                  prefetch={false}
                  data-testid="panini-edition-team"
                  title="Placed on this team by Panini's marketplace team filter, the team printed on the card, or the same player's other cards in this product (for NFL and MLB, in other products of the same season), or the team the player's NFL All Day / Top Shot WNBA moments show that season"
                  className="rpc-mono"
                  style={{ fontSize: 11, color: "var(--rpc-text-primary)", textDecoration: "none" }}
                >
                  {t.name}
                </Link>
              ))}
              {isPinnacle && detail.is_chaser && (
                <span style={{ display: "inline-block", padding: "2px 8px", borderRadius: 4, fontSize: 10, letterSpacing: "0.10em", textTransform: "uppercase", color: accentText("#A855F7"), background: "rgba(168,85,247,0.10)", border: "1px solid rgba(168,85,247,0.30)" }}>Chaser</span>
              )}
            </div>

            {detail.badges && detail.badges.length > 0 && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                {detail.badges.map(b => {
                  const art = badgeArt.get(normalizeBadgeKey(b))
                  const chip = art ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={b} src={art} alt={b} title={b} width={24} height={24} loading="lazy" style={{ width: 24, height: 24, display: "inline-block", verticalAlign: "middle" }} />
                  ) : (
                    <span key={b} className="rpc-mono" style={{ padding: "2px 6px", border: "1px solid var(--rpc-border)", borderRadius: 3, fontSize: 10, color: "var(--rpc-text-secondary)" }}>{b}</span>
                  )
                  // A signed edition's chip opens the board of every signed edition
                  // (Top Shot + All Day only — the two collections Atlas signs).
                  if (b === AUTOGRAPH_BADGE_TITLE && (collection === "nba-top-shot" || collection === "nfl-all-day")) {
                    return (
                      <Link key={b} href="/insights/autographs" title="Every signed edition: asks, sales, premium over the unsigned printing" style={{ display: "inline-flex", textDecoration: "none" }}>
                        {chip}
                      </Link>
                    )
                  }
                  return chip
                })}
              </div>
            )}

            {isPinnacle && detail.live_ask && detail.live_ask.price !== null && (
              <div className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-secondary)" }}>
                Live ask: <span style={{ color: "var(--rpc-text-primary)" }}>{fmtUsd(detail.live_ask.price)}</span>
                {detail.live_ask.source ? <> · {detail.live_ask.source}</> : null}
                {detail.live_ask.updated_at ? <> · {relTime(detail.live_ask.updated_at)}</> : null}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ── Parallel tier switcher (top of hero) ─────────────────────────── */}
      {/* Prominent quick-jump between parallel printings of the same play; the
          fuller "Parallel Printings" card grid stays lower on the page. */}
      {hasParallelLadder && (
        <ParallelTierSwitcher collection={collection} siblings={subSiblings} />
      )}

      {/* ── FMV strip ────────────────────────────────────────────────────── */}
      {/* Plain-language valuation answer — crawlable "what is X worth" text,
          featured-snippet eligible; gated to a real FMV. (2026-06-29 SEO) */}
      {fmvAvailable && !marketClosed && (
        <p className="rpc-mono" style={{ margin: "12px 2px 2px", fontSize: 13, lineHeight: 1.65, color: "var(--rpc-text-secondary)" }}>
          <strong style={{ color: "var(--rpc-text-primary)", fontWeight: 700 }}>{editionTitle}{detail.set_name && detail.set_name.trim().toLowerCase() !== editionTitle.trim().toLowerCase() ? ` — ${detail.set_name}` : ""}{parallelLabel ? ` · ${parallelLabel}` : ""}</strong>{" "}
          is worth ~{fmtUsd(fmv?.fmv_usd ?? null)} (FMV) on {collectionDisplayName(collection)}
          {/* 2026-10-28: an ask-derived FMV's floor_price_usd IS the ask it came from (the engine writes the ask there), so it
              is named an ask, never a sale: Toni Kukoc's Illustrated /4 read "a recent-sale low of $750" with no sale ever.
              Otherwise the floor means "lowest recent sale or ask" (#143) — "low", as the tiles label it, not "sale low". */}
          {/* 2026-12-06: UFC's live ask is the Aptos (Rarible) floor, read apart from `askValue` (which stays a Flow
              listing read and feeds the JSON-LD provenance check). The sentence fell through to the recent low and
              read "worth ~$3.24 … with a low of $5.99" beside a "Lowest ask · Aptos $3.24" tile. */}
          {askValue ? <>, with the lowest ask at {fmtUsd(askValue)}</> : ufcSentenceAsk != null ? <>, with the lowest ask at {fmtUsd(ufcSentenceAsk)} on Aptos</> : sentenceRecentLow != null ? (floorIsTheAsk ? <>, from an ask of {fmtUsd(sentenceRecentLow)}</> : <>, with a {showLastSaleAge ? "" : "recent "}low of {fmtUsd(sentenceRecentLow)}</>) : null}
          {fmv?.sales_count_30d ? <> and {fmtCount(fmv?.sales_count_30d ?? null)} {fmv?.sales_count_30d === 1 ? "sale" : "sales"} in the last 30 days</> : null}
          {showLastSaleAge ? <>; its last sale was {daysSinceLastSale} {daysSinceLastSale === 1 ? "day" : "days"} ago</> : null}
          .{" "}
          <Link href="/legal/fmv-methodology" style={{ color: "var(--rpc-text-muted)", textDecoration: "none" }}>How FMV is calculated →</Link>
        </p>
      )}

      {/* 2026-12-11: fight week — this fighter is on the next UFC card (or fought in the last 30 h). Decorative. */}
      {isUfc && (detail.player_page_name || detail.player_name) && (
        <UfcFightWeekNote fighterName={(detail.player_page_name || detail.player_name) as string} fighterHref={playerHref} />
      )}
      {/* The grid is .rpc-edition-stats in app/rpc-tokens.css: two across at phone width, where
          auto-fit at 180px gave one tile per row (576px of six tiles; two across is 330). */}
      <section className="rpc-edition-stats">
        <StatCell
          label="Current FMV"
          value={marketClosed ? EM_DASH : fmtUsd(fmv?.fmv_usd ?? null)}
          sub={marketClosed ? undefined : (
            <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
              {/* ConfidencePill removed 2026-07-11 — confidence tiers are
                  build-time signal, not front-end content. FmvBasis keeps the
                  factual basis (sales count / ask-only / no data). */}
              <FmvBasis
                confidence={fmv?.confidence ?? null}
                salesCount30d={fmv?.sales_count_30d ?? null}
                ask={askValue}
                daysSinceSale={showLastSaleAge ? daysSinceLastSale : null}
                capped={fmv?.basis_offer === true ? "offers" : fmv?.basis_comparables === true ? "comparables" : (fmv?.basis_capped ?? null)}
              />
              {/* 2026-10-14: "what does the confidence word mean", "does FMV
                  take special serials into account", "how do you handle stale
                  moments" were the most-asked FMV questions (support_conversations
                  10134, 10141, 10422). The "?" asks the concierge about THIS
                  edition's number, with the page's own figures as context.
                  2026-10-18 (Trevor): FMV confidence is internal — the tier is
                  no longer handed to the concierge, so its answer cannot
                  publish it; the question asks for the basis, not "trust". */}
              {fmvAvailable && (
                <ExplainButton
                  question="What does this FMV mean, and what is it based on?"
                  context={`${editionTitle}${detail.set_name ? ` — ${detail.set_name}` : ""}${parallelLabel ? ` · ${parallelLabel}` : ""} (${collection}, edition ${slug}): FMV ${fmtUsd(fmv?.fmv_usd ?? null)}${!isPanini && fmv?.sales_count_30d != null ? `, ${fmv.sales_count_30d} sales in 30 days` : ""}${askValue ? `, lowest ask ${fmtUsd(askValue)}` : ""}.`}
                />
              )}
              {/* PIN-FMV-REKEY Wave 2: this is the most-liquid render; show the
                  per-render spread when the set-level key fans out. */}
              {isPinnacle &&
                (fmv?.render_count ?? 0) > 1 &&
                fmv?.fmv_min != null &&
                fmv?.fmv_max != null &&
                fmv.fmv_min !== fmv.fmv_max && (
                  <span className="rpc-mono" style={{ fontSize: 10, color: "var(--rpc-text-muted)", letterSpacing: "0.04em" }}>
                    range {fmtUsd(fmv.fmv_min)}–{fmtUsd(fmv.fmv_max)} · {fmv.render_count} renders
                  </span>
                )}
            </span>
          )}
        />
        <StatCell
          label="24h Change"
          value={dayDelta === null ? EM_DASH : (
            // A flat day is neutral, not green (2026-10-24: "0.0%" rendered as a gain).
            <span style={{ color: Math.abs(dayDelta) < 0.05 ? "var(--rpc-text-secondary)" : dayDelta > 0 ? "var(--rpc-success-text)" : "var(--rpc-danger-text)" }}>
              {fmtPercent(dayDelta)}
            </span>
          )}
        />
        {/* "Floor" (recent-sale low) removed 2026-07-07 — redundant with the
            Recent Sales table; the FMV-strip prose still cites the recent-sale
            low when no live ask exists. */}
        {/* UFC (2026-11-26): the "UFC ask" tile read a FLOW ask, which cannot exist since the Flow marketplace
            closed (2026-05-13) — it rendered a permanent "—" beside the real "Lowest ask · Aptos" tile below. */}
        {!isUfc && <StatCell
          label={askLabel}
          value={fmtUsd(askValue)}
          // On a parallel printing the ask is the printing's OWN row (#206), never
          // the edition floor — say why it is empty rather than leave a bare
          // em-dash, and never call a failed read "not indexed" (2026-11-07).
          sub={
            currentSibling?.subedition_name && askValue == null
              ? parallelFloorSubline(bundleRes.ok)
              : askAge === null
                // Age UNKNOWN (no timestamp, or the cross-market fallback). No
                // marker — an unknown age must never render as a fresh one.
                ? undefined
                // 2026-10-20: a LISTED stamp dates when the seller POSTED the ask, not when we
                // last checked it. Rendering it as "⚠ ask unconfirmed 90d" claimed a 90-day
                // verification gap on asks the reconcilers re-check — e.g. All Day edition
                // 956's $8 floor, chain-verified that morning. Say what it is. (All Day itself
                // left this branch the same evening: get_edition_high_offer now returns the
                // floor's floor_ask_verified_at, so its kind is "checked" and the age below
                // is a real verification age.)
                : askKind === "listed"
                  ? (
                    <span title={askAgeTitle(askAge, "listed")}>
                      listed {fmtAskAge(askAge)} ago
                    </span>
                  )
                : askAge >= ASK_STALE_HOURS
                  ? (
                    // REPORTS, never concludes: it does not say the listing is gone,
                    // only that we have not re-checked it.
                    <span style={{ color: "var(--rpc-warning-text)", fontWeight: 600 }} title={askAgeTitle(askAge, askKind)}>
                      ⚠ ask unconfirmed {fmtAskAge(askAge)}
                    </span>
                  )
                  : relTime(askAt)
          }
        />}
        {/* UFC Strike on Aptos (2026-11-25): Rarible is UFC's only venue and almost nothing sells there
            (one UFC sale 09-13..11-25), so the cheapest live ask is the only current price evidence. Shown
            even while UFC's FMV reads as closed: it is a fact about a live listing, not an FMV. Rendered only
            when a listing exists — an absent floor may mean the listings lane has not reached this edition,
            so "none listed" would be a claim we cannot back. */}
        {isUfc && ufcFloorRes.floor && (
          <StatCell
            label="Lowest ask · Aptos"
            value={fmtUsd(ufcFloorRes.floor.floorUsd)}
            sub={
              <span>
                {ufcFloorRes.floor.raribleUrl ? (
                  <a href={ufcFloorRes.floor.raribleUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--rpc-text-secondary)" }}>
                    {ufcFloorRes.floor.singleListings} listed on Rarible
                  </a>
                ) : (
                  <>{ufcFloorRes.floor.singleListings} listed on Rarible</>
                )}
                {ufcFloorRes.floor.floorApt != null ? <span title="Ask in APT, converted at the latest daily APT/USD close"> · {ufcFloorRes.floor.floorApt} APT</span> : null}
                {ufcFloorRes.floor.checkedAt ? <> · checked {relTime(ufcFloorRes.floor.checkedAt)}</> : null}
              </span>
            }
          />
        )}
        {/* UFC Strike (2026-12-06): how much of this edition exists on Aptos. Migration is opt-in, and most of the
            mint never moved, so the tradable float is far below "Mint N". Rendered only once the supply is read. */}
        {isUfc && ufcSupply && (
          <StatCell
            label="On Aptos"
            value={fmtCount(ufcSupply.onAptos)}
            sub={
              <span title="Moments of this edition that have been migrated to Aptos, where UFC Strike trades. The rest are still on Flow, which has had no marketplace since May 2026.">
                {ufcSupply.minted != null && ufcSupply.minted >= ufcSupply.onAptos
                  ? <>of {fmtCount(ufcSupply.minted)} minted ({((ufcSupply.onAptos / ufcSupply.minted) * 100).toFixed(0)}%)</>
                  : <>migrated from Flow</>}
                {ufcSupply.holders != null ? <> · {fmtCount(ufcSupply.holders)} {ufcSupply.holders === 1 ? "holder" : "holders"}</> : null}
                {ufcSupply.issuerHeld != null && ufcSupply.issuerHeld > 0 ? <> · {fmtCount(ufcSupply.issuerHeld)} held by UFC Strike</> : null}
              </span>
            }
          />
        )}
        <StatCell
          label="% Listed"
          // em-dash (not "0%") when the collection has no fresh listing source, or (Top Shot)
          // our open book for this edition is not fully re-observed — a "0% listed" off a
          // dead feed or a partial window would be a lie, not a datapoint.
          value={pctListed == null ? EM_DASH : `${pctListed.toFixed(1)}%`}
          sub={
            pctListed == null
              ? undefined
              : isUfc && ufcSupply
                ? `${fmtCount(ufcSupply.listed)} of ${fmtCount(ufcSupply.onAptos)} on Aptos listed`
              : isPanini
                ? `at least ${fmtCount(activeListings)} of ${fmtCount(listedSupply)} listed (seen in ${PANINI_ASK_CONFIRMED_DAYS} d)`
                : `${fmtCount(bundle.active_listings)} of ${fmtCount(listedSupply)} listed`
          }
        />
        {hasBestOffer && (
          <StatCell
            label={
              currentSibling?.subedition_name && highOffer?.offer_scope === "edition"
                ? "Edition offer"
                : "Best offer"
            }
            value={fmtUsd(highOffer?.highest_offer ?? null)}
            // Scope-aware (2026-07-07): on a parallel printing, prefer THAT
            // printing's own top offer (offer_scope='parallel'); an edition-wide
            // OffersV2 offer (scope='edition') is fillable by ANY printing and
            // only wins when it's the higher of the two.
            sub={
              currentSibling?.subedition_name
                ? `${highOffer?.offer_scope === "edition" ? "fillable by any printing" : `for ${currentSibling.subedition_name}`}${highOffer?.updated_at ? ` · ${relTime(highOffer.updated_at)}` : ""}`
                : (highOffer?.updated_at ? relTime(highOffer.updated_at) : undefined)
            }
          />
        )}
        {/* Panini: no 30-day sale count exists — RPC records the LAST sale of each
            card it checks, not every sale, and the bridge's sales_count_30d is 0 on
            748 editions for that reason. A "0" here would be a fabricated count. */}
        {!isPanini && (
          <StatCell
            label="30d Sales"
            value={fmtCount(fmv?.sales_count_30d ?? null)}
            sub={daysSinceLastSale != null ? `${daysSinceLastSale}d since last` : undefined}
          />
        )}
      </section>

      {/* ── Upstream prose ──────────────────────────────────────────────────────
          2026-12-25: moved from above the price tiles to below them. A month of use says an
          edition page is a landing for its price (138 landings, 119 of them one page); on a
          phone this paragraph was 12 lines between the Moment and the first number. */}
      {editionDescription && (
        <p style={{ margin: "12px 2px 0", fontSize: 14, lineHeight: 1.65, color: "var(--rpc-text-secondary)", maxWidth: 760 }}>
          {editionDescription}
        </p>
      )}

      {/* ── Value estimate for a thin parallel (2026-09-30) ─────────────────
          NOT the FMV and never presented as one: its own label, its basis in
          plain words, and a range. Shown only when the edition's own FMV rests
          on stale or no sales (refresh_edition_fmv_estimates decides that) and
          never on a closed market. Absent or failed → nothing rendered. */}
      {estimateRes.estimate && !marketClosed && (
        <div
          data-fmv-estimate
          className="rpc-card"
          style={{ marginTop: 10, padding: "10px 14px", display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "4px 12px" }}
        >
          <span className="rpc-mono" style={{ fontSize: 9, letterSpacing: "0.18em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>
            Estimated value
          </span>
          <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 20, color: "var(--rpc-text-primary)" }}>
            ≈ {fmtUsd(estimateRes.estimate.estimate_usd)}
          </span>
          {estimateRes.estimate.range_low_usd != null && estimateRes.estimate.range_high_usd != null && (
            <span className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-secondary)" }}>
              likely {fmtUsd(estimateRes.estimate.range_low_usd)}–{fmtUsd(estimateRes.estimate.range_high_usd)}
            </span>
          )}
          <span className="rpc-mono" style={{ flexBasis: "100%", fontSize: 11, lineHeight: 1.5, color: "var(--rpc-text-muted)" }}>
            This printing rarely trades, so its own sales say little. Estimate from the{" "}
            {estimateBasisText(estimateRes.estimate, (n) => fmtUsd(n))}. A guide, not a market price.{" "}
            <Link href="/legal/fmv-methodology#estimates" style={{ color: "var(--rpc-text-muted)" }}>How this works →</Link>
          </span>
        </div>
      )}

      {/* ── Estimate for an edition with NO price (2026-11-12) ───────────────
          Built only from OTHER editions (set-mates × the player's premium). Same
          contract as the card above: its own label, its basis in plain words,
          never the FMV. Only when we publish no price for this edition and the
          parallel estimate above did not render; never on a closed market. */}
      {!fmvAvailable && !estimateRes.estimate && comparableRes.estimate && !marketClosed && (
        <div
          data-comparable-estimate
          className="rpc-card"
          style={{ marginTop: 10, padding: "10px 14px", display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "4px 12px" }}
        >
          <span className="rpc-mono" style={{ fontSize: 9, letterSpacing: "0.18em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>
            Estimated value
          </span>
          <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 20, color: "var(--rpc-text-primary)" }}>
            ≈ {fmtUsd(comparableRes.estimate.estimate_usd)}
          </span>
          <span className="rpc-mono" style={{ flexBasis: "100%", fontSize: 11, lineHeight: 1.5, color: "var(--rpc-text-muted)" }}>
            We do not publish a price for this edition yet. Estimate from {comparableBasisText(comparableRes.estimate)}. A guide,
            not a market price.{" "}
            <Link href="/legal/fmv-methodology#estimates" style={{ color: "var(--rpc-text-muted)" }}>How this works →</Link>
          </span>
        </div>
      )}

      {/* ⚠ THIS USED TO READ "No recent market activity" AND THAT IS A CLAIM ABOUT
          THE MARKET MANUFACTURED FROM A GAP IN OUR PRICING (2026-08-22). The
          branch fires on `!fmvAvailable`, i.e. we have no FMV — which says
          nothing about whether the edition traded. Three states, never two:

            • no fmv object, or a null sales count → we know nothing about
              activity, so we must not characterise it at all;
            • priced-less but sales_count_30d > 0 → it DEFINITELY traded and the
              old copy was flatly false. This is reachable, not theoretical: most
              Golazos editions are unpriced (0.9% at HIGH/MED) while still
              selling;
            • priced-less and a real 0 → "no sales" is supportable, but as a
              claim about SALES, not about "activity". Disney Pinnacle Pins also
              move by peer-to-peer TRADE, which leaves no sale row at all (see
              lib/pinnacle/trade-classifier.ts), so on that collection "no
              activity" would be wrong even with a true zero sale count.

          ⚠ No `?? 0` on the count — a null sales_count_30d is UNKNOWN, and
          defaulting it to 0 would publish a measured zero we never measured. */}
      {!fmvAvailable && (
        <div className="rpc-mono" style={{ marginTop: 8, padding: "8px 12px", color: "var(--rpc-text-muted)", fontSize: 11 }}>
          {!salesCountKnown || isPanini
            ? "No price available for this edition"
            : fmv!.sales_count_30d! > 0
              ? `${fmtCount(fmv!.sales_count_30d)} recent sale${fmv!.sales_count_30d === 1 ? "" : "s"} — not enough to price this edition`
              : sectionEmptyCopy(salesCountKnown, "Recent sales", "No sales in the last 30 days")}
        </div>
      )}

      {/* ── Outbound marketplace CTA (dapper.market, edition grain) ─────── */}
      {dapperEditionUrl && (
        <div style={{ marginTop: 14 }}>
          <TrackedOutboundLink
            href={dapperEditionUrl}
            payload={{
              surface: "edition",
              collection: coll.dbSlug,
              linkKind: "edition",
              destination: "dapper_market_edition",
              editionKey: detail.external_id,
              playerName: detail.player_name,
              setName: detail.set_name,
              tier: detail.tier,
              fmv: fmv?.fmv_usd ?? null,
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              padding: "12px 20px",
              background: "transparent",
              color: "var(--rpc-red-text)",
              border: "1px solid var(--rpc-red)",
              borderRadius: 8,
              textDecoration: "none",
              fontFamily: "var(--font-display)",
              fontWeight: 800,
              fontSize: 14,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
            }}
          >
            View edition on Dapper ↗
          </TrackedOutboundLink>
        </div>
      )}

      {/* ── Outbound: the edition on Panini's own marketplace ─────────────── */}
      {isPanini && paniniEditionUrl(detail.external_id) && (
        <div style={{ marginTop: 14 }}>
          <TrackedOutboundLink
            href={paniniEditionUrl(detail.external_id)!}
            payload={{
              surface: "edition",
              collection: coll.dbSlug,
              linkKind: "edition",
              destination: "panini_marketplace_edition",
              editionKey: detail.external_id,
              playerName: detail.player_name,
              setName: detail.set_name,
              tier: detail.tier,
              fmv: fmv?.fmv_usd ?? null,
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              padding: "12px 20px",
              background: "transparent",
              color: "var(--rpc-red-text)",
              border: "1px solid var(--rpc-red)",
              borderRadius: 8,
              textDecoration: "none",
              fontFamily: "var(--font-display)",
              fontWeight: 800,
              fontSize: 14,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
            }}
          >
            View on Panini ↗
          </TrackedOutboundLink>
        </div>
      )}

      {/* ── Outbound: Candy's cheapest live listing on Magic Eden (2026-10-26) ── */}
      {collection === "candy-mlb" && !marketClosed && (
        <Suspense fallback={null}>
          <CandyFloorListingCta editionId={detail.id} dbSlug={coll.dbSlug} detail={detail} fmvUsd={fmv?.fmv_usd ?? null} />
        </Suspense>
      )}

      {/* ── Watch this edition (FMV / ask alert) ─────────────────────────── */}
      {/* Pinnacle FMV lives in its own tables the alert dispatcher doesn't read,
          so the watch control is gated to the editions+fmv_snapshots collections. */}
      {/* Panini is offered since 2026-10-19: the alert dispatcher's ask arm
          (edition_live_ask, and its TS twin lib/asks/edition-live-ask.ts) reads
          panini_market_board, the confirmed ask this page shows. Until then a
          Panini ask alert could never fire, which is why it was hidden. */}
      {!isPinnacle && detail.external_id && (
        <div style={{ marginTop: 14 }}>
          <WatchEditionButton
            editionKey={detail.external_id}
            collectionId={detail.collection_id}
            playerName={detail.player_name}
            setName={detail.set_name}
          />
        </div>
      )}

      {/* ── Market cap (market_cap_current; streamed, renders nothing without a row).
          Pinnacle's canonical page is /pinnacle/moment, not this route. */}
      {!isPinnacle && detail.external_id && (
        <Suspense fallback={null}>
          <MarketCapTile group="edition" collectionDbSlug={coll.dbSlug} match={detail.external_id} />
        </Suspense>
      )}

      {/* NFL All Day (2026-12-26): burns + pack opens since the supply ledger began (allday_supply_edition_changes,
          lib/allday/edition-supply-since.ts). Own Suspense + bounded read; a failed read, or an edition the
          ledger does not hold, renders nothing — never a zero. */}
      {isAllDay && detail.external_id && (
        <Suspense fallback={null}>
          <AllDaySupplySinceLine externalId={detail.external_id} />
        </Suspense>
      )}

      {/* ── Parallel Printings (subedition ladder) ──────────────────────── */}
      {/* The headline parallel-conflation feature: Standard + each named
          printing (Jukebox/Hexwave/…) of the SAME setID:playID, each its own
          edition with its own circulation + de-blended per-parallel FMV. */}
      {hasParallelLadder && (
        <Section title="Parallel Printings">
          <div className="rpc-mono" style={{ marginTop: -6, marginBottom: 10, fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.6 }}>
            Same play, different printings — each is its own edition with its own circulation, serials, and market. The Standard is the base; named parallels are scarcer printings that trade at their own price.
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: 10 }}>
            {subSiblings.map((s) => {
              const name = s.subedition_name ?? "Standard"
              return (
                <Link
                  key={s.external_id}
                  href={`/${collection}/edition/${encodeURIComponent(s.external_id)}`}
                  className="rpc-card"
                  style={{ padding: 10, textDecoration: "none", color: "inherit", display: "block", border: s.is_self ? "1px solid var(--rpc-red)" : "1px solid var(--rpc-border)" }}
                >
                  <IpfsThumb src={proxyIpfsImageUrl(s.thumbnail_url, 320)} alt={name} label={name} />
                  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 6, marginBottom: 4 }}>
                    <span style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 14, color: s.is_self ? "var(--rpc-red-text)" : "var(--rpc-text-primary)", letterSpacing: "0.04em", lineHeight: 1.2 }}>{name}</span>
                    {s.is_self && <span className="rpc-mono" style={{ fontSize: 9, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--rpc-red-text)" }}>viewing</span>}
                  </div>
                  <div className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-primary)" }}>
                    {s.fmv_usd != null ? fmtUsd(s.fmv_usd) : <span style={{ color: "var(--rpc-text-muted)" }}>no FMV</span>}
                    {s.fmv_usd != null && (() => { const b = fmvBasis(s.confidence, siblingCapped.get(s.external_id) ?? null); return b ? <span title={b.title} style={{ color: "var(--rpc-text-muted)", marginLeft: 4 }}>{b.label}</span> : null })()}
                  </div>
                  <div className="rpc-mono" style={{ fontSize: 10, color: "var(--rpc-text-secondary)", marginTop: 2 }}>
                    {s.circulation_count != null ? `/${fmtCount(s.circulation_count)} mint` : "mint —"}
                  </div>
                </Link>
              )
            })}
          </div>
        </Section>
      )}

      {/* Candy (2026-10-26): the same ladder from Candy's own shape — the player's /250 base
          card and its /15 Rainbow colours are separate editions of one player_id; older sets
          ladder by rarity (Core … Legendary), and only printings of the SAME card (2026-11-26). */}
      {collection === "candy-mlb" && (
        <Suspense fallback={null}>
          <CandyPrintingsSection editionId={detail.id} collection={collection} />
        </Suspense>
      )}

      {/* NFL All Day (2026-12-11, parity pass): the same ladder from All Day's shape — every
          version of a play (Rare /300 beside Legendary /30; parallels /299 · /50 · /25) is its
          own numeric edition sharing play_id_onchain inside one set (lib/allday/edition-versions.ts).
          Self-hides with < 2 versions or a failed read. */}
      {collection === "nfl-all-day" && (
        <Suspense fallback={null}>
          <AllDayVersionsSection editionId={detail.id} collection={collection} />
        </Suspense>
      )}

      {/* UFC Strike (2026-12-24, parity pass): 35 Moments were minted twice, the Standard edition and a 1 of 1
          ORIGIN (lib/ufc/edition-versions.ts). Self-hides with one version or a failed read. */}
      {collection === "ufc" && (
        <Suspense fallback={null}>
          <UfcVersionsSection edition={{ id: detail.id, playerName: detail.player_name, setName: detail.set_name }} collection={collection} />
        </Suspense>
      )}

      {/* Panini (2026-11-23, parity pass): the same ladder from Panini's shape — one product + player + card
          number + parallel family (lib/panini/edition-printings.ts). Self-hides with < 2 printings or a failed read. */}
      {isPanini && detail.external_id && (
        <Suspense fallback={null}>
          <PaniniPrintingsSection externalId={detail.external_id} />
        </Suspense>
      )}

      {/* "Media Verified on IPFS" section removed 2026-07-11 — CID plumbing
          stays in the data layer (topshot_ipfs_assets / the market bundle);
          it just isn't front-end content. */}

      {/* ── Featured in Insights (entity → insights internal links) ──────── */}
      {hasInsightLinks && (
        <Section title="Featured in Insights">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {insightLinks.squeeze_pct != null && (
              <Link href="/insights/squeeze" className="rpc-mono" style={INSIGHT_CHIP_STYLE}>
                {Math.round(insightLinks.squeeze_pct)}% squeeze →
              </Link>
            )}
            {insightLinks.deal_pct != null && (
              // 🚨 THIS CHIP AND THE BOARD IT LINKS TO WERE CONTRADICTING EACH OTHER.
              // `deal_pct` comes from `topshot_deals_vs_fmv`, whose `discount_pct` is
              // `(fmv - edition_offers.low_ask) / fmv` — computed from THE SAME
              // `edition_offers` row this page already holds as `highOffer`. So on
              // 2026-08-29 the chip asserted a flat "18% below FMV" while
              // /insights/deals marked that identical row `⚠ ask unconfirmed 31h`:
              // one product disagreeing with itself across a hyperlink, and the
              // sharpest single artifact of the offers-sweep outage.
              // ⚠ NO RPC CHANGE WAS NEEDED, and the first read of this said there was.
              // `get_edition_insight_links` does not return a timestamp, which reads
              // like "structurally unqualifiable" — but the view joins
              // `edition_offers` on the same (external_id, collection_id), so the
              // timestamp already in scope IS the one that dates this number.
              // ⚠ `askAge === null` renders the chip UNMARKED: unknown age is not
              // stale, and it is not fresh either.
              <Link
                href="/insights/deals"
                className="rpc-mono"
                style={INSIGHT_CHIP_STYLE}
                title={askAge !== null && askAge >= ASK_STALE_HOURS ? askAgeTitle(askAge, askKind) : undefined}
              >
                {Math.round(insightLinks.deal_pct)}% below FMV
                {askAge !== null && askAge >= ASK_STALE_HOURS && (
                  <span style={{ color: "var(--rpc-warning-text)", fontWeight: 600 }}>
                    {" "}· ask {fmtAskAge(askAge)} old
                  </span>
                )}{" "}
                →
              </Link>
            )}
            {insightLinks.first_mint_x != null && (
              <Link href="/insights/first-mint" className="rpc-mono" style={INSIGHT_CHIP_STYLE}>
                #1 sold {Number(insightLinks.first_mint_x).toFixed(1)}× the field →
              </Link>
            )}
          </div>
        </Section>
      )}

      {/* Top Shot (2026-12-11): this edition's trade-in AUCTION bid value (median rule, RPC's estimate). Own
          Suspense + its own bounded read, so a slow read never holds the page; a failed read renders nothing. */}
      {collection === "nba-top-shot" && (
        <Suspense fallback={null}>
          <TopShotTradeInBidSection editionId={detail.id} playerName={detail.player_name ?? null} />
        </Suspense>
      )}

      {/* Candy (2026-10-26): the entity → insights link direction Top Shot's chips give, pointed at
          the views of /insights/candy-mlb (?tab= deep links). One cheap MV read. */}
      {collection === "candy-mlb" && detail.external_id && (
        <Suspense fallback={null}>
          <CandyInsightChips externalId={detail.external_id} />
        </Suspense>
      )}

      {/* NFL All Day (2026-10-26): chips only for facts true of THIS edition — scarcer than its family, and
          its top bid as a share of the floor shown above (no extra read for that one). */}
      {collection === "nfl-all-day" && detail.external_id && (
        <Suspense fallback={null}>
          <AllDayInsightChips
            externalId={detail.external_id}
            bid={highOffer?.highest_offer ?? null}
            floor={highOffer?.low_ask ?? null}
            playerName={detail.player_name ?? null}
          />
        </Suspense>
      )}

      {/* Panini (2026-11-23, parity pass): chips only for facts true of THIS edition — on the Below FMV board,
          still sealed on the WC squeeze board, a 7-day floor move, the top bid vs the floor ask
          (lib/panini/edition-insight-chips.ts). Renders nothing when it earns none. */}
      {isPanini && detail.external_id && (
        <Suspense fallback={null}>
          <PaniniInsightChips externalId={detail.external_id} />
        </Suspense>
      )}

      {/* ── FMV history chart ────────────────────────────────────────────── */}
      <Section title="FMV History">
        {/* confidence stripped from the server-rendered prop (2026-10-25): the chart never
            renders it, but it shipped the internal tier word ("STALE") in every edition page's
            public HTML. FMV confidence is internal (CLAUDE.md concierge rule 3). */}
        <FmvHistoryChart collectionUrlSlug={collection} routeSlug={detail.route_slug ?? slug} initial={history.rows.map((r) => ({ ...r, confidence: null }))} initialFailed={!history.ok} salesTracked={!isPanini} />
      </Section>

      {/* Candy (2026-10-26): no sale since Oct 11 (#58) keeps the FMV chart flat while asks and bids
          move — this is the daily record of those moves (candy_edition_market_daily, forward only). */}
      {collection === "candy-mlb" && (
        <Suspense fallback={null}>
          <CandyMarketHistorySection editionId={detail.id} />
        </Suspense>
      )}

      {/* ── Heavy bottom sections stream in (recent sales, parallels, packs,
             special serials + owner-username resolution) so they never hold up
             the hero + FMV strip above. ─────────────────────────────────── */}
      <Suspense fallback={<LoadingState lines={4} />}>
        <EditionBottomSections
          detail={detail}
          collection={collection}
          slug={slug}
          isPinnacle={isPinnacle}
          isAllDay={isAllDay}
          isPanini={isPanini}
        />
      </Suspense>
    </div>
  )
}

// Heavy bottom sections — fetched + rendered behind a <Suspense> boundary so the
// hero + FMV strip above paint as soon as get_edition_detail resolves, instead
// of waiting on the full RPC fan-out + the sequential owner-username resolution.
async function EditionBottomSections({
  detail,
  collection,
  slug,
  isPinnacle,
  isAllDay,
  isPanini = false,
}: {
  detail: EditionDetail
  collection: string
  slug: string
  isPinnacle: boolean
  isAllDay: boolean
  isPanini?: boolean
}) {
  const isTopShot = collection === "nba-top-shot"
  const isCandy = collection === "candy-mlb"
  // Each fetch degrades to its empty fallback on a THROW, not just on the
  // supabase-js `{ error }` shape. Under DB contention a heavy RPC (get_edition_
  // recent_sales especially) can reject the promise outright (gateway/statement
  // timeout) rather than returning `{ error }` — the helper's `if (error)` guard
  // never catches that, so the rejection propagated out of Promise.all and threw
  // the ENTIRE bottom section, dropping the "Activity" heading and hard-failing
  // the edition smoke probe even though the page was healthy. Per-fetch .catch
  // keeps the section (and its titled empty-states) rendering when one leg times
  // out, and degrades real users gracefully instead of blanking the block.
  // Panini: the sales / offers / notable-serial / pack reads below are over shared
  // tables that hold zero Panini rows — each would answer "none" about a market
  // that exists. They are skipped (not-applicable, not failed), and the Panini
  // market section replaces Activity + Special Serials.
  const na = <T,>() => Promise.resolve({ rows: new Array<T>(), ok: true })
  const noPacks = (): Promise<PackRow[]> => Promise.resolve(new Array<PackRow>())
  const [salesRes, offersRes, parallels, packs, notableRes, packProvenance, topOwners, related, paniniSerials, paniniSales] = await Promise.all([
    // ⚠ The catch fallbacks carry ok:false. Returning a bare [] here would put the
    // failure back exactly where it was erased before — see fetchSalesResult.
    (isPanini ? na<SaleRow>() : fetchSalesResult(detail.collection_id, slug, SALES_PAGE_SIZE, 0)).catch(() => ({ rows: [] as SaleRow[], ok: false })),
    (isPanini ? na<OfferRow>() : fetchOffers(detail.id, 50)).catch(() => ({ rows: [] as OfferRow[], ok: false })),
    fetchParallels(detail.id).catch(() => [] as ParallelEdition[]),
    (isPanini ? noPacks() : fetchPacks(detail.collection_id, slug)).catch(() => [] as PackRow[]),
    (isPinnacle || isPanini
      ? Promise.resolve({ rows: [] as NotableSerialRow[], ok: true })
      : fetchNotableSerials(detail.id)
    ).catch(() => ({ rows: [] as NotableSerialRow[], ok: false })),
    (isTopShot || isAllDay
      ? fetchPackProvenance(detail.id, isAllDay).then((r) => r.data)
      : Promise.resolve(null)
    ).catch(() => null),
    (isTopShot ? fetchTopOwners(detail.id) : isCandy ? fetchCandyTopOwners(detail.id) : isUfcAptosBinder(collection) ? fetchUfcTopOwners(detail.id) : isAllDay ? fetchAllDayTopOwners(detail.id) : Promise.resolve([] as TopOwnerRow[])).catch(() => [] as TopOwnerRow[]),
    (isPinnacle ? Promise.resolve([] as RelatedEdition[]) : fetchRelated(detail.id)).catch(() => [] as RelatedEdition[]),
    (isPanini && detail.external_id
      ? fetchPaniniEditionSerials(detail.external_id)
      : Promise.resolve(null)
    ).catch(() => ({ listed: null, sales: null })),
    // Every sale on record for the edition, with how complete it is (panini_sales, 2026-09-28).
    (isPanini && detail.external_id
      ? fetchPaniniEditionSales(detail.external_id)
      : Promise.resolve(null)
    ).catch((): PaniniEditionSales => ({ sales: null, totalOnRecord: null, coverage: null })),
  ])
  // Rows for rendering; the `ok` halves travel separately to the Activity block
  // so a degraded read can never be published as "No sales yet."
  const sales = salesRes.rows
  const offers = offersRes.rows
  const notableSerials = notableRes.rows

  // Merge the deterministic notable serials (tag + last sale) with the tracked
  // owners (special_serial_holders) by serial — gives one board with tag, last
  // sale, and owner-if-known.
  const ownerBySerial = new Map<number, string>()
  // special_serial_holders is empty platform-wide, so fall back to the holder
  // get_edition_special_serials now resolves from wallet_moments_cache.
  for (const n of notableSerials) {
    if (n.holder_address && !ownerBySerial.has(n.serial)) ownerBySerial.set(n.serial, n.holder_address)
  }
  const sortedNotable = sortNotableSerials(notableSerials)
  // @username for the special-serial owner cells (Item 7) + the Activity tables
  // (P6b). Resolved server-side in ONE query so the Recent Sales / Offers rows
  // paint @names on first render instead of flashing raw 0x… for ~2s while the
  // client hook resolves. The map is a superset, so owner-cell lookups still hit.
  const activityAddrs: string[] = [
    ...sales.flatMap((s) => [s.buyer_address, s.seller_address]),
    ...offers.map((o) => o.buyer_address),
  ].filter((a): a is string => !!a)
  const ownerNames = (await fetchOwnerUsernames([...ownerBySerial.values(), ...activityAddrs, ...topOwners.map((t) => t.owner_address)])).data
  const initialActivityNames: Record<string, string> = Object.fromEntries(ownerNames)

  // H5: only render pack tiles that resolved a real title. Some All Day dist_ids
  // have no matching pack_distributions row, so get_edition_in_packs returns
  // pack_title=NULL and the card would render a bare "Pack" placeholder.
  const candyPack =
    collection !== "candy-mlb"
      ? null
      : candyCardPack(detail.set_slug, detail.circulation_count, detail.external_id) ?? issueCardPack(await readIssuePacks(), detail.set_slug, detail.external_id)
  const namedPacks = packs.filter(p => typeof p.pack_title === "string" && p.pack_title.trim().length > 0)

  return (
    <>
      {/* ── Activity (Sales | Offers toggle) ─────────────────────────────── */}
      {/* Sales reuses the paginated SalesTablePaginated (no regression);
          Offers is the live standing-bid list from get_edition_offers. */}
      {isPanini ? (
        <PaniniEditionMarketSection
          serials={paniniSerials ?? { listed: null, sales: null }}
          history={paniniSales ?? { sales: null, totalOnRecord: null, coverage: null }}
        />
      ) : null}
      {/* Panini ↔ Top Shot parity (2026-10-25): Offers / Holders (counts only) / product packs —
          streamed on their own so a slow read never holds the market section. */}
      {isPanini && detail.external_id ? (
        <Suspense fallback={null}>
          <PaniniEditionExtrasSections externalId={detail.external_id} collection={collection} />
        </Suspense>
      ) : null}
      {isPanini ? null : (
      <Section title="Activity">
        <EditionActivity
          collectionUrlSlug={collection}
          routeSlug={detail.route_slug ?? slug}
          initialSales={sales}
          initialSalesOffset={sales.length}
          salesPageSize={SALES_PAGE_SIZE}
          isAllDay={isAllDay}
          offers={offers}
          initialNames={initialActivityNames}
          salesOk={salesRes.ok}
          offersOk={offersRes.ok}
        />
      </Section>
      )}

      {/* ── Same play in OTHER sets (distinct from the subedition ladder
             above, which is the same set's parallel printings) ──────────── */}
      {parallels.length > 0 && (
        <Section title="Same Play · Other Sets">
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 10 }}>
            {parallels.map(p => (
              <Link
                key={p.id}
                href={editionHref(collection, p.external_id, p.id)}
                className="rpc-card"
                style={{ padding: 10, textDecoration: "none", color: "inherit", display: "block", border: "1px solid var(--rpc-red)" }}
              >
                <IpfsThumb src={proxyIpfsImageUrl(p.thumbnail_url, 320)} alt={p.set_name ?? "parallel"} label={p.set_name ?? "parallel"} />
                <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 14, color: "var(--rpc-text-primary)", letterSpacing: "0.04em", lineHeight: 1.2, marginBottom: 4 }}>
                  {p.set_name ?? "—"}
                </div>
                <div className="rpc-mono" style={{ fontSize: 10, color: "var(--rpc-text-secondary)" }}>
                  {(p.tier ?? "").toUpperCase()}
                  {p.circulation_count != null ? ` · ${fmtCount(p.circulation_count)} mint` : ""}
                </div>
              </Link>
            ))}
          </div>
        </Section>
      )}

      {/* ── More from this player / set (2026-09-07, internal linking) ──── */}
      {related.length > 0 && (() => {
        const who = momentSubjectName(detail.player_name, detail.team_name, detail.set_name)
        const allPlayer = related.every((r) => r.relation === "player")
        const title = allPlayer ? `More ${who} Editions` : related.some((r) => r.relation === "player") ? `More ${who} & ${detail.set_name ?? "Set"} Editions` : `More from ${detail.set_name ?? "this set"}`
        return (
          <Section title={title}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 10 }}>
              {related.map((r) => {
                const name = momentSubjectName(r.player_name, r.team_name, r.set_name)
                return (
                  <Link
                    key={r.id}
                    href={editionHref(collection, r.external_id, r.id)}
                    className="rpc-card"
                    style={{ padding: 10, textDecoration: "none", color: "inherit", display: "block" }}
                  >
                    <IpfsThumb src={proxyIpfsImageUrl(r.thumbnail_url, 320)} alt={`${name} — ${r.set_name ?? ""}`} label={r.set_name ?? name} />
                    <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 14, color: "var(--rpc-text-primary)", letterSpacing: "0.04em", lineHeight: 1.2, marginBottom: 2 }}>
                      {name}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--rpc-text-secondary)", marginBottom: 4 }}>{r.set_name ?? "—"}</div>
                    {/* 2026-09-25: name the parallel, or five Candy Rainbow tiles read
                        as one edition repeated (same player, set, tier and mint). */}
                    {(() => {
                      const p = parallelLabelFromBadges(r.badges)
                      return p ? (
                        <div className="rpc-mono" style={{ display: "inline-block", marginBottom: 4, padding: "1px 6px", borderRadius: 3, fontSize: 10, letterSpacing: "0.06em", textTransform: "uppercase", fontWeight: 700, color: "var(--rpc-red-text)", background: "var(--rpc-red-bg, rgba(224,58,47,0.08))", border: "1px solid var(--rpc-red-border, var(--rpc-border))" }}>
                          {p}
                        </div>
                      ) : null
                    })()}
                    <div className="rpc-mono" style={{ fontSize: 10, color: "var(--rpc-text-secondary)" }}>
                      {(r.tier ?? "").toUpperCase()}
                      {r.circulation_count != null ? ` · ${fmtCount(r.circulation_count)} mint` : ""}
                      {r.fmv_usd != null ? ` · ${fmtUsd(r.fmv_usd)}` : ""}
                    </div>
                  </Link>
                )
              })}
            </div>
          </Section>
        )
      })()}

      {/* ── Found in packs ───────────────────────────────────────────────── */}
      {namedPacks.length > 0 && (
        <Section title="Found in These Packs">
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 10 }}>
            {namedPacks.map(p => (
              <Link prefetch={false}
                key={p.dist_id}
                href={`/${collection}/pack/dist/${encodeURIComponent(p.dist_id)}`}
                className="rpc-card"
                style={{ padding: 10, textDecoration: "none", color: "inherit", display: "block" }}
              >
                <PackThumb src={p.pack_image_url} alt={p.pack_title ?? "Pack"} />
                <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 14, color: "var(--rpc-text-primary)", letterSpacing: "0.04em", lineHeight: 1.2, marginBottom: 4 }}>
                  {p.pack_title ?? "Pack"}
                </div>
                <div className="rpc-mono" style={{ fontSize: 10, color: "var(--rpc-text-secondary)" }}>
                  {/* drop_weight 0 = no longer pullable from this pool. Show
                      "exhausted" instead of a broken-looking "0 slots". Only
                      surface depletion when it's actually > 0. */}
                  {p.drop_weight === 0
                    ? "exhausted"
                    : p.drop_weight !== null && Number.isInteger(p.drop_weight)
                    ? `${p.drop_weight} slot${p.drop_weight === 1 ? "" : "s"}`
                    // 2026-10-21 sweep: Golazos pools carry FRACTIONAL weights, which rendered as a
                    // raw "0.042184 slots" — not a slot count. Name it for what it is, rounded.
                    : p.drop_weight !== null
                    ? `drop weight ${Number(p.drop_weight.toPrecision(2))}`
                    : "weight unknown"}
                  {p.depletion_pct ? <> · {Math.round(p.depletion_pct)}% depleted</> : null}
                </div>
              </Link>
            ))}
          </div>
        </Section>
      )}

      {/* Candy (2026-12-24): the one sealed pack a card comes from, where the pack's contents are known (lib/candy/pack-odds.ts). */}
      {candyPack && (
        <Section title="Found in These Packs">
          <div className="rpc-cp-tiles" data-testid="candy-card-pack">
            <div className="rpc-cp-tile">
              <div className="rpc-cp-label">Odds</div>
              <div className="rpc-cp-value">{perPackLabel(candyPack.perPack)}</div>
              <div className="rpc-cp-sub">
                {fmtCount(detail.circulation_count)} {detail.circulation_count === 1 ? "copy" : "copies"} across {fmtCount(candyPack.packs)} packs
              </div>
            </div>
            <div className="rpc-cp-tile">
              <div className="rpc-cp-label">Pack</div>
              <div style={{ marginTop: 4, fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 15, lineHeight: 1.25 }}>
                <Link prefetch={false} href={`/${collection}/set/${candyPack.setSlug}`} style={{ color: "var(--rpc-text-primary)" }}>
                  {candyPack.name}
                </Link>
              </div>
              <div className="rpc-cp-sub">
                {candyPack.slots === 1 ? "one comic" : `${candyPack.slots} ${candyPack.setSlug.startsWith("dc3-") ? "comics" : "cards"}`}{candyPack.priceUsd === null ? "" : `, ${fmtUsd(candyPack.priceUsd)} from Candy`}
              </div>
            </div>
          </div>
          <p className="rpc-cp-note">
            Copies minted divided by packs made, so it is the average over every pack, opened or not.{" "}
            <Link prefetch={false} href={`/${collection}/packs`} style={{ color: "var(--rpc-red-text)" }}>
              See what sealed packs sell for
            </Link>
          </p>
        </Section>
      )}

      {/* ── Pack provenance (Top Shot + All Day) ─────────────────────────── */}
      {(isTopShot || isAllDay) && packProvenance && (packProvenance.pack_pulls_observed ?? 0) > 0 && (
        <Section title="Pack Provenance">
          <div className="rpc-mono" style={{ marginTop: -6, marginBottom: 10, fontSize: 11, color: "var(--rpc-text-muted)" }}>
            How much of this edition we&rsquo;ve seen enter the market straight from pack opens.
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
            <StatCell
              label="Pack pulls observed"
              value={fmtCount(packProvenance.pack_pulls_observed)}
              sub={packProvenance.distinct_packs != null ? `across ${fmtCount(packProvenance.distinct_packs)} packs` : undefined}
            />
            <StatCell
              label="Pack-distributed share"
              value={packProvenance.observed_pull_share_pct != null ? `~${fmtShare(packProvenance.observed_pull_share_pct)}` : "—"}
              sub="of circulation, observed (lower bound)"
            />
            <StatCell
              label="First seen pulled"
              value={packProvenance.first_pull_at ? relTime(packProvenance.first_pull_at) : "—"}
              sub={packProvenance.last_pull_at ? `latest ${relTime(packProvenance.last_pull_at)}` : undefined}
            />
          </div>
          <div className="rpc-mono" style={{ marginTop: 10, fontSize: 10, color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>
            Observed since ~{isAllDay ? "Jun" : "Apr"} 2026 and undercounted (not every pulled moment resolves to its edition), so treat
            this as a directional pack-distribution signal — it underestimates older editions.
          </div>
        </Section>
      )}

      {/* ── Special serials (non-Pinnacle; Panini's are flagged in its market section) ── */}
      {!isPinnacle && !isPanini && (
        <Section title="Special Serials">
          <div className="rpc-mono" style={{ marginTop: -6, marginBottom: 10, fontSize: 11, color: "var(--rpc-text-muted)" }}>
            {isUfcAptosBinder(collection)
              ? "The #1 and the perfect serial (final mint), with their last sale and who holds them on Aptos."
              : "Notable serials — #1, jersey match, and the perfect serial (final mint) — with their last sale and tracked owner where known."}
          </div>
          {sortedNotable.length === 0 ? (
            <div style={{ padding: "12px 14px", border: "1px dashed var(--rpc-border)", borderRadius: 6, color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 11 }}>
              {sectionEmptyCopy(notableRes.ok, "Special serials", "No notable serials for this edition yet.")}
            </div>
          ) : (
            <div className="rpc-scroll-x" {...scrollRegion("Special serials")} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {sortedNotable.map(r => {
                const owner = ownerBySerial.get(r.serial) ?? null
                const accent = r.tag === "#1" || r.tag === "jersey"
                return (
                  <div key={`${r.tag}-${r.serial}`} className="rpc-serial-row" style={{ alignItems: "center", padding: "8px 10px", border: "1px solid var(--rpc-border)", borderRadius: 4 }}>
                    <span
                      className="rpc-mono"
                      style={{
                        justifySelf: "start",
                        display: "inline-flex", alignItems: "center", gap: 4,
                        padding: "2px 8px",
                        borderRadius: 4,
                        fontSize: 10,
                        letterSpacing: "0.06em",
                        textTransform: "uppercase",
                        fontWeight: 700,
                        color: accent ? "var(--rpc-red-text)" : "var(--rpc-text-secondary)",
                        background: accent ? "var(--rpc-red-bg, rgba(224,58,47,0.08))" : "rgba(255,255,255,0.04)",
                        border: `1px solid ${accent ? "var(--rpc-red-border, var(--rpc-border))" : "var(--rpc-border)"}`,
                      }}
                    >
                      <SpecialSerialGlyph tag={r.tag} size={11} collection={collection} />
                      {notableTagLabel(r.tag)}
                    </span>
                    <span className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-secondary)" }}>#{r.serial}</span>
                    <span className="rpc-mono" style={{ fontSize: 11, color: r.last_sale_usd != null ? "var(--rpc-text-primary)" : "var(--rpc-text-muted)" }}>
                      {r.last_sale_usd != null ? `${fmtUsd(r.last_sale_usd)} · ${relTime(r.last_sold_at)}` : "never sold"}
                    </span>
                    {owner ? <WalletLink address={owner} name={ownerNames.get(normalizeAddress(owner)) ?? null} collectionUrlSlug={collection} /> : <span className="rpc-mono" style={{ fontSize: 10, color: "var(--rpc-text-muted)", textAlign: "right" }}>owner —</span>}
                  </div>
                )
              })}
            </div>
          )}
          {(collection === "nba-top-shot" || collection === "nfl-all-day" || collection === "ufc") && detail.player_name ? (
            <div style={{ marginTop: 10 }}>
              <Link
                // 2026-10-26: All Day too (the board has both); the collection rides the URL so the board opens on it.
                href={`/special-serial-owners?player=${encodeURIComponent(detail.player_name)}${collection === "nba-top-shot" ? "" : `&collection=${collection}`}`}
                // The holders board is sign-in only (holder-exposure decision, 2026-06-19) and this
                // page is cached for every visitor, so the link says so instead of landing a
                // signed-out reader on the sign-in page unannounced; nofollow keeps crawlers off it.
                rel="nofollow"
                className="rpc-mono"
                style={{ fontSize: 11, letterSpacing: "0.04em", color: "var(--rpc-red-text)", textDecoration: "none" }}
              >
                See who holds {detail.player_name}&rsquo;s special serials (sign in) →
              </Link>
            </div>
          ) : null}
        </Section>
      )}

      {/* ── Top Owners (Top Shot current-season ownership index; Candy, UFC and All Day from an on-chain census) ── */}
      {(isTopShot || isCandy || isAllDay || isUfcAptosBinder(collection)) && topOwners.length > 0 && (
        <Section title="Top Owners">
          <div className="rpc-mono" style={{ marginTop: -6, marginBottom: 10, fontSize: 11, color: "var(--rpc-text-muted)" }}>
            {/* `total_moments` is how many of this edition's moments RPC has
                INDEXED as held — not the mint count (this header used to call
                them "minted moments", which read as the supply figure and
                contradicted the Mint chip above). Same honest lower-bound
                framing as PACK PROVENANCE on this page. */}
            Biggest holders of this edition — {fmtCount(topOwners[0].total_holders)} collectors hold{" "}
            {isUfcAptosBinder(collection)
              ? <>{fmtCount(topOwners[0].total_moments)} of its Moments on Aptos</>
              : detail.circulation_count != null
              ? <>{fmtCount(topOwners[0].total_moments)} of its {fmtCount(detail.circulation_count)} {isCandy ? "cards" : "moments"}</>
              : <>{fmtCount(topOwners[0].total_moments)} of its {isCandy ? "cards" : "moments"}</>}{" "}
            {isUfcAptosBinder(collection)
              ? <>(read from the chain; UFC Strike&rsquo;s own unsold stock is left out, and a listed Moment counts for its seller. Moments still on Flow aren&rsquo;t counted).</>
              : isCandy
              ? <>(every Candy card on chain, from the daily wallet census; Candy&rsquo;s own unsold stock and Magic Eden&rsquo;s listing escrow are left out — a listed card counts for its seller).</>
              : isAllDay
              ? <>(every All Day Moment on chain, counted once a month{allDayCensusDay(topOwners[0].as_of)}; Moments sealed in packs and NFL All Day&rsquo;s own accounts are left out).</>
              : <>(indexed holdings, a lower bound; parent + child Dapper wallets combined).</>}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {topOwners.map((t, i) => (
              <div key={t.owner_address} style={{ display: "grid", gridTemplateColumns: "26px 1fr 96px", gap: 12, alignItems: "center", padding: "8px 10px", border: "1px solid var(--rpc-border)", borderRadius: 4 }}>
                <span className="rpc-mono" style={{ fontSize: 12, fontWeight: 700, color: i === 0 ? "var(--rpc-red-text)" : "var(--rpc-text-muted)" }}>{i + 1}</span>
                <WalletLink address={t.owner_address} name={ownerNames.get(normalizeAddress(t.owner_address)) ?? null} collectionUrlSlug={collection} />
                <span className="rpc-mono" style={{ fontSize: 12, textAlign: "right", color: "var(--rpc-text-primary)", fontWeight: 700 }}>
                  {fmtCount(t.moment_count)}<span style={{ color: "var(--rpc-text-muted)", fontWeight: 400 }}> owned</span>
                </span>
              </div>
            ))}
          </div>
        </Section>
      )}
    </>
  )
}

// Panini edition → the Panini boards it sits on (lib/panini/edition-insight-chips.ts). Renders nothing when the
// edition earns no chip; a failed read earns none.
async function PaniniInsightChips({ externalId }: { externalId: string }) {
  const chips = paniniInsightChips(await fetchPaniniChipFacts(externalId))
  if (chips.length === 0) return null
  return (
    <Section title="Featured in Insights">
      <div data-testid="panini-insight-chips" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {chips.map((c) => (
          <Link key={c.key} href={c.href} className="rpc-mono" style={INSIGHT_CHIP_STYLE}>
            {c.label}
          </Link>
        ))}
      </div>
    </Section>
  )
}

// Panini "Parallel Printings": the other printings of this card (same product, player, card number and parallel
// family). A failed read or a single-printing card renders nothing; a failed FMV read shows "no FMV", never $0.
async function PaniniPrintingsSection({ externalId }: { externalId: string }) {
  const { printings } = await fetchPaniniPrintings(externalId).catch(() => ({ ok: false, printings: [] }))
  if (printings.length < 2) return null
  return (
    <Section title="Parallel Printings">
      <div className="rpc-mono" style={{ marginTop: -6, marginBottom: 10, fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.6 }}>
        Same card, different parallels — each printing is its own edition with its own mint count, serials and market.
      </div>
      <div data-testid="panini-printings" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: 10 }}>
        {printings.map((s) => (
          <Link
            key={s.externalId}
            href={`/panini-blockchain/edition/${encodeURIComponent(s.externalId)}`}
            className="rpc-card"
            title={s.setName}
            style={{ padding: 10, textDecoration: "none", color: "inherit", display: "block", border: s.isSelf ? "1px solid var(--rpc-red)" : "1px solid var(--rpc-border)" }}
          >
            <IpfsThumb src={proxyIpfsImageUrl(s.thumbnailUrl, 320)} alt={s.label} label={s.label} />
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 6, marginBottom: 4 }}>
              <span style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 14, color: s.isSelf ? "var(--rpc-red-text)" : "var(--rpc-text-primary)", letterSpacing: "0.04em", lineHeight: 1.2 }}>{s.label}</span>
              {s.isSelf && <span className="rpc-mono" style={{ fontSize: 9, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--rpc-red-text)" }}>viewing</span>}
            </div>
            <div className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-primary)" }}>
              {s.fmvUsd != null ? fmtUsd(s.fmvUsd) : <span style={{ color: "var(--rpc-text-muted)" }}>no FMV</span>}
            </div>
            <div className="rpc-mono" style={{ fontSize: 10, color: "var(--rpc-text-secondary)", marginTop: 2 }}>
              {s.mintCap != null ? `/${fmtCount(s.mintCap)} mint` : "mint —"}
            </div>
          </Link>
        ))}
      </div>
    </Section>
  )
}

// All Day edition → "Since Dec 11: −N burned · M unsealed from packs" (lib/allday/edition-supply-since.ts).
async function AllDaySupplySinceLine({ externalId }: { externalId: string }) {
  const read = await fetchAllDaySupplySince(externalId).catch(() => ({ ok: false as const }))
  const line = supplySinceLine(read)
  if (!line) return null
  return (
    <div
      className="rpc-mono"
      data-testid="allday-supply-since"
      title="From RPC's daily All Day supply ledger. All Day issuance ended May 13, 2026, so burns and pack opens are the only supply changes."
      style={{ marginTop: 8, fontSize: 11, color: "var(--rpc-text-secondary)", letterSpacing: "0.02em" }}
    >
      {line}
    </div>
  )
}

// All Day edition → /insights/allday-scarcity and the All Day Bid vs Floor board. Renders nothing when the
// edition earns no chip (lib/allday/edition-insight-chips.ts).
async function AllDayInsightChips({ externalId, bid, floor, playerName }: { externalId: string; bid: number | null; floor: number | null; playerName: string | null }) {
  const { row } = await fetchAllDayScarcityRow(externalId).catch(() => ({ row: null, ok: false }))
  const chips = allDayInsightChips({ scarcity: row, bid, floor, playerName })
  if (chips.length === 0) return null
  return (
    <Section title="Featured in Insights">
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {chips.map((c) => (
          <Link key={c.key} href={c.href} className="rpc-mono" style={INSIGHT_CHIP_STYLE}>
            {c.label}
          </Link>
        ))}
      </div>
    </Section>
  )
}

// Candy edition → /insights/candy-mlb views, plus the serial-premium and squeeze boards (2026-11-23). The holder count comes from mv_candy_scarcity_board
// (the board's own source); a failed or empty read renders the links without the number.
async function CandyNativeRarityChip({ editionId, tier }: { editionId: string; tier: string | null }) {
  const { ok, label } = await fetchCandyRarityLabel(editionId).catch(() => ({ ok: false, label: null as string | null }))
  const text = ok ? nativeRarityChipText(label, tier) : null
  if (!text) return null
  return (
    <span
      className="rpc-mono"
      title="Candy's own rarity name for this card"
      style={{ padding: "2px 8px", borderRadius: 4, fontSize: 10, letterSpacing: "0.08em", textTransform: "uppercase", fontWeight: 700, color: "var(--rpc-text-secondary)", background: "var(--rpc-surface-raised, transparent)", border: "1px solid var(--rpc-border)" }}
    >
      {text}
    </span>
  )
}

// Top Shot trade-in auctions (2026-12-11). "value" → the estimated bid value per Moment and a link to the board;
// "none" → computed, no qualifying sale in a year, so Top Shot gives it no bid value (it cannot be committed);
// "absent" (not computed yet) and "failed" render nothing — the section is decorative, and a failed read must not
// read as "no value".
// 2026-12-18: when the edition is eligible in an auction OPEN NOW, Top Shot's own value leads the section (its own
// read; a failure or "not eligible" renders nothing). With Top Shot's value on the page, RPC's "no bid value …
// cannot be committed" sentence is NOT printed — Top Shot is taking the edition, so that sentence would be false.
async function TopShotTradeInBidSection({ editionId, playerName }: { editionId: string; playerName: string | null }) {
  // Both readers are bounded and catch their own failures (they answer { kind: "failed" }); neither can reject,
  // so starting the second before awaiting the first runs them side by side without an unguarded read.
  const officialRead = readEditionOfficialValue(editionId)
  const read = await readEditionTradeInBid(editionId)
  const official = await officialRead
  const shows = tradeInSectionShows(read, official)
  if (!shows.any) return null
  const href = playerName ? `/insights/trade-in-auctions?player=${encodeURIComponent(playerName)}` : "/insights/trade-in-auctions"
  // This page's copy is kept for 30 minutes, and served once more while a new one is made, so Top Shot's value can be served after
  // its auction closed. HideAfter takes it down on the reader's clock at the closing time; when it is the ONLY
  // thing in the section, the whole section goes with it rather than leaving a bare heading.
  const section = (
    <Section title="Trade-in auction value">
      {official.kind === "value" ? (
        <HideAfter until={official.closesAt}>
          <TradeInOfficialValue
            value={official.value}
            auctionTitle={official.auctionTitle}
            closesAt={official.closesAt}
            valuesReadAt={official.valuesReadAt}
            href={href}
            chipStyle={INSIGHT_CHIP_STYLE}
          />
        </HideAfter>
      ) : null}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        {read.kind === "value" ? (
          <Link href={href} className="rpc-mono" style={INSIGHT_CHIP_STYLE} data-testid="trade-in-bid-chip">
            ≈ {fmtUsd(read.bid)} bid value per Moment (est.) →
          </Link>
        ) : shows.none ? (
          <span className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-muted)" }} data-testid="trade-in-bid-none">
            No sale in the last year that Top Shot&apos;s rule counts, so this edition has no trade-in auction bid value and cannot be committed right now.
          </span>
        ) : null}
      </div>
      {read.kind === "value" ? (
        <div className="rpc-mono" style={{ marginTop: 8, fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>
          RPC&apos;s estimate of Top Shot&apos;s rule: the median of {read.sales} recent sale{read.sales === 1 ? "" : "s"} (last 30 days or last 10, one per
          buyer, sell-backs excluded). Every serial shares it. The Top Shot app&apos;s number decides.
        </div>
      ) : null}
    </Section>
  )
  return official.kind === "value" && !shows.estimate ? <HideAfter until={official.closesAt}>{section}</HideAfter> : section
}

async function CandyInsightChips({ externalId }: { externalId: string }) {
  const { row } = await fetchCandyScarcityRow(externalId).catch(() => ({ row: null, ok: false }))
  const holders = row?.holders ?? null
  const circulating = row?.circulating ?? null
  return (
    <Section title="Featured in Insights">
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <Link href="/insights/candy-mlb?tab=scarcity" className="rpc-mono" style={INSIGHT_CHIP_STYLE}>
          {holders != null && circulating != null ? `${fmtCount(holders)} collectors hold ${fmtCount(circulating)} copies` : "Scarcity"} →
        </Link>
        <Link href="/insights/candy-mlb?tab=serials" className="rpc-mono" style={INSIGHT_CHIP_STYLE}>
          #1, jersey &amp; last serials →
        </Link>
        <Link href="/insights/candy-mlb?tab=holders" className="rpc-mono" style={INSIGHT_CHIP_STYLE}>
          Biggest Candy collectors →
        </Link>
        <Link href="/insights/candy-serial-premiums" className="rpc-mono" style={INSIGHT_CHIP_STYLE}>
          What special serials sell for →
        </Link>
        <Link href="/insights/candy-squeeze" className="rpc-mono" style={INSIGHT_CHIP_STYLE}>
          Candy squeeze board →
        </Link>
      </div>
    </Section>
  )
}

async function CandyMarketHistorySection({ editionId }: { editionId: string }) {
  const { ok, rows } = await fetchCandyMarketHistory(editionId).catch(() => ({ ok: false, rows: [] }))
  return <CandyMarketHistory ok={ok} rows={rows} />
}

// NFL All Day (Top Shot parity, 2026-12-11): the versions of this play — tier ladders and
// numbered parallels — each its own edition. A failed read or a one-version play renders
// nothing; a failed FMV read keeps the ladder and shows "no FMV" (unknown), never $0.
async function AllDayVersionsSection({ editionId, collection }: { editionId: string; collection: string }) {
  const { versions } = await fetchAllDayVersions(editionId).catch(() => ({ ok: false, versions: [] }))
  if (versions.length < 2) return null
  return (
    <VersionLadder title="Other Versions of This Play" versions={versions} collection={collection}>
      Same play, different versions — each is its own edition with its own mint, serials and market.{" "}
      <Link href="/insights/allday-version-premiums" style={{ color: "var(--rpc-red-text)", textDecoration: "none" }}>What scarcer versions sell for →</Link>
    </VersionLadder>
  )
}

// UFC Strike (Top Shot parity, 2026-12-24): the Standard edition and its 1 of 1 ORIGIN, each linking to the other.
async function UfcVersionsSection({ edition, collection }: { edition: { id: string; playerName: string | null; setName: string | null }; collection: string }) {
  const { versions } = await fetchUfcVersions(edition).catch(() => ({ ok: false, versions: [] }))
  if (versions.length < 2) return null
  return (
    <VersionLadder title="Other Versions of This Moment" versions={versions} collection={collection}>
      Same Moment, minted twice: the Standard edition and a 1 of 1 Origin. Each has its own page, price and owner.
    </VersionLadder>
  )
}

function VersionLadder({ title, versions, collection, children }: { title: string; versions: AllDayVersion[]; collection: string; children: React.ReactNode }) {
  const widestMint = versions.reduce<number | null>((m, v) => (v.circulation != null && (m == null || v.circulation > m) ? v.circulation : m), null)
  return (
    <Section title={title}>
      <div className="rpc-mono" style={{ marginTop: -6, marginBottom: 10, fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.6 }}>
        {children}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))", gap: 10 }}>
        {versions.map((s) => (
          <Link
            key={s.externalId}
            href={editionHref(collection, s.externalId, s.id)}
            className="rpc-card"
            style={{ padding: 10, textDecoration: "none", color: "inherit", display: "block", border: s.isSelf ? "1px solid var(--rpc-red)" : "1px solid var(--rpc-border)" }}
          >
            <IpfsThumb src={proxyIpfsImageUrl(s.thumbnailUrl, 320)} alt={s.label} label={s.label} />
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 6, marginBottom: 4 }}>
              <span style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 14, color: s.isSelf ? "var(--rpc-red-text)" : "var(--rpc-text-primary)", letterSpacing: "0.04em", lineHeight: 1.2 }}>{s.label}</span>
              {s.isSelf && <span className="rpc-mono" style={{ fontSize: 9, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--rpc-red-text)" }}>viewing</span>}
            </div>
            <div className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-primary)" }}>
              {s.fmvUsd != null ? fmtUsd(s.fmvUsd) : <span style={{ color: "var(--rpc-text-muted)" }}>no FMV</span>}
              {isPremiumShown(s.premiumVsWidest) && widestMint != null && (
                <span title={`Priced at ${fmtMult(s.premiumVsWidest)} the /${fmtCount(widestMint)} version`} style={{ color: "var(--rpc-red-text)", fontWeight: 700, marginLeft: 6, fontSize: 10 }}>
                  {fmtMult(s.premiumVsWidest)} vs /{fmtCount(widestMint)}
                </span>
              )}
            </div>
            <div className="rpc-mono" style={{ fontSize: 10, color: "var(--rpc-text-secondary)", marginTop: 2 }}>
              {s.circulation != null ? `/${fmtCount(s.circulation)} mint` : "mint —"}
            </div>
          </Link>
        ))}
      </div>
    </Section>
  )
}

// Candy MLB (Top Shot parity, 2026-10-26): Top Shot's "Parallel Printings" ladder, built from
// Candy's shape (lib/candy/edition-printings.ts). A failed read or a one-printing player renders
// nothing; a failed FMV read keeps the ladder and shows "no FMV" (unknown), never $0.
async function CandyPrintingsSection({ editionId, collection }: { editionId: string; collection: string }) {
  const { printings } = await fetchCandyPrintings(editionId).catch(() => ({ ok: false, printings: [] }))
  if (printings.length < 2) return null
  return (
    <Section title="Parallel Printings">
      <div className="rpc-mono" style={{ marginTop: -6, marginBottom: 10, fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.6 }}>
        Same card, different printings — each is its own edition with its own serials and market.
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: 10 }}>
        {printings.map((s) => (
          <Link
            key={s.externalId}
            href={editionHref(collection, s.externalId, s.id)}
            className="rpc-card"
            style={{ padding: 10, textDecoration: "none", color: "inherit", display: "block", border: s.isSelf ? "1px solid var(--rpc-red)" : "1px solid var(--rpc-border)" }}
          >
            <IpfsThumb src={proxyIpfsImageUrl(s.thumbnailUrl, 320)} alt={s.label} label={s.label} />
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 6, marginBottom: 4 }}>
              <span style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 14, color: s.isSelf ? "var(--rpc-red-text)" : "var(--rpc-text-primary)", letterSpacing: "0.04em", lineHeight: 1.2 }}>{s.label}</span>
              {s.isSelf && <span className="rpc-mono" style={{ fontSize: 9, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--rpc-red-text)" }}>viewing</span>}
            </div>
            <div className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-primary)" }}>
              {s.fmvUsd != null ? fmtUsd(s.fmvUsd) : <span style={{ color: "var(--rpc-text-muted)" }}>no FMV</span>}
            </div>
            <div className="rpc-mono" style={{ fontSize: 10, color: "var(--rpc-text-secondary)", marginTop: 2 }}>
              {s.circulation != null ? `/${fmtCount(s.circulation)} mint` : "mint —"}
            </div>
          </Link>
        ))}
      </div>
    </Section>
  )
}

// Candy MLB (Top Shot parity, 2026-10-26): Magic Eden has no per-EDITION page, only
// a per-mint item page, so the edition-grain link is the cheapest listing the sweep
// re-saw in the last 12 h — the copy a buyer would click through to. Since
// 2026-12-06 that is the cheapest across Magic Eden and OpenSea, and the button names the venue. A failed read,
// or no live listing, renders nothing: the CTA never links an unconfirmed listing.
async function CandyFloorListingCta({ editionId, dbSlug, detail, fmvUsd }: { editionId: string; dbSlug: string; detail: EditionDetail; fmvUsd: number | null }) {
  const { listing } = await fetchCandyFloorListing(editionId).catch(() => ({ listing: null, ok: false }))
  if (!listing) return null
  return (
    <div style={{ marginTop: 14 }}>
      <TrackedOutboundLink
        href={listing.url}
        payload={{
          surface: "edition",
          collection: dbSlug,
          linkKind: "edition",
          destination: listing.venue === "opensea" ? "opensea_floor_listing" : "magic_eden_floor_listing",
          editionKey: detail.external_id,
          playerName: detail.player_name,
          setName: detail.set_name,
          tier: detail.tier,
          fmv: fmvUsd,
        }}
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          padding: "12px 20px",
          background: "transparent",
          color: "var(--rpc-red-text)",
          border: "1px solid var(--rpc-red)",
          borderRadius: 8,
          textDecoration: "none",
          fontFamily: "var(--font-display)",
          fontWeight: 800,
          fontSize: 14,
          letterSpacing: "0.1em",
          textTransform: "uppercase",
        }}
      >
        Cheapest listing on {listing.venue === "opensea" ? "OpenSea" : "Magic Eden"} · {fmtUsd(listing.priceUsd)} ↗
      </TrackedOutboundLink>
    </div>
  )
}

// Panini's market for this edition, from panini_card_serials (2026-09-27). Three
// states per list: a failed read says so; an empty read says what is empty; rows
// render. Never "No sales yet." — RPC does not record every Panini sale.
/** Absolute PT date for a coverage boundary — the reader's clock never enters render. */
function ptDateOf(iso: string): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return "—"
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles" }) + " PT"
}

function PaniniEditionMarketSection({
  serials,
  history,
}: {
  serials: { listed: PaniniSerialRow[] | null; sales: PaniniSerialRow[] | null }
  history: PaniniEditionSales
}) {
  const summary = summarizeEditionSales(history)
  const cell: React.CSSProperties = { padding: "6px 8px", fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-secondary)", borderBottom: "1px solid var(--rpc-border-subtle, var(--rpc-border))" }
  const head: React.CSSProperties = { ...cell, fontSize: 10, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }
  const serialLabel = (r: PaniniSerialRow) => (r.serial == null ? "—" : r.mintCap != null ? `#${r.serial}/${r.mintCap}` : `#${r.serial}`)
  const flagLabel = (r: PaniniSerialRow) => r.flags.map(notableTagLabel).join(", ")
  const note = (t: string) => (
    <div style={{ padding: "12px 14px", border: "1px dashed var(--rpc-border)", borderRadius: 6, color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 11 }}>{t}</div>
  )
  return (
    <>
      <Section title="Listed Now">
        <div className="rpc-mono" style={{ marginTop: -6, marginBottom: 10, fontSize: 11, color: "var(--rpc-text-muted)" }}>
          Serials listed on Panini&rsquo;s marketplace whose ask RPC re-read in the last {PANINI_ASK_CONFIRMED_DAYS} days, cheapest first.
        </div>
        {serials.listed === null
          ? note("Listings couldn't be loaded — refresh to try again.")
          : serials.listed.length === 0
            ? note(`No listing of this edition has been re-read in the last ${PANINI_ASK_CONFIRMED_DAYS} days.`)
            : (
              <div className="rpc-scroll-x" {...scrollRegion("Serials listed now")}>
                <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 380 }}>
                  <thead><tr><th scope="col" style={head}>Serial</th><th scope="col" style={head}>Ask</th><th scope="col" style={head}>Seen</th><th scope="col" style={head}>Special</th></tr></thead>
                  <tbody>
                    {serials.listed.map((r, i) => (
                      <tr key={`${r.serial}-${i}`}>
                        <td style={cell}>{serialLabel(r)}</td>
                        <td style={{ ...cell, color: "var(--rpc-text-primary)" }}>{fmtUsd(r.askUsd)}</td>
                        <td style={cell}>{r.seenAt ? relTime(r.seenAt) : "—"}</td>
                        <td style={cell}>{flagLabel(r) || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
      </Section>
      <Section title="Sales">
        <div className="rpc-mono" style={{ marginTop: -6, marginBottom: 10, fontSize: 11, color: "var(--rpc-text-muted)" }}>
          {history.coverage === null
            ? "Sales on record for this edition, newest first."
            : history.coverage.kind === "all"
              ? "Every sale of this edition is on record — newest first."
              : history.coverage.kind === "since"
                ? `Every sale since ${ptDateOf(history.coverage.since)} is on record; anything earlier shown here is partial. Newest first.`
                : "Sales on record so far, newest first — RPC keeps every sale it reads since Sep 28, and this edition's full recent history fills in when the walk next reads it."}
        </div>
        {summary && history.sales && history.sales.length > 0 ? (
          <div className="rpc-mono" data-testid="panini-sales-30d" style={{ marginBottom: 10, fontSize: 12, color: "var(--rpc-text-secondary)" }}>
            Last 30 days: {summary.complete30d ? "" : "at least "}
            {summary.sales30d.toLocaleString("en-US")} sale{summary.sales30d === 1 ? "" : "s"}
            {summary.median30dUsd != null ? ` · median ${fmtUsd(summary.median30dUsd)}` : ""}
            {summary.complete30d ? "" : " (not every sale of the window is on record yet)"}
          </div>
        ) : null}
        {history.sales && history.sales.length >= 2 ? <PaniniSalesChart sales={history.sales} coverage={history.coverage} /> : null}
        {history.sales === null
          ? note("Sales couldn't be loaded — refresh to try again.")
          : history.sales.length === 0
            ? note(
                history.coverage?.kind === "all"
                  ? "This edition has no recorded sale on Panini's marketplace."
                  : "RPC hasn't recorded a sale of this edition yet.",
              )
            : (
              <div className="rpc-scroll-x" {...scrollRegion("Recent sales")}>
                <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 380 }}>
                  <thead><tr><th scope="col" style={head}>Serial</th><th scope="col" style={head}>Sold for</th><th scope="col" style={head}>When</th><th scope="col" style={head}>Special</th></tr></thead>
                  <tbody>
                    {history.sales.slice(0, PANINI_SALES_TABLE_ROWS).map((r) => (
                      <tr key={`${r.sku}|${r.soldAt}`}>
                        <td style={cell}>{r.serial == null ? "—" : r.mintCap != null ? `#${r.serial}/${r.mintCap}` : `#${r.serial}`}</td>
                        <td style={{ ...cell, color: "var(--rpc-text-primary)" }}>{fmtUsd(r.amountUsd)}</td>
                        <td style={cell}>{relTime(r.soldAt)}</td>
                        <td style={cell}>{r.flags.map(notableTagLabel).join(", ") || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        {history.sales && history.sales.length > PANINI_SALES_TABLE_ROWS ? (
          <div className="rpc-mono" style={{ marginTop: 6, fontSize: 11, color: "var(--rpc-text-muted)" }}>
            Showing the latest {PANINI_SALES_TABLE_ROWS} of{" "}
            {(history.totalOnRecord ?? history.sales.length).toLocaleString("en-US")} sales on record; the chart plots up to {history.sales.length}.
          </div>
        ) : null}
      </Section>
    </>
  )
}

// Panini ↔ Top Shot parity (2026-10-25). Each read fails to its own "couldn't be loaded";
// see lib/panini/edition-extras.ts for what each one means and does not claim.
async function PaniniEditionExtrasSections({ externalId, collection }: { externalId: string; collection: string }) {
  const [offers, holders, packs, askHistory, specials] = await Promise.all([
    fetchPaniniEditionOffers(externalId).catch(() => ({ rows: null, serialsWithOffer: null })),
    fetchPaniniEditionHolders(externalId).catch(() => ({ ok: false, holders: null })),
    fetchPaniniEditionPacks(externalId).catch(() => ({ packs: null, productName: null, stillInPacks: null, fotlExclusive: false, productSetId: null })),
    fetchPaniniEditionAskHistory(externalId).catch(() => ({ rows: null })),
    fetchPaniniSpecialSerials(externalId).catch(() => ({ rows: null })),
  ])
  return (
    <>
      <PaniniAskHistorySection rows={askHistory.rows} />
      <PaniniOffersSection offers={offers} />
      <PaniniSpecialSerialsSection rows={specials.rows} />
      <PaniniHoldersSection ok={holders.ok} holders={holders.holders} />
      <PaniniProductPacksSection packs={packs} collection={collection} />
    </>
  )
}

// Rendered when get_edition_detail could not be READ — distinct from an edition
// that does not exist (that still 404s). Reports our failure and makes no claim
// about the edition's market.
function EditionUnavailable({ collection }: { collection: string; slug: string }) {
  return (
    <section style={{ minHeight: "60vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "48px 24px", gap: 16 }}>
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: "0.3em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>
        Edition unavailable
      </div>
      <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: "clamp(26px, 5vw, 42px)", letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: 0, textAlign: "center" }}>
        Couldn&rsquo;t load this edition
      </h1>
      <p style={{ color: "var(--rpc-text-secondary)", maxWidth: 520, textAlign: "center", margin: 0, lineHeight: 1.5 }}>
        The data didn&rsquo;t come back in time, so nothing is shown rather than a partial view.
        This is a problem on our side &mdash; it does not mean the edition is gone or unpriced. Reloading often works.
      </p>
      <a
        href={`/${collection}/collection`}
        style={{ marginTop: 8, padding: "10px 18px", border: "1px solid var(--rpc-red-border)", color: "var(--rpc-red-text)", background: "transparent", fontFamily: "var(--font-mono)", letterSpacing: "0.2em", textTransform: "uppercase", fontSize: 12, textDecoration: "none" }}
      >
        Browse collection
      </a>
    </section>
  )
}
