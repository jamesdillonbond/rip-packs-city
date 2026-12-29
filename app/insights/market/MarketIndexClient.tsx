"use client"

// app/insights/market/MarketIndexClient.tsx
//
// Client interactivity layer for the public RPC Index (tier-segmented market
// index). The server component (page.tsx) fetches the trailing-120-day rows
// from topshot_market_index_daily server-side and passes them in as
// `initialRows`, so the per-tier headline cards + the inline-SVG index chart +
// the volume bars all render in the raw server HTML (crawlable) instead of only
// after JS — the chart is computed by pure functions from the rows, so it
// server-renders fully. The only client interactivity is the legend
// show/hide toggle. There are no fetch-changing filters, so this component
// never refetches; freshness is handled by the server page's revalidate.
//
// 2026-10-28: per collection — `collection` (nba-top-shot | nfl-all-day) picks the tiers, colours, copy and share
// link from lib/insights/market-index-collections.ts. NFL All Day's board is its own page, /insights/allday-market.
// Every All Day number in the copy is computed from the rows, never typed in.

import { accentText } from "@/lib/accent-text"
import { Fragment, useMemo, useState } from "react"
import Link from "next/link"
import { FreshnessStamp } from "@/components/insights/FreshnessStamp"
import { usdSignFirst } from "@/lib/usd-format"
import { marketIndexConfig, otherMarketIndexes, type MarketIndexCollection } from "@/lib/insights/market-index-collections"
import { MIN_WINDOW_SALES, TREND_WINDOW_DAYS, tierTrend, windowLevel, type TrendDay } from "@/lib/insights/market-index-trend"
import ClampOnPhone from "@/components/ui/ClampOnPhone"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

export type Row = {
  d: string
  tier: string
  sales: number | string | null
  volume_usd: number | string | null
  median_px: number | string | null
  avg_px: number | string | null
  max_px: number | string | null
}

// Tiers we plot come from the collection's config, in descending typical-value order. ALL is intentionally
// excluded from the index lines (commons dominate it, so it isn't a meaningful "index") — ALL feeds the volume
// bar only. Colours: hardcoded hex there too (an SVG stroke can't use CSS vars).
type PlotTier = string

