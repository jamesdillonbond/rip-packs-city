"use client"

import WalletReadNote from "@/components/wallet/WalletReadNote"
import { askWalletRead } from "@/lib/wallet-search/ask-wallet-read"
import Link from "next/link"
import { editionRouteHref } from "@/lib/entity-href"
import { ArrowUpRight } from "lucide-react"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { Suspense, useCallback, useEffect, useMemo, useState, useRef } from "react"
import {
  PieChart, Pie, Cell, Tooltip as ReTooltip, Legend, ResponsiveContainer,
  LineChart, Line, XAxis, YAxis, CartesianGrid,
  AreaChart, Area, BarChart, Bar,
} from "recharts"
import { getCollection, toDbSlug, collectionHasLocking } from "@/lib/collections"
import { isCadenceAddress } from "@/lib/address"
import { marketWalletHref } from "@/lib/analytics/wallet-href"
import { MarketplaceStatusBanner } from "@/components/marketplace-status"
import { analyticsSeriesLabel } from "@/lib/series-label"
import { pivotDailyTier, pivotDailySeries } from "@/lib/analytics-pivot"
import {
  buildVolumeByTier,
  aggregateMarketplaceDaily,
  buildSeriesVolumeBars,
  enrichMarketplaceRows,
  computeAcquisitionBreakdown,
} from "@/lib/analytics/shape"
import { pickEmpty } from "@/lib/schonely"
import { fetchJson } from "@/lib/analytics/fetch-json"
import TopBuyers from "@/components/analytics/TopBuyers"
import HeldTimeDistributionCard from "@/components/analytics/HeldTimeDistributionCard"
import CostBasisCard from "@/components/analytics/CostBasisCard"
import SalesHistoryCard from "@/components/analytics/SalesHistoryCard"
import OffersHistoryCard from "@/components/analytics/OffersHistoryCard"
import { getEntityLabels } from "@/lib/entity-labels"
import { MARKET_PERIODS, THIN_30D_SALES, effectiveMarketPeriod, isThinThirtyDayAnswer, marketPeriodPhrases, type MarketPeriod } from "@/lib/analytics/market-period"
import CrossCollectionHoldingsCard from "@/components/analytics/CrossCollectionHoldingsCard"
import { useOwnFlowWallet } from "@/lib/hooks/useOwnFlowWallet"
import { fmt, fmtUsd, shortAddr, relativeDate, shortSlug } from "@/lib/analytics/format"
import { classifyTopshotCensus, parseTopshotCensus, topshotCensusWindow } from "@/lib/analytics/topshot-listed-census"
import { classifyTsOrderbook, TS_ORDERBOOK_STALE_LABEL, tsOrderbookStaleBody, TS_ORDERBOOK_UNKNOWN_LABEL, TS_ORDERBOOK_UNKNOWN_BODY } from "@/lib/analytics/ts-orderbook-freshness"
import { accentText, labelOn, accentFill } from "@/lib/accent-text"
import { scrollRegion } from "@/lib/a11y/scroll-region"

// ── Slug mapping ────────────────────────────────────────────────────────────
// URL slug ("nba-top-shot") → RPC short slug ("topshot") used by the
// /api/analytics/* endpoints. Distinct from SLUG_TO_DB_SLUG (long form
// "nba_top_shot") which is what the sales/editions tables persist.
// URL_TO_SHORT_SLUG / shortSlug extracted to @/lib/analytics/format (imported above).

// ── Types ───────────────────────────────────────────────────────────────────
type MarketplaceBreakdown = {
  topshot?: { count: number; total_spent: number; avg_price: number } | null
  flowty?: { count: number; total_spent: number; avg_price: number } | null
  summary?: { total_purchases?: number; total_spent?: number; flowty_pct?: number; topshot_pct?: number } | null
  [k: string]: unknown
}

type AnalyticsResponse = {
  wallet: string
  acquisition: {
    pack_pull_count: number
    marketplace_count: number
    challenge_reward_count: number
    gift_count: number
    trade_count?: number
    total_tracked: number
  } | null
  locked: {
    locked_count: number
    unlocked_count: number
    locked_fmv: number
    unlocked_fmv: number
    // Optional: an older deployment of /api/analytics does not send these.
    // Treated as 0 below, which renders no disclosure — the pre-#112
    // behaviour — rather than a confident zero dressed as a measurement.
    lock_unknown_count?: number
    lock_unknown_fmv?: number
  }
  tiers: Array<{ tier: string; count: number; fmv: number }>
  series: Array<{ label: string; seriesNumber: number; count: number; fmv: number }>
  confidence: Record<string, number>
  total_fmv: number
  total_moments: number
  portfolio_clarity_score: number
  // 2026-09-28 — optional: an older deployment of /api/analytics omits them.
  /** The acquisition read FAILED (distinct from `acquisition: null` = not tracked). */
  acquisition_failed?: boolean
  /** The wallet's size per the source, and whether the figures cover only part of it. */
  moments_total?: number
  truncated?: boolean
}

type TopSale = {
  price_usd: number
  sold_at: string
  serial_number: number | null
  marketplace: string | null
  player_name: string | null
  set_name: string | null
  tier: string | null
  circulation_count: number | null
}

type TierAnalyticsRow = {
  tier: string
  sale_count: number
  volume: number
  avg_price: number
  min_price: number
  max_price: number
}

type TopEditionRow = {
  player_name: string | null
  set_name: string | null
  tier: string | null
  circulation_count: number | null
  sale_count: number
  volume: number
  avg_price: number
}

type DailyTierRow = {
  date: string
  tier: string
  sale_count: number
  volume: number
  avg_price: number
}

type BadgePremiumRow = {
  tier: string
  badged_avg: number
  badged_sales: number
  unbadged_avg: number
  unbadged_sales: number
  premium_pct: number
}

type SeriesAnalyticsRow = {
  series: number | null
  series_name?: string | null
  sale_count: number
  volume: number
  avg_price: number
  max_sale: number
}

type DailySeriesRow = {
  date: string
  series: number | null
  series_name?: string | null
  sale_count: number
  volume: number
}

type PlayerSearchRow = {
  player_name: string | null
  set_name: string | null
  tier: string | null
  series: number | null
  sale_count: number
  volume: number
  avg_price: number
  min_price: number
  max_price: number
  edition_key?: string | null
}

type MarketAnalyticsResponse = {
  period: string
  startDate: string
  endDate: string
  totals: { totalSales: number; totalVolume: number }
  daily: Array<{ date: string; marketplace: string; saleCount: number; volume: number }>
  topSales?: TopSale[]
  tierAnalytics?: TierAnalyticsRow[]
  topEditions?: TopEditionRow[]
  dailyTierVolume?: DailyTierRow[]
  badgePremium?: BadgePremiumRow[]
  seriesAnalytics?: SeriesAnalyticsRow[]
  dailySeriesVolume?: DailySeriesRow[]
  playerSearch?: PlayerSearchRow[]
  /**
   * Panel keys whose READ FAILED, from /api/market-analytics. Always present on
   * a 200 from that route, so an empty array is a POSITIVE statement that every
   * panel it attempted was read — not merely the absence of a key.
   */
  degraded?: string[]
  periodComparison?: {
    current?: { volume?: number; sales?: number; avgPrice?: number; uniqueEditions?: number }
    previous?: { volume?: number; sales?: number; avgPrice?: number; uniqueEditions?: number }
    changes?: { volumePct?: number | null; salesPct?: number | null; avgPricePct?: number | null; uniqueEditionsPct?: number | null }
  } | null
}

// New card types — strongly typed where possible, otherwise unknown-cast at fetch.
type ListingsSummaryResponse = {
  topshot_orderbook?: {
    count?: number
    median_ask_usd?: number
    p90_ask_usd?: number
    locked_count?: number
    // Provenance the block publishes about itself (2026-09-20). `age_hours` is
    // computed server-side so the first render is anchored to a prop rather
    // than a clock (React #418), and is null when the RPC learned no age at
    // all — which classifyTsOrderbook reads as `unknown`, never as fresh.
    newest_ingested_at?: string | null
    age_hours?: number | null
  } | null
  // Top Shot's own listed counts, summed, with their coverage (2026-12-18). Read ONLY through
  // parseTopshotCensus / classifyTopshotCensus — `null` is a failed read, not a zero.
  topshot_listed_census?: unknown
  marketplace_listings?: Array<{
    collection: string
    count?: number
    median_ask_usd?: number
    p90_ask_usd?: number
    avg_ask_usd?: number
  }> | null
  as_of?: string
}

type PacksSummaryResponse = {
  collections?: Record<string, {
    packs_tracked?: number
    sellable?: number
    positive_ev_packs?: number
    avg_value_ratio?: number
    median_pack_price?: number
  }>
  as_of?: string
}

type LeaderboardRow = {
  rank: number
  addr: string
  username?: string | null
  sale_count: number
  total_volume_usd: number
  avg_price_usd: number
  is_returning?: boolean
}

const TIER_COLOR: Record<string, string> = {
  ULTIMATE: "var(--tier-ultimate)",
  LEGENDARY: "var(--tier-legendary)",
  RARE: "var(--tier-rare)",
  FANDOM: "var(--tier-fandom)",
  COMMON: "var(--tier-common)",
}

// Hex tier colors required by recharts SVG rendering — CSS vars can't be read
// from SVG attributes, so charts must use literal hex. Non-chart UI uses
// TIER_COLOR (var(--tier-*)) tokens.
const TIER_HEX: Record<string, string> = {
  ULTIMATE: "#FFD700",
  LEGENDARY: "#A855F7",
  RARE: "#3B82F6",
  FANDOM: "#22C55E",
  COMMON: "#6B7280",
}

// 2026-11-17: recharts colours a bare <Legend />'s TEXT with the series hue, and the ULTIMATE gold
// (#FFD700) read at 1.31:1 on the light canvas (/nfl-all-day/analytics). The swatch keeps the hue; the
// label takes the theme-aware secondary text colour, as the volume-by-tier pie's legend already did.
function legendLabel(value: string) {
  return <span style={{ color: "var(--rpc-text-secondary)" }}>{value}</span>
}

const SERIES_COLORS = ["#14B8A6", "#A855F7", "#F59E0B", "#3B82F6", "#EF4444", "#22C55E", "#F472B6", "#EAB308", "#60A5FA"]

// MARKETPLACE_LABEL / MARKETPLACE_COLOR / marketplaceLabel / marketplaceColor
// extracted to @/lib/analytics/format (imported above). brand-exception: the
// color palette is consumed by recharts <Cell fill> (SVG attr, no CSS-var
// resolution); the non-red entries are deliberate per-marketplace hues.

// seriesLabel extracted to @/lib/series-label (imported below).

// pivotDailySeries extracted to @/lib/analytics-pivot (imported below).

// pivotDailyTier extracted to @/lib/analytics-pivot (imported below).

// ── Reusable atoms ──────────────────────────────────────────────────────────

/**
 * The failed-vs-empty split for a /api/market-analytics SUB-panel.
 *
 * 🚨 Every one of these panels rendered the literal string "No data" when its
 * array was empty — and until 2026-09-04 that array was ALSO empty when the
 * panel's RPC had FAILED, because the route published `res.data ?? []` with the
 * error going only to a lambda `console.log`. So a failed read asserted "No
 * data" about a query that never ran.
 *
 * ⚠ This is the SUB-panel case of the same defect deep-audit D12 fixed one level
 * up: `marketFailed` already covers the whole call failing. It could not cover a
 * 200 whose individual legs failed, because the response had no way to say so.
 *
 * ⛔ "No data" must stay the copy for a MEASURED empty. Saying "couldn't load"
 * when the market is merely quiet is the same defect pointed the other way.
 */
function PanelEmpty({ degraded }: { degraded?: boolean }) {
  return (
    <div className="py-8 text-center text-sm text-[color:var(--rpc-text-muted)]">
      {degraded ? "Couldn't load this panel" : "No data"}
    </div>
  )
}

/** True only when the route NAMED this panel as one it could not read. */
function panelFailed(md: MarketAnalyticsResponse | null | undefined, key: string): boolean {
  return Array.isArray(md?.degraded) && md.degraded.includes(key)
}

function ChangeBadge({ pct }: { pct: number | null | undefined }) {
  // An UNKNOWN change (no comparison read yet, or none available) is "—", not
  // "— 0%": a measured 0% and an unmeasured one used to share one badge
  // (2026-09-25). A genuine 0.0% keeps its number.
  if (pct == null || !Number.isFinite(pct)) {
    return <span className="text-[10px] text-[color:var(--rpc-text-muted)]">—</span>
  }
  if (pct === 0) {
    return <span className="text-[10px] text-[color:var(--rpc-text-muted)]">— 0%</span>
  }
  const up = pct > 0
  const color = up ? "var(--rpc-success)" : "var(--rpc-red)"
  const arrow = up ? "▲" : "▼"
  return (
    <span className="text-[11px]" style={{ color: accentText(color), fontFamily: "var(--font-mono)" }}>
      {arrow} {Math.abs(pct).toFixed(1)}%
    </span>
  )
}

