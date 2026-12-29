"use client"

// app/insights/pack-reality/PackRealityClient.tsx
//
// Public Top Shot pack-reality board. No auth. Per the 2026-05-29 launch
// plan: "I ran the math on every Top Shot pack ripped in the last 60 days.
// 128,220 rips. Average pull value $5.86. Median $0. Half of all packs
// delivered nothing. 1% delivered over $100."
//
// Data source: GET /api/public/insights/pack-reality → reads three public
// views (topshot_pack_reality_stats, _dist, _top_ev) shipped 2026-05-30 via
// audit_20260530_topshot_pack_reality_views_for_surface_b.
//
// Review E2 (2026-10-13): this WAS page.tsx. The body moved here, unchanged
// but for `initialData`, so page.tsx can be a server shell that seeds the
// first frame from the same read the route makes (lib/insights/
// topshot-pack-reality.ts). The seed is only ever the first frame: the mount
// fetch below still runs, so every honesty branch keeps its live input.
//
// Anatomy:
//   1. Hero band (display H1 + lede with the headline stat)
//   2. KPI strip (rips, median, mean, % delivering $0, % over $100)
//   3. Pull-value distribution bar chart (HTML/CSS, no chart lib)
//   4. Top-EV pack ranker with high-variance caveat flag
//   5. Methodology + share button

import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { usdSignFirst } from "@/lib/usd-format"
import { FMV_ALGO_VERSION } from "@/lib/fmv-recalc-math"
import { scrollRegion } from "@/lib/a11y/scroll-region"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

type Stats = {
  rips_60d: number | null
  zero_value_rips: number | null
  zero_value_pct: number | null
  mean_pull_value_usd: number | null
  median_pull_value_usd: number | null
  p90_pull_value_usd: number | null
  p99_pull_value_usd: number | null
  rips_over_100: number | null
  rips_over_100_pct: number | null
  rips_over_1000: number | null
  // 2026-10-14 (20261015015411): rips the pricer could not value are counted
  // here and LEFT OUT of every value statistic — they used to be counted as $0
  // pulls ("11% delivered nothing" was 7,012 unpriced rips and 0 real zeros).
  priced_rips?: number | null
  unpriced_rips?: number | null
  unpriced_pct?: number | null
} | null

type DistRow = { bucket: string; rips: number | null; pct: number | null }

// The view's "$0" bucket is EXACTLY zero and its "$0–$10" starts at $0.01, so the two labels
// read as overlapping ranges (2026-10-25). Relabel at render; unknown labels pass through.
const BUCKET_DISPLAY: Record<string, string> = { "$0": "$0 exactly", "$0–$10": "$0.01–$10" }

type TopEvRow = {
  pack_listing_id: string
  dist_id: string | null
  pack_name: string | null
  pack_price: number | null
  gross_ev: number | null
  pack_ev: number | null
  value_ratio: number | null
  fmv_coverage_pct: number | null
  edition_count: number | null
  total_unopened: number | null
  depletion_pct: number | null
  snapshotted_at: string | null
  price_source: string | null
  high_variance: boolean | null
  is_reward_pack: boolean | null
  retail_price_usd_normalized: number | null
}

type MvrRow = {
  dist_id: string
  title: string | null
  modeled_pack_price: number | null
  modeled_gross_ev: number | null
  modeled_net_ev: number | null
  price_source: string | null
  n_opens: number | null
  realized_mean: number | null
  realized_median: number | null
  realized_p10: number | null
  realized_p90: number | null
  realized_to_modeled_ratio: number | null
  calibrated_ev: number | null
}

type ModelVsReality = {
  qualifying_dists: number
  over_modeled: MvrRow[]
  under_modeled: MvrRow[]
  on_model: MvrRow[]
}

type SourceError = { source: string; message: string }

export type ApiResponse = {
  meta: {
    fetched_at: string
    errors?: SourceError[]
    // Why an empty ranker is empty. `stale_count` = packs passing every ranker
    // filter EXCEPT the 48h freshness one. null when the route could not read it.
    ranker_staleness?: {
      stale_count: number
      newest_qualifying_snapshot: string | null
      // 2026-09-20 (#118). `stale_count` is adjudicated live by the view, but its
      // recomputation is capped at 60 candidates, so it can be a LOWER BOUND.
      candidates_considered?: number | null
      candidates_adjudicated?: number | null
      verdict_complete?: boolean | null
    } | null
  }
  stats: Stats
  distribution: DistRow[]
  top_ev: TopEvRow[]
  model_vs_reality?: ModelVsReality
}

function fmtInt(n: number | null | undefined): string {
  if (n == null) return "—"
  return Number(n).toLocaleString("en-US")
}
function fmtUsd(n: number | null | undefined): string {
  const neg = usdSignFirst(n, fmtUsd); if (neg !== null) return neg
  if (n == null) return "—"
  const v = Number(n)
  if (v >= 1000) return `$${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k`
  if (v >= 100) return `$${v.toFixed(0)}`
  return `$${v.toFixed(2)}`
}
function fmtPct(n: number | null | undefined): string {
  if (n == null) return "—"
  return `${Number(n).toFixed(1)}%`
}
// Value ratio is a CONFIDENCE signal, not a price promise. On high-variance
// packs (FMV coverage < 80%) the gross EV — and therefore the ratio — is
// dragged up by a handful of stale-priced moments, so a raw "38×"/"69×" reads
// as a guaranteed multiplier when it is really an artifact. Cap the displayed
// ratio at 10×+ on flagged packs so the number stays honest; clean packs show
// their real (already-modest) ratio.
function fmtRatio(n: number | null | undefined, highVariance: boolean | null): string {
  if (n == null) return "—"
  const v = Number(n)
  if (highVariance && v > 10) return "10×+"
  return `${v.toFixed(1)}×`
}

