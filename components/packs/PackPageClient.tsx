'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { answerFor } from '@/lib/warmup/answer-for'
import { fetchAllPackRows } from '@/lib/packs/fetch-all-pack-rows'
import Link from 'next/link'
import PackTable, { type PackRow, type SortKey as TableSortKey } from './PackTable'
import GrailsView from './GrailsView'
import ChaseView from './ChaseView'
import { collectionHasDropPool } from '@/lib/packs/drop-pool'
import { useWarmCache } from '@/lib/warmup/WarmupContext'
import { topshotPackUrl, dapperMarketPackUrl } from '@/lib/pack-urls'
import { packEvBasis, derivePackAvailability } from '@/lib/pack-availability'
import { collectionHasPage } from '@/lib/collections'
import { accentFill, accentText, labelOn } from "@/lib/accent-text"

// Shared client component for the static pack pages (nba-top-shot,
// nfl-all-day). Renders /api/packs (pack_table_rows view) into the
// unified <PackTable/> with a filter strip: search, tier chips, type chips,
// price-range min/max, and the +EV / Has chasers / Almost-sold-out quick
// toggles. Sorts include the standard set plus three EV-cache-derived
// keys: pool depletion, packs remaining, and pack EV in absolute dollars.
//
// Golazos packs surface removed 2026-05-19 — Golazos EV pipeline has 0
// populated rows in pack_ev_latest; surface re-enables when that changes.

type SortKey =
  | 'display_price_asc'
  | 'value_ratio_desc'
  | 'ev_margin_pct_desc'
  | 'retail_price_asc'
  | 'title_asc'
  | 'pool_depletion_pct_desc'
  | 'total_unopened_asc'
  | 'pack_ev_dollar_desc'
  | 'grail_premium_desc'

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  // Headline RTR view (2026-06-02): cheapest BUYABLE pack first with EV
  // visible. displayPrice = live secondary ask > cached secondary_ask >
  // retail (computed in toPackRow). Client-only sort — not in /api/packs
  // ALLOWED_SORTS, so it's NOT added to SERVER_SORTS below.
  { key: 'display_price_asc', label: 'Cheapest pack ($)' },
  { key: 'value_ratio_desc', label: 'Value ratio' },
  { key: 'ev_margin_pct_desc', label: 'EV margin %' },
  // 'EV margin ($)', not 'Pack EV ($)': this key orders by packEvDollar, which is
  // gross EV MINUS the secondary ask. Under the old label the list led with a
  // $12.91-EV pack while a $179.98-EV pack sat far below (read live 2026-12-24).
  // The table's ACTUAL EV column header sorts by EV itself.
  { key: 'pack_ev_dollar_desc', label: 'EV margin ($)' },
  { key: 'grail_premium_desc', label: 'Grail premium (lottery shape)' },
  { key: 'retail_price_asc', label: 'Retail price (low→high)' },
  { key: 'pool_depletion_pct_desc', label: 'Pool depletion (high→low)' },
  { key: 'total_unopened_asc', label: 'Packs remaining (low→high)' },
  { key: 'title_asc', label: 'Title (A→Z)' },
]

interface ApiRow {
  dist_id: string
  title: string
  image_url: string | null
  tier: string
  pack_type: string | null
  slots: number | null
  retail_price_usd: number | null
  pack_ev: number | null
  gross_ev: number | null
  /** Typical Pull EV = slots × weighted-MEDIAN moment FMV over the remaining
   *  pool (vs gross_ev = weighted MEAN = "Actual EV"). TS complete/Atlas pools
   *  only; NULL elsewhere. The gap gross_ev − typical_ev is the grail premium. */
  typical_ev: number | null
  ev_margin_pct: number | null
  value_ratio: number | null
  fmv_coverage_pct: number | null
  depletion_pct: number | null
  /** Age of the read behind depletion_pct (pack_table_rows, branch-matched). */
  depletion_as_of?: string | null
  /** Pool-level depletion: % of the drop pool's SUPPLY already drawn (not editions sold out).
   *  Distinct from depletion_pct (sealed packs sold). */
  ev_depletion_pct: number | null
  /** Top Shot: the remaining mix is MEASURED to match launch (/api/packs, lib/packs/pool-skew.ts). */
  pool_mix_flat?: boolean
  /** Total editions in the EV calculation — a one-edition pool gets no depletion chip. */
  edition_count: number | null
  total_unopened: number | null
  is_rare_single_pack?: boolean | null
  /** Dual-price model (May 2026): primary retail when listing still live,
   *  secondary P2P low ask when collectors are reselling. The chosen EV
   *  anchor is marked by price_source. */
  primary_price?: number | null
  secondary_ask?: number | null
  price_source?: 'primary' | 'secondary' | 'min' | 'none' | null
  primary_available?: boolean | null
  secondary_available?: boolean | null
  /** Reality-adjusted EV from v_topshot_pack_ev_calibrated, merged by dist_id
   *  in /api/packs (Top Shot only). When calibration_applied is true these are
   *  the headline EV numbers (modeled blended toward realized pull value over
   *  ≥10 observed opens); otherwise they fall back to the modeled columns. */
  calibrated_gross_ev?: number | null
  calibrated_net_ev?: number | null
  calibrated_margin_pct?: number | null
  calibration_applied?: boolean | null
  /** NFL All Day only: when /api/packs overlays the odds/median-corrected EV
   *  from v_allday_pack_info, the gross_ev/pack_ev/value_ratio columns already
   *  carry the corrected numbers. low_confidence_ev flags packs whose corrected
   *  EV rests on stale/thin FMV (≥50% of value STALE/NO_DATA or coverage <70%). */
  low_confidence_ev?: boolean | null
  ev_method?: string | null
  /** Disney Pinnacle only (#157): the row is one sub-pool of a drop sold as a
   *  single pack; gross_ev/pack_ev/value_ratio are already the DROP's. */
  drop_title?: string | null
  drop_pools?: number | null
  pool_name?: string | null
  pool_share_pct?: number | null
  pool_gross_ev?: number | null
  sales_backed_ev?: number | null
  ask_value_share_pct?: number | null
  /** Top Shot sets this ("Moments that have never sold"); Pinnacle leaves it unset. */
  ask_value_unit?: string | null
  /** Set only when the EV beats the ask AND at least half of it rests on old sales (lib/packs/old-sale-share.ts). */
  old_sale_share_pct?: number | null
}