function KpiCard(props: { label: string; value: string; pct?: number | null; period: string }) {
  return (
    <div className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
      <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">{props.label}</div>
      <div className="mt-1 text-2xl font-black text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-mono)" }}>{props.value}</div>
      <div className="mt-1 flex items-center gap-2">
        <ChangeBadge pct={props.pct} />
        <span className="text-[9px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">vs {marketPeriodPhrases(props.period).versus}</span>
      </div>
    </div>
  )
}

function HeaderChips({ short }: { short: string }) {
  const chips: Array<{ href: string; label: string }> = [
    { href: `/analytics/sales?collections=${short}`, label: "Sales" },
    { href: `/analytics/listings?collections=${short}`, label: "Listings" },
    { href: "/analytics/wallets", label: "Wallets" },
  ]
  return (
    <div className="mb-4 flex flex-wrap gap-2">
      {chips.map((c) => (
        <Link
          key={c.href}
          href={c.href}
          className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] uppercase tracking-widest transition-colors"
          style={{
            border: "1px solid var(--rpc-border)",
            color: "var(--rpc-text-secondary)",
            background: "var(--rpc-surface)",
            fontFamily: "var(--font-display)",
          }}
        >
          {c.label}
          <ArrowUpRight size={11} />
        </Link>
      ))}
    </div>
  )
}

function TabNav({ active, onChange }: { active: "market" | "portfolio"; onChange: (t: "market" | "portfolio") => void }) {
  const Tab = ({ k, label }: { k: "market" | "portfolio"; label: string }) => {
    const isActive = active === k
    return (
      <button
        type="button"
        onClick={() => onChange(k)}
        className="relative px-4 py-2 text-[12px] uppercase tracking-widest"
        style={{
          fontFamily: "var(--font-display)",
          color: isActive ? "var(--rpc-text-primary)" : "var(--rpc-text-muted)",
          borderBottom: isActive ? "2px solid var(--rpc-red)" : "2px solid transparent",
        }}
      >
        {label}
      </button>
    )
  }
  return (
    <div className="mb-6 flex border-b border-[color:var(--rpc-border)]">
      <Tab k="market" label="Market" />
      <Tab k="portfolio" label="Portfolio" />
    </div>
  )
}

// ── Marketplace breakdown card (kept) ───────────────────────────────────────