function num(v: number | string | null): number | null {
  if (v == null) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function fmtUsd(n: number | null): string {
  const neg = usdSignFirst(n, fmtUsd); if (neg !== null) return neg
  if (n == null) return "—"
  const v = Number(n)
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`
  if (v >= 1000) return `$${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k`
  if (v >= 10) return `$${v.toFixed(0)}`
  return `$${v.toFixed(2)}`
}

function fmtInt(n: number | null): string {
  return n == null ? "—" : n.toLocaleString("en-US")
}

/** A tier's total sales over the rows' window (0 when it never traded). Only called after a successful read. */
function tierSales(rows: Row[], tier: string): number {
  let total = 0
  for (const r of rows) if ((r.tier ?? "").toUpperCase() === tier) total += num(r.sales) ?? 0
  return total
}

function fmtPctChange(n: number | null): string {
  if (n == null) return "—"
  const r = Math.round(n)
  return `${r > 0 ? "+" : ""}${r}%`
}

function fmtDateShort(d: string): string {
  // d is "YYYY-MM-DD". Render as "May 31" without TZ drift (parse parts).
  const [, m, day] = d.split("-").map(Number)
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
  return `${months[(m ?? 1) - 1]} ${day}`
}

type TierPoint = { d: string; median: number; index: number; xi: number }

type Built = {
  // x spine: every date that has an ALL row (i.e. any sales that day), asc
  dates: string[]
  // per-tier normalized series (only days the tier actually traded)
  series: Record<string, TierPoint[]>
  // per-tier headline: latest median, latest index, 30d % change
  headline: Record<
    string,
    { latestMedian: number | null; latestIndex: number | null; change30d: number | null }
  >
  // daily total GMV from the ALL row, aligned to `dates`
  volume: { d: string; v: number }[]
}

/** Share of the window's sales that were Commons — computed, so the copy never quotes a stale typed-in ratio. */
function commonShare(rows: Row[], tier = "COMMON"): number | null {
  let all = 0
  let common = 0
  for (const r of rows) {
    const n = num(r.sales) ?? 0
    const t = (r.tier ?? "").toUpperCase()
    if (t === "ALL") all += n
    else if (t === tier) common += n
  }
  return all > 0 ? common / all : null
}

function buildSeries(rows: Row[], plotTiers: readonly string[]): Built {
  const byTier: Record<string, Map<string, { median: number | null; volume: number | null; sales: number }>> = {}
  for (const r of rows) {
    const t = (r.tier ?? "").toUpperCase()
    if (!byTier[t]) byTier[t] = new Map()
    byTier[t].set(r.d, { median: num(r.median_px), volume: num(r.volume_usd), sales: num(r.sales) ?? 0 })
  }

  // Date spine = ALL rows (present on every day with any sale); fall back to
  // the union of all dates if ALL is somehow absent.
  let dates: string[] = []
  if (byTier["ALL"]) {
    dates = [...byTier["ALL"].keys()].sort()
  } else {
    const set = new Set<string>()
    for (const m of Object.values(byTier)) for (const k of m.keys()) set.add(k)
    dates = [...set].sort()
  }
  const xIndex = new Map(dates.map((d, i) => [d, i]))

  const series = {} as Record<string, TierPoint[]>
  const headline = {} as Built["headline"]

  // The most recent date in range, used as the anchor for "30d change".
  const latestDate = dates[dates.length - 1] ?? null

  for (const tier of plotTiers) {
    const m = byTier[tier]
    const pts: TierPoint[] = []
    let trend: { level: number | null; change30d: number | null } = { level: null, change30d: null }
    if (m) {
      // Ordered list of (date, median) the tier actually traded.
      const ordered = [...m.entries()]
        .filter(([d, v]) => v.median != null && v.sales > 0 && xIndex.has(d))
        .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      const days: TrendDay[] = ordered.map(([d, v]) => ({ d, median: v.median as number, sales: v.sales }))
      const levels = days.map((x) => ({ d: x.d, median: windowLevel(days, x.d).level as number }))
      // Base 100 = the first 7 days of the window, not whatever happened to sell on day one.
      const first = days[0] ? new Date(Date.parse(`${days[0].d}T00:00:00Z`) + (TREND_WINDOW_DAYS - 1) * 86_400_000).toISOString().slice(0, 10) : null
      const base = first ? windowLevel(days, first).level : null
      for (const { d, median } of levels) {
        // The first days have no full 7-day price yet; the line starts where one exists.
        if (first && d < first && levels.some((l) => l.d >= first)) continue
        pts.push({ d, median, index: base && base > 0 ? (median / base) * 100 : 100, xi: xIndex.get(d) as number })
      }
      trend = tierTrend(days, latestDate)
    }
    series[tier] = pts

    // Headline metrics.
    const latest = pts.length ? pts[pts.length - 1] : null
    headline[tier] = {
      latestMedian: trend.level,
      latestIndex: latest ? latest.index : null,
      change30d: trend.change30d,
    }
  }

  const allMap = byTier["ALL"]
  const volume = dates.map((d) => ({ d, v: allMap?.get(d)?.volume ?? 0 }))

  return { dates, series, headline, volume }
}

// ── Inline SVG index chart ─────────────────────────────────────────────────
function IndexChart({
  built,
  hidden,
  plotTiers,
  tierHex,
}: {
  built: Built
  hidden: Set<PlotTier>
  plotTiers: readonly string[]
  tierHex: Record<string, string>
}) {
  const W = 1000
  const H = 360
  const padL = 46
  const padR = 18
  const padT = 18
  const padB = 34
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const N = built.dates.length
  const x = (xi: number) => (N <= 1 ? padL + plotW / 2 : padL + (xi / (N - 1)) * plotW)

  // y domain from visible points; base 100 always in view.
  let maxIdx = 120
  for (const tier of plotTiers) {
    if (hidden.has(tier)) continue
    for (const p of built.series[tier]) if (p.index > maxIdx) maxIdx = p.index
  }
  const yMax = Math.ceil(maxIdx / 50) * 50
  const y = (idx: number) => padT + (1 - idx / yMax) * plotH

  const yTicks: number[] = []
  for (let v = 0; v <= yMax; v += 50) yTicks.push(v)

  // x tick labels — ~6 evenly spaced dates.
  const xTickCount = Math.min(6, N)
  const xTicks: number[] = []
  if (N > 0) {
    for (let i = 0; i < xTickCount; i++) {
      xTicks.push(Math.round((i / Math.max(1, xTickCount - 1)) * (N - 1)))
    }
  }

  function pathFor(tier: PlotTier): string {
    const pts = built.series[tier]
    if (pts.length === 0) return ""
    return pts
      .map((p, i) => `${i === 0 ? "M" : "L"}${x(p.xi).toFixed(1)},${y(p.index).toFixed(1)}`)
      .join(" ")
  }

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      role="img"
      aria-label="Normalized per-tier price index over the trailing window"
      style={{ display: "block" }}
    >
      {/* gridlines + y labels */}
      {yTicks.map((v) => (
        <g key={v}>
          <line
            x1={padL}
            x2={W - padR}
            y1={y(v)}
            y2={y(v)}
            style={{ stroke: v === 100 ? "rgba(224,58,47,0.45)" : "var(--rpc-border-subtle)" }}
            strokeWidth={v === 100 ? 1.5 : 1}
            strokeDasharray={v === 100 ? "4 3" : undefined}
          />
          <text
            x={padL - 8}
            y={y(v) + 4}
            textAnchor="end"
            style={{ fill: "var(--rpc-text-muted)" }}
            fontSize={13}
            fontFamily="monospace"
          >
            {v}
          </text>
        </g>
      ))}

      {/* x labels */}
      {xTicks.map((xi) => (
        <text
          key={xi}
          x={x(xi)}
          y={H - 10}
          textAnchor="middle"
          style={{ fill: "var(--rpc-text-muted)" }}
          fontSize={13}
          fontFamily="monospace"
        >
          {built.dates[xi] ? fmtDateShort(built.dates[xi]) : ""}
        </text>
      ))}

      {/* lines + dots */}
      {plotTiers.filter((t) => !hidden.has(t)).map((tier) => {
        const pts = built.series[tier]
        const hex = tierHex[tier] ?? "#94A3B8"
        return (
          <g key={tier}>
            <path d={pathFor(tier)} fill="none" stroke={hex} strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />
            {pts.map((p) => (
              <circle key={p.d} cx={x(p.xi)} cy={y(p.index)} r={pts.length > 60 ? 0 : 2.4} fill={hex} />
            ))}
          </g>
        )
      })}
    </svg>
  )
}

// ── Inline SVG volume bars ─────────────────────────────────────────────────
function VolumeBars({ volume }: { volume: { d: string; v: number }[] }) {
  const W = 1000
  const H = 150
  const padL = 46
  const padR = 18
  const padT = 12
  const padB = 26
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const N = volume.length
  const maxV = Math.max(1, ...volume.map((p) => p.v))
  const bw = N > 0 ? Math.max(1, (plotW / N) * 0.7) : 1
  const x = (i: number) => (N <= 1 ? padL + plotW / 2 : padL + (i / N) * plotW + (plotW / N - bw) / 2)
  const y = (v: number) => padT + (1 - v / maxV) * plotH

  const yTicks = [0, maxV / 2, maxV]

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      role="img"
      aria-label="Daily total marketplace volume in USD"
      style={{ display: "block" }}
    >
      {yTicks.map((v, i) => (
        <g key={i}>
          <line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} style={{ stroke: "var(--rpc-border-subtle)" }} strokeWidth={1} />
          <text x={padL - 8} y={y(v) + 4} textAnchor="end" style={{ fill: "var(--rpc-text-muted)" }} fontSize={12} fontFamily="monospace">
            {fmtUsd(v)}
          </text>
        </g>
      ))}
      {volume.map((p, i) => (
        <rect key={p.d} x={x(i)} y={y(p.v)} width={bw} height={Math.max(0, padT + plotH - y(p.v))} fill="rgba(224,58,47,0.55)" />
      ))}
    </svg>
  )
}

type Props = {
  initialRows: Row[]
  initialFetchedAt: string | null
  /** Set when the server-side read FAILED (as opposed to legitimately
   *  returning zero rows). An empty board must never imply "the market was
   *  quiet" when the truth is "we could not read it". */
  loadError?: string | null
  /** Which collection's index this is — tiers, colours, copy and share link follow it. */
  collection?: MarketIndexCollection
}

export default function MarketIndexClient({ initialRows, initialFetchedAt, loadError = null, collection = "nba-top-shot" }: Props) {
  const cfg = marketIndexConfig(collection)
  const isAllDay = collection === "nfl-all-day"
  const isPinnacle = collection === "disney-pinnacle"
  const PLOT_TIERS = cfg.plotTiers
  const TIER_HEX = cfg.tierHex
  // The server provides the full trailing-120-day window; there are no
  // fetch-changing filters, so we never refetch — the chart is pure-function
  // derived from these rows and renders server-side.
  const rows = initialRows
  const fetchedAt = initialFetchedAt
  const [hidden, setHidden] = useState<Set<PlotTier>>(new Set())

  const built = useMemo(() => buildSeries(rows, marketIndexConfig(collection).plotTiers), [rows, collection])
  // Disney Pinnacle (2026-11-23): the dominant tier is OPEN (Open / Open Event / Starter editions).
  const openPct = useMemo(() => {
    const share = commonShare(rows, "OPEN")
    return share == null ? null : Math.round(share * 100)
  }, [rows])
  const commonPct = useMemo(() => {
    const share = commonShare(rows)
    return share == null ? null : Math.round(share * 100)
  }, [rows])

  // A read failure and a genuinely empty window look identical once the rows
  // array is empty — say which one it is.
  const emptyLabel = loadError
    ? "Market index temporarily unavailable — we could not load the data. This is not a quiet market; please retry shortly."
    : "No market data in range."

  function toggleTier(t: PlotTier) {
    setHidden((prev) => {
      const next = new Set(prev)
      if (next.has(t)) next.delete(t)
      else next.add(t)
      return next
    })
  }

  const tweetIntent = useMemo(() => {
    const text = isPinnacle
      ? `Disney Pinnacle's blended price is dominated by Open Edition pins.\n\nThe RPC Index segments it by edition type — what Limited and Open pins are actually doing:`
      : isAllDay
      ? `NFL All Day's blended market price is dominated by commons.\n\nThe RPC Index segments it by tier — what Legendary, Rare, and Uncommon moments are actually doing:`
      : `Top Shot's "floor price" is a sub-$1 number dominated by commons.\n\nThe RPC Index segments the market by tier — what Legendary, Rare, and Fandom moments are actually doing:`
    const url = `${SITE_URL}${marketIndexConfig(collection).path}`
    return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`
  }, [isAllDay, isPinnacle, collection])

  // Cards in descending typical-value order, skipping tiers with no data.
  const cardTiers = PLOT_TIERS.filter((t) => built.headline[t]?.latestMedian != null)

  return (
    <main style={styles.page}>
      <style>{CSS}</style>

      <section className="rpc-mk-hero">
        <div className="rpc-mk-eyebrow">RPC Insights · Public</div>
        <h1 className="rpc-mk-h1">{isPinnacle ? "The RPC Index · Disney Pinnacle" : isAllDay ? "The RPC Index · NFL All Day" : "The RPC Index"}</h1>
        {/* Description only: three lines and "More" on a phone. */}
        <ClampOnPhone testId="market-index-intro">
        {isPinnacle ? (
          <p className="rpc-mk-lede">
            Disney Pinnacle&apos;s blended price is set by <strong>Open Edition pins, which dominate by volume</strong>
            {openPct != null ? <> — {openPct}% of the sales in this window</> : null}. One blended price hides what
            the rarer pins are doing. So we <strong>segment by edition type</strong> and index each one to 100 at the
            start of the window: a normalized read of what Limited and Open pins are <em>actually</em> doing.
          </p>
        ) : isAllDay ? (
          <p className="rpc-mk-lede">
            NFL All Day&apos;s blended market price is set by{" "}
            <strong>commons, which dominate by volume</strong>
            {commonPct != null ? <> — {commonPct}% of the sales in this window</> : null}. One blended price hides
            everything that matters. So we <strong>segment by tier</strong> and index each one to 100 at the start of
            the window: a normalized read of what Legendary, Rare, Uncommon, and Common moments are{" "}
            <em>actually</em> doing.
          </p>
        ) : (
          <p className="rpc-mk-lede">
            Top Shot&apos;s market &ldquo;floor&rdquo; is a sub-$1 number because{" "}
            <strong>commons dominate by volume</strong> — roughly 450 of every 550
            daily sales. One blended price hides everything that matters. So we{" "}
            <strong>segment by tier</strong> and index each one to 100 at the start
            of the window: a normalized read of what Legendary, Rare, Fandom, and
            Common moments are <em>actually</em> doing.
          </p>
        )}
        </ClampOnPhone>
        <div className="rpc-mk-meta-row">
          <span className="rpc-mk-meta">
            Updated <FreshnessStamp iso={fetchedAt} />
          </span>
          <span className="rpc-mk-meta-sep">·</span>
          <span className="rpc-mk-meta">Trailing 120 days</span>
          <span className="rpc-mk-meta-sep">·</span>
          <span className="rpc-mk-meta">No signup</span>
          <span className="rpc-mk-meta-sep">·</span>
          {/* Each collection's index is its own page; this links the other one. */}
          {otherMarketIndexes(collection).map((o, i) => (
            <Fragment key={o.path}>
              {i > 0 ? <span className="rpc-mk-meta-sep">·</span> : null}
              <Link href={o.path} className="rpc-mk-meta" data-testid={i === 0 ? "mk-other-index" : `mk-other-index-${i}`}>
                {o.label} index →
              </Link>
            </Fragment>
          ))}
        </div>
      </section>

      {/* ── Per-tier headline cards ───────────────────────────────────── */}
      <section className="rpc-mk-cards" aria-label="Per-tier headline">
        {cardTiers.length === 0 ? (
          <div className="rpc-mk-state" role={loadError ? "alert" : undefined}>{emptyLabel}</div>
        ) : (
          cardTiers.map((t) => {
            const h = built.headline[t]
            const up = (h.change30d ?? 0) >= 0
            return (
              <div key={t} className="rpc-mk-card" style={{ borderTopColor: TIER_HEX[t] }}>
                <div className="rpc-mk-card-tier" style={{ color: accentText(TIER_HEX[t]) }}>
                  {t}
                </div>
                <div className="rpc-mk-card-index">{h.latestIndex != null ? Math.round(h.latestIndex) : "—"}</div>
                <div className="rpc-mk-card-sub">
                  7-day price {fmtUsd(h.latestMedian)}
                </div>
                <div className={`rpc-mk-card-chg ${up ? "rpc-mk-up" : "rpc-mk-down"}`}>
                  {fmtPctChange(h.change30d)} <span className="rpc-mk-chg-cap">30d</span>
                </div>
              </div>
            )
          })
        )}
      </section>

      {/* ── Index chart ───────────────────────────────────────────────── */}
      <section className="rpc-mk-chart-wrap" aria-label="Normalized tier index">
        <div className="rpc-mk-chart-head">
          <h2 className="rpc-mk-h2">Normalized index — base 100</h2>
          <div className="rpc-mk-legend" role="group" aria-label="Toggle tiers">
            {PLOT_TIERS.map((t) => (
              <button
                key={t}
                type="button"
                className={`rpc-mk-legend-btn ${hidden.has(t) ? "rpc-mk-legend-off" : ""}`}
                onClick={() => toggleTier(t)}
                aria-pressed={!hidden.has(t)}
              >
                <span className="rpc-mk-legend-dot" style={{ background: TIER_HEX[t] }} />
                {t}
              </button>
            ))}
          </div>
        </div>
        {built.dates.length === 0 ? (
          <div className="rpc-mk-state" role={loadError ? "alert" : undefined}>{emptyLabel}</div>
        ) : (
          <IndexChart built={built} hidden={hidden} plotTiers={PLOT_TIERS} tierHex={TIER_HEX} />
        )}
      </section>

      {/* ── Volume bars ───────────────────────────────────────────────── */}
      <section className="rpc-mk-chart-wrap" aria-label="Daily volume">
        <div className="rpc-mk-chart-head">
          <h2 className="rpc-mk-h2">Daily marketplace volume (all tiers)</h2>
        </div>
        {built.volume.length === 0 ? (
          <div className="rpc-mk-state">No volume in range.</div>
        ) : (
          <VolumeBars volume={built.volume} />
        )}
      </section>

      {/* ── Footer ────────────────────────────────────────────────────── */}
      <section className="rpc-mk-footer">
        <div className="rpc-mk-method">
          <h3 className="rpc-mk-h3">Methodology</h3>
          <p>
            Each tier&apos;s <strong>index</strong> = its 7-day price (the median sale over the last 7 days, each day
            weighted by its sales) ÷ the same price over the first 7 days of the window × 100. The 30-day change compares
            two 7-day prices, and is left blank when either week had fewer than {MIN_WINDOW_SALES} sales. Indexing
            removes the absolute-price gap between tiers so a Common and a
            Legendary can share one chart and you read <em>momentum</em>, not
            dollars.
          </p>
          {isPinnacle ? (
            <>
              <p>
                Built from <strong>real secondary-market sales only</strong> (price &gt; $0), rolled up daily and priced
                per pin. Disney Pinnacle has no rarity tier, so its <strong>edition type</strong> is the tier: Limited
                (Limited and Limited Event editions) and Open (Open, Open Event and Starter editions). Limited Release
                pins, new with Holiday 2026, count as Limited in the two capped finishes (Radiant Glass, Holographic
                Titanium) and Open in the rest. We never zero-fill a day with no sales. <strong>Legendary is not shown:</strong>{" "}
                {loadError
                  ? "its 1-of-1 to 25-copy grails trade too rarely for an index."
                  : <>it traded {fmtInt(tierSales(rows, "LEGENDARY"))} {tierSales(rows, "LEGENDARY") === 1 ? "time" : "times"} in this window, mostly different 1-of-1 to 25-copy pins, so a day&apos;s median would be which grail sold, not a price level.</>}
              </p>
              <p>
                <strong>Why no single &ldquo;Pinnacle price&rdquo;:</strong> Open Edition pins swamp the count, so a
                blended median says little about the Limited pins collectors chase. Edition types are the honest unit.
              </p>
            </>
          ) : isAllDay ? (
            <>
              <p>
                Built from <strong>real secondary-market sales only</strong>{" "}
                (price &gt; $0), rolled up daily. Legendary trades a few times a day and not every day, so its line
                is sparse — we never zero-fill a day with no sales. <strong>Ultimate is not shown:</strong>{" "}
                {loadError
                  ? "it trades too rarely for an index."
                  : <>it traded {fmtInt(tierSales(rows, "ULTIMATE"))} {tierSales(rows, "ULTIMATE") === 1 ? "time" : "times"} in this window, too few for an index.</>}
              </p>
              <p>
                <strong>Why no single &ldquo;All Day price&rdquo;:</strong> commons swamp the count, so a blended
                median says nothing about the tiers collectors actually trade up into. Tiers are the honest unit.
              </p>
            </>
          ) : (
            <>
              <p>
                Built from <strong>real secondary-market sales only</strong>{" "}
                (price &gt; $0), rolled up daily; we never zero-fill a day with no sales. <strong>Ultimate is not
                shown:</strong>{" "}
                {loadError
                  ? "it trades too rarely for an index."
                  : <>it traded {fmtInt(tierSales(rows, "ULTIMATE"))} {tierSales(rows, "ULTIMATE") === 1 ? "time" : "times"} in this window, mostly different Moments, so a day&apos;s median would be which one sold, not a price level.</>}
              </p>
              <p>
                <strong>Why no single &ldquo;Top Shot price&rdquo;:</strong> the
                all-market median is sub-$1 because commons swamp the count. Quoting
                it would be as dishonest as a face-value 200× pack EV. Tiers are the
                honest unit.
              </p>
            </>
          )}
        </div>

        <div className="rpc-mk-share">
          <a href={tweetIntent} target="_blank" rel="noopener noreferrer" className="rpc-mk-share-btn">
            Share on Twitter
          </a>
          <Link href="/insights" className="rpc-mk-back">
            More public insights →
          </Link>
        </div>
      </section>
    </main>
  )
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    minHeight: "100vh",
    background: "var(--rpc-black)",
    color: "var(--rpc-text-primary)",
    fontFamily: "var(--font-body)",
    padding: "32px 20px 80px",
  },
}

const CSS = `
.rpc-mk-hero {
  max-width: 1180px;
  margin: 0 auto 28px;
  padding-bottom: 24px;
  border-bottom: 1px solid var(--rpc-border-subtle);
}
.rpc-mk-eyebrow {
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 4px;
  text-transform: uppercase;
  color: var(--rpc-red-text);
  margin-bottom: 12px;
}
.rpc-mk-h1 {
  font-family: var(--font-display);
  font-weight: 800;
  font-size: clamp(38px, 6vw, 64px);
  letter-spacing: 0.5px;
  line-height: 1.02;
  margin: 0 0 14px;
  text-transform: uppercase;
}
.rpc-mk-lede {
  font-family: var(--font-body);
  font-size: 18px;
  line-height: 1.55;
  color: var(--rpc-text-secondary);
  max-width: 820px;
  margin: 0 0 16px;
}
.rpc-mk-lede strong { color: var(--rpc-text-primary); }
.rpc-mk-lede em { color: var(--rpc-text-primary); font-style: normal; text-decoration: underline; text-decoration-color: var(--rpc-red-muted); text-underline-offset: 3px; }
.rpc-mk-meta-row {
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 2px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
}
.rpc-mk-meta-sep { margin: 0 8px; color: var(--rpc-text-muted); }

.rpc-mk-cards {
  max-width: 1180px;
  margin: 0 auto 26px;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 12px;
}
.rpc-mk-card {
  border: 1px solid var(--rpc-border-subtle);
  border-top: 3px solid var(--rpc-border);
  background: var(--rpc-surface-raised);
  padding: 14px 16px;
  border-radius: 2px;
}
.rpc-mk-card-tier {
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 2.5px;
  text-transform: uppercase;
  margin-bottom: 8px;
}
.rpc-mk-card-index {
  font-family: var(--font-display);
  font-weight: 800;
  font-size: 34px;
  line-height: 1;
  color: var(--rpc-text-primary);
}
.rpc-mk-card-sub {
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 1px;
  color: var(--rpc-text-muted);
  margin-top: 6px;
}
.rpc-mk-card-chg {
  font-family: var(--font-mono);
  font-size: 13px;
  letter-spacing: 1px;
  margin-top: 8px;
  font-weight: 700;
}
.rpc-mk-up { color: var(--rpc-success-text); }
.rpc-mk-down { color: var(--rpc-red-text); }
.rpc-mk-chg-cap { color: var(--rpc-text-muted); font-weight: 400; letter-spacing: 2px; }

.rpc-mk-chart-wrap {
  max-width: 1180px;
  margin: 0 auto 22px;
  border: 1px solid var(--rpc-border-subtle);
  background: var(--rpc-surface);
  border-radius: 2px;
  padding: 18px 18px 8px;
}
.rpc-mk-chart-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}
.rpc-mk-h2 {
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 2.5px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
  margin: 0;
}
.rpc-mk-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.rpc-mk-legend-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 1.5px;
  text-transform: uppercase;
  padding: 5px 10px;
  border: 1px solid var(--rpc-border);
  background: transparent;
  color: var(--rpc-text-secondary);
  cursor: pointer;
  border-radius: 2px;
  transition: opacity 120ms, border-color 120ms;
}
.rpc-mk-legend-btn:hover { border-color: var(--rpc-border-hover); }
.rpc-mk-legend-off { opacity: 0.4; }
.rpc-mk-legend-dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }

