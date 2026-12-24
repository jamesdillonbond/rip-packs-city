"use client"

// app/insights/trophies/TrophiesBoardClient.tsx
//
// Client interactivity layer for the public Trophy Room. The server component
// (page.tsx) fetches the default-view rows server-side and passes them in as
// `initialRows`, so the ranked trophy grid + per-tile entity drill-down links
// render in the raw server HTML (crawlable) instead of only after JS. This
// component layers collection / type filters + sort on top as progressive
// enhancement and only refetches when the user changes them — the default
// view never refetches on mount.
//
// Honesty (do NOT fake FMV): grails rarely trade, so most rows are ASK_ONLY /
// STALE / NULL. Unpriced rows render "—" / "Awaiting a comp", never $0. The
// hero strip leads with the priced trophies; everything else is still a real,
// rare edition and stays in the grid.
//
// See app/insights/trophies/page.tsx for the data source + server fetch.

import ShowMoreItems from "@/components/ui/ShowMoreItems"
import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { FreshnessStamp } from "@/components/insights/FreshnessStamp"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import type { DegradedSummary } from "@/lib/insights/board-status"
import { proxyIpfsImageUrl } from "@/lib/ipfs-media"
import { useIpfsRetry } from "@/lib/media/use-ipfs-retry"
import { fromDbSlug } from "@/lib/collections"
import { usdSignFirst } from "@/lib/usd-format"
import { boardCountFloor } from "@/lib/insights/board-meta"
import { accentText } from "@/lib/accent-text"
import { isMarketClosed } from "@/lib/market-closed"
import { pinnacleRenderHref } from "@/lib/entity-href"
import { TROPHY_COLLECTION_TABS, PINNACLE_TROPHY_COLLECTION } from "@/lib/insights/trophy-collections"
import { onTablistKeyDown } from "@/lib/a11y/tablist-keys"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { SCOPE_SOURCES, toScopeIndex, type PaniniScopeOption } from "@/lib/panini/scope"

// Both the page (SSR seed) and the refetch read at most this many rows.
const BOARD_LIMIT = 200

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

export type Row = {
  edition_id: string
  external_id: string | null
  collection: string | null
  collection_id: string | null
  name: string | null
  player_name: string | null
  set_name: string | null
  team_name: string | null
  tier: string | null
  series: number | null
  circulation_count: number | null
  thumbnail_url: string | null
  video_url: string | null
  is_one_of_one: boolean | null
  is_ultimate: boolean | null
  /** The collection's TOP tier: Ultimate, or Legendary where it has none; Pinnacle's Legendary/Genesis editions. */
  is_top_tier?: boolean | null
  fmv_usd: number | null
  confidence: string | null
  fmv_computed_at: string | null
  /** The one copy's last sale (1-of-1s only). null = none on file, which is not "never sold". */
  last_sale_usd?: number | null
  last_sale_at?: string | null
  /** Disney Pinnacle 1-of-1s: true when no collector has pulled it. null = not known, never "pulled". */
  not_pulled?: boolean | null
}

type ApiResponse = {
  meta: { fetched_at: string; total_rows: number; elapsed_ms: number; last_sales_ok?: boolean }
  rows: Row[]
}

type CollectionFilter = string
type TypeFilter = "all" | "one_of_one" | "ultimate"
type SortKey = "fmv" | "circulation"

// Every published collection, from the registry (Trevor 10-18: "All supported
// collections should be usable there") — never a hand list.
const COLLECTIONS: { val: CollectionFilter; label: string }[] = [
  { val: "all", label: "All" },
  ...TROPHY_COLLECTION_TABS,
]
const TYPES: { val: TypeFilter; label: string }[] = [
  { val: "all", label: "All grails" },
  { val: "one_of_one", label: "1 of 1" },
  { val: "ultimate", label: "Top tier" },
]

// Long-form collection string → in-app route slug. The edition pages live at
// /<slug>/edition/<external_id>. Route through the canonical registry so that
// if a UFC grail ever enters this view it links to canonical "ufc", not the
// "ufc-strike" alias a naive _→- replace would emit as a duplicate-canonical.
function collectionSlug(c: string | null): string {
  if (!c) return "nba-top-shot"
  return fromDbSlug(c) ?? c.replace(/_/g, "-")
}

function normalizeTier(t: string | null): string | null {
  if (!t) return null
  return t.replace(/^MOMENT_TIER_/, "")
}

