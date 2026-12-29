"use client"

import Link from "next/link"
import { fetchJson } from "@/lib/analytics/fetch-json"

import { useEffect, useMemo, useState } from "react"
import {
  BarChart3,
  DollarSign,
  Users,
  Activity,
  CircleDollarSign,
  TimerReset,
  Sigma,
  Tag,
  Info,
} from "lucide-react"
import KpiCard from "./KpiCard"
import VolumeChart from "./VolumeChart"
import LeaderboardTable, { type LeaderboardDisplayRow } from "./LeaderboardTable"
import FilterBar, { type LoanWindow } from "./FilterBar"
import ExploreSection from "./ExploreSection"
import MarketplaceMix from "./MarketplaceMix"
import BiggestSales from "./BiggestSales"
import type {
  SalesSummaryResponse,
  SalesTimeseriesRow,
  SalesTopMoveRow,
} from "@/lib/analytics-types"
import {
  formatUsd,
  formatPrice,
  formatNumber,
  deltaPct,
  buildQs,
  normalizeCollectionProp,
  reshapeForVolumeChart,
  salesWindowLabel,
} from "@/lib/analytics-sales-compute"

const ALL_COLLECTIONS: Array<{ key: string; label: string }> = [
  { key: "topshot", label: "Top Shot" },
  { key: "allday", label: "NFL All Day" },
  { key: "golazos", label: "Golazos" },
  { key: "ufc", label: "UFC Strike" },
  { key: "pinnacle", label: "Pinnacle" },
  // ⭐ Candy MLB joined 2026-09-20, and ONLY after every panel behind this chip
  // was read against live Candy rows — summary 1,564 sales / $7,063 in 30 d, timeseries 31 buckets, leaderboard 60+ wallets, top-moves enriched. The key is the LONG slug because the
  // analytics_* RPCs normalize with `CASE … ELSE c.slug`, so Candy is keyed
  // `candy_mlb` — the same key lib/analytics-sets-dashboard-compute.ts has
  // labelled since 2026-07-31.
  { key: "candy_mlb", label: "Candy" },
]

// 2026-12-24: the intro named five collections while the chips under it offered
// six (Candy joined 09-20 and the sentence was never told). Built from the chip
// list, so the two cannot disagree again.
const SALES_COLLECTIONS_PHRASE = (() => {
  const names = ALL_COLLECTIONS.map((c) => c.label)
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names.join("")
})()

interface TimeseriesResponse {
  as_of?: string
  rows: SalesTimeseriesRow[]
  bucket: "auto" | "day" | "week"
}

interface LeaderboardResponse {
  as_of?: string
  role: string
  rows: LeaderboardDisplayRow[]
}

interface TopMovesResponse {
  as_of?: string
  rows: SalesTopMoveRow[]
}

interface SalesDashboardProps {
  collection?: string | string[] | null
  title?: string
  subtitle?: string
  hideExploreSection?: boolean
}