function MarketplaceBreakdownCard({
  rows,
  loading,
  failed,
  splitFailed,
  period,
}: {
  rows: Array<{ marketplace: string; volume: number; transactions: number }>
  loading: boolean
  failed: boolean
  /** All Day only: the totals were read, the split by listing / offer / buyback was not. */
  splitFailed: boolean
  period: string
}) {
  const enriched = enrichMarketplaceRows(rows)

  return (
    <section className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
      <h2 className="mb-3 text-lg uppercase tracking-widest text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-display)" }}>
        Marketplace Breakdown <span className="ml-1 text-[10px] tracking-widest text-[color:var(--rpc-text-muted)]">/ {marketPeriodPhrases(period).heading}</span>
      </h2>
      {loading ? (
        <div className="h-48 animate-pulse rounded bg-[var(--rpc-surface)]" />
      ) : failed ? (
        <div className="py-8 text-center text-sm text-[color:var(--rpc-text-muted)]">Couldn&rsquo;t load the marketplace breakdown.</div>
      ) : enriched.length === 0 ? (
        <div className="py-8 text-center text-sm text-[color:var(--rpc-text-muted)]">No marketplace activity {marketPeriodPhrases(period).emptyTail}.</div>
      ) : enriched.length === 1 ? (
        <div
          // flex-wrap (2026-10-26): label + "Volume · sales · 100%" did not wrap, and at 320px a
          // phone widened its layout viewport to 365px for this one row.
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[color:var(--rpc-border)] bg-[var(--rpc-black)]/30 p-3"
          style={{ fontFamily: "var(--font-mono)" }}
        >
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: enriched[0].color }} />
            <span className="text-sm font-semibold text-[color:var(--rpc-text-primary)]">{enriched[0].label}</span>
            {splitFailed ? null : (
              <span className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">single source</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[11px] text-[color:var(--rpc-text-secondary)]">
            <span>Volume {fmt(enriched[0].volume)}</span>
            <span className="text-[color:var(--rpc-text-muted)]">·</span>
            <span>{enriched[0].transactions.toLocaleString("en-US")} sales</span>
            <span className="text-[color:var(--rpc-text-muted)]">·</span>
            <span style={{ color: accentText(enriched[0].color) }} className="font-bold">100%</span>
          </div>
          {splitFailed ? (
            <p className="w-full text-xs text-[color:var(--rpc-text-muted)]">
              Couldn&rsquo;t load the split by listings, accepted offers and pack buybacks for this period. The total includes all three.
            </p>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="h-72" style={{ fontFamily: "var(--font-mono)" }}>
            <div className="mb-1 text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">USD volume</div>
            <ResponsiveContainer>
              <BarChart data={enriched} margin={{ top: 10, right: 16, bottom: 30, left: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                <XAxis dataKey="label" tick={{ fill: "#a1a1aa", fontSize: 10 }} interval={0} angle={-15} textAnchor="end" height={50} />
                <YAxis tick={{ fill: "#a1a1aa", fontSize: 10 }} tickFormatter={(v) => fmt(Number(v))} />
                <ReTooltip
                  contentStyle={{ background: "#09090b", border: "1px solid #27272a", fontFamily: "var(--font-mono)" }} labelStyle={{ color: "#e4e4e7" }}
                  formatter={(v) => [fmtUsd(Number(v)), "Volume"] as [string, string]}
                />
                <Bar dataKey="volume" radius={[4, 4, 0, 0]}>
                  {enriched.map((r) => (
                    <Cell key={r.marketplace} fill={r.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="h-72" style={{ fontFamily: "var(--font-mono)" }}>
            <div className="mb-1 text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">Transactions</div>
            <ResponsiveContainer>
              <BarChart data={enriched} margin={{ top: 10, right: 16, bottom: 30, left: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                <XAxis dataKey="label" tick={{ fill: "#a1a1aa", fontSize: 10 }} interval={0} angle={-15} textAnchor="end" height={50} />
                <YAxis tick={{ fill: "#a1a1aa", fontSize: 10 }} tickFormatter={(v) => Number(v).toLocaleString("en-US")} />
                <ReTooltip
                  contentStyle={{ background: "#09090b", border: "1px solid #27272a", fontFamily: "var(--font-mono)" }} labelStyle={{ color: "#e4e4e7" }}
                  formatter={(v) => [Number(v).toLocaleString("en-US"), "Sales"] as [string, string]}
                />
                <Bar dataKey="transactions" radius={[4, 4, 0, 0]}>
                  {enriched.map((r) => (
                    <Cell key={r.marketplace} fill={r.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
      {enriched.length >= 2 && (
        <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-[color:var(--rpc-text-secondary)]" style={{ fontFamily: "var(--font-mono)" }}>
          {enriched.map((r) => (
            <span key={r.marketplace} className="inline-flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: r.color }} />
              <span className="text-[color:var(--rpc-text-primary)]">{r.label}</span>
              <span className="text-[color:var(--rpc-text-muted)]">{fmt(r.volume)}</span>
              <span className="text-[color:var(--rpc-text-muted)]">·</span>
              <span className="text-[color:var(--rpc-text-muted)]">{r.volumePct.toFixed(1)}% vol</span>
              <span className="text-[color:var(--rpc-text-muted)]">·</span>
              <span className="text-[color:var(--rpc-text-muted)]">{r.txPct.toFixed(1)}% tx</span>
            </span>
          ))}
        </div>
      )}
    </section>
  )
}

// ── New cards ───────────────────────────────────────────────────────────────

function OrderBookCard({ short }: { short: string }) {
  const [data, setData] = useState<ListingsSummaryResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setFailed(false)
    fetch(`/api/analytics/listings/summary?collections=${encodeURIComponent(short)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (cancelled) return
        // ⚠ A non-2xx (503 statement timeout under saturation) and a thrown
        // fetch both land with no data. Rendering that as the empty state makes
        // a positive claim about the MARKET out of OUR outage. Mirrors the
        // marketFailed pattern already used further down this file.
        if (j) setData(j as ListingsSummaryResponse)
        else setFailed(true)
      })
      .catch(() => { if (!cancelled) setFailed(true) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [short])

  const orderbook = data?.topshot_orderbook
  // Audit 2026-05-20: marketplace_listings can arrive as {} (not []) from the
  // analytics_listings_summary RPC; guard the shape so .find never throws.
  const marketplaceListings = data?.marketplace_listings
  const fromMarket = Array.isArray(marketplaceListings)
    ? marketplaceListings.find((m) => (m.collection || "").toLowerCase() === short)
    : undefined
  // For Top Shot prefer the orderbook block (locked-aware); for others read from marketplace_listings.
  const isTs = short === "topshot"
  // Provenance is deliberately independent of the fetch outcome: a SUCCESSFUL
  // read of a STALE book still must not render as depth (D12b). What changed on
  // 2026-09-20 is WHERE that judgement comes from — the block's own published
  // `age_hours`, not a hardcoded retirement date that could not notice its
  // premise had expired. `ts_listings` was rewired to the Atlas firehose on
  // 2026-09-07 and is rebuilt every ~2 min; the old constant suppressed 60k
  // live rows for 13 days. Non-Top-Shot collections read `marketplace_listings`
  // and are untouched by this gate.
  const tsProvenance = isTs ? classifyTsOrderbook(orderbook?.age_hours) : "fresh"
  const count = isTs ? (orderbook?.count ?? 0) : (fromMarket?.count ?? 0)
  const median = isTs ? (orderbook?.median_ask_usd ?? null) : (fromMarket?.median_ask_usd ?? null)
  const p90 = isTs ? (orderbook?.p90_ask_usd ?? null) : (fromMarket?.p90_ask_usd ?? null)
  // Top Shot's OWN count of copies listed, summed (2026-12-18). Independent of the 24 h window
  // above, so it is shown under whichever branch that window lands in — but only as a WHOLE
  // total (lib/analytics/topshot-listed-census.ts). Partial, failed and absent all show nothing
  // here: this card's headline is the window, and a half-read sum beside it would read as depth.
  const census = isTs ? parseTopshotCensus(data?.topshot_listed_census) : null
  const censusWhole = census != null && classifyTopshotCensus(census) === "whole"
  // "editions" is the right noun here and is not the shared cards' {countNoun}: this line renders
  // for Top Shot ONLY (census is null elsewhere), and Top Shot's count is per edition.
  const censusCopies = census ? census.copies_listed.toLocaleString("en-US") : ""
  const censusEditions = census ? census.editions_listed.toLocaleString("en-US") : ""

  return (
    <div className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
      <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]" style={{ fontFamily: "var(--font-display)" }}>
        Order Book Depth
      </div>
      {loading ? (
        <div className="mt-2 h-16 animate-pulse rounded bg-[var(--rpc-surface)]" />
      ) : tsProvenance === "stale" ? (
        // ⚠ D12b. This branch comes BEFORE the failed/count tests on purpose.
        // A SUCCESSFUL read of a book nobody has rebuilt for hours is not good
        // news and its count is not a market fact. Neither the failed copy
        // (which would blame our own read) nor the zero copy (false — Top Shot
        // carries thousands of live asks) is true here.
        <div className="mt-2 text-sm text-[color:var(--rpc-text-muted)]">
          <span className="font-semibold text-[color:var(--rpc-text-secondary)]">{TS_ORDERBOOK_STALE_LABEL}</span>{" "}
          {tsOrderbookStaleBody(orderbook?.age_hours as number)}
        </div>
      ) : tsProvenance === "unknown" && isTs ? (
        // The third state. We did not learn the age, which is NOT the same fact
        // as knowing it is old — collapsing the two is how a failed read gets
        // published as a measurement.
        <div className="mt-2 text-sm text-[color:var(--rpc-text-muted)]">
          <span className="font-semibold text-[color:var(--rpc-text-secondary)]">{TS_ORDERBOOK_UNKNOWN_LABEL}</span>{" "}
          {TS_ORDERBOOK_UNKNOWN_BODY}
        </div>
      ) : failed ? (
        <div className="mt-2 text-sm text-[color:var(--rpc-text-muted)]">Couldn&apos;t load the order book.</div>
      ) : count === 0 ? (
        <div className="mt-2 text-sm text-[color:var(--rpc-text-muted)]">No live listings.</div>
      ) : (
        <>
          <div className="mt-1 text-2xl font-black text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-mono)" }}>
            {count.toLocaleString("en-US")} <span className="text-[11px] text-[color:var(--rpc-text-muted)]">listings</span>
          </div>
          {isTs && (
            // ⛔ #149 (2026-09-26): ts_listings is a 24 h RE-OBSERVATION window over a feed that
            // re-reports only CHANGED listings — about 29k of ~411k open on the day this was
            // measured. Without this line the count reads as the whole Top Shot book.
            <div className="mt-1 text-[11px] text-[color:var(--rpc-text-muted)]">
              Re-seen in the last 24 h — recently active listings, not the whole book.
            </div>
          )}
          {short === "ufc" && (
            // 2026-11-26: UFC trades on Aptos — this row is the live Rarible book
            // (app/api/analytics/listings/summary, lib/analytics/ufc-aptos-book.ts).
            <div className="mt-1 text-[11px] text-[color:var(--rpc-text-muted)]" data-testid="ufc-aptos-book-note">
              Live Aptos asks on Rarible, re-checked in the last 3 days.
            </div>
          )}
          <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]" style={{ fontFamily: "var(--font-mono)" }}>
            <div>
              <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">Median ask</div>
              <div className="text-[color:var(--rpc-text-primary)]">{median != null ? fmt(median) : "—"}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">P90 ask</div>
              <div className="text-[color:var(--rpc-text-primary)]">{p90 != null ? fmt(p90) : "—"}</div>
            </div>
          </div>
        </>
      )}
      {!loading && censusWhole && census && (
        <div className="mt-2 border-t border-[color:var(--rpc-border-subtle)] pt-2 text-[11px] text-[color:var(--rpc-text-muted)]" data-testid="topshot-census-note">
          Top Shot counts{" "}
          <span className="font-semibold text-[color:var(--rpc-text-secondary)]">{censusCopies}</span>{" "}
          copies listed in all, across {censusEditions} editions (counted {topshotCensusWindow(census)}).
        </div>
      )}
    </div>
  )
}

// Candy MLB (2026-10-26 parity pass 3): Candy's pack model lives in
// candy_pack_ev_model behind /api/candy-pack-market — analytics_packs_summary
// holds no Candy row, so the shared card used to tell a Candy visitor "Pack
// analytics not yet available" while /candy-mlb/packs showed a live model.
// Three states: failed read · read ok but no model · the model. The mean is
// chase-inclusive and is labelled so; only the TYPICAL pull is compared to cost.
type CandyPackEv = {
  market?: { confirmedFloorUsd?: number | null } | null
  ev?: { packCostUsd?: number | null; typicalPullUsd?: number | null; actualEvUsd?: number | null } | null
}
function CandyPackEvCard({ urlSlug }: { urlSlug: string }) {
  const [data, setData] = useState<CandyPackEv | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let cancelled = false
    fetchJson<CandyPackEv>("/api/candy-pack-market").then((r) => {
      if (cancelled) return
      if (r.ok && r.json) setData(r.json)
      else setFailed(true)
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [])
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null)
  const cost = num(data?.ev?.packCostUsd)
  const typical = num(data?.ev?.typicalPullUsd)
  const mean = num(data?.ev?.actualEvUsd)
  const sealed = num(data?.market?.confirmedFloorUsd)
  const usd = (v: number | null) => (v == null ? "—" : `$${v.toFixed(2)}`)
  return (
    <div className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
      <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]" style={{ fontFamily: "var(--font-display)" }}>
        Pack EV
      </div>
      {loading ? (
        <div className="mt-2 h-16 animate-pulse rounded bg-[var(--rpc-surface)]" />
      ) : failed ? (
        <div className="mt-2 text-sm text-[color:var(--rpc-text-muted)]">Couldn&apos;t load pack analytics.</div>
      ) : cost == null || typical == null ? (
        <div className="mt-2 text-sm text-[color:var(--rpc-text-muted)]">The pack model has no current estimate.</div>
      ) : (
        <>
          <div className="mt-1 text-2xl font-black text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-mono)" }}>
            {usd(typical)} <span className="text-[11px] text-[color:var(--rpc-text-muted)]">typical pull · {usd(cost)} pack</span>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]" style={{ fontFamily: "var(--font-mono)" }}>
            <div>
              <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">Mean (incl. chase)</div>
              <div className="text-[color:var(--rpc-text-primary)]">{usd(mean)}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">Sealed floor</div>
              <div className="text-[color:var(--rpc-text-primary)]">{usd(sealed)}</div>
            </div>
          </div>
          <Link
            href={`/${urlSlug}/packs`}
            className="mt-2 inline-flex items-center gap-1 text-[11px] uppercase tracking-widest"
            style={{ color: "var(--rpc-red-text)", fontFamily: "var(--font-display)" }}
          >
            View pack analytics <ArrowUpRight size={11} />
          </Link>
        </>
      )}
    </div>
  )
}

/**
 * When an answer was read, as the database stamped it (2026-12-25). The pack summary and the liquidity
 * heatmap show their last answer when a refresh fails (lib/analytics/kept-read.ts), and that answer can
 * be hours old: this line is what tells it from one read a minute ago. Nothing is printed for an answer
 * that cannot say when it was read.
 */
function ReadAt({ iso }: { iso?: string | null }) {
  const at = typeof iso === "string" ? Date.parse(iso) : NaN
  if (!Number.isFinite(at)) return null
  const when = new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
  return (
    <div className="mt-2 text-[10px] text-[color:var(--rpc-text-muted)]" style={{ fontFamily: "var(--font-mono)" }}>
      As of {when}
    </div>
  )
}

function PackEvCard({ short, urlSlug }: { short: string; urlSlug: string }) {
  const [data, setData] = useState<PacksSummaryResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setFailed(false)
    fetch(`/api/analytics/packs/summary?collections=${encodeURIComponent(short)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (cancelled) return
        // ⚠ A non-2xx (503 statement timeout under saturation) and a thrown
        // fetch both land with no data. Rendering that as the empty state makes
        // a positive claim about the MARKET out of OUR outage. Mirrors the
        // marketFailed pattern already used further down this file.
        if (j) setData(j as PacksSummaryResponse)
        else setFailed(true)
      })
      .catch(() => { if (!cancelled) setFailed(true) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [short])

  const stats = data?.collections?.[short]
  const tracked = Number(stats?.packs_tracked ?? 0)
  const positive = Number(stats?.positive_ev_packs ?? 0)
  const ratio = stats?.avg_value_ratio != null ? Number(stats.avg_value_ratio) : null

  return (
    <div className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
      <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]" style={{ fontFamily: "var(--font-display)" }}>
        Pack EV
      </div>
      {loading ? (
        <div className="mt-2 h-16 animate-pulse rounded bg-[var(--rpc-surface)]" />
      ) : failed ? (
        <div className="mt-2 text-sm text-[color:var(--rpc-text-muted)]">Couldn&apos;t load pack analytics.</div>
      ) : !stats || tracked === 0 ? (
        <div className="mt-2 text-sm text-[color:var(--rpc-text-muted)]">Pack analytics not yet available for this collection.</div>
      ) : (
        <>
          <div className="mt-1 text-2xl font-black text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-mono)" }}>
            {tracked.toLocaleString("en-US")} <span className="text-[11px] text-[color:var(--rpc-text-muted)]">packs tracked</span>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]" style={{ fontFamily: "var(--font-mono)" }}>
            <div>
              <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">Positive EV</div>
              <div style={{ color: positive > 0 ? "var(--rpc-success-text)" : "var(--rpc-text-muted)" }}>{positive.toLocaleString("en-US")}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">Avg ratio</div>
              <div className="text-[color:var(--rpc-text-primary)]">{ratio != null ? `${ratio.toFixed(2)}x` : "—"}</div>
            </div>
          </div>
          <ReadAt iso={data?.as_of} />
          <Link
            href={`/${urlSlug}/packs`}
            className="mt-2 inline-flex items-center gap-1 text-[11px] uppercase tracking-widest"
            style={{ color: "var(--rpc-red-text)", fontFamily: "var(--font-display)" }}
          >
            View pack analytics <ArrowUpRight size={11} />
          </Link>
        </>
      )}
    </div>
  )
}

function LiquidityHeatmapCard({ short, countNoun }: { short: string; countNoun: string }) {
  type Row = {
    collection: string
    l5: number; l4: number; l3: number; l2: number; l1: number; l0: number
    cold: number; total: number; high_conf_total_fmv: number
  }
  const [row, setRow] = useState<Row | null>(null)
  const [asOf, setAsOf] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setFailed(false)
    fetch(`/api/analytics/fmv/liquidity-distribution?collections=${encodeURIComponent(short)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (cancelled) return
        // ⚠ A non-2xx (503 statement timeout under saturation) and a thrown
        // fetch both land with no data. Rendering that as the empty state makes
        // a positive claim about the MARKET out of OUR outage. Mirrors the
        // marketFailed pattern already used further down this file.
        if (!j?.rows) { setFailed(true); return }
        const match = (j.rows as Row[]).find((r) => (r.collection || "").toLowerCase() === short)
        setRow(match ?? null)
        setAsOf(typeof j.as_of === "string" ? j.as_of : null)
      })
      .catch(() => { if (!cancelled) setFailed(true) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [short])

  // Buckets in chart order: L5 (deepest) → L1 → cold (no rating).
  const BUCKETS = [
    { key: "l5", label: "L5", color: "var(--rpc-success)", help: "Deep liquidity" },
    { key: "l4", label: "L4", color: "var(--rpc-info)", help: "Strong liquidity" },
    { key: "l3", label: "L3", color: "var(--rpc-warning)", help: "Moderate" },
    { key: "l2", label: "L2", color: "#fb923c", help: "Light" },
    { key: "l1", label: "L1", color: "var(--rpc-danger)", help: "Thin" },
    { key: "cold", label: "Cold", color: "#475569", help: "No liquidity rating" },
  ] as const

  const total = row ? Number(row.total) || 0 : 0
  const tooThin = total > 0 && total < 10

  return (
    <section className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]" style={{ fontFamily: "var(--font-display)" }}>
          Liquidity Heatmap
        </div>
        {row && (
          <div className="text-[11px] text-[color:var(--rpc-text-secondary)]" style={{ fontFamily: "var(--font-mono)" }}>
            {total.toLocaleString("en-US")} {countNoun}
          </div>
        )}
      </div>

      {loading && !row ? (
        <div className="h-16 animate-pulse rounded bg-[var(--rpc-surface)]" />
      ) : failed ? (
        <div className="text-sm text-[color:var(--rpc-text-muted)]">Couldn&apos;t load the liquidity heatmap.</div>
      ) : !row ? (
        <div className="text-sm text-[color:var(--rpc-text-muted)]">No liquidity data for this collection.</div>
      ) : tooThin ? (
        <div className="text-[11px]" style={{ color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)" }}>
          Insufficient FMV coverage to chart liquidity.
        </div>
      ) : (
        <>
          {/* Stacked horizontal proportion bar */}
          <div className="flex h-3 w-full overflow-hidden rounded-full border border-[color:var(--rpc-border)]">
            {BUCKETS.map((b) => {
              const value = Number((row as any)[b.key]) || 0
              const pct = total > 0 ? (value / total) * 100 : 0
              if (pct === 0) return null
              return (
                <div
                  key={b.key}
                  style={{ width: `${pct}%`, background: b.color }}
                  title={`${b.label} · ${value.toLocaleString("en-US")} (${pct.toFixed(1)}%)`}
                />
              )
            })}
          </div>

          {/* Mini-grid: count + percentage per bucket */}
          <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6" style={{ fontFamily: "var(--font-mono)" }}>
            {BUCKETS.map((b) => {
              const value = Number((row as any)[b.key]) || 0
              const pct = total > 0 ? (value / total) * 100 : 0
              return (
                <div key={b.key} className="rounded-lg border border-[color:var(--rpc-border)] bg-[var(--rpc-black)] p-2">
                  <div className="flex items-center gap-1.5">
                    <span className="inline-block h-2 w-2 rounded-full" style={{ background: b.color }} />
                    <span className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">{b.label}</span>
                  </div>
                  <div className="mt-1 text-base font-bold text-[color:var(--rpc-text-primary)]">{value.toLocaleString("en-US")}</div>
                  <div className="text-[10px] text-[color:var(--rpc-text-muted)]">{pct.toFixed(1)}%</div>
                </div>
              )
            })}
          </div>
          <ReadAt iso={asOf} />
        </>
      )}
    </section>
  )
}

function WhaleLeaderboard({ short, urlSlug }: { short: string; urlSlug: string }) {
  const [buyers, setBuyers] = useState<LeaderboardRow[] | null>(null)
  const [sellers, setSellers] = useState<LeaderboardRow[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setFailed(false)
    const qs = `collections=${encodeURIComponent(short)}&window=l30&min_volume=100&limit=10`
    Promise.all([
      fetch(`/api/analytics/sales/leaderboard?role=buyer&${qs}`).then((r) => (r.ok ? r.json() : null)),
      fetch(`/api/analytics/sales/leaderboard?role=seller&${qs}`).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([b, s]) => {
        if (cancelled) return
        // ⚠ Both legs must succeed. `?? []` on a failed leg renders "No data." —
        // a claim that nobody traded, made out of a read we never completed.
        if (!b?.rows || !s?.rows) { setFailed(true); return }
        setBuyers(b.rows as LeaderboardRow[])
        setSellers(s.rows as LeaderboardRow[])
      })
      .catch(() => { if (!cancelled) setFailed(true) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [short])

  const Table = ({ title, rows }: { title: string; rows: LeaderboardRow[] | null }) => (
    <div className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
      <h3 className="mb-3 text-sm uppercase tracking-widest text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-display)" }}>{title}</h3>
      {loading && !rows ? (
        <div className="h-32 animate-pulse rounded bg-[var(--rpc-surface)]" />
      ) : failed ? (
        <div className="py-4 text-center text-sm text-[color:var(--rpc-text-muted)]">Couldn&apos;t load this leaderboard.</div>
      ) : !rows || rows.length === 0 ? (
        // 2026-11-10: this list is filtered to wallets with $100+ of volume (`min_volume=100`
        // above). It said "No data." on Golazos while its top buyer had spent $95.35 across
        // 85 buys that month — the floor was real and unstated. Say what the empty list means.
        <div className="py-4 text-center text-sm text-[color:var(--rpc-text-muted)]">No wallet reached $100 in the last 30 days.</div>
      ) : (
        <div className="overflow-x-auto" {...scrollRegion(title)}>
        <table className="w-full text-sm" style={{ fontFamily: "var(--font-mono)" }}>
          <thead>
            <tr className="border-b border-[color:var(--rpc-border)] text-left text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">
              <th scope="col" className="py-1.5 pr-2">#</th>
              <th scope="col" className="py-1.5 pr-2">Wallet</th>
              <th scope="col" className="py-1.5 pr-2 text-right">Sales</th>
              <th scope="col" className="py-1.5 text-right">Volume</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.rank}-${r.addr}`} className="border-b border-[color:var(--rpc-border)]">
                <td className="py-1.5 pr-2 text-[color:var(--rpc-text-muted)]">{r.rank}</td>
                <td className="py-1.5 pr-2 text-[color:var(--rpc-text-primary)]">
                  <Link
                    prefetch={false}
                    // /analytics/wallets/<addr> is the Flow (Flowty loan) wallet page and
                    // 404s any other key, so a Candy (Solana) whale links to this
                    // collection's own wallet view instead.
                    href={isCadenceAddress(r.addr)
                      ? marketWalletHref(r.addr)
                      : `/${urlSlug}/collection?wallet=${encodeURIComponent(r.addr)}`}
                    className="hover:underline"
                    style={{ color: "var(--rpc-text-primary)" }}
                  >
                    {r.username || shortAddr(r.addr)}
                  </Link>
                </td>
                <td className="py-1.5 pr-2 text-right text-[color:var(--rpc-text-secondary)]">{r.sale_count.toLocaleString("en-US")}</td>
                <td className="py-1.5 text-right text-[color:var(--rpc-text-primary)]">{fmt(r.total_volume_usd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </div>
  )

  const isTs = short === "topshot"
  return (
    <section className="space-y-3">
      {isTs && (
        <div
          className="rounded-lg border px-3 py-2 text-[11px]"
          style={{
            border: "1px solid var(--rpc-red-border)",
            background: "var(--rpc-red-bg)",
            color: "var(--rpc-text-secondary)",
            fontFamily: "var(--font-mono)",
          }}
        >
          On-chain data only — Top Shot&apos;s centralized marketplace carries most of its volume and doesn&apos;t expose wallet identities.{" "}
          <Link href="/analytics/sales" className="underline" style={{ color: "var(--rpc-red-text)" }}>
            View full sales breakdown at /analytics/sales
          </Link>.
        </div>
      )}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Table title="Top Buyers (30d)" rows={buyers} />
        <Table title="Top Sellers (30d)" rows={sellers} />
      </div>
    </section>
  )
}

// ── Main ────────────────────────────────────────────────────────────────────

function AnalyticsInner() {
  const params = useParams()
  const router = useRouter()
  const searchParams = useSearchParams()
  const collection = (params?.collection as string) || ""
  const short = shortSlug(collection)
  // The long-form collections.slug — what the analytics RPCs key on. Derived
  // from the registry, never a second hardcoded map (CLAUDE.md: a hardcoded
  // allowlist beside a registry goes stale silently).
  const dbSlug = toDbSlug(collection)
  const urlWallet = searchParams.get("wallet") || ""
  const urlTab = (searchParams.get("tab") || "market").toLowerCase() === "portfolio" ? "portfolio" : "market"

  const [tab, setTab] = useState<"market" | "portfolio">(urlTab as "market" | "portfolio")

  const [input, setInput] = useState(urlWallet)
  const [activeWallet, setActiveWallet] = useState(urlWallet)
  const [data, setData] = useState<AnalyticsResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mpBreakdown, setMpBreakdown] = useState<MarketplaceBreakdown | null>(null)
  const [marketData, setMarketData] = useState<MarketAnalyticsResponse | null>(null)
  // deep-audit D12: the fetch below soft-failed to null and every KPI fell back
  // to `?? 0`, so a timed-out request rendered "$0.00 / 0 sales" for 30d — on a
  // collection doing 89,831 sales / $583k in that window. A failure must not be
  // presented as a measurement.
  const [marketFailed, setMarketFailed] = useState(false)
  const [playerQuery, setPlayerQuery] = useState("")
  const [playerResults, setPlayerResults] = useState<PlayerSearchRow[] | null>(null)
  const [playerLoading, setPlayerLoading] = useState(false)
  // Distinct from "no results": a failed search must not claim the player has no
  // marketplace activity. See the debounced-search effect below.
  const [playerFailed, setPlayerFailed] = useState(false)
  // #207: the route searched the resolver's spelling ("luka doncic" → "Luka Dončić").
  const [playerResolved, setPlayerResolved] = useState<{ from: string; to: string } | null>(null)

  // Time window of the market tab (lib/analytics/market-period.ts): the collector's pick, else 30 days, widened to
  // the year to date (early in a year: 90 days) once THIS collection's 30-day answer came back thin. Both pieces of state carry the collection
  // they belong to, so a collection switch needs no reset and can never inherit the previous collection's window.
  const [pickedPeriod, setPickedPeriod] = useState<{ collection: string; period: MarketPeriod } | null>(null)
  const [thin30For, setThin30For] = useState<string | null>(null)
  const marketPeriod = effectiveMarketPeriod(
    pickedPeriod?.collection === collection ? pickedPeriod.period : null,
    thin30For === collection,
  )

  const collectionMeta = useMemo(() => getCollection(collection), [collection])
  const accent = collectionMeta?.accent ?? "#EF4444"
  const isPinnacle = collection === "disney-pinnacle"
  // Pinnacle says Character, not Player (lib/entity-labels.ts).
  const labels = getEntityLabels(collection)
  // Pinnacle prices each PIN (pinnacle_catalog), not an edition.
  const pricedNoun = labels.units === "Pins" ? "pins" : "editions"

  // Sync tab to URL.
  const switchTab = useCallback((next: "market" | "portfolio") => {
    setTab(next)
    const sp = new URLSearchParams(searchParams.toString())
    sp.set("tab", next)
    try { router.replace(`?${sp.toString()}`, { scroll: false }) } catch {}
  }, [router, searchParams])

  // Thin-volume notice from /api/ready.
  //
  // ⚠ THIS SWALLOW IS DELIBERATE AND IS PINNED BY
  // __tests__/collection-analytics-failed-vs-empty-guard.test.ts. Read that
  // guard's reasoning before "fixing" it — I converted it on 2026-08-22 without
  // having grepped for guards over this file, and had to revert.
  // The probe only decides whether to show a THIN-VOLUME CAVEAT: failing closed
  // omits a warning, it does not assert anything. The open question is whether
  // that silence overstates confidence in the figures below; settling it needs
  // the /api/ready failure RATE, which is unmeasured. See known-issues.
  const [thinVolumeReady, setThinVolumeReady] = useState(false)
  useEffect(() => {
    if (!collection) return
    let cancelled = false
    fetch("/api/ready", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (cancelled || !j?.per_collection) return
        // ⚠ READS `thin_volume`, NOT `sales_24h`. Since 2026-08-23 `sales_24h`
        // is a BOUNDED PROBE (exact when <= 10, NULL above), so the old
        // `(sales_24h ?? 0) < 10` would coerce "busy" to 0 and render the
        // thin-volume caveat on Top Shot. `=== true` because null is UNKNOWN,
        // and unknown must not assert thin.
        const row = (j.per_collection as Array<{ slug: string; thin_volume: boolean | null }>).find((r) => r.slug === collection)
        setThinVolumeReady(row?.thin_volume === true)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [collection])

  // Market analytics fetch (collection-wide; both tabs use this for chart data).
  useEffect(() => {
    if (!collection) return
    let cancelled = false
    // Reset, so a collection switch never shows the PREVIOUS collection's
    // numbers under the new name while the new read is in flight.
    setMarketData(null)
    setMarketFailed(false)
    fetch(`/api/market-analytics?collection=${encodeURIComponent(collection)}&period=${marketPeriod}&detail=full&comparison=true`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (cancelled) return
        if (j && !j.error) {
          // A SUCCESSFUL 30-day answer under the thin threshold widens the default window for this collection
          // (the effect re-runs at the wider one). A failed read never lands here, so an outage cannot widen anything.
          if (isThinThirtyDayAnswer(j.period, j.totals?.totalSales)) setThin30For(collection)
          setMarketData(j as MarketAnalyticsResponse)
        }
        // A non-2xx (503 statement timeout under saturation) or an { error }
        // body both land here with no data — that is a failure, not a zero.
        else setMarketFailed(true)
      })
      .catch(() => { if (!cancelled) setMarketFailed(true) })
    return () => { cancelled = true }
  }, [collection, marketPeriod])

  const volumeByTier = useMemo(() => buildVolumeByTier(marketData?.tierAnalytics), [marketData?.tierAnalytics])

  const marketplaceBreakdown = useMemo(() => aggregateMarketplaceDaily(marketData?.daily), [marketData?.daily])
  // 2026-09-25: PENDING = no answer yet and no failure. The old gate
  // (loading AND no data) was false BEFORE the fetch started (the
  // server render and first paint), so every panel rendered its empty state —
  // the Golazos page served "No marketplace activity in the last 30d" over 61
  // sales / $2,783 — and a failed read said "No data" instead of "Couldn't load".
  const marketPending = !marketData && !marketFailed

  const avgPricePivot = useMemo(
    () => pivotDailyTier(marketData?.dailyTierVolume, "avg_price"),
    [marketData?.dailyTierVolume]
  )
  const saleCountPivot = useMemo(
    () => pivotDailyTier(marketData?.dailyTierVolume, "sale_count"),
    [marketData?.dailyTierVolume]
  )

  // 2026-09-25: labelled for THIS collection — All Day's series 7 is not
  // "Series 2024-25" (that is Top Shot's map).
  const seriesVolumeBars = useMemo(() => buildSeriesVolumeBars(marketData?.seriesAnalytics, collection), [marketData?.seriesAnalytics, collection])

  const topSeriesKeys = useMemo(() => seriesVolumeBars.slice(0, 5).map((s) => s.name), [seriesVolumeBars])

  const dailySeriesPivot = useMemo(
    () => pivotDailySeries(marketData?.dailySeriesVolume, topSeriesKeys, collection),
    [marketData?.dailySeriesVolume, topSeriesKeys, collection]
  )

  // Debounced player search.
  //
  // ⚠ TWO defects lived in the previous `catch { /* swallow */ }` shape, and the
  // second is the worse one:
  //
  //   1. A FAILED search rendered `pickEmpty()` — "Quiet on the court for now."
  //      — which is a claim that THIS PLAYER has no marketplace activity,
  //      manufactured out of our own outage.
  //   2. `setPlayerResults` was only ever called on `!q` or on `res.ok`, so a
  //      failed search LEFT THE PREVIOUS PLAYER'S ROWS ON SCREEN. Search
  //      "Lillard", get rows; search "Curry", have the fetch fail, and the table
  //      still showed Lillard's numbers with "Curry" in the input. That is worse
  //      than an empty state: it is one player's market data labelled as
  //      another's, with nothing on screen to suggest anything went wrong.
  //
  // So the results are cleared when a new query starts, and failure is tracked
  // separately from emptiness.
  useEffect(() => {
    const q = playerQuery.trim()
    setPlayerFailed(false)
    if (!q) { setPlayerResults(null); return }
    const timer = setTimeout(async () => {
      setPlayerLoading(true)
      // Drop the previous player's rows BEFORE the new request — they answer a
      // question the user is no longer asking.
      setPlayerResults(null)
      setPlayerResolved(null)
      try {
        const res = await fetch(
          `/api/market-analytics?collection=${encodeURIComponent(collection)}&period=${marketPeriod}&detail=full&player=${encodeURIComponent(q)}`
        )
        if (res.ok) {
          const j = await res.json()
          setPlayerResults(j.playerSearch ?? [])
          setPlayerResolved(j.playerResolved ?? null)
        } else {
          setPlayerFailed(true)
        }
      } catch { setPlayerFailed(true) }
      finally { setPlayerLoading(false) }
    }, 500)
    return () => clearTimeout(timer)
  }, [playerQuery, collection, marketPeriod])

  const exportCsv = useCallback(() => {
    if (!marketData?.daily || marketData.daily.length === 0) return
    const headers = ["Date", "Marketplace", "Sales", "Volume", "Avg Price"]
    const rows = marketData.daily.map((d) => {
      const avg = d.saleCount > 0 ? (d.volume / d.saleCount) : 0
      return [d.date, d.marketplace, d.saleCount, d.volume.toFixed(2), avg.toFixed(2)].join(",")
    })
    const csv = [headers.join(","), ...rows].join("\n")
    const blob = new Blob([csv], { type: "text/csv" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `${collection}-analytics-${marketData.period}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }, [marketData, collection])

  const searchSeq = useRef(0)
  // `quiet`: more of the wallet landed. Keep what is shown until the new answer is in, or if it fails. Clearing it blanked
  // the page, and for a username also unmounted WalletReadNote, whose clock then started again every time.
  const runSearch = useCallback(async (q: string, quiet = false) => {
    const trimmed = q.trim()
    if (!trimmed) return
    const mine = ++searchSeq.current
    if (!quiet) {
      setLoading(true)
      setError(null)
      setData(null)
      setMpBreakdown(null)
      setActiveWallet(trimmed)
      askWalletRead(trimmed)
      try {
        const sp = new URLSearchParams(searchParams.toString())
        sp.set("wallet", trimmed)
        sp.set("tab", "portfolio")
        router.replace(`?${sp.toString()}`, { scroll: false })
      } catch {}
    }
    try {
      // ⛔ 2026-09-25 — the "Marketplace Breakdown — TS vs Flowty" panel is a Top
      // Shot panel, and this fetch carried NO collection, so /api/marketplace-
      // breakdown defaulted to Top Shot and the All Day / Golazos / UFC analytics
      // page rendered the wallet's TOP SHOT marketplace split under its own
      // header — the SUBSTITUTION face. Ask only on Top Shot, and name it.
      const wantsBreakdown = collection === "nba-top-shot"
      const [analyticsRes, mpRes] = await Promise.all([
        fetch(`/api/analytics?wallet=${encodeURIComponent(trimmed)}&collection_id=${encodeURIComponent(collection)}`),
        wantsBreakdown
          ? fetch(`/api/marketplace-breakdown?wallet=${encodeURIComponent(trimmed)}&collection=${encodeURIComponent(collection)}`)
          : Promise.resolve(null),
      ])
      let res = analyticsRes
      let json = await res.json().catch(() => ({}))
      // 2026-12-02 — a cold read of a whale wallet (15.9k Moments) can exceed the
      // route's 25 s budget; the route then answers a retryable 503, and that
      // attempt is what warms the cache, so the same request lands on a second
      // try (measured: 503 at 26.8 s, then 200 at 17.5 s, then 2 s warm). Retry
      // ONCE, only when the server said the failure is retryable.
      if (!res.ok && res.status === 503 && json?.retryable === true) {
        res = await fetch(`/api/analytics?wallet=${encodeURIComponent(trimmed)}&collection_id=${encodeURIComponent(collection)}`)
        json = await res.json().catch(() => ({}))
      }
      if (!res.ok) throw new Error(json.error || "Failed to load analytics")
      if (mine !== searchSeq.current) return // a newer search owns the page
      setData(json)
      if (mpRes && mpRes.ok) {
        const mp = await mpRes.json()
        if (mine !== searchSeq.current) return
        setMpBreakdown(mp && typeof mp === "object" && !mp.error ? mp : null)
      }
    } catch (e) {
      if (mine === searchSeq.current && !quiet) setError(e instanceof Error ? e.message : "Failed to load analytics")
    } finally {
      if (mine === searchSeq.current) setLoading(false)
    }
  }, [router, searchParams, collection])

  useEffect(() => {
    if (urlWallet && !data && !loading) runSearch(urlWallet)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlWallet])

  // Portfolio tab, signed in, no ?wallet= → analyze the reader's OWN wallet
  // rather than asking them to type it (2026-09-28). Flow wallets only, and
  // only on a Flow collection — the profile wallet holds nothing on Solana.
  const own = useOwnFlowWallet()
  const isFlowCollection = collectionMeta?.dbChain === "flow"
  useEffect(() => {
    if (tab !== "portfolio" || urlWallet || activeWallet || loading) return
    if (own.loading || !own.wallet || !isFlowCollection) return
    setInput(own.wallet)
    runSearch(own.wallet)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, own.loading, own.wallet, isFlowCollection])

  const acq = data?.acquisition ?? null
  const { acqTotal, pctPack, pctMarket, pctReward, pctGift, pctTrade, acquisitionNotIndexed } =
    computeAcquisitionBreakdown(acq)
  const seriesEmpty = !marketData?.seriesAnalytics || marketData.seriesAnalytics.length === 0
  const badgeEmpty = !marketData?.badgePremium || marketData.badgePremium.length === 0
  const hidePinnacleSeriesAndBadge = isPinnacle && seriesEmpty && badgeEmpty

  // Thin-volume mode (ecosystem-wide): both totalSales < 50 and the active period is 30d.
  //
  // ⚠ MUST be gated on `!marketFailed`, and this is the SAME defect deep-audit
  // D12 fixed one derivation higher. `totalSales` falls back to 0 and `period`
  // to "30d" when the read failed, so without the gate a 503 renders
  // "Thin-volume ecosystem — most metrics are directional only." — a specific
  // claim about the MARKET manufactured from OUR outage, and an actionable one
  // (it tells a collector not to trust figures we simply failed to fetch).
  // D12 added `marketFailed` for the KPI band and this derived notice was never
  // gated on it: a page is not made honest by fixing the component that failed.
  const totalSales = marketData?.totals?.totalSales ?? 0
  const period = marketData?.period ?? "30d"
  const thinVolumeEcosystem = !marketFailed && marketData != null && period === "30d" && totalSales < THIN_30D_SALES
  // The window was widened for this collection because its own 30-day answer was thin (not because anyone chose).
  const widenedForThinVolume = thin30For === collection && pickedPeriod?.collection !== collection

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <HeaderChips short={short} />
      <TabNav active={tab} onChange={switchTab} />

      {/* Marketplace status banner — renders nothing for healthy collections.
          This tab is the densest FMV surface on the site (total_fmv, per-tier and
          per-series FMV, locked/unlocked split), so on a collection whose market
          has closed it values an entire portfolio on prices that stopped moving:
          UFC's last Flow sale was 2026-05-13, yet its snapshots keep re-stamping
          computed_at, so every freshness signal here reads green. The banner is
          the collection-level fact that a per-row staleness heuristic cannot
          supply. Mounted 2026-08-03 — analytics and sets were the two UFC tabs
          the 08-02 disclosure work never reached. */}
      <div className="mb-3">
        <MarketplaceStatusBanner collectionSlug={collection} />
      </div>

      {thinVolumeReady && (
        <div
          className="mb-3 rounded border px-4 py-2 text-[11px] uppercase tracking-widest"
          style={{
            border: "1px solid var(--rpc-warning)",
            background: "rgba(245,158,11,0.08)",
            color: "var(--rpc-warning-text)",
            fontFamily: "var(--font-mono)",
          }}
        >
          Thin-volume ecosystem — analytics directional only.
        </div>
      )}

      {tab === "market" ? (
        <>
          {/* Time window (2026-12-06). Always offered; the default widens itself on a thin market. */}
          <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Time window">
            {MARKET_PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={marketPeriod === p}
                onClick={() => setPickedPeriod({ collection, period: p })}
                className="rpc-tap44 rounded border px-3 py-1 text-[11px] uppercase tracking-widest"
                style={{
                  fontFamily: "var(--font-mono)",
                  borderColor: marketPeriod === p ? "var(--rpc-red-text)" : "var(--rpc-border)",
                  color: marketPeriod === p ? "var(--rpc-text-primary)" : "var(--rpc-text-muted)",
                  background: marketPeriod === p ? "var(--rpc-surface-raised)" : "transparent",
                }}
              >
                {marketPeriodPhrases(p).chip}
              </button>
            ))}
            {widenedForThinVolume && (
              <span className="text-[11px] text-[color:var(--rpc-text-secondary)]" style={{ fontFamily: "var(--font-mono)" }}>
                Fewer than {THIN_30D_SALES} sales in the last 30 days, so sales panels show the {marketPeriodPhrases(marketPeriod).heading}.
              </span>
            )}
          </div>

          {thinVolumeEcosystem && (
            <div
              className="mb-4 rounded-lg border px-4 py-3 text-[12px]"
              style={{
                border: "1px solid var(--rpc-border)",
                background: "var(--rpc-surface)",
                color: "var(--rpc-text-secondary)",
                fontFamily: "var(--font-mono)",
              }}
            >
              Thin-volume ecosystem — most metrics are directional only.{" "}
              <Link href="/analytics/sales" className="underline" style={{ color: "var(--rpc-red-text)" }}>
                View richer cross-collection data at /analytics/sales
              </Link>.
            </div>
          )}

          {/* 2x2 grid of new cards */}
          <section className="mb-6 grid grid-cols-1 gap-3 md:grid-cols-2">
            <OrderBookCard short={short} />
            {collection === "candy-mlb" ? <CandyPackEvCard urlSlug={collection} /> : <PackEvCard short={short} urlSlug={collection} />}
          </section>

          {/* Liquidity heatmap (full-width — needs the room for the 6-bucket mini-grid) */}
          <div className="mb-6">
            <LiquidityHeatmapCard short={short} countNoun={pricedNoun} />
          </div>

          {/* Whale leaderboard */}
          <div className="mb-6">
            <WhaleLeaderboard short={short} urlSlug={collection} />
          </div>

          {/* Buyer-side accumulation — who is sweeping what.
              ⛔ THIS WAS GATED `short === "topshot"` on the claim that Top Shot was
              "the only collection with resolved buyer_address coverage (the
              2026-06-09 buyer-resolution ship)". Re-measured 2026-09-20 over 30d,
              that reason is not merely stale — it is INVERTED: Top Shot has the
              WORST coverage of any collection (95.2%), against nfl_all_day 99.8%,
              laliga_golazos 100% and candy_mlb 100% (1,549 sales / 95 buyers).
              Pinnacle joined 2026-10-26 through its own arm, get_pinnacle_top_accumulators
              (pinnacle_sales); the route picks the arm by collection. */}
          {dbSlug && (
            <div className="mb-6">
              <TopBuyers collection={dbSlug} />
            </div>
          )}

          {/* KPI strip */}
          {(() => {
            const pc = marketData?.periodComparison
            const cur = pc?.current
            const ch = pc?.changes
            const periodLabel = marketData?.period ?? "30d"
            const totalVolume = cur?.volume ?? marketData?.totals?.totalVolume ?? 0
            const totalSalesLocal = cur?.sales ?? marketData?.totals?.totalSales ?? 0
            // The average of NO sales does not exist — null renders "—", never "$0.00" (2026-10-26:
            // /ufc/analytics read "Total Sales 0 · Avg Sale Price $0.00"; a server avgPrice of 0
            // over 0 sales is the same fabricated value, so the sales count gates both arms).
            const avgPrice = totalSalesLocal > 0 ? (cur?.avgPrice ?? totalVolume / totalSalesLocal) : null
            // 2026-11-14: no fallback source here (volume/sales fall back to `totals`; this does not),
            // so when the period-comparison read is degraded (200 + degraded:["periodComparison"]) the
            // tile printed "Unique Editions 0" beside real totals. Unknown, not zero.
            const uniqueEds: number | null = typeof cur?.uniqueEditions === "number" ? cur.uniqueEditions : null
            // 2026-12-04: a change needs BOTH ends. With no sales this period there is no average, so
            // there is no change in it either — /ufc/analytics read "Avg Sale Price — ▼ 100.0% vs prev
            // 30d" (0 sales now, 1 in the 30 days before): the server divides a coalesced 0 by last
            // period's real average and gets -100%. Volume, sales and editions DID fall 100%; those stay.
            const avgPricePct = avgPrice == null ? null : ch?.avgPricePct
            // Failed fetch => em-dash, not 0. Rendering 0 here told visitors the
            // Top Shot market had no sales in 30 days while the Overview tab on
            // the same collection showed $32,584 in 24h (deep-audit D12).
            const dash = "—"
            // Three states, never two: a read that FAILED and a read that has
            // NOT HAPPENED YET both get the dash. Before 2026-09-25 only the
            // failure did, so the served HTML of /<collection>/analytics — and
            // the first paint — read "Total Volume $0.00 · Total Sales 0 · Avg
            // Sale Price $0.00 · 0% vs prev 30d" for every collection (the
            // 898-URL sweep flagged 5 of them), a measured zero of a market
            // that had not been read.
            const kpi = (v: string) => (!marketData ? dash : v)
            return (
              <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
                <KpiCard label="Total Volume" value={kpi(fmt(totalVolume))} pct={pc ? ch?.volumePct : undefined} period={periodLabel} />
                <KpiCard label="Total Sales" value={kpi(totalSalesLocal.toLocaleString("en-US"))} pct={pc ? ch?.salesPct : undefined} period={periodLabel} />
                <KpiCard label="Avg Sale Price" value={kpi(avgPrice == null ? dash : fmtUsd(avgPrice))} pct={pc ? avgPricePct : undefined} period={periodLabel} />
                <KpiCard label={isPinnacle ? "Unique Pins" : "Unique Editions"} value={kpi(uniqueEds == null ? dash : uniqueEds.toLocaleString("en-US"))} pct={pc ? ch?.uniqueEditionsPct : undefined} period={periodLabel} />
              </div>
            )
          })()}

          <div className="space-y-6">
            <MarketplaceBreakdownCard rows={marketplaceBreakdown} loading={marketPending} failed={marketFailed} splitFailed={panelFailed(marketData, "saleKindSplit")} period={marketData?.period ?? "30d"} />

            {/* Volume by Tier */}
            <section className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
              <h2 className="mb-3 text-lg uppercase tracking-widest text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-display)" }}>
                Volume by {labels.tier}
              </h2>
              {marketPending ? (
                <div className="h-64 animate-pulse rounded bg-[var(--rpc-surface)]" />
              ) : volumeByTier.length === 0 ? (
                <PanelEmpty degraded={marketFailed || panelFailed(marketData, "tierAnalytics")} />
              ) : (
                <div className="h-72 w-full" style={{ fontFamily: "var(--font-mono)" }}>
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie data={volumeByTier} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={50} outerRadius={100} stroke="#18181b">
                        {volumeByTier.map((entry, i) => (
                          <Cell key={i} fill={TIER_HEX[entry.name] ?? "#6B7280"} />
                        ))}
                      </Pie>
                      <ReTooltip contentStyle={{ background: "#09090b", border: "1px solid #27272a", fontFamily: "var(--font-mono)" }} labelStyle={{ color: "#e4e4e7" }} formatter={(v, n) => [fmtUsd(Number(v) || 0), String(n)]} />
                      <Legend formatter={(value: string, entry: any) => {
                        const v = entry?.payload?.value ?? 0
                        return <span style={{ color: "var(--rpc-text-secondary)" }}>{value} — {fmtUsd(v)}</span>
                      }} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}
            </section>

            {/* Top Sales */}
            <section className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
              <h2 className="mb-3 text-lg uppercase tracking-widest text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-display)" }}>
                Top Sales
              </h2>
              {marketPending ? (
                <div className="h-64 animate-pulse rounded bg-[var(--rpc-surface)]" />
              ) : !marketData?.topSales || marketData.topSales.length === 0 ? (
                <PanelEmpty degraded={marketFailed || panelFailed(marketData, "topSales")} />
              ) : (
                <div className="overflow-x-auto" {...scrollRegion("Top sales")}>
                <table className="w-full text-sm" style={{ fontFamily: "var(--font-mono)" }}>
                  <thead>
                    <tr className="border-b border-[color:var(--rpc-border)] text-left text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">
                      <th scope="col" className="py-2 pr-2">#</th>
                      <th scope="col" className="py-2 pr-2">{labels.player}</th>
                      <th scope="col" className="py-2 pr-2">Set</th>
                      <th scope="col" className="py-2 pr-2">{labels.tier}</th>
                      <th scope="col" className="py-2 pr-2 text-right">Serial</th>
                      <th scope="col" className="py-2 pr-2 text-right">Price</th>
                      <th scope="col" className="py-2 text-right">Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {marketData.topSales.map((s, i) => {
                      const tier = (s.tier ?? "").toUpperCase()
                      const dot = TIER_HEX[tier] ?? "#6B7280"
                      return (
                        <tr key={i} className="border-b border-[color:var(--rpc-border)]">
                          <td className="py-1.5 pr-2 text-[color:var(--rpc-text-muted)]">{i + 1}</td>
                          <td className="py-1.5 pr-2 text-[color:var(--rpc-text-primary)]">{s.player_name ?? "—"}</td>
                          <td className="py-1.5 pr-2 text-[color:var(--rpc-text-secondary)]">{s.set_name ?? "—"}</td>
                          <td className="py-1.5 pr-2 text-[color:var(--rpc-text-secondary)]">
                            <span className="inline-flex items-center gap-1.5">
                              <span className="inline-block h-2 w-2 rounded-full" style={{ background: dot }} />
                              {tier || "—"}
                            </span>
                          </td>
                          <td className="py-1.5 pr-2 text-right text-[color:var(--rpc-text-secondary)]">
                            {s.serial_number ? `#${s.serial_number}${s.circulation_count ? `/${s.circulation_count}` : ""}` : "—"}
                          </td>
                          <td className="py-1.5 pr-2 text-right text-[color:var(--rpc-text-primary)]">{fmtUsd(s.price_usd)}</td>
                          <td className="py-1.5 text-right text-[color:var(--rpc-text-muted)]">{relativeDate(s.sold_at)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                </div>
              )}
            </section>

            {/* Hottest Editions */}
            <section className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
              <h2 className="mb-3 text-lg uppercase tracking-widest text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-display)" }}>
                Hottest Editions
              </h2>
              {marketPending ? (
                <div className="h-64 animate-pulse rounded bg-[var(--rpc-surface)]" />
              ) : !marketData?.topEditions || marketData.topEditions.length === 0 ? (
                <PanelEmpty degraded={marketFailed || panelFailed(marketData, "topEditions")} />
              ) : (
                <div className="overflow-x-auto" {...scrollRegion("Hottest editions")}>
                <table className="w-full text-sm" style={{ fontFamily: "var(--font-mono)" }}>
                  <thead>
                    <tr className="border-b border-[color:var(--rpc-border)] text-left text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">
                      <th scope="col" className="py-2 pr-2">{labels.player}</th>
                      <th scope="col" className="py-2 pr-2">Set</th>
                      <th scope="col" className="py-2 pr-2">{labels.tier}</th>
                      <th scope="col" className="py-2 pr-2 text-right">Sales</th>
                      <th scope="col" className="py-2 pr-2 text-right">Volume</th>
                      <th scope="col" className="py-2 text-right">Avg Price</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...marketData.topEditions]
                      .sort((a, b) => Number(b.volume) - Number(a.volume))
                      .map((e, i) => {
                        const tier = (e.tier ?? "").toUpperCase()
                        const dot = TIER_HEX[tier] ?? "#6B7280"
                        return (
                          <tr key={i} className="border-b border-[color:var(--rpc-border)]">
                            <td className="py-1.5 pr-2 text-[color:var(--rpc-text-primary)]">{e.player_name ?? "—"}</td>
                            <td className="py-1.5 pr-2 text-[color:var(--rpc-text-secondary)]">{e.set_name ?? "—"}</td>
                            <td className="py-1.5 pr-2 text-[color:var(--rpc-text-secondary)]">
                              <span className="inline-flex items-center gap-1.5">
                                <span className="inline-block h-2 w-2 rounded-full" style={{ background: dot }} />
                                {tier || "—"}
                              </span>
                            </td>
                            <td className="py-1.5 pr-2 text-right text-[color:var(--rpc-text-secondary)]">{Number(e.sale_count).toLocaleString("en-US")}</td>
                            <td className="py-1.5 pr-2 text-right text-[color:var(--rpc-text-primary)]">{fmtUsd(e.volume)}</td>
                            <td className="py-1.5 text-right text-[color:var(--rpc-text-secondary)]">{fmtUsd(e.avg_price)}</td>
                          </tr>
                        )
                      })}
                  </tbody>
                </table>
                </div>
              )}
            </section>

            {/* Average Price by Tier */}
            <section className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
              <h2 className="mb-3 text-lg uppercase tracking-widest text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-display)" }}>
                Average Price by {labels.tier}
              </h2>
              {marketPending ? (
                <div className="h-64 animate-pulse rounded bg-[var(--rpc-surface)]" />
              ) : avgPricePivot.tiers.length === 0 ? (
                <PanelEmpty degraded={marketFailed || panelFailed(marketData, "dailyTierVolume")} />
              ) : (
                <div className="h-72 w-full" style={{ fontFamily: "var(--font-mono)" }}>
                  <ResponsiveContainer>
                    <LineChart data={avgPricePivot.data}>
                      <CartesianGrid stroke="#27272a" strokeDasharray="3 3" />
                      <XAxis dataKey="date" stroke="#71717a" tick={{ fontSize: 10 }} />
                      <YAxis stroke="#71717a" tick={{ fontSize: 10 }} tickFormatter={(v) => `$${Number(v).toLocaleString("en-US")}`} />
                      <ReTooltip contentStyle={{ background: "#09090b", border: "1px solid #27272a", fontFamily: "var(--font-mono)" }} labelStyle={{ color: "#e4e4e7" }} formatter={(v, n) => [fmtUsd(Number(v) || 0), String(n)]} />
                      <Legend formatter={legendLabel} />
                      {avgPricePivot.tiers.map((t) => (
                        <Line key={t} type="monotone" dataKey={t} stroke={TIER_HEX[t] ?? "#6B7280"} strokeWidth={2} dot={false} connectNulls />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </section>

            {/* Daily Sales by Tier */}
            <section className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
              <h2 className="mb-3 text-lg uppercase tracking-widest text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-display)" }}>
                Daily Sales by {labels.tier}
              </h2>
              {marketPending ? (
                <div className="h-64 animate-pulse rounded bg-[var(--rpc-surface)]" />
              ) : saleCountPivot.tiers.length === 0 ? (
                <PanelEmpty degraded={marketFailed || panelFailed(marketData, "dailyTierVolume")} />
              ) : (
                <div className="h-72 w-full" style={{ fontFamily: "var(--font-mono)" }}>
                  <ResponsiveContainer>
                    <AreaChart data={saleCountPivot.data}>
                      <CartesianGrid stroke="#27272a" strokeDasharray="3 3" />
                      <XAxis dataKey="date" stroke="#71717a" tick={{ fontSize: 10 }} />
                      <YAxis stroke="#71717a" tick={{ fontSize: 10 }} />
                      <ReTooltip contentStyle={{ background: "#09090b", border: "1px solid #27272a", fontFamily: "var(--font-mono)" }} labelStyle={{ color: "#e4e4e7" }} />
                      <Legend formatter={legendLabel} />
                      {saleCountPivot.tiers.map((t) => {
                        const hex = TIER_HEX[t] ?? "#6B7280"
                        return <Area key={t} type="monotone" dataKey={t} stackId="1" stroke={hex} fill={hex} fillOpacity={0.6} />
                      })}
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </section>

            {/* Badge Premium (hidden for Pinnacle when both empty) */}
            {!hidePinnacleSeriesAndBadge && (
              <section className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
                <h2 className="mb-1 text-lg uppercase tracking-widest text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-display)" }}>
                  Badge Premium
                </h2>
                <div className="mb-3 text-[11px] text-[color:var(--rpc-text-muted)]">
                  How much more badged editions sell for vs non-badged within the same tier
                </div>
                {marketPending ? (
                  <div className="h-40 animate-pulse rounded bg-[var(--rpc-surface)]" />
                ) : !marketData?.badgePremium || marketData.badgePremium.length === 0 ? (
                  <PanelEmpty degraded={marketFailed || panelFailed(marketData, "badgePremium")} />
                ) : (
                  <div className="flex flex-wrap gap-3" style={{ fontFamily: "var(--font-mono)" }}>
                    {marketData.badgePremium.map((b) => {
                      const tier = (b.tier ?? "").toUpperCase()
                      const dot = TIER_HEX[tier] ?? "#6B7280"
                      const pct = Number(b.premium_pct) || 0
                      const pctColor = pct >= 0 ? "var(--rpc-success)" : "var(--rpc-red)"
                      return (
                        <div key={tier} className="flex-1 min-w-[180px] rounded-lg border border-[color:var(--rpc-border)] bg-[var(--rpc-black)] p-3">
                          <div className="flex items-center gap-1.5">
                            <span className="inline-block h-2 w-2 rounded-full" style={{ background: dot }} />
                            <span className="text-xs font-bold text-[color:var(--rpc-text-primary)]">{tier || "—"}</span>
                          </div>
                          <div className="mt-2 text-[11px] text-[color:var(--rpc-text-secondary)]">Badged Avg: <span className="text-[color:var(--rpc-text-primary)]">{fmtUsd(Number(b.badged_avg) || 0)}</span></div>
                          <div className="text-[11px] text-[color:var(--rpc-text-secondary)]">Non-Badged Avg: <span className="text-[color:var(--rpc-text-primary)]">{fmtUsd(Number(b.unbadged_avg) || 0)}</span></div>
                          <div className="mt-2 text-2xl font-black" style={{ color: accentText(pctColor) }}>
                            {pct >= 0 ? "+" : ""}{pct.toFixed(0)}%
                          </div>
                          <div className="mt-1 text-[10px] text-[color:var(--rpc-text-muted)]">
                            {Number(b.badged_sales).toLocaleString("en-US")} badged / {Number(b.unbadged_sales).toLocaleString("en-US")} unbadged
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>
            )}

            {/* Volume by Series (hidden for Pinnacle when both empty) */}
            {!hidePinnacleSeriesAndBadge && (
              <section className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
                <h2 className="mb-3 text-lg uppercase tracking-widest text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-display)" }}>
                  Volume by Series
                </h2>
                {marketPending ? (
                  <div className="h-64 animate-pulse rounded bg-[var(--rpc-surface)]" />
                ) : seriesVolumeBars.length === 0 ? (
                  <PanelEmpty degraded={marketFailed || panelFailed(marketData, "seriesAnalytics")} />
                ) : (
                  <div className="h-72 w-full" style={{ fontFamily: "var(--font-mono)" }}>
                    <ResponsiveContainer>
                      <BarChart data={seriesVolumeBars} layout="vertical" margin={{ left: 20 }}>
                        <defs>
                          <linearGradient id="seriesBarGrad" x1="0" y1="0" x2="1" y2="0">
                            <stop offset="0%" stopColor={accent} stopOpacity={0.9} />
                            <stop offset="100%" stopColor={accent} stopOpacity={0.4} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid stroke="#27272a" strokeDasharray="3 3" />
                        <XAxis type="number" stroke="#71717a" tick={{ fontSize: 10 }} tickFormatter={(v) => `$${Number(v).toLocaleString("en-US")}`} />
                        <YAxis type="category" dataKey="name" stroke="#71717a" tick={{ fontSize: 10 }} width={100} />
                        <ReTooltip
                          contentStyle={{ background: "#09090b", border: "1px solid #27272a", fontFamily: "var(--font-mono)" }} labelStyle={{ color: "#e4e4e7" }}
                          formatter={(v, n, p: any) => {
                            const row = p?.payload ?? {}
                            return [
                              <span key="body">
                                {fmtUsd(Number(v) || 0)}
                                <div style={{ fontSize: 10, color: "#a1a1aa" }}>Avg {Number(row.sale_count) > 0 ? fmtUsd(row.avg_price || 0) : "—"} · {Number(row.sale_count).toLocaleString("en-US")} sales</div>
                              </span>,
                              "Volume",
                            ]
                          }}
                        />
                        <Bar dataKey="volume" fill="url(#seriesBarGrad)" />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </section>
            )}

            {/* Daily Volume by Series (hidden for Pinnacle when both empty) */}
            {!hidePinnacleSeriesAndBadge && (
              <section className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
                <h2 className="mb-3 text-lg uppercase tracking-widest text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-display)" }}>
                  Daily Volume by Series
                </h2>
                {marketPending ? (
                  <div className="h-64 animate-pulse rounded bg-[var(--rpc-surface)]" />
                ) : dailySeriesPivot.length === 0 ? (
                  <PanelEmpty degraded={marketFailed || panelFailed(marketData, "dailySeriesVolume")} />
                ) : (
                  <div className="h-72 w-full" style={{ fontFamily: "var(--font-mono)" }}>
                    <ResponsiveContainer>
                      <AreaChart data={dailySeriesPivot}>
                        <CartesianGrid stroke="#27272a" strokeDasharray="3 3" />
                        <XAxis dataKey="date" stroke="#71717a" tick={{ fontSize: 10 }} />
                        <YAxis stroke="#71717a" tick={{ fontSize: 10 }} tickFormatter={(v) => `$${Number(v).toLocaleString("en-US")}`} />
                        <ReTooltip contentStyle={{ background: "#09090b", border: "1px solid #27272a", fontFamily: "var(--font-mono)" }} labelStyle={{ color: "#e4e4e7" }} formatter={(v, n) => [fmtUsd(Number(v) || 0), String(n)]} />
                        <Legend formatter={legendLabel} />
                        {topSeriesKeys.map((s, i) => {
                          const color = SERIES_COLORS[i % SERIES_COLORS.length]
                          return <Area key={s} type="monotone" dataKey={s} stackId="1" stroke={color} fill={color} fillOpacity={0.6} />
                        })}
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </section>
            )}

            {/* Player Search */}
            <section className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
              <h2 className="mb-3 text-lg uppercase tracking-widest text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-display)" }}>
                {labels.player} Search
              </h2>
              <input
                value={playerQuery}
                onChange={(e) => setPlayerQuery(e.target.value)}
                placeholder={`Search by ${labels.player.toLowerCase()} name...`}
                aria-label={`Search by ${labels.player.toLowerCase()} name`}
                className="mb-3 w-full rounded-lg border border-[color:var(--rpc-border)] bg-[var(--rpc-black)] px-4 py-2 text-[color:var(--rpc-text-primary)] placeholder:text-[color:var(--rpc-text-muted)] focus:border-[color:var(--rpc-border-hover)] focus:outline-none"
                style={{ fontFamily: "var(--font-mono)" }}
              />
              {!playerQuery.trim() ? (
                <div className="py-6 text-center text-sm text-[color:var(--rpc-text-muted)]">
                  Search for a {labels.player.toLowerCase()} to see their marketplace analytics
                </div>
              ) : playerLoading ? (
                <div className="h-24 animate-pulse rounded bg-[var(--rpc-surface)]" />
              ) : playerFailed ? (
                <div className="py-6 text-center text-sm text-[color:var(--rpc-text-muted)]">
                  Couldn&apos;t load player results. This says nothing about whether{" "}
                  {playerQuery.trim()} has marketplace activity — only that we couldn&apos;t
                  read it. Try again in a moment.
                </div>
              ) : !playerResults || playerResults.length === 0 ? (
                <div className="py-6 text-center text-sm text-[color:var(--rpc-text-muted)]">{pickEmpty()}</div>
              ) : (
                <div className="overflow-x-auto" {...scrollRegion(`${labels.player} sales`)}>
                {playerResolved && (
                  <p role="status" className="pb-2 text-xs text-[color:var(--rpc-text-muted)]">
                    No exact match for &ldquo;{playerResolved.from}&rdquo; — showing <strong className="text-[color:var(--rpc-text-primary)]">{playerResolved.to}</strong>.
                  </p>
                )}
                <table className="w-full text-sm" style={{ fontFamily: "var(--font-mono)" }}>
                  <thead>
                    <tr className="border-b border-[color:var(--rpc-border)] text-left text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">
                      <th scope="col" className="py-2 pr-2">{labels.player}</th>
                      <th scope="col" className="py-2 pr-2">Set</th>
                      <th scope="col" className="py-2 pr-2">{labels.tier}</th>
                      <th scope="col" className="py-2 pr-2">Series</th>
                      <th scope="col" className="py-2 pr-2 text-right">Sales</th>
                      <th scope="col" className="py-2 pr-2 text-right">Volume</th>
                      <th scope="col" className="py-2 pr-2 text-right">Avg</th>
                      <th scope="col" className="py-2 pr-2 text-right">Min</th>
                      <th scope="col" className="py-2 text-right">Max</th>
                    </tr>
                  </thead>
                  <tbody>
                    {playerResults.map((p, i) => {
                      const tier = (p.tier ?? "").toUpperCase()
                      const dot = TIER_HEX[tier] ?? "#6B7280"
                      const clickable = !!p.edition_key
                      return (
                        // 2026-10-11: the whole row was a mouse-only onClick that opened
                        // raw JSON (/api/edition-history) in a new tab. The player name is
                        // now a real link to the edition page — keyboard reachable, and a
                        // page a collector can read.
                        <tr
                          key={i}
                          className={`border-b border-[color:var(--rpc-border)] ${clickable ? "hover:bg-[var(--rpc-surface)]/60" : ""}`}
                        >
                          <td className="py-1.5 pr-2 text-[color:var(--rpc-text-primary)]">
                            {clickable && p.edition_key ? (
                              <Link href={editionRouteHref(collection, p.edition_key)} className="hover:underline">{p.player_name ?? "—"}</Link>
                            ) : (p.player_name ?? "—")}
                          </td>
                          <td className="py-1.5 pr-2 text-[color:var(--rpc-text-secondary)]">{p.set_name ?? "—"}</td>
                          <td className="py-1.5 pr-2 text-[color:var(--rpc-text-secondary)]">
                            <span className="inline-flex items-center gap-1.5">
                              <span className="inline-block h-2 w-2 rounded-full" style={{ background: dot }} />
                              {tier || "—"}
                            </span>
                          </td>
                          <td className="py-1.5 pr-2 text-[color:var(--rpc-text-secondary)]">{analyticsSeriesLabel(p.series, collection)}</td>
                          <td className="py-1.5 pr-2 text-right text-[color:var(--rpc-text-secondary)]">{Number(p.sale_count).toLocaleString("en-US")}</td>
                          <td className="py-1.5 pr-2 text-right text-[color:var(--rpc-text-primary)]">{fmtUsd(p.volume)}</td>
                          <td className="py-1.5 pr-2 text-right text-[color:var(--rpc-text-secondary)]">{fmtUsd(p.avg_price)}</td>
                          <td className="py-1.5 pr-2 text-right text-[color:var(--rpc-text-muted)]">{fmtUsd(p.min_price)}</td>
                          <td className="py-1.5 text-right text-[color:var(--rpc-text-secondary)]">{fmtUsd(p.max_price)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                </div>
              )}
            </section>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={exportCsv}
                disabled={!marketData?.daily?.length}
                // label colour comes from labelOn(accent): white on the brand red, near-black on any other accent
                className="rounded-lg border px-5 py-2 font-semibold uppercase tracking-widest disabled:opacity-50"
                style={{
                  fontFamily: "var(--font-display)",
                  background: accentFill(accent),
                  color: labelOn(accent),
                  borderColor: accent,
                }}
              >
                Export CSV
              </button>
            </div>
          </div>
        </>
      ) : (
        <>
          {/* Portfolio tab */}
          <form
            onSubmit={(e) => { e.preventDefault(); runSearch(input) }}
            className="mb-6 flex flex-col gap-2 sm:flex-row"
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Wallet address or username"
              className="flex-1 rounded-lg border border-[color:var(--rpc-border)] bg-[var(--rpc-black)] px-4 py-2 text-[color:var(--rpc-text-primary)] placeholder:text-[color:var(--rpc-text-muted)] focus:border-[color:var(--rpc-border-hover)] focus:outline-none"
              style={{ fontFamily: "var(--font-mono)" }}
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="rounded-lg border border-[color:var(--rpc-border-hover)] bg-[var(--rpc-surface)] px-5 py-2 font-semibold text-[color:var(--rpc-text-primary)] hover:bg-[var(--rpc-surface-raised)] disabled:opacity-50"
            >
              {loading ? "Analyzing..." : "Analyze"}
            </button>
          </form>

          {activeWallet ? (
            <WalletReadNote
              wallet={data?.wallet ?? activeWallet}
              collections={[toDbSlug(collection) ?? collection]}
              onChange={() => void runSearch(activeWallet, true)}
            />
          ) : null}
          {error && <div role="alert" className="mb-4 rounded-lg border border-red-900/40 bg-red-950/20 p-3 text-sm text-red-300">{error}</div>}

          {!data && !loading && !error && (
            <div className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-8 text-center text-[color:var(--rpc-text-muted)]">
              Enter a wallet address or {collectionMeta?.label || "collection"} username to see portfolio analytics.
            </div>
          )}

          {data && (
            <div className="space-y-6">
              {data.truncated && (
                // A partial wallet presented as the whole one understates every
                // total below. Say which part was read.
                <div className="rounded-lg border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] px-3 py-2 text-[12px] text-[color:var(--rpc-text-secondary)]">
                  Figures below cover this wallet&apos;s {data.total_moments.toLocaleString("en-US")} highest-value {labels.units.toLowerCase()}
                  {data.moments_total != null && data.moments_total > data.total_moments
                    ? <> of {data.moments_total.toLocaleString("en-US")}</>
                    : null}
                  ; the lowest-value tail is not included.
                </div>
              )}
              {/* Portfolio Origin Story */}
              <section className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
                <div className="mb-3 text-[11px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">Portfolio Origin Story</div>
                {data.acquisition_failed ? (
                  <div className="rounded-lg border border-[color:var(--rpc-border)] bg-[var(--rpc-black)]/30 px-3 py-3 text-[12px] text-[color:var(--rpc-text-secondary)]">
                    Couldn&apos;t load acquisition history right now.
                  </div>
                ) : acquisitionNotIndexed ? (
                  <div className="rounded-lg border border-[color:var(--rpc-border)] bg-[var(--rpc-black)]/30 px-3 py-3 text-[12px] text-[color:var(--rpc-text-secondary)]">
                    Acquisition history not yet indexed for this collection — coming soon.
                  </div>
                ) : (
                  <>
                    <div className={(acq!.trade_count ?? 0) > 0 ? "grid grid-cols-2 gap-3 sm:grid-cols-4" : "grid grid-cols-3 gap-3"}>
                      <div>
                        <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">Packs Pulled</div>
                        <div className="text-3xl font-black" style={{ color: "var(--tier-uncommon-text)", fontFamily: "var(--font-mono)" }}>{acq!.pack_pull_count.toLocaleString("en-US")}</div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">Marketplace Buys</div>
                        <div className="text-3xl font-black text-[color:var(--rpc-text-secondary)]" style={{ fontFamily: "var(--font-mono)" }}>{acq!.marketplace_count.toLocaleString("en-US")}</div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">Challenge Rewards</div>
                        <div className="text-3xl font-black" style={{ color: "var(--rpc-warning-text)", fontFamily: "var(--font-mono)" }}>{acq!.challenge_reward_count.toLocaleString("en-US")}</div>
                      </div>
                      {/* Pinnacle peer-to-peer trades. Shown only when the wallet
                          has any, because every other collection's trade_count is
                          a real 0 and a permanent "Traded 0" tile would be noise
                          on four of the five collections. */}
                      {(acq!.trade_count ?? 0) > 0 && (
                        <div>
                          <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">Traded</div>
                          <div className="text-3xl font-black" style={{ color: "var(--rpc-info-text)", fontFamily: "var(--font-mono)" }}>{(acq!.trade_count ?? 0).toLocaleString("en-US")}</div>
                        </div>
                      )}
                    </div>
                    {acqTotal > 0 && (
                      <div className="mt-4">
                        <div className="flex h-3 w-full overflow-hidden rounded-full border border-[color:var(--rpc-border)]">
                          {pctPack > 0 && <div style={{ width: `${pctPack}%`, background: "var(--tier-uncommon)" }} />}
                          {pctMarket > 0 && <div style={{ width: `${pctMarket}%`, background: "rgb(161,161,170)" }} />}
                          {pctReward > 0 && <div style={{ width: `${pctReward}%`, background: "var(--rpc-warning)" }} />}
                          {pctGift > 0 && <div style={{ width: `${pctGift}%`, background: "var(--rpc-info)" }} />}
                          {pctTrade > 0 && <div style={{ width: `${pctTrade}%`, background: "var(--tier-rare)" }} />}
                        </div>
                        <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-[color:var(--rpc-text-muted)]" style={{ fontFamily: "var(--font-mono)" }}>
                          <span>Pack {pctPack.toFixed(0)}%</span>
                          <span>Market {pctMarket.toFixed(0)}%</span>
                          <span>Reward {pctReward.toFixed(0)}%</span>
                          {pctGift > 0 && <span>Gift {pctGift.toFixed(0)}%</span>}
                          {pctTrade > 0 && <span>Trade {pctTrade.toFixed(0)}%</span>}
                        </div>
                        {/* 2026-09-28: the split covers only the items with a
                            RECORDED acquisition (3,984 of 9,880 pins on the
                            audited Pinnacle wallet) — say so, or the bar reads
                            as the whole wallet's composition. */}
                        {data.total_moments > acqTotal && (
                          <div className="mt-2 text-[11px] text-[color:var(--rpc-text-muted)]">
                            Based on {acqTotal.toLocaleString("en-US")} of {data.total_moments.toLocaleString("en-US")} {labels.units.toLowerCase()} with a recorded acquisition.
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </section>

              {/* Liquid vs Locked — not rendered for a collection with no locking
                  (Disney Pinnacle): its pins cannot be locked, so the split is not
                  a fact about the wallet (lib/collections.ts collectionHasLocking). */}
              {collectionHasLocking(collection) && (
              <section className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
                <div className="mb-3 text-[11px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">Liquid vs Locked</div>
                {/* ⛔ The unknown bucket has its OWN tile, never folded into either of the others.
                    "Unlocked FMV" is a claim about what can be traded; counting a moment nobody checked
                    as unlocked overstated it (register #112). And never under a pair of zeros: 2027-01-01,
                    34 of 150 just-read wallets had no lock checked at all, so both headlines said "$0.00 ·
                    0 moments" over a real collection and only the small print below had its value. */}
                {(() => {
                  const unknown = data.locked.lock_unknown_count ?? 0
                  const noneChecked = unknown > 0 && data.locked.locked_count + data.locked.unlocked_count === 0
                  const tiles = [
                    ...(noneChecked ? [] : [
                      { label: "Unlocked FMV", fmv: data.locked.unlocked_fmv, count: data.locked.unlocked_count },
                      { label: "Locked FMV", fmv: data.locked.locked_fmv, count: data.locked.locked_count },
                    ]),
                    ...(unknown > 0 ? [{ label: "Lock not checked", fmv: data.locked.lock_unknown_fmv ?? 0, count: unknown }] : []),
                  ]
                  return (
                    <>
                      <div className="grid grid-cols-2 gap-3">
                        {tiles.map((t, i) => (
                          <div key={t.label} className={`rounded-lg border border-[color:var(--rpc-border)] bg-[var(--rpc-black)] p-3 ${i === tiles.length - 1 && tiles.length % 2 === 1 ? "col-span-2" : ""}`}>
                            <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">{t.label}</div>
                            <div className="text-2xl font-black text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-mono)" }}>{fmt(t.fmv)}</div>
                            <div className="mt-1 text-[11px] text-[color:var(--rpc-text-muted)]">{t.count.toLocaleString("en-US")} moment{t.count === 1 ? "" : "s"}</div>
                          </div>
                        ))}
                      </div>
                      <div className="mt-2 text-[11px] text-[color:var(--rpc-text-muted)]">
                        Locked moments cannot be listed or traded.
                        {unknown > 0 ? ` We haven’t checked ${noneChecked ? "whether any of these are" : "the last group, so we don’t know which of those are"} locked.` : ""}
                      </div>
                    </>
                  )
                })()}
              </section>
              )}

              {/* Cost Basis & P&L (TopShot only; hides on non-TS or empty cost-basis) */}
              <CostBasisCard wallet={activeWallet} urlSlug={collection} />

              {/* Marketplace Breakdown — TS vs Flowty */}
              {mpBreakdown && (() => {
                const ts = mpBreakdown.topshot ?? { count: 0, total_spent: 0, avg_price: 0 }
                const fl = mpBreakdown.flowty ?? { count: 0, total_spent: 0, avg_price: 0 }
                const total = (ts.count || 0) + (fl.count || 0)
                if (total === 0) return null
                const tsPct = total > 0 ? (ts.count / total) * 100 : 0
                const flPct = total > 0 ? (fl.count / total) * 100 : 0
                const flowtyPctSummary = typeof mpBreakdown.summary?.flowty_pct === "number" ? mpBreakdown.summary!.flowty_pct : flPct
                return (
                  <section className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <div className="text-[11px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">Marketplace Breakdown</div>
                      <div className="text-[11px] text-[color:var(--rpc-text-muted)]" style={{ fontFamily: "var(--font-mono)" }}>Flowty {Number(flowtyPctSummary).toFixed(1)}%</div>
                    </div>
                    <div className="mb-3 flex h-3 w-full overflow-hidden rounded-full border border-[color:var(--rpc-border)]">
                      {tsPct > 0 && <div style={{ width: `${tsPct}%`, background: "var(--rpc-red)" }} title={`Top Shot ${tsPct.toFixed(1)}%`} />}
                      {flPct > 0 && <div style={{ width: `${flPct}%`, background: "var(--tier-uncommon)" }} title={`Flowty ${flPct.toFixed(1)}%`} />}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-lg border border-[color:var(--rpc-border)] bg-[var(--rpc-black)] p-3">
                        <div className="flex items-center justify-between">
                          <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">Top Shot</div>
                          <span className="rounded px-1.5 py-0.5 text-[9px] font-semibold" style={{ color: "var(--rpc-red-text)", border: "1px solid rgba(239,68,68,0.35)", background: "rgba(239,68,68,0.10)", fontFamily: "var(--font-mono)" }}>TS</span>
                        </div>
                        <div className="mt-1 text-xl font-black text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-mono)" }}>{(ts.count ?? 0).toLocaleString("en-US")}</div>
                        <div className="mt-1 text-[11px] text-[color:var(--rpc-text-muted)]">purchases · {fmt(Number(ts.total_spent ?? 0))}</div>
                        <div className="mt-1 text-[11px] text-[color:var(--rpc-text-muted)]">avg {(ts.count ?? 0) > 0 ? fmt(Number(ts.avg_price ?? 0)) : "—"}</div>
                      </div>
                      <div className="rounded-lg border border-[color:var(--rpc-border)] bg-[var(--rpc-black)] p-3">
                        <div className="flex items-center justify-between">
                          <div className="text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">Flowty</div>
                          <span className="rounded px-1.5 py-0.5 text-[9px] font-semibold" style={{ color: "var(--tier-uncommon-text)", border: "1px solid rgba(20,184,166,0.35)", background: "rgba(20,184,166,0.10)", fontFamily: "var(--font-mono)" }}>Flowty</span>
                        </div>
                        <div className="mt-1 text-xl font-black text-[color:var(--rpc-text-primary)]" style={{ fontFamily: "var(--font-mono)" }}>{(fl.count ?? 0).toLocaleString("en-US")}</div>
                        <div className="mt-1 text-[11px] text-[color:var(--rpc-text-muted)]">purchases · {fmt(Number(fl.total_spent ?? 0))}</div>
                        <div className="mt-1 text-[11px] text-[color:var(--rpc-text-muted)]">avg {(fl.count ?? 0) > 0 ? fmt(Number(fl.avg_price ?? 0)) : "—"}</div>
                      </div>
                    </div>
                    <div className="mt-3 text-[11px] text-[color:var(--rpc-text-muted)]">
                      Avg price gap:{" "}
                      {ts.avg_price > 0 && fl.avg_price > 0
                        ? `${fmt(Math.abs(Number(fl.avg_price) - Number(ts.avg_price)))} ${Number(fl.avg_price) > Number(ts.avg_price) ? "higher on Flowty" : "higher on Top Shot"}`
                        : "—"}
                    </div>
                  </section>
                )
              })()}

              {/* Tier Breakdown */}
              <section className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
                <div className="mb-3 text-[11px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">{labels.tier} Breakdown</div>
                <div className="space-y-2">
                  {data.tiers.map((t) => {
                    const maxFmv = data.tiers.reduce((m, x) => Math.max(m, x.fmv), 0)
                    const w = maxFmv > 0 ? (t.fmv / maxFmv) * 100 : 0
                    const color = TIER_COLOR[t.tier] ?? "var(--tier-common)"
                    return (
                      <div key={t.tier} className="flex items-center gap-3">
                        <div className="w-28 shrink-0 text-xs font-bold" style={{ color: accentText(color), fontFamily: "var(--font-mono)" }}>{t.tier}</div>
                        <div className="relative flex-1 h-5 rounded bg-[var(--rpc-surface)] overflow-hidden">
                          <div className="absolute inset-y-0 left-0" style={{ width: `${w}%`, background: color, opacity: 0.35 }} />
                          <div className="absolute inset-0 flex items-center px-2 text-[11px] text-[color:var(--rpc-text-secondary)]" style={{ fontFamily: "var(--font-mono)" }}>
                            {t.count.toLocaleString("en-US")} · {fmt(t.fmv)}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                  {data.tiers.length === 0 && <div className="text-sm text-[color:var(--rpc-text-muted)]">No tier data.</div>}
                </div>
              </section>

              {/* Series Breakdown (hidden for Pinnacle when both empty) */}
              {!hidePinnacleSeriesAndBadge && (
                <section className="rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-4">
                  <div className="mb-3 text-[11px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">Series Breakdown</div>
                  <div className="overflow-x-auto" {...scrollRegion("Series breakdown")}>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-[color:var(--rpc-border)] text-left text-[10px] uppercase tracking-widest text-[color:var(--rpc-text-muted)]">
                        <th scope="col" className="pb-2">Series</th>
                        <th scope="col" className="pb-2 text-right">{labels.units}</th>
                        <th scope="col" className="pb-2 text-right">Total FMV</th>
                      </tr>
                    </thead>
                    <tbody style={{ fontFamily: "var(--font-mono)" }}>
                      {data.series.map((s) => (
                        <tr key={s.label} className="border-b border-[color:var(--rpc-border)]">
                          <td className="py-1.5 text-[color:var(--rpc-text-secondary)]">{s.label}</td>
                          <td className="py-1.5 text-right text-[color:var(--rpc-text-secondary)]">{s.count.toLocaleString("en-US")}</td>
                          <td className="py-1.5 text-right text-[color:var(--rpc-text-primary)]">{fmt(s.fmv)}</td>
                        </tr>
                      ))}
                      {data.series.length === 0 && (
                        <tr><td colSpan={3} className="py-3 text-center text-[color:var(--rpc-text-muted)]">No series data.</td></tr>
                      )}
                    </tbody>
                  </table>
                  </div>
                </section>
              )}

              {/* Portfolio Clarity Score removed 2026-10-18 — it was the HIGH+MEDIUM
                  confidence share of the wallet; no confidence on public surfaces
                  (Trevor, 2026-10-18). */}
              {/* Sales History (hidden silently if route doesn't exist) */}
              <SalesHistoryCard wallet={activeWallet} urlSlug={collection} />

              {/* Offers Made — renders only where offer tracking exists (Top Shot) */}
              <OffersHistoryCard wallet={activeWallet} urlSlug={collection} />

              {/* Cross-Collection Holdings (only renders when input is a username) */}
              <CrossCollectionHoldingsCard usernameInput={input || urlWallet} />

              {/* Held Time Distribution (hidden silently if route doesn't exist) */}
              <HeldTimeDistributionCard wallet={activeWallet} urlSlug={collection} />
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default function CollectionAnalyticsClient() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-6xl px-4 py-6 text-[color:var(--rpc-text-muted)]">Loading…</div>}>
      <AnalyticsInner />
    </Suspense>
  )
}