function fmtUsd(n: number | null): string {
  const neg = usdSignFirst(n, fmtUsd); if (neg !== null) return neg
  if (n == null) return "—"
  const v = Number(n)
  if (v >= 1000) return `$${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k`
  if (v >= 100) return `$${v.toFixed(0)}`
  return `$${v.toFixed(2)}`
}

/** A real sale, so to the dollar ($1,600), not the board's rounded $1.6k. */
function fmtSale(n: number): string {
  return n >= 100 ? `$${Math.round(n).toLocaleString("en-US")}` : `$${n.toFixed(2)}`
}

/** "Feb 2026", in Pacific time like every date on the site. */
function fmtSaleMonth(iso: string): string | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "America/Los_Angeles" })
}

function fmtInt(n: number | null): string {
  if (n == null) return "—"
  return Number(n).toLocaleString("en-US")
}

// Trophy badge label: a 1-of-1 is the headline; otherwise an Ultimate shows
// its (tiny) circulation. Distinguishes "/10 Ultimate" from "1 of 1".
// A circulation of 1 that the view did NOT flag 1-of-1 is a contradiction: the edition is held
// by more than one card (v_insights_trophies, 2026-11-09). Neither "/1" nor "1 minted" may
// restate the false single-copy claim.
function isContradictedOne(r: Row): boolean {
  return r.circulation_count === 1 && r.is_one_of_one === false
}

function trophyBadge(r: Row): string {
  if (r.is_one_of_one) return "1 OF 1"
  if (r.is_ultimate || r.is_top_tier) {
    // The collection's own top-tier word: ULTIMATE, or LEGENDARY (Golazos, Candy),
    // or Pinnacle's edition type.
    const label = r.is_ultimate ? "ULTIMATE" : (normalizeTier(r.tier) ?? "TOP TIER").toUpperCase()
    return r.circulation_count != null && !isContradictedOne(r) ? `/${r.circulation_count} ${label}` : label
  }
  const t = normalizeTier(r.tier)
  return t ?? "GRAIL"
}

// confidenceMeta removed 2026-07-11 — no confidence/stale/ask labeling
// anywhere on the UI (Trevor).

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

function TrophyTile({ r, hero = false }: { r: Row; hero?: boolean }) {
  // ⚠ The ipfs-media 502 is a COLD-CACHE MISS: measured 8.17s/502 then 0.36s/200 on the same CID.
  // This tile already had an onError, but it gave up on the FIRST one — so the first visitor to
  // each trophy's CID got the grey fallback where one retry shows the actual art.
  const { key: imgKey, onError: onImgError, failed: imgFailed } = useIpfsRetry()
  // A Pinnacle pin is a catalog render: its page is the pin page, by render_id.
  const href = r.collection === PINNACLE_TROPHY_COLLECTION && r.external_id
    ? pinnacleRenderHref(r.external_id)
    : r.external_id
    ? `/${collectionSlug(r.collection)}/edition/${encodeURIComponent(r.external_id)}`
    : `/moment/${r.edition_id}`
  const title = r.player_name || r.name || r.set_name || "—"
  const priced = r.fmv_usd != null
  // A closed market's value is the last one observed before it closed (UFC
  // Strike), so it reads as historical, never as a live quote.
  const closed = isMarketClosed(collectionSlug(r.collection))
  const soldIn = r.last_sale_usd != null && r.last_sale_at ? fmtSaleMonth(r.last_sale_at) : null

  return (
    <Link href={href} className={`rpc-tr-tile ${hero ? "rpc-tr-tile-hero" : ""}`}>
      <div className="rpc-tr-art">
        {r.thumbnail_url && !imgFailed ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={imgKey}
            src={proxyIpfsImageUrl(r.thumbnail_url, 640) ?? undefined}
            alt={title}
            className="rpc-tr-img"
            loading="lazy"
            onError={onImgError}
          />
        ) : (
          <div className="rpc-tr-img-fallback" aria-hidden />
        )}
        <span
          className="rpc-tr-badge"
          style={{ color: r.is_one_of_one ? "var(--rpc-red-text)" : accentText(tierColor(r.tier)) }}
        >
          {trophyBadge(r)}
        </span>
      </div>
      <div className="rpc-tr-body">
        <div className="rpc-tr-name">{title}</div>
        {r.set_name ? <div className="rpc-tr-set">{r.set_name}</div> : null}
        {soldIn ? (
          <div className="rpc-tr-sold">
            Last sold {fmtSale(Number(r.last_sale_usd))} · {soldIn}
          </div>
        ) : r.not_pulled === true ? (
          <div className="rpc-tr-sold">Not pulled yet</div>
        ) : null}
        <div className="rpc-tr-stats">
          <span className="rpc-tr-circ">{r.is_one_of_one ? "1 minted" : isContradictedOne(r) ? "count unconfirmed" : `${fmtInt(r.circulation_count)} minted`}</span>
          <span className="rpc-tr-fmv-wrap">
            {priced ? (
              closed ? (
                <>
                  <span className="rpc-tr-fmv rpc-tr-fmv-closed">{fmtUsd(r.fmv_usd)}</span>
                  <span className="rpc-tr-nocomp">last seen · market closed</span>
                </>
              ) : (
                <span className="rpc-tr-fmv">{fmtUsd(r.fmv_usd)}</span>
              )
            ) : (
              <span className="rpc-tr-nocomp">Awaiting a comp</span>
            )}
          </span>
        </div>
      </div>
    </Link>
  )
}