interface ApiResponse {
  rows: ApiRow[]
  total: number
  collection_slug: string
}

// Live pack listings shape — /api/pack-listings returns one row per distId
// with the current secondary low ask from Dapper Studio GraphQL
// (api.production.studio-platform.dapperlabs.com, NOT the CF-blocked
// public-api.nbatopshot.com). Top Shot only; the AllDay analogue is wired
// separately. See app/api/pack-listings/route.ts.
interface LiveListing {
  distId: string
  lowestAsk: number
  listingCount: number
  /** packListingId from Dapper Studio — the UUID used in
   *  https://nbatopshot.com/listings/p2p?packListingId=<uuid> to deep-link
   *  the user to the actual secondary marketplace listing on Top Shot.
   *  Returned by /api/pack-listings (TS only); AllDay analogue would need
   *  a per-collection URL template added to lib/collections.ts. */
  packListingId: string
}
interface LiveListingsResponse {
  listings: LiveListing[]
  cached?: boolean
  totalPacks?: number
  error?: string
}

interface Props {
  collection: 'nba-top-shot' | 'nfl-all-day' | 'disney-pinnacle' | 'laliga-golazos'
  tiers: string[]
  title: string
  accent?: string
}

function pctFraction(pct: number | null | undefined): number | null {
  if (pct == null || !Number.isFinite(pct)) return null
  return pct / 100
}

