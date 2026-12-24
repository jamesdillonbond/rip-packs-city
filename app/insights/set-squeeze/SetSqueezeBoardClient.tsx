"use client"

// app/insights/set-squeeze/SetSqueezeBoardClient.tsx
//
// Client interactivity layer for the public Set Squeeze Leaderboard. The
// server component (page.tsx) fetches the default-view rows (avg_squeeze desc)
// from topshot_set_squeeze_board server-side and passes them in as
// `initialRows`, so the ranked table + per-row /nba-top-shot/set/<slug>
// drill-down links render in the raw server HTML (crawlable) instead of only
// after JS. This component layers on series/tier/sort filters as progressive
// enhancement and only refetches when those change.
//
// 2026-10-27 (All Day ↔ Top Shot parity pass 7): a collection toggle
// (`?collection=nfl-all-day`) reads allday_set_squeeze_board through the same
// route. The server seed is Top Shot's, so the rows and stamp on screen are
// gated on the collection they were READ for — never Top Shot's under All Day.

import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { useEffect, useMemo, useRef, useState } from "react"
import { seriesDisplay, CURRENT_TOP_SHOT_SERIES } from "@/lib/series-label"
import Link from "next/link"
import { FreshnessStamp } from "@/components/insights/FreshnessStamp"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import type { DegradedSummary } from "@/lib/insights/board-status"
import { sectionEmptyCopy } from "@/lib/entity/section-empty-copy"
import { slugifyName } from "@/lib/entity-labels"
import { accentText } from "@/lib/accent-text"
import { SQUEEZE_COLLECTIONS, SQUEEZE_LABEL, SQUEEZE_TIERS, isSqueezeCollection, type SqueezeCollection, setSqueezeBoardPath, squeezeBoardPath } from "@/lib/insights/squeeze-collections"
import { onTablistKeyDown } from "@/lib/a11y/tablist-keys"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

export type Row = {
  set_id: string
  set_name: string | null
  series: number | null
  set_tier: string | null
  editions_covered: number | null
  avg_squeeze_pct: number | null
  median_squeeze_pct: number | null
  max_squeeze_pct: number | null
  min_squeeze_pct: number | null
  total_circ: number | null
  total_locked: number | null
  total_burned: number | null
  total_buyable: number | null
  avg_fmv_usd: number | null
  fmv_covered_editions: number | null
}

type ApiResponse = {
  meta: { fetched_at: string; total_rows: number }
  rows: Row[]
}

type SortKey = "squeeze" | "buyable"
type SeriesFilter = string
// Per-collection vocabularies: SQUEEZE_TIERS (All Day has UNCOMMON, no FANDOM).
type TierFilter = string
/** Series pills per collection, newest first (All Day: the 2025 and 2024 seasons' series).
 *  Top Shot's run from the current season (the series map's highest entry) down to Series 4, so the
 *  next season gets a pill when it is mapped (10-29: the list stopped at 2025-26 while 2026-27 sets
 *  were on the board). */
const SERIES_PILLS: Record<SqueezeCollection, readonly string[]> = {
  "nba-top-shot": Array.from({ length: CURRENT_TOP_SHOT_SERIES - 4 }, (_, i) => String(CURRENT_TOP_SHOT_SERIES - i)),
  "nfl-all-day": ["10", "9", "8", "7"],
}

function fmtInt(n: number | null | undefined): string {
  if (n == null) return "—"
  return Number(n).toLocaleString("en-US")
}
function fmtPct(n: number | null | undefined): string {
  if (n == null) return "—"
  return `${Number(n).toFixed(1)}%`
}
function tierColor(tier: string | null): string {
  switch (tier) {
    case "LEGENDARY":
      return "var(--tier-legendary)"
    case "ULTIMATE":
      return "var(--tier-ultimate)"
    case "RARE":
      return "var(--tier-rare)"
    case "UNCOMMON":
      return "var(--tier-uncommon)"
    case "FANDOM":
      return "var(--tier-fandom)"
    case "COMMON":
      return "var(--tier-common)"
    default:
      return "var(--rpc-text-muted)"
  }
}
// 2026-09-25: the pills and the row sub-labels read "S8 / S7 / S6 / S5" — the
// raw on-chain number every other page has stopped showing. Labels come from
// the site-wide Top Shot map (lib/series-label.ts), never a local copy.