type Props = {
  initialRows: Row[]
  initialFetchedAt: string | null
  /** Non-null only when the server-side default fetch FAILED (not when it was empty). */
  initialDegraded?: DegradedSummary | null
  /** false = the board loaded but its last-sale read did not. */
  initialLastSalesOk?: boolean
}

export default function TrophiesBoardClient({
  initialRows,
  initialFetchedAt,
  initialDegraded = null,
  initialLastSalesOk = true,
}: Props) {
  const [lastSalesOk, setLastSalesOk] = useState(initialLastSalesOk)
  const [rows, setRows] = useState<Row[]>(initialRows)
  // Held in state, not read straight from the prop, so a successful filter/sort
  // refetch CLEARS it — the rows on screen are then complete.
  const [degraded, setDegraded] = useState<DegradedSummary | null>(initialDegraded)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fetchedAt, setFetchedAt] = useState<string | null>(initialFetchedAt)

  const [collection, setCollection] = useState<CollectionFilter>("all")
  const [type, setType] = useState<TypeFilter>("all")
  const [sort, setSort] = useState<SortKey>("fmv")
  // 2026-11-26: Panini covers many leagues and brands — a second pill row narrows it. NOT Candy: its grails
  // on this board are baseball only (Trevor 11-09), so a Candy brand row would offer eight empty picks.
  // The pick remembers the collection it was made under, so switching collection drops it.
  const [leaguePick, setLeaguePick] = useState<{ collection: string; slug: string } | null>(null)
  const league = leaguePick && leaguePick.collection === collection ? leaguePick.slug : ""
  const [leagueIndex, setLeagueIndex] = useState<{ collection: string; options: PaniniScopeOption[] } | null>(null)
  const leagueSource = collection === "panini_blockchain" ? "panini" : null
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

  // Skip the first fetch when the params match the server-fetched default view
  // (all/all/fmv) — the server already gave us those rows. Any filter/sort
  // change refetches normally.
  // #33 (2026-11-02): ISR can serve a cached FAILED regeneration for the whole revalidate window. A board
  // whose server seed failed must refetch on mount instead of trusting it as the default view.
  const seedFailedOnArrival = useRef((initialDegraded?.failed?.length ?? 0) > 0)
  const isFirstRun = useRef(true)

  useEffect(() => {
    if (isFirstRun.current) {
      isFirstRun.current = false
      if (seedFailedOnArrival.current) { /* refetch: the seed failed */ } else if (collection === "all" && type === "all" && sort === "fmv") return
    }
    const ctrl = new AbortController()
    async function run() {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams()
        params.set("limit", String(BOARD_LIMIT))
        params.set("sort", sort)
        params.set("type", type)
        if (collection !== "all") params.set("collection", collection)
        if (league) params.set("property", league)
        const r = await fetch(`/api/public/insights/trophies?${params.toString()}`, {
          signal: ctrl.signal,
          cache: "no-store",
        })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        const j = (await r.json()) as ApiResponse
        setRows(j.rows ?? [])
        setFetchedAt(j.meta?.fetched_at ?? null)
        setLastSalesOk(j.meta?.last_sales_ok !== false)
        setDegraded(null)
      } catch (e: unknown) {
        if ((e as { name?: string })?.name === "AbortError") return
        setError(e instanceof Error ? e.message : "Failed to load")
        // 2026-11-14: a failed refetch must not leave the PREVIOUS filter's rows and stamp
        // under the new filter's pills (the KPI strip and hero kept reading them).
        setRows([])
        setFetchedAt(null)
      } finally {
        setLoading(false)
      }
    }
    run()
    return () => ctrl.abort()
  }, [collection, league, type, sort])

  // Hero = the top priced trophies (FMV-desc already). Lead with real numbers;
  // the never-traded grails fill the grid below.
  // A closed market's last value is not a headline number: it stays in the grid,
  // labelled, but never leads the hero or sets "Top value".
  const heroRows = useMemo(() => rows.filter((r) => r.fmv_usd != null && !isMarketClosed(collectionSlug(r.collection))).slice(0, 4), [rows])

  // ⚠ THE KPIs ARE COUNTED OVER A CAPPED WINDOW (known-issues #146). At the
  // cap, every count is a FLOOR ("200+"), never the census — the view held 1,456
  // trophies / 1,347 one-of-ones on 2026-09-25 while the strip read "200". And
  // "Top value" is only the true maximum when the window is ordered by FMV.
  // 2026-11-14: the strip printed "Trophies 0 · 1-of-1s 0 · With a price 0" directly under the
  // "treat as unknown, not zero" banner when the seed read failed. Keyed on PROVENANCE: a read
  // that succeeded and matched nothing still says 0.
  const readFailed = (degraded?.failed?.length ?? 0) > 0 || error != null
  const kpis = useMemo(() => {
    const truncated = rows.length >= BOARD_LIMIT
    const priced = rows.filter((r) => r.fmv_usd != null)
    const oneOfOne = rows.filter((r) => r.is_one_of_one).length
    const livePriced = priced.filter((r) => !isMarketClosed(collectionSlug(r.collection)))
    const topFmv = livePriced.length && (!truncated || sort === "fmv") ? Math.max(...livePriced.map((r) => Number(r.fmv_usd))) : null
    return { count: rows.length, oneOfOne, priced: priced.length, topFmv, truncated }
  }, [rows, sort])

  const tweetIntent = useMemo(() => {
    const text = `The rarest collectibles we track, in one place.\n\nEvery 1-of-1 + top-tier edition across every collection we track — the Trophy Room:`
    const url = `${SITE_URL}/insights/trophies`
    return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`
  }, [])

  return (
    <main style={styles.page}>
      <style>{CSS}</style>

      <section className="rpc-tr-hero-head">
        <div className="rpc-tr-eyebrow">RPC Insights · Public</div>
        <h1 className="rpc-tr-h1">The Trophy Room</h1>
        <p className="rpc-tr-lede">
          The rarest editions we track, in one place — every{" "}
          <strong>1-of-1</strong> and every <strong>top-tier</strong>{" "}
          edition across every collection, ranked by value. Most have
          never traded. That&apos;s what makes them trophies.
        </p>
        <div className="rpc-tr-meta-row">
          <span className="rpc-tr-meta">
            Updated <FreshnessStamp iso={fetchedAt} />
          </span>
          <span className="rpc-tr-meta-sep">·</span>
          <span className="rpc-tr-meta">No signup</span>
          {!lastSalesOk ? (
            <>
              <span className="rpc-tr-meta-sep">·</span>
              <span className="rpc-tr-meta">Last sales couldn&apos;t load</span>
            </>
          ) : null}
        </div>
      </section>

      <DegradedDataNotice summary={degraded} />

      {/* ── KPI strip ─────────────────────────────────────────────────── */}
      <section className="rpc-tr-kpi-row" aria-label="Summary">
        <div className="rpc-tr-kpi">
          <div className="rpc-tr-kpi-label">Trophies</div>
          <div className="rpc-tr-kpi-value">{readFailed ? "—" : boardCountFloor(kpis.count, kpis.truncated)}</div>
        </div>
        <div className="rpc-tr-kpi">
          <div className="rpc-tr-kpi-label">1-of-1s</div>
          <div className="rpc-tr-kpi-value">{readFailed ? "—" : boardCountFloor(kpis.oneOfOne, kpis.truncated)}</div>
        </div>
        <div className="rpc-tr-kpi">
          {/* 2026-10-20: was "With a comp" — but the count is any non-null FMV, and 77 of the
              top 200 are priced off a live ask, not a comparable sale. */}
          <div className="rpc-tr-kpi-label">With a price</div>
          <div className="rpc-tr-kpi-value">{readFailed ? "—" : boardCountFloor(kpis.priced, kpis.truncated)}</div>
        </div>
        <div className="rpc-tr-kpi">
          <div className="rpc-tr-kpi-label">Top value</div>
          <div className="rpc-tr-kpi-value">{readFailed ? "—" : fmtUsd(kpis.topFmv)}</div>
        </div>
      </section>

      {/* ── Hero strip: top priced trophies ───────────────────────────── */}
      {heroRows.length > 0 ? (
        <section className="rpc-tr-hero-strip" aria-label="Featured trophies">
          <div className="rpc-tr-section-label">Featured · highest value</div>
          <div className="rpc-tr-hero-grid">
            {heroRows.map((r) => (
              <TrophyTile key={r.edition_id} r={r} hero />
            ))}
          </div>
        </section>
      ) : null}

      {/* ── Filter row ────────────────────────────────────────────────── */}
      <section className="rpc-tr-controls" aria-label="Filters">
        <div className="rpc-tr-pill-group" role="tablist" onKeyDown={onTablistKeyDown} tabIndex={-1} aria-label="Collection">
          <span className="rpc-tr-pill-label">COLLECTION</span>
          {COLLECTIONS.map((c) => (
            <button
              key={c.val}
              role="tab"
              aria-selected={collection === c.val}
              className={`rpc-tr-pill ${collection === c.val ? "rpc-tr-pill-active" : ""}`}
              onClick={() => setCollection(c.val)}
            >
              {c.label}
            </button>
          ))}
        </div>

        {leagueOptions.length >= 2 ? (
          <div className="rpc-tr-pill-group" role="group" aria-label="League or brand" data-testid="trophies-league-pills">
            <span className="rpc-tr-pill-label">LEAGUE</span>
            <button type="button" aria-pressed={league === ""} className={`rpc-tr-pill ${league === "" ? "rpc-tr-pill-active" : ""}`} onClick={() => setLeaguePick(null)}>
              All
            </button>
            {leagueOptions.map((o) => (
              <button
                key={o.slug}
                type="button"
                aria-pressed={league === o.slug}
                className={`rpc-tr-pill ${league === o.slug ? "rpc-tr-pill-active" : ""}`}
                onClick={() => setLeaguePick({ collection, slug: o.slug })}
              >
                {o.name}
              </button>
            ))}
          </div>
        ) : null}

        <div className="rpc-tr-pill-group" role="tablist" onKeyDown={onTablistKeyDown} tabIndex={-1} aria-label="Trophy class">
          <span className="rpc-tr-pill-label">CLASS</span>
          {TYPES.map((t) => (
            <button
              key={t.val}
              role="tab"
              aria-selected={type === t.val}
              className={`rpc-tr-pill ${type === t.val ? "rpc-tr-pill-active" : ""}`}
              onClick={() => setType(t.val)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <label className="rpc-tr-sort">
          <span className="rpc-tr-pill-label">SORT</span>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            className="rpc-tr-select"
          >
            <option value="fmv">Value (desc)</option>
            <option value="circulation">Circulation (asc)</option>
          </select>
        </label>
      </section>

      {/* ── Grid ──────────────────────────────────────────────────────── */}
      <section className="rpc-tr-grid-wrap" aria-label="Trophy Room">
        {error ? (
          <div className="rpc-tr-state">Failed to load: {error}</div>
        ) : loading ? (
          <div className="rpc-tr-state">Loading…</div>
        ) : rows.length === 0 ? (
          <div className="rpc-tr-state">No trophies match those filters.</div>
        ) : (
          <ShowMoreItems className="rpc-tr-grid" initial={20} mobileOnly noun="trophies">
            {rows.map((r) => (
              <TrophyTile key={r.edition_id} r={r} />
            ))}
          </ShowMoreItems>
        )}
      </section>

      {/* ── Footer ────────────────────────────────────────────────────── */}
      <section className="rpc-tr-footer">
        <div className="rpc-tr-method">
          <h3 className="rpc-tr-h3">What counts as a trophy</h3>
          <p>
            Every <strong>1-of-1</strong> edition (circulation of one) and every{" "}
            <strong>top-tier</strong> edition in every collection we track: its
            Ultimate tier, or Legendary where a collection has no Ultimate
            (LaLiga Golazos, Candy MLB), and Disney Pinnacle&apos;s Legendary and
            Genesis editions and one-of-one Sapphire Flares. UFC Strike&apos;s Flow market has closed, so its
            values are the last ones seen before it closed.
          </p>
          <p>
            Most trophies have <em>never traded</em>, so the value shown is
            often a standing ask or a last-known sale rather than a live quote.
            An unpriced trophy isn&apos;t worthless; it&apos;s a grail nobody has
            put a number on yet. FMV from the RPC model. &ldquo;Last sold&rdquo; is
            the latest sale we have on file for a 1-of-1&apos;s only copy.
            &ldquo;Not pulled yet&rdquo; is a Disney Pinnacle 1-of-1 no
            collector has revealed, by Disney Pinnacle&apos;s own supply count.
          </p>
        </div>

        <div className="rpc-tr-share">
          <a href={tweetIntent} target="_blank" rel="noopener noreferrer" className="rpc-tr-share-btn">
            Share on Twitter
          </a>
          <Link href="/insights" className="rpc-tr-back">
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
.rpc-tr-hero-head {
  max-width: 1180px;
  margin: 0 auto 24px;
  padding-bottom: 22px;
  border-bottom: 1px solid var(--rpc-border-subtle);
}
.rpc-tr-eyebrow {
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 4px;
  text-transform: uppercase;
  color: var(--rpc-red-text);
  margin-bottom: 12px;
}
.rpc-tr-h1 {
  font-family: var(--font-display);
  font-weight: 800;
  font-size: clamp(38px, 6vw, 64px);
  letter-spacing: 0.5px;
  line-height: 1.02;
  margin: 0 0 14px;
  text-transform: uppercase;
}
.rpc-tr-lede {
  font-family: var(--font-body);
  font-size: 18px;
  line-height: 1.55;
  color: var(--rpc-text-secondary);
  max-width: 780px;
  margin: 0 0 16px;
}
.rpc-tr-lede strong { color: var(--rpc-text-primary); }
.rpc-tr-meta-row {
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 2px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
}
.rpc-tr-meta-sep { margin: 0 8px; color: var(--rpc-text-muted); }

.rpc-tr-kpi-row {
  max-width: 1180px;
  margin: 0 auto 26px;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}
.rpc-tr-kpi {
  border: 1px solid var(--rpc-border-subtle);
  background: var(--rpc-surface-raised);
  padding: 14px 16px;
  border-radius: 2px;
}
.rpc-tr-kpi-label {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 2.5px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
  margin-bottom: 6px;
}
.rpc-tr-kpi-value {
  font-family: var(--font-display);
  font-weight: 800;
  font-size: 30px;
  color: var(--rpc-red-text);
  letter-spacing: 0.5px;
}

.rpc-tr-section-label {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 2.5px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
  margin-bottom: 12px;
}
.rpc-tr-hero-strip { max-width: 1180px; margin: 0 auto 30px; }
.rpc-tr-hero-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}

.rpc-tr-controls {
  max-width: 1180px;
  margin: 0 auto 20px;
  display: flex;
  flex-wrap: wrap;
  gap: 16px 24px;
  align-items: center;
}
.rpc-tr-pill-group { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.rpc-tr-pill-label {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 2px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
  margin-right: 4px;
}
.rpc-tr-pill {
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
.rpc-tr-pill:hover { border-color: var(--rpc-border-hover); color: var(--rpc-text-primary); }
.rpc-tr-pill-active {
  background: var(--rpc-red-bg);
  border-color: var(--rpc-red);
  color: var(--rpc-red-text);
}
.rpc-tr-sort { display: inline-flex; align-items: center; gap: 8px; max-width: 100%; min-width: 0; }
/* A <select>'s intrinsic width is its LONGEST option and a flex item never shrinks
   below it, so a long sort label widened a phone's layout viewport past 320 px
   (allday-scarcity 347, pinnacle-scarcity 355 — measured 10-31). min-width: 0 lets it shrink. */
.rpc-tr-sort select { min-width: 0; max-width: 100%; flex: 1 1 auto; }
.rpc-tr-select {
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

.rpc-tr-grid-wrap { max-width: 1180px; margin: 0 auto; }
.rpc-tr-state {
  padding: 48px 32px;
  text-align: center;
  font-family: var(--font-mono);
  font-size: 13px;
  letter-spacing: 2px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
  border: 1px solid var(--rpc-border-subtle);
  background: var(--rpc-surface);
  border-radius: 2px;
}
.rpc-tr-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}

.rpc-tr-tile {
  display: flex;
  flex-direction: column;
  text-decoration: none;
  color: inherit;
  border: 1px solid var(--rpc-border-subtle);
  background: var(--rpc-surface);
  border-radius: 4px;
  overflow: hidden;
  transition: border-color 120ms, transform 120ms, background 120ms;
}
.rpc-tr-tile:hover {
  border-color: var(--rpc-red);
  background: var(--rpc-surface-hover);
  transform: translateY(-2px);
}
.rpc-tr-tile-hero { border-color: var(--rpc-red-border); }
.rpc-tr-art {
  position: relative;
  aspect-ratio: 1 / 1;
  background: var(--rpc-surface-raised);
}
.rpc-tr-img { width: 100%; height: 100%; object-fit: cover; display: block; }
.rpc-tr-img-fallback {
  width: 100%;
  height: 100%;
  background: linear-gradient(135deg, var(--rpc-surface-raised), var(--rpc-surface));
}
.rpc-tr-badge {
  position: absolute;
  top: 8px;
  left: 8px;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 1.5px;
  text-transform: uppercase;
  padding: 4px 8px;
  background: var(--rpc-black);
  border: 1px solid var(--rpc-border);
  border-radius: 2px;
}
.rpc-tr-body { padding: 12px 14px 14px; display: flex; flex-direction: column; gap: 4px; flex: 1; }
.rpc-tr-name {
  font-family: var(--font-body);
  font-weight: 700;
  font-size: 15px;
  line-height: 1.2;
  color: var(--rpc-text-primary);
}
.rpc-tr-set {
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.5px;
  color: var(--rpc-text-muted);
  line-height: 1.3;
}
.rpc-tr-stats {
  margin-top: auto;
  padding-top: 8px;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.rpc-tr-circ {
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 1px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
  white-space: nowrap;
}
.rpc-tr-sold {
  margin-top: 4px;
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.5px;
  color: var(--rpc-text-muted);
}
.rpc-tr-fmv-wrap { display: inline-flex; align-items: baseline; gap: 6px; }
.rpc-tr-fmv {
  font-family: var(--font-display);
  font-weight: 800;
  font-size: 18px;
  color: var(--rpc-red-text);
}
.rpc-tr-conf {
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 1.5px;
  text-transform: uppercase;
}
.rpc-tr-fmv-closed { color: var(--rpc-text-muted); }
.rpc-tr-nocomp {
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.5px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
  font-style: italic;
}

.rpc-tr-footer {
  max-width: 1180px;
  margin: 40px auto 0;
  padding-top: 24px;
  border-top: 1px solid var(--rpc-border-subtle);
  display: grid;
  grid-template-columns: 2fr 1fr;
  gap: 32px;
}
.rpc-tr-method h3 {
  font-family: var(--font-display);
  font-weight: 800;
  font-size: 22px;
  letter-spacing: 1px;
  text-transform: uppercase;
  margin: 0 0 10px;
}
.rpc-tr-method p {
  font-size: 14px;
  line-height: 1.65;
  color: var(--rpc-text-secondary);
  margin: 0 0 12px;
}
.rpc-tr-method strong { color: var(--rpc-text-primary); }
.rpc-tr-method em { color: var(--rpc-text-primary); font-style: italic; }
.rpc-tr-share { display: flex; flex-direction: column; gap: 12px; align-items: stretch; }
.rpc-tr-share-btn {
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
.rpc-tr-share-btn:hover { background: var(--rpc-red-fill-hover); }
.rpc-tr-back {
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 2px;
  text-transform: uppercase;
  color: var(--rpc-text-secondary);
  text-decoration: none;
  padding: 10px;
  text-align: center;
}
.rpc-tr-back:hover { color: var(--rpc-red-text); }

@media (max-width: 1100px) {
  .rpc-tr-hero-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rpc-tr-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 760px) {
  .rpc-tr-kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rpc-tr-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rpc-tr-footer { grid-template-columns: 1fr; }
}
`