function toPackRow(
  r: ApiRow,
  collectionUrlSlug: string,
  liveOverlay: LiveListing | null,
): PackRow {
  // Live overlay path: when /api/pack-listings returned a current lowestAsk
  // for this distId, override secondary_ask AND recompute pack_ev,
  // ev_margin_pct, value_ratio against the live price so every sort that
  // depends on those fields reflects the live secondary marketplace. Anchor
  // for "best return" was the goal of this overlay — see Phase 3 of the
  // 2026-05-19 packs page cleanup. As of that cleanup the live overlay covers
  // both TS and AllDay; liveOverlay is null only on rows that aren't currently
  // listed on the secondary market.
  // Reality-adjusted (calibrated) EV is the headline when /api/packs merged a
  // v_topshot_pack_ev_calibrated row with calibration_applied=true (TS dists
  // with ≥10 observed opens). Otherwise fall back to the modeled columns. We
  // set grossEV from the calibrated gross so the live-overlay recompute below
  // also stays reality-adjusted.
  const calibrationApplied = r.calibration_applied === true
  const grossEV =
    calibrationApplied && r.calibrated_gross_ev != null
      ? Number(r.calibrated_gross_ev)
      : r.gross_ev == null
        ? null
        : Number(r.gross_ev)
  const cachedSecondary = r.secondary_ask == null ? null : Number(r.secondary_ask)

  let secondaryAsk = cachedSecondary
  let secondarySource: 'live' | 'cached' | null = cachedSecondary != null ? 'cached' : null
  let priceSource = r.price_source ?? null
  let secondaryAvailable = r.secondary_available ?? null

  if (liveOverlay && liveOverlay.lowestAsk > 0) {
    secondaryAsk = liveOverlay.lowestAsk
    secondarySource = 'live'
    secondaryAvailable = true
    // Pin priceSource to 'secondary' — we have a real live ask; the cached
    // 'primary'/'min' path rendered against stale (or never-populated) primary.
    priceSource = 'secondary'
  }

  // Verdict anchor (2026-07-07 reframe): Pack EV net $ / margin % compare grossEV
  // ONLY to the live secondary ask (live overlay, else the cached secondary_ask
  // when the pack is listed on secondary). Primary/retail price is NEVER the
  // anchor — when there is no secondary ask the row carries a gross EV but no net
  // verdict (packEvDollar / evMarginPct stay null → cells render "—").
  // evMarginPct is a FRACTION (0.12 = +12%); PackTable's fmtPct ×100s on display.
  const verdictAsk = secondaryAvailable === true && secondaryAsk != null && secondaryAsk > 0
    ? secondaryAsk : null
  const packEvDollar = grossEV != null && verdictAsk != null ? grossEV - verdictAsk : null
  const evMarginPct = packEvDollar != null && verdictAsk != null && verdictAsk > 0
    ? packEvDollar / verdictAsk : null

  // Typical Pull EV (2026-07-16): weighted-median pull value, ~ common floor.
  // Left orthogonal to the calibrated/corrected grossEV overlay per handoff —
  // it's a remaining-pool stat, not a realized-history correction. Grail premium
  // = Actual − Typical: how lottery-shaped the pack is.
  const typicalEv = r.typical_ev == null ? null : Number(r.typical_ev)
  const grailPremium =
    typicalEv != null && grossEV != null && grossEV > typicalEv
      ? grossEV - typicalEv
      : null

  return {
    id: r.dist_id,
    title: r.title ?? `Pack #${r.dist_id}`,
    thumbnailUrl: r.image_url,
    tier: (r.tier ?? 'common').toUpperCase(),
    slots: r.slots,
    packType: r.pack_type,
    price: r.retail_price_usd == null ? 0 : Number(r.retail_price_usd),
    grossEV,
    typicalEv,
    grailPremium,
    evMarginPct,
    fmvCoverage: pctFraction(r.fmv_coverage_pct),
    depletionPct: pctFraction(r.depletion_pct),
    depletionAsOf: r.depletion_as_of ?? null,
    poolDepletionPct: pctFraction(r.ev_depletion_pct),
    poolMixFlat: r.pool_mix_flat === true,
    editionCount: r.edition_count == null ? null : Number(r.edition_count),
    totalUnopened: r.total_unopened == null ? null : Number(r.total_unopened),
    packEvDollar,
    isRareSinglePack: r.is_rare_single_pack === true,
    detailHref: `/${collectionUrlSlug}/pack/dist/${r.dist_id}`,
    // Buy link — only set when we have a live overlay (so the listing is
    // confirmed active). The old ?packListingId= deep link is dead (TS rotated
    // the pattern May 2026, see lib/pack-urls.ts); use the centralized
    // /drop/<distId> builder so the URL shape lives in one place.
    // AllDay uses the browser-verified dapper.market deep link (the
    // nflallday.com/pack shape is still unverified — handoff 2026-06-09).
    buyUrl: (collectionUrlSlug === 'nba-top-shot' && liveOverlay?.packListingId)
      ? topshotPackUrl({ distId: r.dist_id, packListingUuid: liveOverlay.packListingId })
      : (collectionUrlSlug === 'nfl-all-day' && liveOverlay)
      ? dapperMarketPackUrl({ league: 'nfl', distId: r.dist_id })
      : null,
    primaryPrice: r.primary_price == null ? null : Number(r.primary_price),
    secondaryAsk,
    // displayPrice mirrors DualPriceCell's fallback chain so the Price column
    // sort matches what the user sees. Primary while inventory lasts, then
    // secondary, then retail. Null only when none of those are present.
    displayPrice: ((): number | null => {
      const primary = r.primary_price == null ? null : Number(r.primary_price)
      const primaryLive = r.primary_available === true && primary != null && primary > 0
      if (primaryLive) return primary
      if (secondaryAvailable === true && secondaryAsk != null && secondaryAsk > 0) return secondaryAsk
      const retail = r.retail_price_usd == null ? null : Number(r.retail_price_usd)
      return retail != null && retail > 0 ? retail : null
    })(),
    secondaryAskSource: secondarySource,
    secondaryListingCount: liveOverlay?.listingCount ?? null,
    priceSource,
    primaryAvailable: r.primary_available ?? null,
    secondaryAvailable,
    calibrationApplied,
    lowConfidenceEv: r.low_confidence_ev === true,
    oldSalePct: r.old_sale_share_pct ?? null,
    dropPool: r.drop_title && r.drop_pools != null && Number(r.drop_pools) >= 2
      ? {
          dropTitle: r.drop_title,
          pools: Number(r.drop_pools),
          poolName: r.pool_name ?? null,
          sharePct: r.pool_share_pct == null ? null : Number(r.pool_share_pct),
          poolEv: r.pool_gross_ev == null ? null : Number(r.pool_gross_ev),
        }
      : null,
    // Pinnacle: the basis FACT that most of the EV rests on asking prices
    // (shown as the "from asks" marker's title). No confidence framing.
    lowConfidenceTitle: r.ask_value_share_pct != null && Number(r.ask_value_share_pct) >= 50
      ? `${Math.round(Number(r.ask_value_share_pct))}% of this pack's EV rests on asking prices for ${r.ask_value_unit ?? 'pins that have barely traded'}${r.sales_backed_ev != null ? (Number(r.sales_backed_ev) === 0 ? '; none of it is backed by sales' : `; $${Number(r.sales_backed_ev).toFixed(2)} of it is backed by sales`) : ''}.`
      : null,
  }
}

/** How many of the folded (phone) filters are set — shown on the Filters button. */
export function activeFilterTotal(f: {
  tier: string; packType: string; posEvOnly: boolean; hasChasers: boolean; almostSoldOut: boolean
  showZeroValue: boolean; priceMinInput: string; priceMaxInput: string
}): number {
  return (
    (f.tier !== 'all' ? 1 : 0) + (f.packType !== 'all' ? 1 : 0) +
    (f.posEvOnly ? 1 : 0) + (f.hasChasers ? 1 : 0) + (f.almostSoldOut ? 1 : 0) + (f.showZeroValue ? 1 : 0) +
    (f.priceMinInput.trim() || f.priceMaxInput.trim() ? 1 : 0)
  )
}

function parsePriceInput(s: string): number | null {
  const t = s.trim()
  if (!t) return null
  const n = Number(t.replace(/[$,\s]/g, ''))
  return Number.isFinite(n) && n >= 0 ? n : null
}

