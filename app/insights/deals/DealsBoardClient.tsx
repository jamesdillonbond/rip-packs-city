"use client"

// app/insights/deals/DealsBoardClient.tsx
//
// Client interactivity layer for the public cross-collection Below FMV board.
// The server component (page.tsx) fetches the default-view rows (min_discount
// >= 10, discount desc) from cross_collection_deals_board server-side and passes
// them in as `initialRows`, so the ranked table + per-row detail_url drill-down
// links (TS/AllDay edition pages / Pinnacle pin pages) render in the raw server
// HTML (crawlable) instead of only after JS. This component layers on
// collection / tier / FMV-basis / sort / drill-down as progressive enhancement
// and only refetches when those change — the default view never refetches on
// mount.

import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import type { DegradedSummary } from "@/lib/insights/board-status"
import { sectionEmptyCopy } from "@/lib/entity/section-empty-copy"
import { FreshnessStamp } from "@/components/insights/FreshnessStamp"
import { feeNetDeal, netMarginSign } from "@/lib/marketplace-fees"
import { proxyIpfsImageUrl } from "@/lib/ipfs-media"
import { askAgeTitle, askStampKind } from "@/lib/market/ask-freshness"
import { usdSignFirst } from "@/lib/usd-format"
import { accentText } from "@/lib/accent-text"
import PlayerResolvedNote from "@/components/filters/PlayerResolvedNote"
import { onTablistKeyDown } from "@/lib/a11y/tablist-keys"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { pctOffForAsk } from "@/lib/market-format"
import { SCOPE_SOURCES, toScopeIndex, type PaniniScopeOption } from "@/lib/panini/scope"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

export type Row = {
  external_id: string | null
  name: string | null
  player_name: string | null
  set_name: string | null
  tier: string | null
  circulation_count: number | null
  fmv_usd: number | null
  confidence: string | null
  low_ask: number | null
  discount_pct: number | null
  discount_usd: number | null
  ask_updated_at: string | null
  collection_slug: string | null
  collection_name: string | null
  render_id: string | null
  detail_url: string | null
  thumbnail_url: string | null
  low_confidence_fmv: boolean | null
}

type ApiResponse = {
  meta: { fetched_at: string; data_as_of: string | null; total_rows: number; elapsed_ms: number; player_resolved?: { from: string; to: string } }
  rows: Row[]
}

type TierFilter = "ALL" | "COMMON" | "UNCOMMON" | "RARE" | "LEGENDARY" | "FANDOM" | "ULTIMATE"
type SortKey = "discount" | "fmv" | "ask" | "circulation"
type CollectionFilter = "ALL" | "nba_top_shot" | "nfl_all_day" | "disney_pinnacle" | "candy_mlb" | "panini_blockchain"

function normalizeTier(t: string | null): string | null {
  if (!t) return null
  return t.replace(/^MOMENT_TIER_/, "")
}

const TIERS: TierFilter[] = ["ALL", "COMMON", "UNCOMMON", "RARE", "LEGENDARY", "FANDOM", "ULTIMATE"]
// NFL All Day is the LARGEST leg of this board (measured 2026-07-28: 47% of
// rows at the default >=10% gap, ahead of Top Shot's 34%), but every surface
// describing the board named only Top Shot + Pinnacle and there was no All Day
// chip — so its rows rendered while the page denied they existed and the public
// API 400'd on collection=nfl_all_day. Keep this list in sync with
// VALID_COLLECTIONS in app/api/public/insights/deals/route.ts.
const COLLECTIONS: { key: CollectionFilter; label: string }[] = [
  { key: "ALL", label: "All" },
  { key: "nba_top_shot", label: "Top Shot" },
  { key: "nfl_all_day", label: "All Day" },
  { key: "disney_pinnacle", label: "Pinnacle" },
  // Candy MLB joined the view on 2026-09-19 — 41 editions at the time, third
  // largest of the four legs. The leg reads `candy_deals_board` (below FMV AND
  // below median sale, serial-named) through a 3-day freshness gate, because
  // Candy listings carry no expiry and are only deactivated on positive
  // evidence, so an ungated leg would publish asks last seen up to 51 days ago.
  { key: "candy_mlb", label: "Candy" },
  // Panini joined 2026-10-25 (10 editions at the time) through its own leg,
  // mv_panini_public_deals: the cheapest regular serial under FMV AND under the
  // median of recent sales, on a HIGH/MEDIUM edition FMV.
  { key: "panini_blockchain", label: "Panini" },
]

function fmtPct(n: number | null): string {
  if (n == null) return "—"
  return `${Math.round(Number(n))}%`
}

function fmtUsd(n: number | null): string {
  const neg = usdSignFirst(n, fmtUsd); if (neg !== null) return neg
  if (n == null) return "—"
  const v = Number(n)
  if (v >= 1000) return `$${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k`
  if (v >= 100) return `$${v.toFixed(0)}`
  return `$${v.toFixed(2)}`
}

function fmtInt(n: number | null): string {
  if (n == null) return "—"
  return Number(n).toLocaleString("en-US")
}

// ── Ask staleness ───────────────────────────────────────────────────────────
//
// 🚨 `ask_updated_at` DID NOT MEAN THE SAME THING IN EVERY BRANCH of
// mv_cross_collection_deals, and treating it uniformly would have published a
// false claim for a third of the board. Per branch (the tooltip wording still
// comes from askStampKind, per collection):
//   • nba_top_shot   — edition_offers.updated_at        → last VERIFIED by offers-sweep
//   • disney_pinnacle— pinnacle_catalog.floor_ask_updated_at → last VERIFIED
//   • nfl_all_day    — allday_edition_floor_ask.floor_ask_verified_at → last
//                      VERIFIED on chain (since 2026-10-20; until then the arm
//                      carried floor_ask_listed_at, when the listing was CREATED,
//                      and All Day was excluded here rather than mislabelled).
//   • candy_mlb      — candy_deals_board.last_seen_at → last seen by the sweep
//
// WHY THIS EXISTS (2026-08-29). `offers-sweep` is the only writer of
// edition_offers.updated_at. It normally completes 8–18 full wraps a day (every
// edition re-checked about every 80 minutes); during the public-api.nbatopshot.com
// outage it managed ZERO for 24h+, taking the median Top Shot ask age to 27.9 h
// while 9 of the 10 Top Shot rows on this board sat over 12 h unverified — and the
// page said "Updated 9 minutes ago" beside "Asks refresh continuously", because
// that stamp reads the MV's refresh time, not the age of the asks in it.
//
// A stale "deal" is the single thing this board can do that wastes a collector's
// trip, and its own lede already warns about "a low-serial / stale listing".
const ASK_STALE_HOURS = 12