type Props = {
  initialRows: Row[]
  initialFetchedAt: string | null
  /**
   * The collection `initialRows` were read for, on a page that IS one collection's board
   * (/insights/allday-set-squeeze, 2026-10-27). Set: `?collection=` is ignored and the toggle
   * navigates to the other board's own page. Unset (/insights/set-squeeze): the seed is Top
   * Shot's and the toggle switches in place, as before.
   */
  initialCollection?: SqueezeCollection
  /** Non-null only when the server-side default fetch FAILED (not when it was empty). */
  initialDegraded?: DegradedSummary | null
}

export default function SetSqueezeBoardClient({
  initialRows,
  initialFetchedAt,
  initialDegraded = null,
  initialCollection,
}: Props) {
  const seedCollection: SqueezeCollection = initialCollection ?? "nba-top-shot"
  const [rows, setRows] = useState<Row[]>(initialRows)
  // Which collection `rows` were read for (the server seed's).
  const [rowsCollection, setRowsCollection] = useState<SqueezeCollection>(seedCollection)
  const [collection, setCollection] = useState<SqueezeCollection>(seedCollection)
  const isTopShot = collection === "nba-top-shot"
  const label = SQUEEZE_LABEL[collection]
  const seriesLabel = (n: number | string): string => seriesDisplay(Number(n), isTopShot ? "nba_top_shot" : "nfl_all_day")
  const pending = rowsCollection !== collection
  const shownRows = pending ? [] : rows
  // Held in state, not read straight from the prop, so a successful filter/sort
  // refetch CLEARS it — the rows on screen are then complete.
  const [degraded, setDegraded] = useState<DegradedSummary | null>(initialDegraded)
  // Server already gave us the default view — not "loading" on first paint.
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fetchedAt, setFetchedAt] = useState<string | null>(initialFetchedAt)

  const [sort, setSort] = useState<SortKey>("squeeze")
  const [series, setSeries] = useState<SeriesFilter>("ALL")
  const [tier, setTier] = useState<TierFilter>("ALL")

  useEffect(() => {
    if (typeof window === "undefined") return
    // A dedicated board page is its collection; only /insights/set-squeeze reads the param.
    if (initialCollection) return
    const c = new URL(window.location.href).searchParams.get("collection")
    if (isSqueezeCollection(c)) setCollection(c)
  }, [initialCollection])

  function pickCollection(c: SqueezeCollection) {
    // From a dedicated page, the other collection's board is its own page.
    if (initialCollection && c !== initialCollection) {
      if (typeof window !== "undefined") window.location.assign(setSqueezeBoardPath(c))
      return
    }
    setCollection(c)
    setSeries("ALL")
    setTier("ALL")
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href)
      if (c === "nba-top-shot") url.searchParams.delete("collection")
      else url.searchParams.set("collection", c)
      window.history.replaceState({}, "", url.toString())
    }
  }

  // Skip the very first fetch when params match the server-fetched default.
  // #33 (2026-11-02): ISR can serve a cached FAILED regeneration for the whole revalidate window. A board
  // whose server seed failed must refetch on mount instead of trusting it as the default view.
  const seedFailedOnArrival = useRef((initialDegraded?.failed?.length ?? 0) > 0)
  const isFirstRun = useRef(true)

  useEffect(() => {
    if (isFirstRun.current) {
      isFirstRun.current = false
      if (seedFailedOnArrival.current) { /* refetch: the seed failed */ } else if (collection === seedCollection && sort === "squeeze" && series === "ALL" && tier === "ALL") return
    }
    const ctrl = new AbortController()
    async function run() {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams({ sort, limit: "100" })
        if (collection !== "nba-top-shot") params.set("collection", collection)
        if (series !== "ALL") params.set("series", series)
        if (tier !== "ALL") params.set("set_tier", tier)
        const r = await fetch(`/api/public/insights/set-squeeze?${params.toString()}`, {
          signal: ctrl.signal,
          cache: "no-store",
        })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        const j = (await r.json()) as ApiResponse
        setRows(j.rows ?? [])
        setRowsCollection(collection)
        setFetchedAt(j.meta?.fetched_at ?? null)
        setDegraded(null)
      } catch (e: unknown) {
        if ((e as { name?: string })?.name === "AbortError") return
        setError(e instanceof Error ? e.message : "Failed to load")
      } finally {
        setLoading(false)
      }
    }
    run()
    return () => ctrl.abort()
  }, [collection, seedCollection, sort, series, tier])

  // The squeeze / first-mint boards' collection param for this board's collection ("" = Top Shot).
  const legQs = isTopShot ? "" : `collection=${collection}&`

  const tweetIntent = useMemo(() => {
    const text = `${label} sets ranked by lock + burn across editions. If you're completing this set, how scarce will it actually be?`
    // Each collection's own page: its metadata and OG card are that collection's (10-27 review).
    const url = `${SITE_URL}${setSqueezeBoardPath(collection)}`
    return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`
  }, [label, collection])

  return (
    <main style={styles.page}>
      <style>{CSS}</style>

      <section className="rpc-ss-hero">
        <div className="rpc-ss-eyebrow">RPC Insights · Public · Drill-down</div>
        <h1 className="rpc-ss-h1">Set Squeeze Leaderboard</h1>
        <p className="rpc-ss-lede">
          Companion to the <Link href={`/insights/squeeze${isTopShot ? "" : `?collection=${collection}`}`} className="rpc-ss-inline-link">squeeze board</Link>.
          Per-edition squeeze tells you which moments are tight. This view
          rolls up to whole sets — if you&apos;re completing a set, how
          scarce is the whole journey going to be?
        </p>
        <div className="rpc-ss-meta-row">
          <span className="rpc-ss-meta">
            Updated <FreshnessStamp iso={pending ? null : fetchedAt} />
          </span>
          <span className="rpc-ss-meta-sep">·</span>
          <span className="rpc-ss-meta">Sets with ≥5 covered editions</span>
        </div>
      </section>

      <DegradedDataNotice summary={degraded} />

      <section className="rpc-ss-controls">
        <div className="rpc-ss-pill-group" role="tablist" onKeyDown={onTablistKeyDown} tabIndex={-1} aria-label="Collection">
          {SQUEEZE_COLLECTIONS.map((c) => (
            <button
              key={c}
              role="tab"
              aria-selected={collection === c}
              data-testid={`ss-collection-${c}`}
              className={`rpc-ss-pill ${collection === c ? "rpc-ss-pill-active" : ""}`}
              onClick={() => pickCollection(c)}
            >
              {SQUEEZE_LABEL[c]}
            </button>
          ))}
        </div>

        <div className="rpc-ss-pill-group">
          <span className="rpc-ss-pill-label">SERIES</span>
          {["ALL", ...SERIES_PILLS[collection]].map((s) => (
            <button
              aria-pressed={series === s}
              key={s}
              className={`rpc-ss-pill ${series === s ? "rpc-ss-pill-active" : ""}`}
              onClick={() => setSeries(s)}
              title={s !== "ALL" ? seriesLabel(s) : "Any series"}
            >
              {s === "ALL" ? "Any" : seriesLabel(s)}
            </button>
          ))}
        </div>

        <div className="rpc-ss-pill-group">
          <span className="rpc-ss-pill-label">TIER</span>
          {["ALL", ...SQUEEZE_TIERS[collection]].map((t) => (
            <button
              aria-pressed={tier === t}
              key={t}
              className={`rpc-ss-pill ${tier === t ? "rpc-ss-pill-active" : ""}`}
              onClick={() => setTier(t)}
            >
              {t}
            </button>
          ))}
        </div>

        <label className="rpc-ss-sort">
          <span className="rpc-ss-pill-label">SORT</span>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            className="rpc-ss-select"
          >
            <option value="squeeze">Avg squeeze (desc)</option>
            <option value="buyable">Total buyable (asc)</option>
          </select>
        </label>
      </section>

      <section className="rpc-ss-table-wrap">
        {error ? (
          <div className="rpc-ss-state">Failed to load: {error}</div>
        ) : loading || pending ? (
          <div className="rpc-ss-state">Loading…</div>
        ) : shownRows.length === 0 ? (
          <div className="rpc-ss-state">{sectionEmptyCopy(!(degraded?.failed?.length), "Set squeeze", "No sets match those filters.")}</div>
        ) : (
          <table className="rpc-ss-table">
            <thead>
              <tr>
                <th scope="col">Set</th>
                <th scope="col" className="rpc-ss-th-num">Tier</th>
                <th scope="col" className="rpc-ss-th-num">Eds</th>
                <th scope="col" className="rpc-ss-th-num">Circ</th>
                <th scope="col" className="rpc-ss-th-num">Locked</th>
                <th scope="col" className="rpc-ss-th-num">Burned</th>
                <th scope="col" className="rpc-ss-th-num">Buyable</th>
                <th scope="col" className="rpc-ss-th-num rpc-ss-th-emph">Avg squeeze</th>
                <th scope="col" className="rpc-ss-th-num">Max</th>
              </tr>
            </thead>
            <ShowMoreRows initial={25} mobileOnly>
              {shownRows.map((r) => (
                <tr key={r.set_id}>
                  <td className="rpc-ss-td-set">
                    {r.set_name ? (
                      <div className="rpc-ss-set-cell">
                        <Link
                          href={`/${collection}/set/${encodeURIComponent(slugifyName(r.set_name))}`}
                          className="rpc-ss-set-link"
                          title={`${r.set_name} on ${isTopShot ? "NBA Top Shot" : "NFL All Day"}`}
                        >
                          <div className="rpc-ss-set-name">{r.set_name}</div>
                          <div className="rpc-ss-set-sub">{r.series != null ? seriesLabel(r.series) : "—"}</div>
                        </Link>
                        <Link
                          href={`${squeezeBoardPath(collection)}?set=${encodeURIComponent(r.set_name)}`}
                          className="rpc-ss-trophy-link"
                          title={`Drill into ${r.set_name} on the squeeze board`}
                        >
                          squeeze →
                        </Link>
                        <Link
                          href={`/insights/first-mint?${legQs}set=${encodeURIComponent(r.set_name)}`}
                          className="rpc-ss-trophy-link"
                          title={`See first-mint trophies from ${r.set_name}`}
                        >
                          trophies →
                        </Link>
                      </div>
                    ) : (
                      <>
                        <div className="rpc-ss-set-name">—</div>
                        <div className="rpc-ss-set-sub">{r.series != null ? seriesLabel(r.series) : "—"}</div>
                      </>
                    )}
                  </td>
                  <td className="rpc-ss-td-num">
                    <span className="rpc-ss-tier" style={{ color: accentText(tierColor(r.set_tier)) }}>
                      {r.set_tier ?? "—"}
                    </span>
                  </td>
                  <td className="rpc-ss-td-num">{fmtInt(r.editions_covered)}</td>
                  <td className="rpc-ss-td-num">{fmtInt(r.total_circ)}</td>
                  <td className="rpc-ss-td-num">{fmtInt(r.total_locked)}</td>
                  <td className="rpc-ss-td-num">{fmtInt(r.total_burned)}</td>
                  <td className="rpc-ss-td-num">{fmtInt(r.total_buyable)}</td>
                  <td className="rpc-ss-td-num rpc-ss-td-emph">{fmtPct(r.avg_squeeze_pct)}</td>
                  <td className="rpc-ss-td-num">{fmtPct(r.max_squeeze_pct)}</td>
                </tr>
              ))}
            </ShowMoreRows>
          </table>
        )}
      </section>

      <section className="rpc-ss-footer">
        <div className="rpc-ss-method">
          <h3 className="rpc-ss-h3">Methodology</h3>
          <p>
            <strong>Avg squeeze</strong> = average of <code>(locked + burned)
            / circulation</code> across every covered edition in the set —
            including editions below 50% squeeze. This means a set with a
            few very-squeezed editions and many low-squeezed editions reads
            honestly as a moderately-squeezed set, not a hot one. Sets with
            fewer than 5 covered editions are excluded so single-edition
            outliers don&apos;t dominate. {isTopShot
              ? "Numbers refresh hourly from on-chain badge ingestion."
              : "All Day's lock + burn counts refresh daily from its marketplace's edition data."}
          </p>
          <p>
            <strong>Why &quot;covered editions&quot; might be less than the set&apos;s
            real edition count:</strong> some legacy {label} sets aren&apos;t in
            our badge data yet. The Avg figure is over the covered subset;
            Total Circ / Locked / Burned / Buyable are also subset sums. The
            ranking is honest within the subset.
          </p>
          {fetchedAt ? <div className="rpc-ss-fav">Tip: pair with{" "}
            <Link href={`/insights/squeeze${isTopShot ? "" : `?collection=${collection}`}`} className="rpc-ss-inline-link">/insights/squeeze</Link>
            {" "}to drill into the highest-squeeze editions inside a set you found here.
          </div> : null}
        </div>
        <div className="rpc-ss-share">
          <a href={tweetIntent} target="_blank" rel="noopener noreferrer" className="rpc-ss-share-btn">
            Share on Twitter
          </a>
          <Link href="/insights" className="rpc-ss-back">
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
.rpc-ss-hero { max-width: 1180px; margin: 0 auto 28px; padding-bottom: 24px; border-bottom: 1px solid var(--rpc-border-subtle); }
.rpc-ss-eyebrow { font-family: var(--font-mono); font-size: 12px; letter-spacing: 4px; text-transform: uppercase; color: var(--rpc-red-text); margin-bottom: 12px; }
.rpc-ss-h1 { font-family: var(--font-display); font-weight: 800; font-size: clamp(38px, 6vw, 64px); letter-spacing: 0.5px; line-height: 1.02; margin: 0 0 14px; text-transform: uppercase; }
.rpc-ss-h3 { font-family: var(--font-display); font-weight: 800; font-size: 22px; letter-spacing: 1px; text-transform: uppercase; margin: 0 0 10px; }
.rpc-ss-lede { font-size: 18px; line-height: 1.55; color: var(--rpc-text-secondary); max-width: 820px; margin: 0 0 16px; }
.rpc-ss-inline-link { color: var(--rpc-red-text); text-decoration: none; }
.rpc-ss-inline-link:hover { color: var(--rpc-red-hover); }
.rpc-ss-meta-row { font-family: var(--font-mono); font-size: 11px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-muted); }
.rpc-ss-meta-sep { margin: 0 8px; color: var(--rpc-text-muted); }

.rpc-ss-controls { max-width: 1180px; margin: 0 auto 18px; display: flex; flex-wrap: wrap; gap: 16px 24px; align-items: center; }
.rpc-ss-pill-group { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.rpc-ss-pill-label { font-family: var(--font-mono); font-size: 10px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-muted); margin-right: 4px; }
.rpc-ss-pill { font-family: var(--font-mono); font-size: 12px; letter-spacing: 1.5px; text-transform: uppercase; padding: 7px 14px; border: 1px solid var(--rpc-border); background: transparent; color: var(--rpc-text-secondary); cursor: pointer; border-radius: 2px; }
.rpc-ss-pill:hover { border-color: var(--rpc-border-hover); color: var(--rpc-text-primary); }
.rpc-ss-pill-active { background: var(--rpc-red-bg); border-color: var(--rpc-red); color: var(--rpc-red-text); }
.rpc-ss-sort { display: inline-flex; align-items: center; gap: 8px; max-width: 100%; min-width: 0; }
/* A <select>'s intrinsic width is its LONGEST option and a flex item never shrinks
   below it, so a long sort label widened a phone's layout viewport past 320 px
   (allday-scarcity 347, pinnacle-scarcity 355 — measured 10-31). min-width: 0 lets it shrink. */
.rpc-ss-sort select { min-width: 0; max-width: 100%; flex: 1 1 auto; }
.rpc-ss-select { font-family: var(--font-mono); font-size: 12px; letter-spacing: 1px; background: transparent; border: 1px solid var(--rpc-border); color: var(--rpc-text-primary); padding: 7px 10px; border-radius: 2px; cursor: pointer; }

.rpc-ss-table-wrap { max-width: 1180px; margin: 0 auto; border: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface); overflow-x: auto; border-radius: 2px; }
.rpc-ss-state { padding: 32px; text-align: center; font-family: var(--font-mono); font-size: 13px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-muted); }
.rpc-ss-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.rpc-ss-table th { font-family: var(--font-mono); font-size: 10px; letter-spacing: 2.5px; text-transform: uppercase; color: var(--rpc-text-muted); text-align: left; padding: 12px; border-bottom: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface-raised); white-space: nowrap; }
.rpc-ss-th-num { text-align: right; }
.rpc-ss-th-emph { color: var(--rpc-red-text); }
.rpc-ss-table td { padding: 12px; border-bottom: 1px solid var(--rpc-border-subtle); vertical-align: middle; }
.rpc-ss-td-set { min-width: 280px; }
.rpc-ss-set-cell { display: flex; align-items: center; gap: 12px; }
.rpc-ss-set-link { text-decoration: none; color: inherit; display: block; flex: 1; min-width: 0; }
.rpc-ss-set-link:hover .rpc-ss-set-name { color: var(--rpc-red-text); }
.rpc-ss-set-link:hover .rpc-ss-drill-hint { color: var(--rpc-red-text); opacity: 1; }
.rpc-ss-set-name { font-weight: 700; font-size: 15px; color: var(--rpc-text-primary); transition: color 100ms; }
.rpc-ss-drill-hint { margin-left: 10px; font-size: 10px; letter-spacing: 1.5px; color: var(--rpc-text-muted); opacity: 1; transition: color 100ms, opacity 100ms; }
.rpc-ss-trophy-link { font-family: var(--font-mono); font-size: 10px; letter-spacing: 1.5px; text-transform: uppercase; color: var(--rpc-text-muted); text-decoration: none; padding: 4px 8px; border: 1px solid var(--rpc-border); border-radius: 2px; white-space: nowrap; opacity: 1; transition: color 100ms, border-color 100ms, opacity 100ms; }
.rpc-ss-trophy-link:hover { color: var(--rpc-red-text); border-color: var(--rpc-red); opacity: 1; }
.rpc-ss-set-sub { font-family: var(--font-mono); font-size: 11px; color: var(--rpc-text-muted); letter-spacing: 1px; margin-top: 2px; }
.rpc-ss-td-num { text-align: right; font-family: var(--font-mono); color: var(--rpc-text-primary); white-space: nowrap; }
.rpc-ss-td-emph { color: var(--rpc-red-text); font-weight: 700; }
.rpc-ss-tier { font-family: var(--font-mono); font-size: 10px; letter-spacing: 2px; text-transform: uppercase; }

.rpc-ss-footer { max-width: 1180px; margin: 36px auto 0; display: grid; grid-template-columns: 2fr 1fr; gap: 32px; }
.rpc-ss-method p { font-size: 14px; line-height: 1.65; color: var(--rpc-text-secondary); margin: 0 0 12px; }
.rpc-ss-method strong { color: var(--rpc-text-primary); }
.rpc-ss-method code { font-family: var(--font-mono); font-size: 12px; color: var(--rpc-text-primary); }
.rpc-ss-fav { margin-top: 14px; padding: 10px 12px; background: var(--rpc-red-bg); border-left: 3px solid var(--rpc-red); font-size: 13px; color: var(--rpc-text-secondary); }
.rpc-ss-share { display: flex; flex-direction: column; gap: 12px; align-items: stretch; }
.rpc-ss-share-btn { display: inline-flex; align-items: center; justify-content: center; background: var(--rpc-red-fill); color: #fff; font-family: var(--font-mono); font-size: 12px; letter-spacing: 2.5px; text-transform: uppercase; padding: 13px 18px; border-radius: 2px; text-decoration: none; }
.rpc-ss-share-btn:hover { background: var(--rpc-red-fill-hover); }
.rpc-ss-back { font-family: var(--font-mono); font-size: 12px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-secondary); text-decoration: none; padding: 10px; text-align: center; }
.rpc-ss-back:hover { color: var(--rpc-red-text); }

@media (max-width: 760px) { .rpc-ss-footer { grid-template-columns: 1fr; } }
`