export default function SalesDashboard({
  collection,
  title,
  subtitle,
  hideExploreSection,
}: SalesDashboardProps = {}) {
  const pinnedCollections = useMemo(
    () => normalizeCollectionProp(collection),
    [collection]
  )
  const isPinned = pinnedCollections.length > 0

  const [window, setWindow] = useState<LoanWindow>("l30")
  const [activeCollections, setActiveCollections] = useState<string[]>(
    pinnedCollections
  )

  useEffect(() => {
    setActiveCollections(pinnedCollections)
  }, [pinnedCollections])

  const [summary, setSummary] = useState<SalesSummaryResponse | null>(null)
  const [timeseries, setTimeseries] = useState<TimeseriesResponse | null>(null)
  const [topBuyers, setTopBuyers] = useState<LeaderboardResponse | null>(null)
  const [topSellers, setTopSellers] = useState<LeaderboardResponse | null>(null)
  const [topMoves, setTopMoves] = useState<TopMovesResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    const qs = buildQs(window, activeCollections)

    // 2026-12-28: each panel shows its own answer as it lands. The page used to wait for all five, so the
    // figures already read sat behind the slowest board (30 s on a long window), and until then the PREVIOUS
    // window's figures stayed on screen under the new window's label. Null is "not answered yet".
    setLoadFailed(false)
    setSummary(null)
    setTimeseries(null)
    setTopBuyers(null)
    setTopSellers(null)
    setTopMoves(null)

    // ⚠ Was `fetch(...).then((r) => r.json())` with no status check, then
    // `setSummary(s as XResponse | null)`. A failing route answers with a
    // well-formed JSON envelope, so the parse SUCCEEDS and the ERROR OBJECT
    // reached state — and an error object is TRUTHY, so the
    // `summary ? ... : "—"` guard below took its DATA branch and called
    // formatUsd(undefined) -> "$0", formatNumber(undefined) -> "0".
    // The em-dash fallback existed to prevent exactly that and was
    // unreachable. Leaving null on failure is what makes it work again.
    const panel = async (path: string, set: (v: any) => void) => {
      const r = await fetchJson(path)
      if (cancelled) return
      if (r.ok) set(r.json)
      else setLoadFailed(true)
    }

    Promise.all([
      panel(`/api/analytics/sales/summary?${qs}`, setSummary),
      panel(`/api/analytics/sales/timeseries?${qs}`, setTimeseries),
      panel(`/api/analytics/sales/leaderboard?role=buyer&min_volume=100&${qs}`, setTopBuyers),
      panel(`/api/analytics/sales/leaderboard?role=seller&min_volume=100&${qs}`, setTopSellers),
      panel(`/api/analytics/sales/top-moves?limit=20&${qs}`, setTopMoves),
    ])
      .then(() => {
        if (!cancelled) setRefreshedAt(new Date().toISOString())
      })
      .catch(() => {
        // soft-fail — components render their own empty states
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [window, activeCollections])

  // The oldest read on the page: on a long window each panel is a stored answer with its own time (2026-12-29),
  // and one line must not claim a newer time than any figure above it.
  const figuresAsOf = useMemo(() => {
    const times = [summary, timeseries, topBuyers, topSellers, topMoves]
      .map((p) => (p?.as_of ? Date.parse(p.as_of) : NaN))
      .filter((t) => Number.isFinite(t))
    return times.length > 0 ? Math.min(...times) : null
  }, [summary, timeseries, topBuyers, topSellers, topMoves])

  const windowLabel = useMemo(() => salesWindowLabel(window), [window])

  const prior = summary?.prior_period ?? null
  const volumeDelta = deltaPct(summary?.total_volume_usd, prior?.total_volume_usd)
  const salesDelta = deltaPct(summary?.total_sales, prior?.total_sales)
  const buyersDelta = deltaPct(summary?.unique_buyers, prior?.unique_buyers)
  const sellersDelta = deltaPct(summary?.unique_sellers, prior?.unique_sellers)
  const avgPriceDelta = deltaPct(summary?.avg_price_usd, prior?.avg_price_usd)
  const medianDelta = deltaPct(summary?.median_price_usd, prior?.median_price_usd)

  const reshapedTimeseries = useMemo(
    () => (timeseries ? reshapeForVolumeChart(timeseries.rows) : []),
    [timeseries]
  )

  // 2026-10-25: a panel whose read has not landed must not render its empty state —
  // "No sales in this window yet." was the server-rendered HTML of /analytics/sales
  // (loading) and survived a failed read beneath the banner below, beside a section
  // reading 99.5k sales in 30 days. Null data = not answered: say loading or failed.
  const pending = (data: unknown, heightClass: string) =>
    data == null ? (
      <div
        className={`flex ${heightClass} items-center justify-center rounded-xl border border-dashed border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] text-sm text-[color:var(--rpc-text-muted)]`}
      >
        {loading ? "Loading…" : "Couldn\u2019t load this panel just now."}
      </div>
    ) : null

  return (
    <div className="space-y-8">
      {loadFailed && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-[color:var(--rpc-red-border)] bg-[var(--rpc-red-bg)] px-4 py-3 text-sm text-[color:var(--rpc-text-muted)]"
        >
          Couldn&apos;t load some of this data just now &mdash; the figures below are
          shown as &mdash; rather than guessed. This says nothing about the market.
        </div>
      )}
      <FilterBar
        title={title ?? "Sales Analytics"}
        subtitle={
          subtitle ??
          `Live secondary-market activity across ${SALES_COLLECTIONS_PHRASE}.${window === "l7" || window === "l30" || window === "l90" ? " Data refreshes every 10 minutes." : ""}`
        }
        collections={isPinned ? [] : ALL_COLLECTIONS}
        activeCollections={activeCollections}
        onCollectionsChange={setActiveCollections}
        window={window}
        onWindowChange={setWindow}
      />
      {/* The sales functions read `sales` from Jan 1 2025 (SALES_SUMMARY_FLOOR_ISO, lib/analytics/window.ts)
          and Pinnacle's own table in full, so "All time" needs saying for everything but Pinnacle alone. */}
      {window === "all" && !(activeCollections.length === 1 && activeCollections[0] === "pinnacle") ? (
        <p data-testid="sales-all-time-note" className="text-xs text-[color:var(--rpc-text-muted)]">
          All time covers sales since January 1, 2025
          {activeCollections.length === 0 || activeCollections.includes("pinnacle")
            ? ", and Pinnacle sales since December 2024."
            : "."}
        </p>
      ) : null}

      <section className="grid gap-3 grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <KpiCard
          label="Total volume"
          value={summary ? formatUsd(summary.total_volume_usd) : "—"}
          sublabel={summary ? `${formatNumber(summary.total_sales)} sales` : undefined}
          delta={volumeDelta}
          icon={DollarSign}
          accent="emerald"
        />
        <KpiCard
          label="Sale count"
          value={summary ? formatNumber(summary.total_sales) : "—"}
          sublabel={windowLabel}
          delta={salesDelta}
          icon={BarChart3}
          accent="sky"
        />
        <KpiCard
          label="Unique buyers"
          value={summary ? formatNumber(summary.unique_buyers) : "—"}
          sublabel="On-chain only"
          delta={buyersDelta}
          icon={Users}
          accent="emerald"
        />
        <KpiCard
          label="Unique sellers"
          value={summary ? formatNumber(summary.unique_sellers) : "—"}
          sublabel="On-chain only"
          delta={sellersDelta}
          icon={Users}
          accent="amber"
        />
        <KpiCard
          label="Average price"
          value={summary ? formatPrice(summary.avg_price_usd) : "—"}
          sublabel={summary?.p90_price_usd != null ? `P90 ${formatPrice(summary.p90_price_usd)}` : undefined}
          delta={avgPriceDelta}
          icon={Sigma}
          accent="sky"
        />
        <KpiCard
          label="Median price"
          value={summary ? formatPrice(summary.median_price_usd) : "—"}
          sublabel={summary?.max_price_usd != null ? `Max ${formatPrice(summary.max_price_usd)}` : undefined}
          delta={medianDelta}
          icon={Tag}
          accent="rose"
        />
      </section>

      <div className="rounded-lg border border-amber-900/40 bg-amber-950/20 p-3 flex items-start gap-2.5">
        <Info size={16} className="text-amber-400 flex-shrink-0 mt-0.5" />
        <p className="text-xs text-[color:var(--rpc-text-secondary)] leading-relaxed">
          Buyer and seller counts reflect on-chain marketplace activity only. NBA Top Shot’s centralized
          marketplace (most of total volume) doesn’t expose participant wallets, so leaderboard data is
          concentrated on Flowty and direct on-chain Pinnacle sales. Total volume figures include all
          marketplaces.{" "}
          <Link
            href="/analytics/methodology/sales"
            className="text-amber-300 hover:text-amber-200 underline underline-offset-2"
          >
            Methodology
          </Link>
        </p>
      </div>

      <section className="rounded-xl border border-[color:var(--rpc-border)] bg-[color:var(--rpc-surface-raised)] p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-lg font-semibold text-[color:var(--rpc-text-primary)]">Volume over time</h2>
            <p className="text-xs text-[color:var(--rpc-text-muted)]">
              {isPinned ? `${pinnedCollections.join(", ")} · ` : "Stacked by collection · "}
              {windowLabel}
            </p>
          </div>
        </div>
        {pending(timeseries, "h-80") ?? (
          <VolumeChart
            rows={reshapedTimeseries}
            activeCollections={activeCollections}
            weekly={timeseries?.bucket === "week"}
            singleCollection={isPinned}
            emptyText="No sales in this window."
          />
        )}
      </section>

      {pending(summary, "h-32") ?? <MarketplaceMix data={summary?.marketplace_breakdown} />}

      <section className="grid gap-6 lg:grid-cols-2">
        {pending(topBuyers, "h-32") ?? (
          <LeaderboardTable
            rows={topBuyers?.rows ?? []}
            party="buyer"
            window={windowLabel}
          />
        )}
        {pending(topSellers, "h-32") ?? (
          <LeaderboardTable
            rows={topSellers?.rows ?? []}
            party="seller"
            window={windowLabel}
          />
        )}
      </section>

      <section>
        <div className="mb-4">
          <h2 className="text-lg font-semibold text-[color:var(--rpc-text-primary)]">Biggest sales</h2>
          <p className="text-xs text-[color:var(--rpc-text-muted)]">
            Largest individual sales in {windowLabel.toLowerCase()} · USD-pegged
          </p>
        </div>
        {pending(topMoves, "h-32") ?? <BiggestSales rows={topMoves?.rows ?? []} />}
      </section>

      {hideExploreSection ? null : (
        <ExploreSection
          title="Per-collection drill-downs"
          items={[
            {
              label: "Top Shot Sales",
              description: "Secondary-market volume across NBA Top Shot.",
              href: "/analytics/sales/topshot",
              enabled: true,
            },
            {
              label: "NFL All Day Sales",
              description: "Sales across NFL All Day moments.",
              href: "/analytics/sales/allday",
              enabled: true,
            },
            {
              label: "Golazos Sales",
              description: "Sales across LaLiga Golazos.",
              href: "/analytics/sales/golazos",
              enabled: true,
            },
            {
              label: "Pinnacle Sales",
              description: "Direct on-chain Pinnacle sales — full wallet detail.",
              href: "/analytics/sales/pinnacle",
              enabled: true,
            },
          ]}
        />
      )}

      <footer className="flex flex-wrap items-center gap-3 text-xs text-[color:var(--rpc-text-muted)] pt-2 border-t border-[color:var(--rpc-border)]">
        <span className="inline-flex items-center gap-1.5">
          <Activity size={12} className="text-emerald-500" />
          {loading ? "Refreshing…" : refreshedAt ? `Refreshed ${new Date(refreshedAt).toLocaleTimeString()}` : "Idle"}
        </span>
        {/* 2026-12-25: "Refreshed" is when this page last ASKED. The summary may be a kept answer (up to an
            hour old, or the last one for up to six when a read fails), and on a long window all five panels are
            stored ones (up to two days old), so it prints the time the oldest was READ. */}
        {!loading && figuresAsOf !== null ? (
          <span data-testid="sales-summary-as-of">
            Sales figures as of {new Date(figuresAsOf).toLocaleString("en-US")}
          </span>
        ) : null}
        <span className="text-[color:var(--rpc-text-muted)]">·</span>
        <Link
          href="/analytics/methodology/sales"
          className="hover:text-emerald-400 transition-colors inline-flex items-center gap-1"
        >
          <BarChart3 size={12} />
          Methodology
        </Link>
        <span className="text-[color:var(--rpc-text-muted)]">·</span>
        <span className="inline-flex items-center gap-1.5">
          <CircleDollarSign size={12} />
          USD-pegged token volumes
        </span>
        <span className="text-[color:var(--rpc-text-muted)]">·</span>
        <span className="inline-flex items-center gap-1.5">
          <TimerReset size={12} />
          10-min refresh
        </span>
      </footer>
    </div>
  )
}