export default function PackPageClient({ collection, tiers, title, accent = 'var(--rpc-red)' }: Props) {
  // View-mode toggle: "Standard" renders the existing pack_table_rows table
  // with all its filters; "Grails" swaps in <GrailsView/> which queries
  // pack_grail_metrics_mv for chase-led card rendering. State lives at the
  // top of the component so the standard-view filters stay mounted (and
  // thus don't reset) when the user toggles between modes.
  const [viewMode, setViewMode] = useState<'standard' | 'grails' | 'chase'>('standard')
  const [sort, setSort] = useState<SortKey>('display_price_asc')
  const [tier, setTier] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [packType, setPackType] = useState<string>('all')
  const [priceMinInput, setPriceMinInput] = useState('')
  const [priceMaxInput, setPriceMaxInput] = useState('')
  // Quick-toggle chips. NULL values on any of the underlying columns fail the
  // filter (do NOT pass through) — surfacing not-yet-computed packs in a
  // "+EV only" view would mislead.
  const [posEvOnly, setPosEvOnly] = useState(false)
  const [hasChasers, setHasChasers] = useState(false)
  const [almostSoldOut, setAlmostSoldOut] = useState(false)
  // Pinnacle: ~59/140 dists are $0 reward "Holiday Box" / airdrop packs with no
  // price AND no computed EV — honest to list but pure noise stacked at the
  // bottom of the board. Golazos is the same shape: ~208/224 dists carry no
  // computed EV (only ~16 priced dists resolve through the supply-weighted
  // pipeline). Hide the no-price/no-EV rows by default for both (TS/AllDay reward
  // handling is untouched), with a toggle to reveal.
  const isPinnacle = collection === 'disney-pinnacle'
  const isGolazos = collection === 'laliga-golazos'
  const hideZeroByDefault = isPinnacle || isGolazos
  const [showZeroValue, setShowZeroValue] = useState(false)
  // 2026-11-16: on a 390 px phone the tier / quick / type / price rows filled the whole
  // first screen, so the first pack sat below the fold. Below md they fold behind a
  // "Filters" button (search + sort stay up); desktop is unchanged.
  const [filtersOpen, setFiltersOpen] = useState(false)

  // Debounce search input → search state
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 300)
    return () => clearTimeout(t)
  }, [searchInput])

  // /api/packs accepts collection+sort+tier+search server-side. Sort keys
  // that aren't in /api/packs's ALLOWED_SORTS (the new pack-EV-derived ones)
  // are sorted client-side, so they all map to a single server fetch keyed
  // on value_ratio_desc to maximize cache reuse.
  const SERVER_SORTS = new Set(['value_ratio_desc', 'ev_margin_pct_desc', 'retail_price_asc', 'title_asc'])
  const serverSort = SERVER_SORTS.has(sort) ? sort : 'value_ratio_desc'
  const filterSuffix = (serverSort !== 'value_ratio_desc' || tier !== 'all' || search)
    ? ':' + serverSort + ':' + tier + ':' + search
    : ''
  const packsKey = 'pack-listings:' + collection + filterSuffix
  const packsFetcher = useCallback(async () => {
    // 2026-11-14 (packs review): the WHOLE board, page by page — lib/packs/fetch-all-pack-rows.ts.
    return fetchAllPackRows<ApiRow, ApiResponse & { error?: string }>(async (offset, limit) => {
      const params = new URLSearchParams({ collection, sort: serverSort, limit: String(limit), offset: String(offset) })
      if (offset > 0) params.set('count', '0') // only the first page's total is read
      if (tier !== 'all') params.set('tier', tier)
      if (search) params.set('search', search)
      const res = await fetch('/api/packs?' + params.toString())
      const json = (await res.json()) as ApiResponse & { error?: string }
      if (!res.ok) throw new Error(json.error || 'Failed to load packs')
      return json
    })
  }, [collection, serverSort, tier, search])

  const { data: packsData, dataKey: packsDataKey, loading: packsLoading, error: packsError } = useWarmCache<ApiResponse>(
    packsKey,
    packsFetcher,
    { ttlMs: 120_000 },
  )
  // 2026-11-14 (packs review): `data` keeps the PREVIOUS filter's rows while a new key loads — and
  // after it fails. Rows answer this board only when they were fetched for THIS key; otherwise the
  // table shows the loading / error state, never the old filter's packs under the new chip.
  const currentPacks = useMemo(() => answerFor(packsData, packsDataKey, packsKey), [packsData, packsDataKey, packsKey])
  const rows: ApiRow[] = currentPacks?.rows ?? []
  const total = currentPacks?.total ?? 0
  const loading = packsLoading
  const error = packsError ? (packsError instanceof Error ? packsError.message : String(packsError)) : ''

  // Live secondary-ask overlay. /api/pack-listings hits Dapper Studio
  // GraphQL with a PackNFT-scoped searchPackNftAggregation query
  // parametrized by collection. As of 2026-05-19 the route supports both
  // nba-top-shot and nfl-all-day. The endpoint caches server-side for
  // 2 min, so the useWarmCache TTL of 120s matches and we never thrash
  // the upstream. When the fetch fails (network blip, upstream timeout,
  // or the upstream returns no AllDay pack listings because there's no
  // active secondary market that minute) we silently fall back to the
  // cached secondary_ask from pack_table_rows — the table still renders,
  // sorts still work, just with stale prices.
  const liveListingsFetcher = useCallback(async (): Promise<LiveListingsResponse | null> => {
    // Only Top Shot + All Day have a Dapper Studio sealed-pack market. Asking
    // the route for any other collection is a guaranteed 400 — one console
    // error per /packs load on Golazos and Pinnacle (measured 2026-09-06) for
    // an answer we already know. Skip the request; the table renders from
    // pack_table_rows exactly as it does on a network blip.
    if (collection !== 'nba-top-shot' && collection !== 'nfl-all-day') return null
    const res = await fetch('/api/pack-listings?collection=' + encodeURIComponent(collection))
    if (!res.ok) {
      // Don't throw — degrade gracefully to cached. The 400 case
      // (collection not in COLLECTION_CONFIG) is intentional.
      return null
    }
    return (await res.json()) as LiveListingsResponse
  }, [collection])
  const { data: liveListingsData } = useWarmCache<LiveListingsResponse | null>(
    'pack-live-listings:' + collection,
    liveListingsFetcher,
    { ttlMs: 120_000 },
  )
  const liveOverlayMap = useMemo(() => {
    const m = new Map<string, LiveListing>()
    const list = liveListingsData?.listings ?? []
    for (const l of list) {
      if (l.distId && l.lowestAsk > 0) m.set(l.distId, l)
    }
    return m
  }, [liveListingsData])

  // Discover pack_type values present in the current result set so the chip
  // row only surfaces options that actually filter something (the column is
  // null for ~85% of TS rows; offering "all/pack/box/case" by default keeps
  // it useful without polluting collections that lack this dimension).
  const packTypeOptions = useMemo(() => {
    const seen = new Set<string>()
    for (const r of rows) {
      if (r.pack_type) seen.add(r.pack_type)
    }
    return Array.from(seen).sort()
  }, [rows])

  const filteredRows = useMemo(() => {
    const min = parsePriceInput(priceMinInput)
    const max = parsePriceInput(priceMaxInput)
    return rows.filter((r) => {
      if (packType !== 'all' && (r.pack_type ?? '') !== packType) return false
      if (min != null && (r.retail_price_usd == null || Number(r.retail_price_usd) < min)) return false
      if (max != null && (r.retail_price_usd == null || Number(r.retail_price_usd) > max)) return false
      // +EV only / Has chasers (2026-07-07 reframe): both judge grossEV against the
      // SECONDARY ASK, never retail — matching the row verdict. A pack with no
      // secondary ask has no verdict, so it fails both toggles (we never surface a
      // retail-based +EV). grossEV prefers the calibrated gross when applied.
      const filterGrossEv =
        r.calibration_applied === true && r.calibrated_gross_ev != null
          ? Number(r.calibrated_gross_ev)
          : r.gross_ev == null
            ? null
            : Number(r.gross_ev)
      const filterAsk = r.secondary_available === true && r.secondary_ask != null && Number(r.secondary_ask) > 0
        ? Number(r.secondary_ask) : null
      // +EV vs ask: gross sealed value exceeds what the pack resells for.
      if (posEvOnly && (filterGrossEv == null || filterAsk == null || filterGrossEv - filterAsk <= 0)) return false
      // …and not one resting on old sales: that is no reason to buy (2026-12-30).
      if (posEvOnly && r.old_sale_share_pct != null) return false
      // Has chasers proxy — gross EV ≥ secondary ask (EV ratio ≥ 1.0 vs the ask).
      if (hasChasers && (filterGrossEv == null || filterAsk == null || filterGrossEv / filterAsk < 1.0)) return false
      // Almost sold out — pool depletion ≥ 80%.
      if (almostSoldOut && (r.ev_depletion_pct == null || Number(r.ev_depletion_pct) < 80)) return false
      // Pinnacle $0 / reward-pack hide (default). A dist with no price AND no
      // computed EV is a Holiday Box / airdrop — de-clutter it unless opted in.
      if (hideZeroByDefault && !showZeroValue) {
        const noPrice = r.retail_price_usd == null || Number(r.retail_price_usd) === 0
        const noEv = r.gross_ev == null || Number(r.gross_ev) === 0
        if (noPrice && noEv) return false
      }
      return true
    })
  }, [rows, packType, priceMinInput, priceMaxInput, posEvOnly, hasChasers, almostSoldOut, hideZeroByDefault, showZeroValue])

  const packRows: PackRow[] = filteredRows.map((r) =>
    toPackRow(r, collection, liveOverlayMap.get(r.dist_id) ?? null),
  )
  const liveOverlayHits = packRows.reduce((n, r) => n + (r.secondaryAskSource === 'live' ? 1 : 0), 0)
  const tableSortDefault = tableSortFor(sort)
  const chipBase = 'rounded-lg px-2.5 py-1 text-xs font-semibold transition'
  const chipInactive = 'border border-[color:var(--rpc-border)] text-[color:var(--rpc-text-secondary)] hover:bg-[color:var(--rpc-surface-hover)]'

  const activeFilterCount = activeFilterTotal({ tier, packType, posEvOnly, hasChasers, almostSoldOut, showZeroValue, priceMinInput, priceMaxInput })

  return (
    <div className="mx-auto max-w-[1400px] px-3 py-4 md:px-6">
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-sm font-semibold text-[color:var(--rpc-text-primary)]">{title}</h1>
          <div className="text-xs text-[color:var(--rpc-text-muted)]">
            {loading ? 'Loading…' : packRows.length === total
              ? `${total.toLocaleString("en-US")} distributions`
              : `${packRows.length.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} distributions`}
            {/* Live overlay counter — only renders when at least one row in the
                currently-filtered view got a live secondary ask from
                /api/pack-listings. Helps the user trust the "best return"
                sort: rows with the green LIVE pip are anchored against the
                current Dapper Studio low ask, not the cron snapshot. */}
            {liveOverlayHits > 0 && (
              <span style={{ marginLeft: 8, color: accentText('#10B981'), fontFamily: 'var(--font-mono)', letterSpacing: '0.1em', fontSize: 10 }}>
                · {liveOverlayHits.toLocaleString("en-US")} LIVE
              </span>
            )}
          </div>
          {sort === 'display_price_asc' && !loading && (
            <div className="mt-0.5 text-[11px] text-[color:var(--rpc-text-muted)]">
              Sorted cheapest pack first — the EV columns flag a cheap +EV pack at a glance.
            </div>
          )}
        </div>
        {/* View-mode toggle. Grails mode reads pack_grail_metrics_mv via
            /api/packs/grails and ignores the standard-view filters. */}
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-0.5">
          {/* active button: label colour from labelOn() on accentFill() (2026-10-24 — white on Golazos' accent read 2.27:1) */}
          <button
            onClick={() => setViewMode('standard')}
            className={'rounded-md px-3 py-1 text-xs font-semibold uppercase tracking-wide transition ' + (viewMode === 'standard' ? '' : 'text-[color:var(--rpc-text-secondary)] hover:text-[color:var(--rpc-text-primary)]')}
            style={viewMode === 'standard' ? { backgroundColor: accentFill(accent), color: labelOn(accent) } : undefined}
          >
            Standard
          </button>
          {/* Grails reads pack_grail_metrics_mv, built from the drop pool: none for
              Pinnacle, whose grid could only say "No grail-bearing packs matched.
              Try lowering the filters" — so no toggle there (2026-10-19). */}
          {/* active button: label colour from labelOn() on accentFill() (2026-10-24 — white on Golazos' accent read 2.27:1) */}
          {collectionHasDropPool(collection) && <button
            onClick={() => setViewMode('grails')}
            className={'rounded-md px-3 py-1 text-xs font-semibold uppercase tracking-wide transition ' + (viewMode === 'grails' ? '' : 'text-[color:var(--rpc-text-secondary)] hover:text-[color:var(--rpc-text-primary)]')}
            style={viewMode === 'grails' ? { backgroundColor: accentFill(accent), color: labelOn(accent) } : undefined}
            title="Chase-led card grid powered by pack_grail_metrics_mv"
          >
            Grails
          </button>}
          {/* Chase left reads Dapper's live per-tier remaining counts (Atlas lane,
              topshot_atlas_dists) — Top Shot only; /api/packs/chase refuses any
              other collection rather than answer with Top Shot's dists (2026-11-01). */}
          {collection === 'nba-top-shot' && <button
            onClick={() => setViewMode('chase')}
            className={'rounded-md px-3 py-1 text-xs font-semibold uppercase tracking-wide transition ' + (viewMode === 'chase' ? '' : 'text-[color:var(--rpc-text-secondary)] hover:text-[color:var(--rpc-text-primary)]')}
            style={viewMode === 'chase' ? { backgroundColor: accentFill(accent), color: labelOn(accent) } : undefined}
            title="Where each drop's Legendary, Ultimate and Rare moments are still sealed, vs launch"
          >
            Chase left
          </button>}
        </div>
      </div>

      {viewMode === 'grails' && collectionHasDropPool(collection) && (
        <Suspense fallback={null}>
          <GrailsView collection={collection} accent={accent} />
        </Suspense>
      )}

      {viewMode === 'chase' && collection === 'nba-top-shot' && (
        <ChaseView collection={collection} accent={accent} />
      )}

      {viewMode === 'standard' && (
      <>
      {/* Filters strip */}
      <div className="mb-4 rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-3 space-y-3">
        {/* Row 1: search + sort */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search packs by name…"
            aria-label="Search packs"
            className="rounded-lg border border-[color:var(--rpc-border)] bg-[color:var(--rpc-surface-raised)] px-3 py-1.5 text-sm text-[color:var(--rpc-text-primary)] outline-none placeholder:text-[color:var(--rpc-text-muted)] flex-1 min-w-[200px]"
          />
          {/* min-w-0 / max-w-full on both: a <select>'s intrinsic width is its longest
              option and a flex item never shrinks below it, so this row widened a 320px
              phone's layout viewport to 335px (measured 10-31 on /nba-top-shot/packs). */}
          <div className="flex items-center gap-2 ml-auto min-w-0 max-w-full">
            <span className="text-[10px] uppercase tracking-wide text-[color:var(--rpc-text-muted)]">Sort</span>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              aria-label="Sort packs"
              className="min-w-0 max-w-full rounded-lg border border-[color:var(--rpc-border)] bg-[color:var(--rpc-surface-raised)] px-2 py-1.5 text-xs text-[color:var(--rpc-text-primary)] outline-none"
            >
              {SORT_OPTIONS.map(({ key, label }) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Phone only: the rows below fold behind this button. It says how many are set,
            so a narrowed list never looks like the whole catalogue. */}
        <button
          type="button"
          onClick={() => setFiltersOpen((v) => !v)}
          aria-expanded={filtersOpen}
          aria-controls="rpc-pack-filters"
          className="md:hidden w-full rounded-lg border border-[color:var(--rpc-border)] bg-[color:var(--rpc-surface-raised)] px-3 py-2 text-xs font-semibold uppercase tracking-wide text-[color:var(--rpc-text-secondary)] flex items-center justify-between"
        >
          <span>Filters{activeFilterCount > 0 ? ` · ${activeFilterCount} on` : ''}</span>
          <span aria-hidden>{filtersOpen ? '▲' : '▼'}</span>
        </button>

        <div id="rpc-pack-filters" className={(filtersOpen ? 'block' : 'hidden') + ' md:block space-y-3'}>
        {/* Row 2: tier chips */}
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[10px] uppercase tracking-wide text-[color:var(--rpc-text-muted)] mr-1">Tier</span>
          {/* active chip: label colour from labelOn() on accentFill() */}
          <button
            onClick={() => setTier('all')}
            className={chipBase + ' ' + (tier === 'all' ? '' : chipInactive)}
            style={tier === 'all' ? { backgroundColor: accentFill(accent), color: labelOn(accent) } : undefined}
          >
            All
          </button>
          {tiers.map((t) => (
            // active chip: label colour from labelOn() on accentFill()
            <button key={t} onClick={() => setTier(t)}
              className={chipBase + ' capitalize ' + (tier === t ? '' : chipInactive)}
              style={tier === t ? { backgroundColor: accentFill(accent), color: labelOn(accent) } : undefined}
            >
              {t.replace(/_/g, ' ')}
            </button>
          ))}
        </div>

        {/* Row 3: quick toggles — +EV / Has chasers / Almost sold out */}
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[10px] uppercase tracking-wide text-[color:var(--rpc-text-muted)] mr-1">Quick</span>
          {/* active chip: label colour from labelOn() on its fill */}
          <button
            onClick={() => setPosEvOnly((v) => !v)}
            className={chipBase + ' ' + (posEvOnly ? '' : chipInactive)}
            style={posEvOnly ? { backgroundColor: '#10B981', color: labelOn('#10B981') } : undefined}
            title="Gross EV exceeds the live secondary ask"
          >
            +EV only
          </button>
          {/* active chip: label colour from labelOn() on accentFill() */}
          <button
            onClick={() => setHasChasers((v) => !v)}
            className={chipBase + ' ' + (hasChasers ? '' : chipInactive)}
            style={hasChasers ? { backgroundColor: accentFill(accent), color: labelOn(accent) } : undefined}
            title="Gross EV ≥ secondary ask — proxy for chaser-heavy pools"
          >
            Has chasers <span className="ml-1 text-[9px]">(beta)</span>
          </button>
          {/* active chip: label colour from labelOn() on its fill */}
          <button
            onClick={() => setAlmostSoldOut((v) => !v)}
            className={chipBase + ' ' + (almostSoldOut ? '' : chipInactive)}
            style={almostSoldOut ? { backgroundColor: '#F97316', color: labelOn('#F97316') } : undefined}
            title="80% or more of the pack pool has already been pulled"
          >
            Almost sold out
          </button>
          {hideZeroByDefault && (
            <button
              /* active chip: label colour from labelOn() on its fill */
              onClick={() => setShowZeroValue((v) => !v)}
              className={chipBase + ' ' + (showZeroValue ? '' : chipInactive)}
              style={showZeroValue ? { backgroundColor: accentFill(accent), color: labelOn(accent) } : undefined}
              title="Show $0 reward / Holiday Box packs (no price, no computed EV) — hidden by default"
            >
              Show $0 / reward packs
            </button>
          )}
          {(posEvOnly || hasChasers || almostSoldOut) && (
            <button
              onClick={() => { setPosEvOnly(false); setHasChasers(false); setAlmostSoldOut(false) }}
              className="text-[10px] uppercase tracking-wide text-[color:var(--rpc-text-muted)] hover:text-[color:var(--rpc-text-primary)] ml-1"
            >
              Clear
            </button>
          )}
          {/* 2026-09-27 — only where this collection HAS a Pack Sniper, and to its
              own tab. The link went to /insights/pack-sniper on every collection,
              which serves Top Shot / All Day only and defaulted to Top Shot — so
              a Pinnacle or Golazos collector landed on another collection's packs.
              2026-12-21: the standalone board is retired (next.config.ts 308s it
              here); the full ranked list lives in the Sniper tab's Packs toggle,
              and each pack page carries its own row (PackPageSniper). */}
          {collectionHasPage(collection, 'pack-sniper') && (
            <Link
              href={`/${collection}/sniper?section=packs`}
              className="text-[10px] uppercase tracking-wide text-[color:var(--rpc-text-secondary)] hover:text-[color:var(--rpc-text-primary)] ml-auto"
              style={{ color: 'var(--rpc-red-text)' }}
            >
              Every listed pack, ranked by ask vs EV →
            </Link>
          )}
        </div>

        {/* Row 4: type chips + price range */}
        <div className="flex flex-wrap items-center gap-3">
          {packTypeOptions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[10px] uppercase tracking-wide text-[color:var(--rpc-text-muted)] mr-1">Type</span>
              {/* active chip: label colour from labelOn() on accentFill() */}
              <button
                onClick={() => setPackType('all')}
                className={chipBase + ' ' + (packType === 'all' ? '' : chipInactive)}
                style={packType === 'all' ? { backgroundColor: accentFill(accent), color: labelOn(accent) } : undefined}
              >
                All
              </button>
              {packTypeOptions.map((pt) => (
                // active chip: label colour from labelOn() on accentFill()
                <button key={pt} onClick={() => setPackType(pt)}
                  className={chipBase + ' capitalize ' + (packType === pt ? '' : chipInactive)}
                  style={packType === pt ? { backgroundColor: accentFill(accent), color: labelOn(accent) } : undefined}
                >
                  {pt}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2">
            <span className="text-[10px] uppercase tracking-wide text-[color:var(--rpc-text-muted)]">Price</span>
            <input
              value={priceMinInput}
              onChange={(e) => setPriceMinInput(e.target.value)}
              placeholder="Min"
              aria-label="Minimum pack price"
              inputMode="decimal"
              className="rounded-lg border border-[color:var(--rpc-border)] bg-[color:var(--rpc-surface-raised)] px-2 py-1.5 text-xs text-[color:var(--rpc-text-primary)] outline-none placeholder:text-[color:var(--rpc-text-muted)] w-20"
            />
            <span className="text-[10px] text-[color:var(--rpc-text-muted)]">–</span>
            <input
              value={priceMaxInput}
              onChange={(e) => setPriceMaxInput(e.target.value)}
              placeholder="Max"
              aria-label="Maximum pack price"
              inputMode="decimal"
              className="rounded-lg border border-[color:var(--rpc-border)] bg-[color:var(--rpc-surface-raised)] px-2 py-1.5 text-xs text-[color:var(--rpc-text-primary)] outline-none placeholder:text-[color:var(--rpc-text-muted)] w-20"
            />
            {(priceMinInput || priceMaxInput) && (
              <button
                onClick={() => { setPriceMinInput(''); setPriceMaxInput('') }}
                className="text-[10px] uppercase tracking-wide text-[color:var(--rpc-text-muted)] hover:text-[color:var(--rpc-text-primary)]"
              >
                Clear
              </button>
            )}
          </div>
        </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="mb-3 rounded-xl border border-red-900 bg-red-950/30 p-3 text-sm text-red-300">{error}</div>
      )}

      <PackTable
        rows={packRows}
        collection={collection}
        defaultSort={tableSortDefault.key}
        defaultDir={tableSortDefault.dir}
        emptyMessage={loading ? 'Loading packs…' : 'No packs match your filters.'}
      />

      <PackEvDisclosure collectionUrlSlug={collection} rows={packRows} />
      </>
      )}
    </div>
  )
}

// Align PackTable's internal default with the active sort key so the two
// don't fight each other on first paint. The four classic sorts map to
// existing PackTable columns; the three new EV-cache sorts map to PackRow
// fields that don't have dedicated columns yet — PackTable's comparator
// handles them via the raw [sortKey] lookup.
function tableSortFor(sort: SortKey): { key: TableSortKey; dir: 'asc' | 'desc' } {
  switch (sort) {
    case 'display_price_asc':
      return { key: 'displayPrice', dir: 'asc' }
    case 'value_ratio_desc':
    case 'ev_margin_pct_desc':
      return { key: 'evMarginPct', dir: 'desc' }
    case 'retail_price_asc':
      return { key: 'price', dir: 'asc' }
    case 'title_asc':
      return { key: 'title', dir: 'asc' }
    case 'pool_depletion_pct_desc':
      return { key: 'poolDepletionPct', dir: 'desc' }
    case 'total_unopened_asc':
      return { key: 'totalUnopened', dir: 'asc' }
    case 'pack_ev_dollar_desc':
      return { key: 'packEvDollar', dir: 'desc' }
    case 'grail_premium_desc':
      return { key: 'grailPremium', dir: 'desc' }
  }
}

// Two things the board asserts implicitly and must state explicitly.
//
// 1. THE POOL THE EV WAS COMPUTED OVER. Top Shot prices off the pool that is
//    LEFT, and since 2026-12-29 so does All Day wherever Atlas lists the whole
//    drop; Golazos prices off the ORIGINAL minted supply, because its remaining
//    pool has never been decremented. Those are different claims and the stronger one was being
//    published without qualification.
//
// 2. HOW MANY OF THESE PACKS ANYONE CAN ACTUALLY BUY. Every All Day, Golazos
//    and Pinnacle pack EV on the site describes a pack that is neither on sale
//    nor listed. Per-row badges say so; this says it once for the whole board so
//    a reader knows before scanning it.
function PackEvDisclosure({
  collectionUrlSlug,
  rows,
}: {
  collectionUrlSlug: string
  rows: PackRow[]
}) {
  const basis = packEvBasis(collectionUrlSlug)
  // `!historical`, NOT `status !== 'retired'`. Availability is unmeasured on
  // 3,883 of 4,596 rows; those report status 'unknown', and the old literal
  // comparison would have counted every one of them as "currently buyable".
  const buyable = rows.filter(
    (r) =>
      !derivePackAvailability({
        primary_available: r.primaryAvailable,
        secondary_available: r.secondaryAvailable,
      }).historical,
  ).length
  if (!basis && rows.length === 0) return null
  return (
    <div
      className="mt-3 rounded-lg p-3 text-[11px] leading-relaxed"
      style={{
        border: '1px solid var(--rpc-border)',
        background: 'var(--rpc-surface)',
        color: 'var(--rpc-text-secondary)',
        fontFamily: 'var(--font-mono)',
      }}
    >
      {rows.length > 0 && (
        <div>
          <strong style={{ color: 'var(--rpc-text-primary)' }}>
            {buyable} of {rows.length}
          </strong>{' '}
          {rows.length === 1 ? 'pack shown is' : 'packs shown are'} currently buyable — on sale or with a
          live secondary listing. For the rest we either know they are not for sale or have no
          availability record at all, so their expected value is a record of what the pack held, not a
          buying opportunity.
        </div>
      )}
      {basis && (
        <div className={rows.length > 0 ? 'mt-1.5' : undefined}>
          <strong style={{ color: 'var(--rpc-text-primary)' }}>EV basis: {basis.label}.</strong>{' '}
          {basis.note}
        </div>
      )}
    </div>
  )
}