// ⚠ TAKES `nowMs` RATHER THAN READING THE CLOCK, AND THAT IS NOT STYLE.
// This component is imported directly by a server page (no `dynamic({ssr:false})`),
// so it is server-rendered for crawlability and then hydrated. A `Date.now()` here
// would be read once on the server and again in the browser, and a row sitting near
// the ASK_STALE_HOURS boundary would render the caveat on one side and not the other
// — React #418, the exact defect `insights-client-dates-are-hydration-safe-guard`
// exists for. It caught this in the full suite; the marker escape would have
// SUPPRESSED a real bug rather than fixed one.
//
// Callers pass a post-mount clock that is `null` during SSR, so nothing
// server-renders and there is no text to mismatch. The staleness marker therefore
// appears on hydration rather than in the initial HTML, which is the right trade:
// a human sees it immediately, and a crawler indexing the board is not the audience
// for "we haven't re-checked this ask".
function askVerifiedAgeHours(r: Row, nowMs: number | null): number | null {
  if (nowMs === null) return null
  if (!r.ask_updated_at) return null
  const t = Date.parse(r.ask_updated_at)
  if (Number.isNaN(t)) return null
  return (nowMs - t) / 3_600_000
}

function fmtAge(h: number): string {
  return h < 48 ? `${Math.round(h)}h` : `${Math.round(h / 24)}d`
}