.rpc-mk-state {
  padding: 40px;
  text-align: center;
  font-family: var(--font-mono);
  font-size: 13px;
  letter-spacing: 2px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
}

.rpc-mk-footer {
  max-width: 1180px;
  margin: 14px auto 0;
  display: grid;
  grid-template-columns: 2fr 1fr;
  gap: 32px;
}
.rpc-mk-method h3 {
  font-family: var(--font-display);
  font-weight: 800;
  font-size: 22px;
  letter-spacing: 1px;
  text-transform: uppercase;
  margin: 0 0 10px;
}
.rpc-mk-method p {
  font-size: 14px;
  line-height: 1.65;
  color: var(--rpc-text-secondary);
  margin: 0 0 12px;
}
.rpc-mk-method strong { color: var(--rpc-text-primary); }
.rpc-mk-method em { color: var(--rpc-text-primary); font-style: italic; }

.rpc-mk-share {
  display: flex;
  flex-direction: column;
  gap: 12px;
  align-items: stretch;
}
.rpc-mk-share-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--rpc-red-fill);
  /* brand-exception: white text on the --rpc-red share button */
  color: #fff;
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 2.5px;
  text-transform: uppercase;
  padding: 13px 18px;
  border-radius: 2px;
  text-decoration: none;
  transition: background 120ms;
}
.rpc-mk-share-btn:hover { background: var(--rpc-red-fill-hover); }
.rpc-mk-back {
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 2px;
  text-transform: uppercase;
  color: var(--rpc-text-secondary);
  text-decoration: none;
  padding: 10px;
  text-align: center;
}
.rpc-mk-back:hover { color: var(--rpc-red-text); }

@media (max-width: 880px) {
  .rpc-mk-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rpc-mk-footer { grid-template-columns: 1fr; }
}
`