export default function PackRealityClient({
  initialData = null,
}: {
  /**
   * The server's read of the same route body, or null when that read failed
   * or was partial (the page seeds NOTHING rather than a degraded payload, so
   * ISR never caches a failure as a claim — #33). Null renders exactly what
   * this board rendered before the seed existed: its own read, its own
   * three-way honesty.
   */
  initialData?: ApiResponse | null
}) {
  const [data, setData] = useState<ApiResponse | null>(initialData)
  const [loading, setLoading] = useState(initialData == null)
  const [error, setError] = useState<string | null>(null)

  // A seeded first frame must not flash "Loading…" over real numbers while the
  // live refresh is in flight: the first effect run leaves `loading` alone.
  const seededFirstRun = useRef(initialData != null)

  useEffect(() => {
    const ctrl = new AbortController()
    async function run() {
      if (seededFirstRun.current) seededFirstRun.current = false
      else setLoading(true)
      setError(null)
      try {
        const r = await fetch("/api/public/insights/pack-reality?limit=10", {
          signal: ctrl.signal,
          cache: "no-store",
        })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        const j = (await r.json()) as ApiResponse
        setData(j)
      } catch (e: unknown) {
        if ((e as { name?: string })?.name === "AbortError") return
        setError(e instanceof Error ? e.message : "Failed to load")
      } finally {
        setLoading(false)
      }
    }
    run()
    return () => ctrl.abort()
  }, [])

  const maxPct = useMemo(() => {
    const rows = data?.distribution ?? []
    return Math.max(1, ...rows.map((r) => Number(r.pct ?? 0)))
  }, [data])

  // Human labels for whichever backing surfaces failed this request.
  const degraded = useMemo(() => {
    const LABELS: Record<string, string> = {
      topshot_pack_reality_stats: "summary stats",
      topshot_pack_reality_dist: "pull-value distribution",
      topshot_pack_reality_top_ev: "+EV ranker",
      v_topshot_pack_realized_ev: "model vs reality",
    }
    return (data?.meta?.errors ?? []).map((e) => LABELS[e.source] ?? e.source)
  }, [data])

  // ⚠ `error` means THE READ FAILED — a claim about US, never about the market.
  // It is deliberately separate from "the read succeeded and returned nothing",
  // which is an honest market answer and must keep rendering as one.
  //
  // This existed and was consulted by exactly ONE of five claim sites (the
  // pull-value distribution), so a 503 rendered "Failed to load" in that section
  // while "No +EV packs right now." and "No qualifying packs yet." sat directly
  // below it — the page contradicting itself on a PUBLIC board, and the +EV
  // ranker is a buy/no-buy input. Same shape as the /overview panels D11 missed:
  // fixing the component that failed does not make the page honest; every panel
  // consuming the same failed read needs the same branch.
  const loadFailed = error != null
  // ⚠ 2026-11-14: and PER SOURCE. A partial failure answers 200 with the failed read in
  // meta.errors; the banner named it, but the ranker still said "0 positive-EV TS packs …
  // No +EV packs right now." (a buy/no-buy claim out of a failed read) and Model vs reality
  // "No qualifying packs yet.". Each panel now also consults its own source.
  const sourceFailed = (source: string) => (data?.meta?.errors ?? []).some((e) => e.source === source)
  const rankerFailed = loadFailed || sourceFailed("topshot_pack_reality_top_ev")
  const mvrFailed = loadFailed || sourceFailed("v_topshot_pack_realized_ev")
  const distFailed = sourceFailed("topshot_pack_reality_dist")

  // A count is a MEASUREMENT only when the read that produced it succeeded.
  // `data?.top_ev?.length ?? 0` published a hard "0" both while loading and on
  // failure — a manufactured number in a sentence that reads as a finding.
  const evCount = !rankerFailed && data != null ? (data.top_ev?.length ?? 0) : null

  // ⚠ THE THIRD STATE. An empty ranker had exactly two renderings — read failed,
  // or "No +EV packs right now." The second is a claim about the MARKET, and on
  // 2026-09-01 it was false: 3 packs passed every filter and were 107-130h old,
  // so the 48h freshness clause emptied the board while our own pack prices sat
  // stale behind the dead public-api.nbatopshot.com endpoint. The read was fine;
  // the SOURCE was stale, and nothing on this page could tell the difference.
  //
  // Non-null ONLY when: the read succeeded, the board is empty, and packs would
  // qualify but for freshness. Anything else falls back to the old copy, so a
  // genuinely empty market still reads as one.
  //
  // ⚠ HYDRATION. `data` IS server-seeded now (review E2), so this branch CAN
  // render on the server. The age is therefore anchored to `meta.fetched_at` —
  // the stamp the read itself carries — never to `Date.now()`, which would be
  // read once on the server and once in the browser and hydrate as two values.
  // The stamp is at most one ISR window (5 min) behind the clock, and the label
  // is in whole hours, so the anchor changes nothing a reader can see.
  const rankerStale = useMemo(() => {
    if (loadFailed || loading || data == null) return null
    if ((data.top_ev ?? []).length > 0) return null
    const s = data.meta?.ranker_staleness
    if (!s || !(s.stale_count > 0) || !s.newest_qualifying_snapshot) return null
    const stamped = new Date(data.meta?.fetched_at ?? NaN).getTime()
    // The seeded body always carries the stamp (the lib's type requires it), so
    // the clock fallback below keeps the pre-seed behaviour for an OLD payload
    // shape rather than letting a missing field silence a notice whose whole
    // job is to stop "No +EV packs right now." being said falsely.
    // hydration-safe: a payload without fetched_at can only arrive by the mount
    // fetch (the server seed is typed to carry it), so this branch runs post-mount only
    const anchor = Number.isFinite(stamped) ? stamped : Date.now()
    const ms = anchor - new Date(s.newest_qualifying_snapshot).getTime()
    if (!Number.isFinite(ms)) return null
    // A snapshot stamped AFTER the read (clock skew between the DB and the app
    // server, seconds either way) used to return null here — which fell through
    // to "No +EV packs right now.", the exact false claim this notice exists to
    // prevent. A negative age is "0 hours ago", not a reason to go silent.
    const hours = Math.max(0, Math.floor(ms / 3_600_000))
    const agoLabel =
      hours < 48
        ? `${hours} hour${hours === 1 ? "" : "s"} ago`
        : `${Math.floor(hours / 24)} days ago`
    // ⚠ 2026-09-20 (#118): `verdict_complete === false` means the view hit its
    // 60-candidate recomputation cap, so `stale_count` is a floor rather than a
    // count. `undefined` is the OLD payload shape (a deploy where the route has
    // not caught up), and it must read as "unknown", not as "complete" — a
    // missing field defaulting to the reassuring value is how this panel's whole
    // defect class works.
    const atLeast = s.verdict_complete === false
    return { count: s.stale_count, agoLabel, atLeast }
  }, [data, loadFailed, loading])

  // Built from the LOADED stats (2026-09-26). It hardcoded "145,000+ rips … ~41%
  // deliver nothing" — each false against the live numbers (69,956 · 31.6%) — so
  // every share published stale figures under the collector's name. A figure the
  // read did not supply is left out, never guessed.
  const tweetIntent = useMemo(() => {
    const st = data?.stats
    const facts: string[] = []
    if (st?.rips_60d != null) facts.push(`${fmtInt(st.rips_60d)} rips.`)
    if (st?.median_pull_value_usd != null) facts.push(`Median pull value ${fmtUsd(st.median_pull_value_usd)}.`)
    if (st?.zero_value_pct != null && Number(st.zero_value_pct) > 0) facts.push(`${Number(st.zero_value_pct).toFixed(0)}% deliver nothing.`)
    const text =
      `I ran the math on every Top Shot pack ripped in the last 60 days.` +
      (facts.length ? `\n\n${facts.join(" ")}` : "") +
      `\n\nHonest pack ranker:`
    const url = `${SITE_URL}/insights/pack-reality`
    return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`
  }, [data])

  return (
    <main style={styles.page}>
      <style>{CSS}</style>

      <section className="rpc-pr-hero">
        <div className="rpc-pr-eyebrow">RPC Insights · Public</div>
        <h1 className="rpc-pr-h1">Pack Reality</h1>
        <p className="rpc-pr-lede">
          We audited every Top Shot pack ripped in the last 60 days.{" "}
          <strong>{fmtInt(data?.stats?.rips_60d)} rips.</strong> Median pull
          value <strong>{fmtUsd(data?.stats?.median_pull_value_usd)}</strong>. Mean{" "}
          <strong>{fmtUsd(data?.stats?.mean_pull_value_usd)}</strong>.{" "}
          {data?.stats?.zero_value_pct != null && Number(data.stats.zero_value_pct) > 0 ? (
            <>
              <strong>{Number(data.stats.zero_value_pct).toFixed(0)}% delivered nothing.</strong>{" "}
            </>
          ) : null}
          {data?.stats?.rips_over_100_pct != null ? (
            <>{Number(data.stats.rips_over_100_pct).toFixed(2)}% delivered over $100.</>
          ) : null}
          {/* A rip we could not value is neither $0 nor anything else — it is
              left out of every figure above and said so, never averaged in. */}
          {data?.stats?.unpriced_rips != null && Number(data.stats.unpriced_rips) > 0 ? (
            <>
              {" "}Values cover the {fmtInt(data.stats.priced_rips ?? null)} rips we could price;{" "}
              {fmtInt(data.stats.unpriced_rips)} ({fmtPct(data.stats.unpriced_pct ?? null)}) could not be priced and are left out.
            </>
          ) : null}
        </p>
      </section>

      {/* A partial backend failure used to 500 the whole route; it now degrades
          per surface. Say so out loud — an em-dash board with no explanation is
          indistinguishable from "there is no data". */}
      {loadFailed ? (
        <div className="rpc-pr-degraded" role="alert">
          This board couldn&rsquo;t be loaded ({error}). The figures below are
          unavailable — they are not a reading of the market. Reload to try again.
        </div>
      ) : degraded.length > 0 ? (
        <div className="rpc-pr-degraded" role="alert">
          Part of this board is temporarily unavailable ({degraded.join(", ")}).
          The remaining sections are live.
        </div>
      ) : null}

      <section className="rpc-pr-kpi-row" aria-label="Summary">
        <div className="rpc-pr-kpi">
          <div className="rpc-pr-kpi-label">Rips (60d)</div>
          <div className="rpc-pr-kpi-value">{fmtInt(data?.stats?.rips_60d)}</div>
        </div>
        <div className="rpc-pr-kpi">
          {/* Was "Delivered $0", fed by unpriced rips counted as zero (0 real
              $0 pulls in 63,212 rips, 2026-10-14). The unknown is the figure
              worth showing. */}
          <div className="rpc-pr-kpi-label" title="Rips whose pulled moments we could not value — left out of the mean, median and buckets, never counted as $0">Not priced</div>
          <div className="rpc-pr-kpi-value">{fmtPct(data?.stats?.unpriced_pct ?? null)}</div>
        </div>
        <div className="rpc-pr-kpi">
          <div className="rpc-pr-kpi-label">Mean value</div>
          <div className="rpc-pr-kpi-value">{fmtUsd(data?.stats?.mean_pull_value_usd)}</div>
        </div>
        <div className="rpc-pr-kpi">
          <div className="rpc-pr-kpi-label">Median</div>
          <div className="rpc-pr-kpi-value">{fmtUsd(data?.stats?.median_pull_value_usd)}</div>
        </div>
        <div className="rpc-pr-kpi">
          <div className="rpc-pr-kpi-label">Over $100</div>
          <div className="rpc-pr-kpi-value">{fmtPct(data?.stats?.rips_over_100_pct)}</div>
        </div>
        <div className="rpc-pr-kpi">
          <div className="rpc-pr-kpi-label">Over $1k</div>
          <div className="rpc-pr-kpi-value">{fmtInt(data?.stats?.rips_over_1000)}</div>
        </div>
      </section>

      <section className="rpc-pr-dist" aria-label="Pull value distribution">
        <h2 className="rpc-pr-h2">Pull-value distribution</h2>
        {/* The buckets are shares of PRICED rips (20261015015411); say so, or
            a reader adds them up against the 60-day total and finds 11% gone. */}
        {/* 2026-10-25: the stats MV (:30) and this histogram's MV (:42) refresh 12 min apart
            over a rolling 60-day window, so the stats count (51,520) and the buckets (51,478)
            disagreed and a reader found 42 rips "missing". The buckets' pct is computed against
            their OWN total — quote that one. */}
        {(() => {
          const dist = data?.distribution ?? []
          const distTotal = dist.length > 0 && dist.every((r) => Number.isFinite(Number(r.rips)))
            ? dist.reduce((a, r) => a + Number(r.rips), 0)
            : null
          const total = distTotal ?? data?.stats?.priced_rips ?? null
          return total != null ? (
            <p className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-muted)", margin: "-8px 0 12px" }}>
              Share of the {fmtInt(total)} priced rips{distTotal != null && data?.stats?.priced_rips != null && distTotal !== data.stats.priced_rips
                ? " in this chart. It is counted a few minutes apart from the total above, so the two figures can differ slightly."
                : "."}
            </p>
          ) : null
        })()}
        {error ? (
          <div className="rpc-pr-state">Failed to load: {error}</div>
        ) : distFailed ? (
          <div className="rpc-pr-state">The pull-value distribution is temporarily unavailable — reload to try again.</div>
        ) : loading ? (
          <div className="rpc-pr-state">Loading…</div>
        ) : (
          <div className="rpc-pr-bars">
            {(data?.distribution ?? []).map((row) => (
              <div key={row.bucket} className="rpc-pr-bar-row">
                <div className="rpc-pr-bar-label">{BUCKET_DISPLAY[row.bucket] ?? row.bucket}</div>
                <div className="rpc-pr-bar-track">
                  <div
                    className="rpc-pr-bar-fill"
                    style={{ width: `${(Number(row.pct ?? 0) / maxPct) * 100}%` }}
                  />
                </div>
                <div className="rpc-pr-bar-meta">
                  <span className="rpc-pr-bar-pct">{fmtPct(row.pct)}</span>
                  <span className="rpc-pr-bar-count">{fmtInt(row.rips)} rips</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <ModelVsRealitySection
        mvr={data?.model_vs_reality}
        loading={loading}
        unavailable={mvrFailed}
      />

      <section className="rpc-pr-ranker" aria-label="Top +EV packs">
        <h2 className="rpc-pr-h2">Honest +EV ranker</h2>
        <p className="rpc-pr-sub">
          {evCount != null ? `${evCount} positive-EV` : "Positive-EV"} TS packs
          you can actually rip right now — filtered to packs under 90% sold out, priced in the last
          48h, with FMV coverage of 40%+. <strong>High-variance</strong> = any
          of: FMV coverage below 80% (the EV rests on part of the pool), the drop
          60%+ drawn with what is left no longer matching the launch mix, or an EV more than
          3× the pack&rsquo;s secondary ask (the market does not believe it). We
          cap its value ratio and treat the dollar figure as an upper bound, not
          a guaranteed return. It&rsquo;s a short list on
          purpose — most listed packs are near sold-out or stale-priced, and
          we&rsquo;d rather show three honest packs than eighty fossils.
        </p>
        {(data?.top_ev ?? []).length === 0 ? (
          <div className="rpc-pr-state">
            {rankerFailed
              ? "The +EV ranker is temporarily unavailable — reload to try again."
              : loading
                ? "Loading…"
                : rankerStale
                  ? `Our Top Shot pack prices are stale, so the ranker has nothing fresh enough to show — ${rankerStale.atLeast ? "at least " : ""}${rankerStale.count} pack${rankerStale.count === 1 ? "" : "s"} still qualif${rankerStale.count === 1 ? "ies" : "y"} on a live re-check, last priced ${rankerStale.agoLabel}. This is our data being behind, not a reading of the market.`
                  : "No +EV packs right now."}
          </div>
        ) : (
          <div className="rpc-scroll-x" {...scrollRegion("Honest +EV ranker")}>
          <table className="rpc-pr-table">
            <thead>
              <tr>
                <th scope="col">Pack</th>
                <th scope="col" className="rpc-pr-th-num">Price</th>
                <th scope="col" className="rpc-pr-th-num">Pack EV</th>
                <th scope="col" className="rpc-pr-th-num">Value ratio</th>
                <th scope="col" className="rpc-pr-th-num">FMV cov.</th>
                <th scope="col" className="rpc-pr-th-num">Sealed</th>
                <th scope="col" className="rpc-pr-th-num">Flag</th>
              </tr>
            </thead>
            <ShowMoreRows initial={25} mobileOnly>
              {(data?.top_ev ?? []).map((row) => (
                <tr key={row.pack_listing_id}>
                  <td className="rpc-pr-td-pack">
                    {row.dist_id ? (
                      <Link prefetch={false}
                        href={`/nba-top-shot/pack/dist/${encodeURIComponent(row.dist_id)}`}
                        className="rpc-pr-pack-link"
                        title={`Open ${row.pack_name ?? "this pack"} distribution page`}
                      >
                        <div className="rpc-pr-pack-name">{row.pack_name ?? "—"}</div>
                        <div className="rpc-pr-pack-sub">
                          {row.price_source ?? "—"} · {row.edition_count ?? "—"} eds
                          <span className="rpc-pr-pack-drill">open pack →</span>
                        </div>
                      </Link>
                    ) : (
                      <>
                        <div className="rpc-pr-pack-name">{row.pack_name ?? "—"}</div>
                        <div className="rpc-pr-pack-sub">
                          {row.price_source ?? "—"} · {row.edition_count ?? "—"} eds
                        </div>
                      </>
                    )}
                  </td>
                  <td className="rpc-pr-td-num">{fmtUsd(row.pack_price)}</td>
                  <td
                    className={`rpc-pr-td-num ${row.high_variance ? "rpc-pr-td-soft" : "rpc-pr-td-emph"}`}
                    title={row.high_variance ? "High variance — treat as an upper bound, not a guaranteed return" : undefined}
                  >
                    {fmtUsd(row.pack_ev)}
                  </td>
                  <td
                    className={`rpc-pr-td-num${row.high_variance ? " rpc-pr-td-soft" : ""}`}
                    title={row.high_variance ? "High variance — under 80% priced, 60%+ depleted, or EV over 3× the secondary ask; ratio capped" : undefined}
                  >
                    {fmtRatio(row.value_ratio, row.high_variance)}
                  </td>
                  <td className="rpc-pr-td-num">{fmtPct(row.fmv_coverage_pct)}</td>
                  <td className="rpc-pr-td-num">{fmtInt(row.total_unopened)}</td>
                  <td className="rpc-pr-td-num">
                    {row.high_variance ? (
                      <span className="rpc-pr-variance-chip">high variance</span>
                    ) : (
                      <span className="rpc-pr-clean-chip">clean</span>
                    )}
                  </td>
                </tr>
              ))}
            </ShowMoreRows>
          </table>
          </div>
        )}
      </section>

      <section className="rpc-pr-footer">
        <div className="rpc-pr-method">
          <h3 className="rpc-pr-h3">Methodology</h3>
          <p>
            <strong>Rip = a pack opened in the last 60 days</strong>, joined to
            the FMV of the moments it released, summed per pack. Pull value
            uses RPC&rsquo;s FMV (model {FMV_ALGO_VERSION}: the median of each
            edition&rsquo;s most recent typical sales). Inside a priced rip, a
            moment without an FMV adds $0, so a rip&rsquo;s value is a lower
            bound. A rip we could not value at all is left out of the figures
            and counted separately as &ldquo;not priced&rdquo; — never as a $0
            pull.
          </p>
          <p>
            <strong>Pack EV</strong> uses the existing pack-EV pipeline (gross
            EV − pack price). The high-variance flag fires on any of{" "}
            <strong>FMV coverage &lt; 80%</strong>, the drop{" "}
            <strong>60%+ drawn</strong> with what is left no longer matching the launch mix (or no way to tell), or an EV over{" "}
            <strong>3× the secondary ask</strong>; in those cases a few
            moments or a survivor sample can dominate the EV calc, so we cap the
            displayed value ratio at <strong>10×+</strong> and mute the dollar
            figure rather than headline a number we can&rsquo;t stand behind.
          </p>
          <p>
            The ranker only lists packs that are <strong>live and rippable</strong>:
            under 90% sold out, EV computed in the last 48 hours, and at least
            40% of the pack&rsquo;s editions priced. Packs that are sold out,
            stale, or thinly priced drop off rather than show a fossil EV.
          </p>
          <p>
            Thinking of buying a sealed pack instead of judging past rips?{" "}
            <Link href="/nba-top-shot/packs" className="rpc-pr-xlink">
              Each pack&rsquo;s page now shows its live ask against EV, plus the best-value packs listed right now →
            </Link>
          </p>
        </div>
        <div className="rpc-pr-share">
          <a href={tweetIntent} target="_blank" rel="noopener noreferrer" className="rpc-pr-share-btn">
            Share on Twitter
          </a>
          <Link href="/insights" className="rpc-pr-back">
            More public insights →
          </Link>
        </div>
      </section>
    </main>
  )
}

function ratioPctOfModel(ratio: number | null | undefined): string {
  if (ratio == null) return "—"
  const pct = Number(ratio) * 100
  if (pct >= 100) return `${pct.toFixed(0)}% of model`
  if (pct >= 10) return `${pct.toFixed(0)}% of model`
  return `${pct.toFixed(1)}% of model`
}

function MvrTable({
  rows,
  emphasis,
}: {
  rows: MvrRow[]
  emphasis: "over" | "under" | "on"
}) {
  if (!rows.length) {
    return <div className="rpc-pr-state">No qualifying packs.</div>
  }
  return (
    <div className="rpc-scroll-x" {...scrollRegion("Model EV vs actual pulls")}>
      <table className="rpc-pr-table rpc-pr-mvr-table">
        <thead>
          <tr>
            <th scope="col">Pack</th>
            <th scope="col" className="rpc-pr-th-num">Model EV</th>
            <th scope="col" className="rpc-pr-th-num">Actually pulls</th>
            <th scope="col" className="rpc-pr-th-num">Reality</th>
            <th scope="col" className="rpc-pr-th-num">Opens</th>
          </tr>
        </thead>
        <ShowMoreRows initial={25} mobileOnly>
          {rows.map((row) => (
            <tr key={row.dist_id}>
              <td className="rpc-pr-td-pack">
                <Link prefetch={false}
                  href={`/nba-top-shot/pack/dist/${encodeURIComponent(row.dist_id)}`}
                  className="rpc-pr-pack-link"
                  title={`Open ${row.title ?? "this pack"} distribution page`}
                >
                  <div className="rpc-pr-pack-name">{row.title ?? "—"}</div>
                  <div className="rpc-pr-pack-sub">
                    {row.modeled_pack_price != null ? `${fmtUsd(row.modeled_pack_price)} pack` : (row.price_source ?? "—")}
                    <span className="rpc-pr-pack-drill">open pack →</span>
                  </div>
                </Link>
              </td>
              <td className="rpc-pr-td-num rpc-pr-td-soft">{fmtUsd(row.modeled_gross_ev)}</td>
              <td
                className={`rpc-pr-td-num ${emphasis === "under" ? "rpc-pr-td-emph" : ""}`}
                title="Mean realized pull value across observed opens"
              >
                {fmtUsd(row.realized_mean)}
                {row.realized_median != null ? (
                  <span className="rpc-pr-td-2nd"> med {fmtUsd(row.realized_median)}</span>
                ) : null}
              </td>
              <td className="rpc-pr-td-num">
                <span
                  className={
                    emphasis === "over"
                      ? "rpc-pr-reality-bad"
                      : emphasis === "under"
                        ? "rpc-pr-reality-good"
                        : "rpc-pr-reality-on"
                  }
                >
                  {ratioPctOfModel(row.realized_to_modeled_ratio)}
                </span>
              </td>
              <td className="rpc-pr-td-num rpc-pr-td-soft">{fmtInt(row.n_opens)}</td>
            </tr>
          ))}
        </ShowMoreRows>
      </table>
    </div>
  )
}

function ModelVsRealitySection({
  mvr,
  loading,
  // ⚠ Required, not optional: this section renders a MARKET claim on an empty
  // list, so it cannot tell "nothing qualified" from "we could not read" unless
  // the caller says which it is. Making it optional would let a future caller
  // silently reopen the defect by forgetting to pass it.
  unavailable,
}: {
  mvr: ModelVsReality | undefined
  loading: boolean
  unavailable: boolean
}) {
  const over = mvr?.over_modeled ?? []
  const under = mvr?.under_modeled ?? []
  const on = mvr?.on_model ?? []
  const hasAny = over.length + under.length + on.length > 0

  return (
    <section className="rpc-pr-mvr" aria-label="Model vs reality">
      <h2 className="rpc-pr-h2">Model vs reality</h2>
      <p className="rpc-pr-sub">
        Our pack-EV model for Top Shot is a <em>forecast</em>. Here&rsquo;s how
        it held up against what packs <strong>actually pulled</strong> once people
        opened them — restricted to distributions with at least{" "}
        <strong>10 observed opens</strong>
        {mvr?.qualifying_dists ? ` (${fmtInt(mvr.qualifying_dists)} qualify)` : ""}. Modeled
        EVs that ballooned past 1.5× the pack price (drained-pool artifacts) are
        held out of the over-modeled list so we never headline a fossil. Packs whose
        Moment count we don&rsquo;t hold are left out.
      </p>

      {!hasAny ? (
        <div className="rpc-pr-state">
          {unavailable
            ? "Model vs reality is temporarily unavailable — reload to try again."
            : loading
              ? "Loading…"
              : "No qualifying packs yet."}
        </div>
      ) : (
        <div className="rpc-pr-mvr-grid">
          <div className="rpc-pr-mvr-card">
            <h3 className="rpc-pr-mvr-h3">Most over-modeled</h3>
            <p className="rpc-pr-mvr-cap">
              The model rated these rich; reality came in far lower.
            </p>
            <MvrTable rows={over} emphasis="over" />
          </div>
          <div className="rpc-pr-mvr-card">
            <h3 className="rpc-pr-mvr-h3">Sleepers (under-modeled)</h3>
            <p className="rpc-pr-mvr-cap">
              Packs that pulled <strong>above</strong> what the model expected.
            </p>
            <MvrTable rows={under} emphasis="under" />
          </div>
          <div className="rpc-pr-mvr-card">
            <h3 className="rpc-pr-mvr-h3">On the money</h3>
            <p className="rpc-pr-mvr-cap">
              Where modeled and realized agree — the credibility anchor.
            </p>
            <MvrTable rows={on} emphasis="on" />
          </div>
        </div>
      )}
    </section>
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
.rpc-pr-hero { max-width: 1180px; margin: 0 auto 28px; padding-bottom: 24px; border-bottom: 1px solid var(--rpc-border-subtle); }
.rpc-pr-eyebrow { font-family: var(--font-mono); font-size: 12px; letter-spacing: 4px; text-transform: uppercase; color: var(--rpc-red-text); margin-bottom: 12px; }
.rpc-pr-h1 { font-family: var(--font-display); font-weight: 800; font-size: clamp(38px, 6vw, 64px); letter-spacing: 0.5px; line-height: 1.02; margin: 0 0 14px; text-transform: uppercase; }
.rpc-pr-h2 { font-family: var(--font-display); font-weight: 800; font-size: 26px; letter-spacing: 0.5px; text-transform: uppercase; margin: 0 0 16px; }
.rpc-pr-h3 { font-family: var(--font-display); font-weight: 800; font-size: 22px; letter-spacing: 1px; text-transform: uppercase; margin: 0 0 10px; }
.rpc-pr-lede { font-size: 18px; line-height: 1.55; color: var(--rpc-text-secondary); max-width: 820px; margin: 0; }
.rpc-pr-lede strong { color: var(--rpc-text-primary); }

.rpc-pr-kpi-row { max-width: 1180px; margin: 0 auto 28px; display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 12px; }
.rpc-pr-kpi { border: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface-raised); padding: 14px 16px; border-radius: 2px; }
.rpc-pr-kpi-label { font-family: var(--font-mono); font-size: 10px; letter-spacing: 2.5px; text-transform: uppercase; color: var(--rpc-text-muted); margin-bottom: 6px; }
.rpc-pr-kpi-value { font-family: var(--font-display); font-weight: 800; font-size: 28px; color: var(--rpc-red-text); }

.rpc-pr-dist { max-width: 1180px; margin: 0 auto 36px; }
.rpc-pr-bars { display: flex; flex-direction: column; gap: 10px; }
.rpc-pr-bar-row { display: grid; grid-template-columns: 90px 1fr 220px; gap: 14px; align-items: center; }
.rpc-pr-bar-label { font-family: var(--font-mono); font-size: 12px; letter-spacing: 1.5px; color: var(--rpc-text-secondary); }
.rpc-pr-bar-track { background: var(--rpc-surface-raised); border: 1px solid var(--rpc-border-subtle); height: 28px; border-radius: 2px; overflow: hidden; }
.rpc-pr-bar-fill { height: 100%; background: linear-gradient(90deg, var(--rpc-red), var(--rpc-red-hover)); }
.rpc-pr-bar-meta { font-family: var(--font-mono); font-size: 12px; letter-spacing: 1px; color: var(--rpc-text-secondary); display: flex; justify-content: space-between; }
.rpc-pr-bar-pct { color: var(--rpc-red-text); font-weight: 700; }
.rpc-pr-bar-count { color: var(--rpc-text-muted); }

.rpc-pr-ranker { max-width: 1180px; margin: 0 auto 36px; }
.rpc-pr-sub { font-size: 14px; line-height: 1.6; color: var(--rpc-text-secondary); margin: 0 0 18px; max-width: 820px; }
.rpc-pr-sub strong { color: var(--rpc-text-primary); }
.rpc-pr-table { width: 100%; border-collapse: collapse; font-size: 14px; border: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface); border-radius: 2px; }
.rpc-pr-table th { font-family: var(--font-mono); font-size: 10px; letter-spacing: 2.5px; text-transform: uppercase; color: var(--rpc-text-muted); text-align: left; padding: 12px; border-bottom: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface-raised); white-space: nowrap; }
.rpc-pr-th-num { text-align: right; }
.rpc-pr-table td { padding: 12px; border-bottom: 1px solid var(--rpc-border-subtle); vertical-align: middle; }
.rpc-pr-td-pack { min-width: 260px; }
.rpc-pr-pack-link { text-decoration: none; color: inherit; display: block; }
.rpc-pr-pack-link:hover .rpc-pr-pack-name { color: var(--rpc-red-text); }
.rpc-pr-pack-link:hover .rpc-pr-pack-drill { color: var(--rpc-red-text); opacity: 1; }
.rpc-pr-pack-name { font-weight: 700; font-size: 15px; color: var(--rpc-text-primary); transition: color 100ms; }
.rpc-pr-pack-drill { margin-left: 10px; font-family: var(--font-mono); font-size: 10px; letter-spacing: 1.5px; text-transform: uppercase; color: var(--rpc-text-muted); opacity: 1; transition: color 100ms, opacity 100ms; }
.rpc-pr-pack-sub { font-family: var(--font-mono); font-size: 11px; color: var(--rpc-text-muted); letter-spacing: 1px; margin-top: 2px; }
.rpc-pr-td-num { text-align: right; font-family: var(--font-mono); color: var(--rpc-text-primary); white-space: nowrap; }
.rpc-pr-td-emph { color: var(--rpc-red-text); font-weight: 700; }
.rpc-pr-td-soft { color: var(--rpc-text-muted); }
.rpc-pr-variance-chip { font-family: var(--font-mono); font-size: 10px; letter-spacing: 1.5px; text-transform: uppercase; padding: 4px 8px; background: rgba(245,158,11,0.10); color: var(--rpc-warning-text); border: 1px solid rgba(245,158,11,0.30); border-radius: 2px; }
.rpc-pr-clean-chip { font-family: var(--font-mono); font-size: 10px; letter-spacing: 1.5px; text-transform: uppercase; padding: 4px 8px; background: rgba(52,211,153,0.10); color: var(--rpc-success-text); border: 1px solid rgba(52,211,153,0.30); border-radius: 2px; }

.rpc-pr-degraded { margin: 0 0 16px; padding: 12px 16px; border: 1px solid var(--rpc-red); border-left-width: 4px; background: color-mix(in srgb, var(--rpc-red) 10%, transparent); font-family: var(--font-mono); font-size: 12px; letter-spacing: 1px; text-transform: uppercase; color: var(--rpc-text-primary); }
.rpc-pr-state { padding: 28px; text-align: center; font-family: var(--font-mono); font-size: 13px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-muted); }

.rpc-pr-mvr { max-width: 1180px; margin: 0 auto 36px; }
.rpc-pr-mvr-grid { display: grid; grid-template-columns: 1fr; gap: 18px; }
/* min-width: 0 is load-bearing (R60, measured in real Chromium 2026-09-03): a grid item
   defaults to min-width:auto, so the 5-column table inside the card forced the card to its
   intrinsic 726px and the PAGE scrolled 336px sideways at 390px — the inner .rpc-scroll-x
   wrapper can only scroll once the card is allowed to be narrower than its table. */
.rpc-pr-mvr-card { min-width: 0; border: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface-raised); border-radius: 2px; padding: 16px; }
.rpc-pr-mvr-h3 { font-family: var(--font-display); font-weight: 800; font-size: 18px; letter-spacing: 0.5px; text-transform: uppercase; margin: 0 0 4px; }
.rpc-pr-mvr-cap { font-size: 13px; line-height: 1.5; color: var(--rpc-text-secondary); margin: 0 0 12px; }
.rpc-pr-mvr-cap strong { color: var(--rpc-text-primary); }
.rpc-pr-mvr-table { font-size: 13px; }
.rpc-pr-td-2nd { color: var(--rpc-text-muted); font-size: 11px; margin-left: 6px; }
.rpc-pr-reality-bad { color: var(--rpc-red-text); font-weight: 700; }
.rpc-pr-reality-good { color: var(--rpc-success-text); font-weight: 700; }
.rpc-pr-reality-on { color: var(--rpc-text-secondary); font-weight: 700; }

.rpc-pr-footer { max-width: 1180px; margin: 36px auto 0; display: grid; grid-template-columns: 2fr 1fr; gap: 32px; }
.rpc-pr-method p { font-size: 14px; line-height: 1.65; color: var(--rpc-text-secondary); margin: 0 0 12px; }
.rpc-pr-method strong { color: var(--rpc-text-primary); }
.rpc-pr-xlink { color: var(--rpc-red-text); text-decoration: none; font-weight: 600; }
.rpc-pr-xlink:hover { text-decoration: underline; }
.rpc-pr-share { display: flex; flex-direction: column; gap: 12px; align-items: stretch; }
.rpc-pr-share-btn { display: inline-flex; align-items: center; justify-content: center; background: var(--rpc-red-fill); color: #fff; font-family: var(--font-mono); font-size: 12px; letter-spacing: 2.5px; text-transform: uppercase; padding: 13px 18px; border-radius: 2px; text-decoration: none; transition: background 120ms; }
.rpc-pr-share-btn:hover { background: var(--rpc-red-fill-hover); }
.rpc-pr-back { font-family: var(--font-mono); font-size: 12px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-secondary); text-decoration: none; padding: 10px; text-align: center; }
.rpc-pr-back:hover { color: var(--rpc-red-text); }

@media (max-width: 880px) {
  .rpc-pr-kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rpc-pr-footer { grid-template-columns: 1fr; }
  .rpc-pr-bar-row { grid-template-columns: 70px 1fr 140px; }
}
`