// Fee-net cell. Shows what you'd keep reselling at FMV after the published
// seller fee, and the resulting margin on the money you'd put in (the ask) —
// not on FMV, which would flatter it the same way the gross discount already
// does. A row whose gross discount does NOT survive fees is called out
// explicitly, because that is the case this column exists to catch.
function netCell(r: Row) {

  const d = feeNetDeal(r.low_ask, r.fmv_usd, r.collection_slug)
  if (!d) return <span className="rpc-dl-net-none">—</span>
  // The dollars are rounded to the cent: a sub-cent loss is 0 (or -0, and `-0 >= 0` is true), which
  // printed "+$0.00 · +5%" for a -5% return. netMarginSign falls back to the percentage's direction.
  const dir = netMarginSign(d)
  const sign = dir > 0 ? "+" : dir < 0 ? "−" : ""
  const cls = d.flipsNegative || dir < 0 ? "rpc-dl-net-neg" : "rpc-dl-net-pos"
  return (
    <span
      className={cls}
      title={`Resell at FMV and ${(d.fee.pct * 100).toFixed(1)}% goes to ${d.fee.label}${d.fee.minFeeUsd > 0 ? ` (minimum $${d.fee.minFeeUsd.toFixed(2)} on a completed sale)` : ""}. You keep ${fmtUsd(d.netIfResold)} against a ${fmtUsd(r.low_ask)} ask.`}
    >
      {fmtUsd(d.netIfResold)}
      <span className="rpc-dl-net-margin">
        {sign}{dir !== 0 && Math.abs(d.netMarginUsd) < 0.005 ? "<$0.01" : fmtUsd(Math.abs(d.netMarginUsd))} · {sign}{Math.abs(d.netMarginPct).toFixed(0)}%
      </span>
      {d.flipsNegative ? <span className="rpc-dl-net-flag">fees erase this discount</span> : null}
    </span>
  )
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function tierColor(tier: string | null): string {
  switch (normalizeTier(tier)) {
    case "LEGENDARY":
      return "var(--tier-legendary)"
    case "ULTIMATE":
      return "var(--tier-ultimate)"
    case "RARE":
      return "var(--tier-rare)"
    case "FANDOM":
      return "var(--tier-fandom)"
    case "COMMON":
      return "var(--tier-common)"
    default:
      return "var(--rpc-text-muted)"
  }
}

type Props = {
  initialRows: Row[]
  initialFetchedAt: string | null
  /**
   * The SERVER's clock at render, used to age asks. Optional so existing callers
   * and tests keep working; when omitted the markers simply appear on mount.
   * ⚠ Passing it is what makes the staleness visible WITHOUT JavaScript.
   */
  initialNowMs?: number | null
  /** Non-null only when the server-side read FAILED (not when it was empty). */
  initialDegraded?: DegradedSummary | null
  /** Collections on this board whose marketplace is degraded / dormant / shut down, and why (server-read). */
  marketNotices?: Array<{ collections: string[]; notes: string }>
}

export default function DealsBoardClient({
  initialRows,
  initialFetchedAt,
  initialNowMs = null,
  initialDegraded = null,
  marketNotices = [],
}: Props) {
  const [rows, setRows] = useState<Row[]>(initialRows)
  // Server already gave us the default board view — not "loading" on first
  // paint; loading only flips true on a filter/sort refetch.
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fetchedAt, setFetchedAt] = useState<string | null>(initialFetchedAt)
  // Seed provenance, held in STATE so a successful filter refetch clears it —
  // rendering the raw prop kept the banner (and, below, the KPI dashes) up
  // after the rows had been replaced by a good read. Mirrors offer-spread.
  const [degraded, setDegraded] = useState<DegradedSummary | null>(initialDegraded)
  const seedFailed = (degraded?.failed?.length ?? 0) > 0
  // Post-mount clock: null through SSR so ask-age output cannot differ between the
  // server render and hydration. See askVerifiedAgeHours.
  // Seeded from the SERVER's clock so the markers render in the raw HTML and the
  // first client render produces byte-identical markup; refreshed on mount so a
  // long-lived tab does not keep showing a 5-minute-old age.
  const [nowMs, setNowMs] = useState<number | null>(initialNowMs ?? null)
  useEffect(() => {
    setNowMs(Date.now()) // hydration-safe: runs after hydration, so it cannot differ from the server render
  }, [])

  const [tier, setTier] = useState<TierFilter>("ALL")
  const [collection, setCollection] = useState<CollectionFilter>("ALL")
  // The FMV-basis (Standard / Strict) control was REMOVED 2026-10-18 under
  // Trevor's rule "nothing user-facing that shows our confidence in the
  // pricing" — Strict was the route's confidence=HIGH filter, i.e. a filter BY
  // confidence wearing plain words. The route still accepts the param (the
  // public JSON API is unchanged); the board just never sends it.
  const [sort, setSort] = useState<SortKey>("discount")
  const [setFilter, setSetFilter] = useState<string | null>(null)
  // 2026-11-26: Panini and Candy each cover many leagues and brands — a second pill row narrows either one.
  // `leagueFor` remembers which collection the pick was made under, so switching collection drops it without
  // an effect (a Panini league must never be sent with collection=candy_mlb).
  const [leaguePick, setLeaguePick] = useState<{ collection: string; slug: string } | null>(null)
  const league = leaguePick && leaguePick.collection === collection ? leaguePick.slug : ""
  const [leagueIndex, setLeagueIndex] = useState<{ collection: string; options: PaniniScopeOption[] } | null>(null)
  const leagueSource = collection === "panini_blockchain" ? "panini" : collection === "candy_mlb" ? "candy" : null
  useEffect(() => {
    if (!leagueSource) return
    let cancelled = false
    // A failed read leaves the row out (the board stays unfiltered and says nothing about leagues).
    fetchJson<unknown>(SCOPE_SOURCES[leagueSource].endpoint).then((r) => {
      if (cancelled) return
      const index = r.ok ? toScopeIndex(r.json) : null
      if (index) setLeagueIndex({ collection, options: index.properties })
    })
    return () => { cancelled = true }
  }, [leagueSource, collection])
  const leagueOptions = leagueIndex && leagueIndex.collection === collection ? leagueIndex.options : []
  const [playerFilter, setPlayerFilter] = useState<string | null>(null)
  const [playerResolved, setPlayerResolved] = useState<{ from: string; to: string } | null>(null)

  useEffect(() => {
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href)
      const s = url.searchParams.get("set")
      const p = url.searchParams.get("player")
      if (s) setSetFilter(s)
      if (p) setPlayerFilter(p)
    }
  }, [])

  // Skip the very first fetch when params match the server-fetched default
  // board (sort=discount, tier=ALL, high+med, no drill-down).
  // #33 (2026-11-02): ISR can serve a cached FAILED regeneration for the whole revalidate window. A board
  // whose server seed failed must refetch on mount instead of trusting it as the default view.
  const seedFailedOnArrival = useRef((initialDegraded?.failed?.length ?? 0) > 0)
  const isFirstRun = useRef(true)

  useEffect(() => {
    if (isFirstRun.current) {
      isFirstRun.current = false
      if (seedFailedOnArrival.current) { /* refetch: the seed failed */ } else if (sort === "discount" && tier === "ALL" && collection === "ALL" && !setFilter && !playerFilter) {
        return
      }
    }
    const ctrl = new AbortController()
    async function run() {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams()
        params.set("limit", "200")
        params.set("sort", sort)
        // Board view filters to >=10% gaps. On a player/set drill-down drop to
        // 0 so the reader sees every below-FMV edition (QA point 6).
        params.set("min_discount", setFilter || playerFilter ? "0" : "10")
        if (tier !== "ALL") params.set("tier", tier)
        if (collection !== "ALL") params.set("collection", collection)
        if (league) params.set("property", league)
        if (setFilter) params.set("set", setFilter)
        if (playerFilter) params.set("player", playerFilter)
        const r = await fetch(`/api/public/insights/deals?${params.toString()}`, {
          signal: ctrl.signal,
          cache: "no-store",
        })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        const j = (await r.json()) as ApiResponse
        setRows(j.rows ?? [])
        setPlayerResolved(j.meta?.player_resolved ?? null)
        // data_as_of = age of the ROWS; meta.fetched_at is only when the API answered.
        setFetchedAt(j.meta?.data_as_of ?? null)
        setDegraded(null)
      } catch (e: unknown) {
        if ((e as { name?: string })?.name === "AbortError") return
        setError(e instanceof Error ? e.message : "Failed to load")
        // 2026-11-14: never leave the previous filter's rows/stamp under the new filter's pills.
        setRows([])
        setFetchedAt(null)
      } finally {
        setLoading(false)
      }
    }
    run()
    return () => ctrl.abort()
  }, [sort, tier, collection, league, setFilter, playerFilter])

  // ⚠ "Asks refresh continuously" USED TO BE FIXED COPY, and it is a claim about
  // system behaviour, not a slogan. It is TRUE in steady state (offers-sweep
  // completes 8–18 full wraps a day) and was FALSE for 24h+ during the
  // 2026-08-29 public-api.nbatopshot.com outage, while the stamp beside it read
  // "Updated 9 minutes ago" — that stamp is `readMvAsOf("deals")`, i.e. when the
  // MATERIALIZED VIEW last refreshed, which says nothing about the age of the asks
  // inside it. A successful MV refresh over a dead feed looks BEST precisely when
  // the data is worst.
  //
  // So the claim is now DERIVED from the rows on screen instead of asserted, and
  // only over the collections whose column means "verified" (see askVerifiedAgeHours).
  const askFreshness = useMemo(() => {
    const ages = rows
      .map((r) => askVerifiedAgeHours(r, nowMs))
      .filter((a): a is number => a !== null)
    if (ages.length === 0) return null
    const stale = ages.filter((a) => a >= ASK_STALE_HOURS).length
    return { stale, total: ages.length, oldest: Math.max(...ages) }
  }, [rows, nowMs])

  const kpis = useMemo(() => {
    // ⛔ A FAILED READ HAS NO KPIs (deep-audit 2026-09-18 §2, P0; the same
    // defect the top-sales/squeeze fix closed). Under this board's own banner —
    // "treat the affected sections as unknown rather than zero" — the strip
    // printed measured-looking zeros. ⚠ Keyed on PROVENANCE, never on
    // rows.length: a read that SUCCEEDED and matched nothing genuinely IS 0 and
    // must keep saying so. The bug is the missing THIRD state, not the zero.
    if (seedFailed || error != null) {
      return { count: null, big: null, medianDiscount: null }
    }
    if (rows.length === 0) {
      return { count: 0, big: 0, medianDiscount: 0 }
    }
    const big = rows.filter((r) => Number(r.discount_pct ?? 0) >= 25).length
    const discounts = rows.map((r) => Number(r.discount_pct ?? 0))
    return {
      count: rows.length,
      big,
      medianDiscount: median(discounts),
    }
  }, [rows, seedFailed, error])

  const tweetIntent = useMemo(() => {
    const text = `Marketplaces show you a listing. We rank listings against a fair value we can stand behind.\n\nThe Below FMV board — Top Shot, NFL All Day, Disney Pinnacle, Candy MLB + Panini, what's underpriced right now:`
    const url = `${SITE_URL}/insights/deals`
    return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`
  }, [])

  function clearDrill(kind: "set" | "player") {
    if (kind === "set") setSetFilter(null)
    else setPlayerFilter(null)
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href)
      url.searchParams.delete(kind)
      window.history.replaceState({}, "", url.toString())
    }
  }

  return (
    <main style={styles.page}>
      <style>{CSS}</style>

      <section className="rpc-dl-hero">
        <div className="rpc-dl-eyebrow">RPC Insights · Public</div>
        <h1 className="rpc-dl-h1">Below FMV</h1>
        <p className="rpc-dl-lede">
          <strong>Top Shot, NFL All Day, Disney Pinnacle, Candy MLB + Panini</strong> editions
          listed{" "}
          <strong>below a fair value we can stand behind</strong> — editions
          whose FMV rests on thin or stale evidence are excluded. A big gap can
          be a real <em>steal</em> — or a low-serial / stale listing. We show
          the FMV and the floor ask side by side so you can judge.
        </p>
        {marketNotices.map((n) => (
          <p key={n.notes} role="status" className="rpc-dl-meta rpc-dl-meta-warn" style={{ margin: "8px 0", lineHeight: 1.6 }}>
            ⚠ {n.collections.join(", ")}: {n.notes}
          </p>
        ))}
        <div className="rpc-dl-meta-row">
          <span className="rpc-dl-meta">
            {/* 2026-11-14: a failed board read could still say "rebuilt 6 min ago" — its data_as_of
                comes from a separate pipeline_runs read. A failed seed has no rebuild time to show. */}
            Board rebuilt <FreshnessStamp iso={seedFailed ? null : fetchedAt} />
          </span>
          <span className="rpc-dl-meta-sep">·</span>
          {askFreshness && askFreshness.stale > 0 ? (
            <span
              className="rpc-dl-meta rpc-dl-meta-warn"
              title={`The ask feed re-checks every edition about hourly when healthy. ${askFreshness.stale} of ${askFreshness.total} asks on this board have not been re-confirmed recently — the oldest is ${fmtAge(askFreshness.oldest)}. Rows carry their own age; open the listing before acting.`}
            >
              ⚠ {askFreshness.stale} of {askFreshness.total} asks unconfirmed (oldest {fmtAge(askFreshness.oldest)})
            </span>
          ) : (
            <span className="rpc-dl-meta">Asks refresh continuously</span>
          )}
          <span className="rpc-dl-meta-sep">·</span>
          <span className="rpc-dl-meta">No signup</span>
        </div>
        <div style={{ marginTop: 14 }}>
          <Link
            href="/alerts"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontFamily: "var(--font-display)",
              fontWeight: 700,
              fontSize: 12,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
              color: "var(--rpc-red-text)",
              textDecoration: "none",
              padding: "8px 14px",
              border: "1px solid var(--rpc-red)",
              borderRadius: 5,
            }}
          >
            🔔 Alert me on deals like these →
          </Link>
        </div>
      </section>

      <DegradedDataNotice summary={degraded} />

      {/* #207: an accent-only miss ("doncic") was retried with the catalog spelling — say so. */}
      {playerResolved && (
        <PlayerResolvedNote resolved={playerResolved} onUse={(n) => setPlayerFilter(n)} />
      )}

      {setFilter || playerFilter ? (
        <section className="rpc-dl-active-filter" aria-label="Active drill-down filter">
          {setFilter ? (
            <>
              <span className="rpc-dl-active-label">FILTERED TO SET</span>
              <span className="rpc-dl-active-value">{setFilter}</span>
              <button type="button" className="rpc-dl-active-clear" onClick={() => clearDrill("set")}>
                Clear ✕
              </button>
            </>
          ) : null}
          {playerFilter ? (
            <>
              <span className="rpc-dl-active-label">FILTERED TO PLAYER</span>
              <span className="rpc-dl-active-value">{playerFilter}</span>
              <button type="button" className="rpc-dl-active-clear" onClick={() => clearDrill("player")}>
                Clear ✕
              </button>
            </>
          ) : null}
        </section>
      ) : null}

      {/* ── Filter row ────────────────────────────────────────────────── */}
      <section className="rpc-dl-controls" aria-label="Filters">
        <div className="rpc-dl-pill-group" role="tablist" onKeyDown={onTablistKeyDown} tabIndex={-1} aria-label="Collection">
          <span className="rpc-dl-pill-label">COLLECTION</span>
          {COLLECTIONS.map((c) => (
            <button
              key={c.key}
              role="tab"
              aria-selected={collection === c.key}
              className={`rpc-dl-pill ${collection === c.key ? "rpc-dl-pill-active" : ""}`}
              onClick={() => setCollection(c.key)}
            >
              {c.label}
            </button>
          ))}
        </div>

        {leagueOptions.length >= 2 ? (
          <div className="rpc-dl-pill-group" role="group" aria-label="League or brand" data-testid="deals-league-pills">
            <span className="rpc-dl-pill-label">LEAGUE</span>
            <button type="button" aria-pressed={league === ""} className={`rpc-dl-pill ${league === "" ? "rpc-dl-pill-active" : ""}`} onClick={() => setLeaguePick(null)}>
              All
            </button>
            {leagueOptions.map((o) => (
              <button
                key={o.slug}
                type="button"
                aria-pressed={league === o.slug}
                className={`rpc-dl-pill ${league === o.slug ? "rpc-dl-pill-active" : ""}`}
                onClick={() => setLeaguePick({ collection, slug: o.slug })}
              >
                {o.name}
              </button>
            ))}
          </div>
        ) : null}

        <div className="rpc-dl-pill-group" role="tablist" onKeyDown={onTablistKeyDown} tabIndex={-1} aria-label="Tier">
          {TIERS.map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tier === t}
              className={`rpc-dl-pill ${tier === t ? "rpc-dl-pill-active" : ""}`}
              onClick={() => setTier(t)}
            >
              {t}
            </button>
          ))}
        </div>

        <label className="rpc-dl-sort">
          <span className="rpc-dl-pill-label">SORT</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="rpc-dl-select">
            <option value="discount">Discount % (desc)</option>
            <option value="fmv">FMV (desc)</option>
            <option value="ask">Floor ask (asc)</option>
            <option value="circulation">Circulation (asc)</option>
          </select>
        </label>
      </section>

      {/* ── KPI strip ─────────────────────────────────────────────────── */}
      <section className="rpc-dl-kpi-row" aria-label="Summary">
        <div className="rpc-dl-kpi">
          <div className="rpc-dl-kpi-label">Deals</div>
          <div className="rpc-dl-kpi-value">{loading ? "—" : fmtInt(kpis.count)}</div>
        </div>
        <div className="rpc-dl-kpi">
          <div className="rpc-dl-kpi-label">≥ 25% off</div>
          <div className="rpc-dl-kpi-value">{loading ? "—" : fmtInt(kpis.big)}</div>
        </div>
        <div className="rpc-dl-kpi">
          <div className="rpc-dl-kpi-label">Median discount</div>
          <div className="rpc-dl-kpi-value">{loading ? "—" : fmtPct(kpis.medianDiscount)}</div>
        </div>
        <div className="rpc-dl-kpi">
          <div className="rpc-dl-kpi-label">Rows shown</div>
          <div className="rpc-dl-kpi-value">{loading ? "—" : fmtInt(kpis.count)}</div>
        </div>
      </section>

      {/* ── Table ─────────────────────────────────────────────────────── */}
      <section className="rpc-dl-table-wrap" aria-label="Below FMV board">
        {error ? (
          <div className="rpc-dl-state">Failed to load: {error}</div>
        ) : loading ? (
          <div className="rpc-dl-state">Loading…</div>
        ) : rows.length === 0 ? (
          <div className="rpc-dl-state">
            {sectionEmptyCopy(!seedFailed, "Below-FMV editions", "No editions listed below a trustworthy FMV match.")}
          </div>
        ) : (
          <div className="rpc-dl-scroll-x">
            <table className="rpc-dl-table">
              <thead>
                <tr>
                  <th scope="col" className="rpc-dl-th-player">Edition</th>
                  <th scope="col" className="rpc-dl-th-num">Tier</th>
                  <th scope="col" className="rpc-dl-th-num">FMV</th>
                  <th scope="col" className="rpc-dl-th-num">Floor ask</th>
                  <th scope="col" className="rpc-dl-th-num rpc-dl-th-emph">Discount</th>
                  <th scope="col" className="rpc-dl-th-num" title="What you'd keep reselling at FMV after the marketplace's published seller fee, and that net against what you'd pay. Top Shot and All Day charge 5%; Disney Pinnacle charges 7.5% with a $0.50 listing-fee floor. Candy MLB trades on Magic Eden and OpenSea (Solana), and Panini on its own marketplace; we have not verified those rates, so their rows show an em-dash here rather than a guess.">Net of fees</th>
                  <th scope="col" className="rpc-dl-th-num">Mint</th>
                </tr>
              </thead>
              <ShowMoreRows initial={25} mobileOnly>
                {rows.map((r) => {
                  const title = r.player_name ?? r.name ?? "—"
                  const inner = (
                    <div className="rpc-dl-edition-inner">
                      {r.thumbnail_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={proxyIpfsImageUrl(r.thumbnail_url, 640) ?? undefined}
                          alt={title}
                          className="rpc-dl-edition-thumb"
                          loading="lazy"
                          onError={(e) => {
                            ;(e.currentTarget as HTMLImageElement).style.display = "none"
                          }}
                        />
                      ) : null}
                      <div className="rpc-dl-edition-text">
                        <div className="rpc-dl-edition-name">{title}</div>
                        <div className="rpc-dl-edition-set">{r.set_name ?? "—"}</div>
                        {r.collection_name ? (
                          <span className="rpc-dl-coll-chip">{r.collection_name}</span>
                        ) : null}
                      </div>
                    </div>
                  )
                  return (
                  <tr key={`${r.collection_slug ?? "x"}-${r.external_id ?? `${r.player_name}-${r.set_name}`}`} className="rpc-dl-row">
                    <td className="rpc-dl-td-player">
                      {r.detail_url ? (
                        <Link href={r.detail_url} className="rpc-dl-edition-link">
                          {inner}
                        </Link>
                      ) : (
                        inner
                      )}
                    </td>
                    <td className="rpc-dl-td-num">
                      <span className="rpc-dl-tier-chip" style={{ color: accentText(tierColor(r.tier)) }}>
                        {normalizeTier(r.tier) ?? "—"}
                      </span>
                    </td>
                    {/* Confidence tier chips (HI / MED) were removed from every
                        user surface on 2026-07-11 and this one survived the
                        sweep. The route already gates the board to HIGH/MEDIUM,
                        so the chip added no signal a reader could act on — it
                        just leaked an internal scoring label onto a public,
                        unauthenticated page. The honest per-row caveat lives in
                        the Discount column ("thin data — FMV uncertain") until
                        2026-10-18, when that caveat came off too (no confidence
                        signal of any kind on a public surface — thin-data rows
                        now render plain). Do NOT reintroduce. (2026-07-25) */}
                    <td className="rpc-dl-td-num">
                      {fmtUsd(r.fmv_usd)}
                      {/* 2026-11-24: a Panini row's FMV is the sales-based deal FMV, not the ask-capped FMV its
                          edition page headlines (which equals the ask on every Panini row here). Name the basis
                          on the row, as the edition page's "under recent sales" chip does. */}
                      {r.collection_slug === "panini_blockchain" ? (
                        <span className="rpc-dl-discount-usd" data-testid="panini-fmv-basis">recent sales</span>
                      ) : null}
                    </td>
                    <td className="rpc-dl-td-num">
                      {fmtUsd(r.low_ask)}
                      {(function () {
                        const age = askVerifiedAgeHours(r, nowMs)
                        if (age === null || age < ASK_STALE_HOURS) return null
                        // REPORTS, never concludes: it does not say the listing is
                        // gone, only that we have not re-checked it.
                        return (
                          <span
                            className="rpc-dl-thin-caveat"
                            // ⚠ Was a HARDCODED COPY of the shared sentence, which is how it
                            // kept a claim the shared module had already been corrected
                            // out of. Call the helper; never re-inline this string.
                            title={askAgeTitle(age, askStampKind(r.collection_slug))}
                          >
                            ⚠ ask unconfirmed {fmtAge(age)}
                          </span>
                        )
                      })()}
                    </td>
                    {/* The per-row "⚠ thin data — FMV uncertain" caveat (keyed on
                        low_confidence_fmv) and its de-emphasis were removed
                        2026-10-18: a confidence signal, so thin-data rows render
                        plain like every other row. */}
                    <td className="rpc-dl-td-num rpc-dl-td-emph">
                      {r.discount_pct == null ? "—" : `${pctOffForAsk(Number(r.discount_pct), r.low_ask == null ? null : Number(r.low_ask))}%`}
                      <span className="rpc-dl-discount-usd">−{fmtUsd(r.discount_usd)}</span>
                    </td>
                    {/* Fee-net math. Every other price on this board is GROSS;
                        the operator takes its cut out of the SELLER's proceeds,
                        so this is the number that decides whether a listing is
                        worth buying. Rates are published and verified — see
                        lib/marketplace-fees.ts. Renders an em-dash rather than a
                        guess for any collection with no verified rate. */}
                    <td className="rpc-dl-td-num">{netCell(r)}</td>
                    <td className="rpc-dl-td-num">{fmtInt(r.circulation_count)}</td>
                  </tr>
                  )
                })}
              </ShowMoreRows>
            </table>
          </div>
        )}
      </section>

      {/* ── Footer ────────────────────────────────────────────────────── */}
      <section className="rpc-dl-footer">
        <div className="rpc-dl-method">
          <h3 className="rpc-dl-h3">Methodology</h3>
          <p>
            <strong>Discount %</strong> = (FMV − floor ask) ÷ FMV × 100. We only
            list an edition when its floor ask (NBA Top Shot, NFL All Day,
            Candy MLB, Panini) or floor (Disney Pinnacle) sits below{" "}
            <strong>a fair value we can stand behind</strong> — one priced from
            recent corroborated sales, not from a lone or stale listing — so a
            gap means something.
            Pinnacle prices on a per-render basis, so a pin&apos;s FMV reflects
            that specific render, not a blended set average.
          </p>
          {/* 2026-10-20 sweep: the board read as Pinnacle-only (20 rows) beside a title naming
              four collections. Not a failed read: on Top Shot, All Day and Candy the FMV is
              capped at the cheapest live ask (fmv-recalc's ask ceiling), so the floor/FMV ratio
              of every HIGH/MEDIUM All Day edition was >= 1.00 (1,665 of 1,665, 213 exactly
              equal) and only 2 Top Shot rows qualified. Say so, rather than let an empty leg
              read as "no deals" or as an outage. Register #203.
              2026-12-04: Pinnacle joined the capped collections on 12-02 (`_askcap`, migration
              20261203013410 — a trigger that re-sets the price in the same write that changes the
              floor), so its leg holds 0 rows by construction (0 of 690 HIGH/MEDIUM pins with a floor
              below their price). This note still said "Why most rows are Disney Pinnacle … its gaps
              persist" over a board with no Pinnacle row. */}
          <p data-testid="deals-why-few-rows">
            <strong>Why rows are few:</strong> on NBA Top Shot, NFL All Day, Candy MLB and
            Disney Pinnacle, a sales-based FMV is never published above the cheapest live
            ask. On Top Shot, All Day and Candy MLB a listing sits below FMV only between a
            new, cheaper ask and the next re-price, so those rows are real but rare and
            short-lived. A Disney Pinnacle price is re-set the moment its floor changes
            (since December 2, 2026), so no pin lists below its FMV and none appears here.
          </p>
          <p>
            <strong>Panini rows</strong> are the cheapest regular serial (never a #1, jersey-number or perfect-mint copy)
            whose ask is under its FMV <em>and</em> under the median of the edition&apos;s recent sales. Panini sales reach RPC
            hours to days after they happen, and its asks are re-read by RPC&apos;s walk of Panini&apos;s marketplace, so
            check the listing on Panini before acting. A Panini row&apos;s FMV, marked <em>recent sales</em>, is the
            sales-based deal FMV, which is not capped at the live ask. The edition page caps its headline FMV at the
            cheapest ask, so it can show a lower number than this board for the same card. The page&apos;s chip reads
            the same gap as &quot;under recent sales&quot;.
          </p>
          <p>
            Each leg carries a minimum ask so penny-floor artifacts don&apos;t
            headline: <strong>$5+</strong> on Top Shot, <strong>$1+</strong> on
            NFL All Day, Disney Pinnacle, Candy MLB and Panini. A low-priced row is real, but the
            cheaper the ask the more a percentage discount flatters it — check
            the dollar figure, and the net-of-fees column, before acting.
            Filter by collection, or drill into a player or set to see every
            below-FMV edition there, regardless of size.
          </p>
          <p>
            A big discount is <em>not</em>{" "}
            a guaranteed flip — it can be a low-serial listing priced below the edition average, or a stale ask
            that hasn&apos;t been pulled. Always open the actual listing before
            acting.
          </p>
          {/* ⚠ THIS ENDED "asks and floors from CONTINUOUS on-chain marketplace
              ingestion" — the sibling of the sentence retired from the bid-vs-floor
              footer the same day, and one of six copies of a single claim about a feed
              that had not confirmed an ask in over 30 hours. State the target, and let
              the per-row markers report what actually happened. */}
          <p>
            FMV comes from the RPC pricing models; asks and floors from on-chain
            marketplace ingestion, which re-checks every edition roughly hourly when
            healthy. That is the target, not a guarantee — any ask we have not
            re-confirmed recently carries its age beside it.
          </p>
          <p>
            <strong>Net of fees</strong> is the number that actually decides a
            buy. Every other price here is gross, but the operator takes its cut
            out of the <em>seller&apos;s</em>{" "}
            proceeds — so we show what you&apos;d keep reselling at FMV, and that net against what
            you&apos;d pay. The rates are published and they are not the same:
            NBA Top Shot and NFL ALL DAY charge <strong>5%</strong>, while Disney
            Pinnacle charges <strong>7.5%</strong> plus a $0.50 listing fee that
            acts as a floor on a completed sale. Margin is quoted on the ask —
            the money you actually put in — not on FMV. Some rows with a healthy
            gross discount do not survive that; those are flagged.
          </p>
        </div>

        <div className="rpc-dl-share">
          <a href={tweetIntent} target="_blank" rel="noopener noreferrer" className="rpc-dl-share-btn">
            Share on Twitter
          </a>
          <Link href="/insights" className="rpc-dl-back">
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
.rpc-dl-hero {
  max-width: 1180px;
  margin: 0 auto 28px;
  padding-bottom: 24px;
  border-bottom: 1px solid var(--rpc-border-subtle);
}
.rpc-dl-eyebrow {
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 4px;
  text-transform: uppercase;
  color: var(--rpc-red-text);
  margin-bottom: 12px;
}
.rpc-dl-h1 {
  font-family: var(--font-display);
  font-weight: 800;
  font-size: clamp(38px, 6vw, 64px);
  letter-spacing: 0.5px;
  line-height: 1.02;
  margin: 0 0 14px;
  text-transform: uppercase;
}
.rpc-dl-lede {
  font-family: var(--font-body);
  font-size: 18px;
  line-height: 1.55;
  color: var(--rpc-text-secondary);
  max-width: 780px;
  margin: 0 0 16px;
}
.rpc-dl-lede strong { color: var(--rpc-text-primary); }
.rpc-dl-lede em { color: var(--rpc-text-primary); font-style: normal; text-decoration: underline; text-decoration-color: var(--rpc-red-muted); text-underline-offset: 3px; }
.rpc-dl-meta-row {
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 2px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
}
.rpc-dl-meta-sep { margin: 0 8px; color: var(--rpc-text-muted); }
.rpc-dl-meta-warn { color: var(--rpc-warning-text); font-weight: 600; }

.rpc-dl-active-filter {
  max-width: 1180px;
  margin: 0 auto 14px;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  background: var(--rpc-red-bg);
  border: 1px solid var(--rpc-red-border);
  border-radius: 2px;
}
.rpc-dl-active-label {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 2px;
  text-transform: uppercase;
  color: var(--rpc-red-text);
}
.rpc-dl-active-value {
  font-family: var(--font-body);
  font-size: 14px;
  color: var(--rpc-text-primary);
  font-weight: 700;
}
.rpc-dl-active-clear {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 1.5px;
  text-transform: uppercase;
  background: transparent;
  border: 1px solid var(--rpc-red-border);
  color: var(--rpc-red-text);
  padding: 4px 8px;
  border-radius: 2px;
  cursor: pointer;
  margin-left: 4px;
}
.rpc-dl-active-clear:hover { background: var(--rpc-red-fill); color: #fff; }

.rpc-dl-controls {
  max-width: 1180px;
  margin: 0 auto 20px;
  display: flex;
  flex-wrap: wrap;
  gap: 16px 24px;
  align-items: center;
}
.rpc-dl-pill-group {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.rpc-dl-pill-label {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 2px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
  margin-right: 4px;
}
.rpc-dl-pill {
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 1.5px;
  text-transform: uppercase;
  padding: 7px 14px;
  border: 1px solid var(--rpc-border);
  background: transparent;
  color: var(--rpc-text-secondary);
  cursor: pointer;
  border-radius: 2px;
  transition: border-color 120ms, color 120ms, background 120ms;
}
.rpc-dl-pill:hover {
  border-color: var(--rpc-border-hover);
  color: var(--rpc-text-primary);
}
.rpc-dl-pill-active {
  background: var(--rpc-red-bg);
  border-color: var(--rpc-red);
  color: var(--rpc-red-text);
}
.rpc-dl-sort { display: inline-flex; align-items: center; gap: 8px; max-width: 100%; min-width: 0; }
/* A <select>'s intrinsic width is its LONGEST option and a flex item never shrinks
   below it, so a long sort label widened a phone's layout viewport past 320 px
   (allday-scarcity 347, pinnacle-scarcity 355 — measured 10-31). min-width: 0 lets it shrink. */
.rpc-dl-sort select { min-width: 0; max-width: 100%; flex: 1 1 auto; }
.rpc-dl-select {
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 1px;
  background: transparent;
  border: 1px solid var(--rpc-border);
  color: var(--rpc-text-primary);
  padding: 7px 10px;
  border-radius: 2px;
  cursor: pointer;
}

.rpc-dl-kpi-row {
  max-width: 1180px;
  margin: 0 auto 18px;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}
.rpc-dl-kpi {
  border: 1px solid var(--rpc-border-subtle);
  background: var(--rpc-surface-raised);
  padding: 14px 16px;
  border-radius: 2px;
}
.rpc-dl-kpi-label {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 2.5px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
  margin-bottom: 6px;
}
.rpc-dl-kpi-value {
  font-family: var(--font-display);
  font-weight: 800;
  font-size: 30px;
  color: var(--rpc-red-text);
  letter-spacing: 0.5px;
}

.rpc-dl-table-wrap {
  max-width: 1180px;
  margin: 0 auto;
  border: 1px solid var(--rpc-border-subtle);
  background: var(--rpc-surface);
  border-radius: 2px;
}
.rpc-dl-scroll-x { overflow-x: auto; }
.rpc-dl-state {
  padding: 32px;
  text-align: center;
  font-family: var(--font-mono);
  font-size: 13px;
  letter-spacing: 2px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
}
.rpc-dl-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.rpc-dl-table th {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 2.5px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
  text-align: left;
  padding: 14px 12px;
  border-bottom: 1px solid var(--rpc-border-subtle);
  background: var(--rpc-surface-raised);
  white-space: nowrap;
}
.rpc-dl-th-num { text-align: right; }
.rpc-dl-th-emph { color: var(--rpc-red-text); }
.rpc-dl-row {
  border-bottom: 1px solid var(--rpc-border-subtle);
  transition: background 100ms;
}
.rpc-dl-row:hover { background: var(--rpc-surface-hover); }
.rpc-dl-table td { padding: 12px; vertical-align: middle; }
.rpc-dl-td-player { min-width: 260px; }
.rpc-dl-edition-link { text-decoration: none; color: inherit; display: block; }
.rpc-dl-edition-inner { display: flex; align-items: center; gap: 12px; }
.rpc-dl-edition-thumb {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  object-fit: cover;
  border-radius: 3px;
  border: 1px solid var(--rpc-border-subtle);
  background: var(--rpc-surface-raised);
}
.rpc-dl-edition-text { min-width: 0; }
.rpc-dl-edition-name {
  font-family: var(--font-body);
  font-weight: 700;
  font-size: 15px;
  color: var(--rpc-text-primary);
  line-height: 1.25;
}
.rpc-dl-edition-set {
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 1px;
  color: var(--rpc-text-muted);
  margin-top: 2px;
}
.rpc-dl-coll-chip {
  display: inline-block;
  margin-top: 5px;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 1.5px;
  text-transform: uppercase;
  color: var(--rpc-text-secondary);
  border: 1px solid var(--rpc-border-subtle);
  border-radius: 2px;
  padding: 2px 6px;
}
.rpc-dl-td-num {
  text-align: right;
  font-family: var(--font-mono);
  color: var(--rpc-text-primary);
  white-space: nowrap;
}
.rpc-dl-td-emph { color: var(--rpc-red-text); font-weight: 700; }
.rpc-dl-discount-usd {
  display: block;
  font-size: 10px;
  letter-spacing: 1px;
  color: var(--rpc-text-muted);
  font-weight: 400;
  margin-top: 2px;
}
.rpc-dl-net-none { color: var(--rpc-text-muted); }
.rpc-dl-net-pos { color: var(--rpc-text-primary); font-weight: 600; }
.rpc-dl-net-neg { color: var(--rpc-text-muted); font-weight: 600; }
.rpc-dl-net-margin {
  display: block;
  font-size: 10px;
  letter-spacing: 1px;
  color: var(--rpc-text-muted);
  font-weight: 400;
  margin-top: 2px;
}
.rpc-dl-net-flag {
  display: block;
  font-size: 10px;
  letter-spacing: 0.5px;
  color: var(--rpc-warning-text);
  font-weight: 600;
  margin-top: 2px;
  white-space: normal;
  max-width: 150px;
}
.rpc-dl-thin-caveat {
  display: block;
  font-size: 10px;
  letter-spacing: 0.5px;
  color: var(--rpc-warning-text);
  font-weight: 600;
  margin-top: 2px;
  white-space: normal;
  max-width: 150px;
  margin-left: auto;
  cursor: help;
}
.rpc-dl-tier-chip {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 2px;
  text-transform: uppercase;
}
/* .rpc-dl-conf-chip / -conf-high / -conf-med deleted 2026-07-25 with the
   HI/MED confidence chip they styled — see the FMV cell above. */

.rpc-dl-footer {
  max-width: 1180px;
  margin: 36px auto 0;
  display: grid;
  grid-template-columns: 2fr 1fr;
  gap: 32px;
}
.rpc-dl-method h3 {
  font-family: var(--font-display);
  font-weight: 800;
  font-size: 22px;
  letter-spacing: 1px;
  text-transform: uppercase;
  margin: 0 0 10px;
}
.rpc-dl-method p {
  font-size: 14px;
  line-height: 1.65;
  color: var(--rpc-text-secondary);
  margin: 0 0 12px;
}
.rpc-dl-method strong { color: var(--rpc-text-primary); }
.rpc-dl-method em { color: var(--rpc-text-primary); font-style: italic; }

.rpc-dl-share {
  display: flex;
  flex-direction: column;
  gap: 12px;
  align-items: stretch;
}
.rpc-dl-share-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--rpc-red-fill);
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
.rpc-dl-share-btn:hover { background: var(--rpc-red-fill-hover); }
.rpc-dl-back {
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 2px;
  text-transform: uppercase;
  color: var(--rpc-text-secondary);
  text-decoration: none;
  padding: 10px;
  text-align: center;
}
.rpc-dl-back:hover { color: var(--rpc-red-text); }

@media (max-width: 760px) {
  .rpc-dl-kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rpc-dl-footer { grid-template-columns: 1fr; }
  .rpc-dl-table { font-size: 13px; }
  .rpc-dl-td-player { min-width: 180px; }
}
`
