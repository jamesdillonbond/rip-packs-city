"use client"

// app/insights/rookies/RookiesBoardClient.tsx
//
// Client interactivity layer for the public NBA Rookie Index (2025 and, since
// 2026-10-22, 2026 classes — a class tab; both seeded by the server). The server
// component (page.tsx) fetches the default-view cohort stats + ranked rows
// server-side and passes them in as `initial`, so the ranked table + the
// per-player entity drill-down links render in the raw server HTML (crawlable)
// instead of only after JS. Since 2026-10-26 a third class, `nfl-2025`, is the 2025
// NFL rookie class on NFL All Day (not seeded — read live; its rows never render
// under another class's tab while that read is in flight).
// This component layers on sort as progressive
// enhancement and only refetches when the user changes the sort — the default
// (GMV-desc) view never refetches on mount.

import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { FreshnessStamp } from "@/components/insights/FreshnessStamp"
import type { DegradedSummary } from "@/lib/insights/board-status"
import { sectionEmptyCopy } from "@/lib/entity/section-empty-copy"
import { slugifyPlayerName } from "@/lib/entity-labels"
import { usdSignFirst } from "@/lib/usd-format"
import { rookieBoardShareUrl } from "@/lib/rookie-class-link"
import { useRookieClassParam } from "@/lib/use-rookie-class-param"
import { squeezeBoardPath } from "@/lib/insights/squeeze-collections"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

type CohortStats = {
  rookie_count: number | null
  total_sales_30d: number | null
  total_gmv_30d: number | null
  avg_price_active: number | null
  rookies_with_activity_30d: number | null
  rookies_with_mint_one_sale: number | null
  top_mint_one_sale: number | null
} | null

export type Row = {
  player_name: string
  edition_count: number | null
  sales_30d: number | null
  gmv_30d: number | null
  avg_price_30d: number | null
  max_sale_30d: number | null
  total_locked: number | null
  total_burned: number | null
  total_circ: number | null
  cohort_squeeze_pct: number | null
  avg_lock_rate_pct: number | null
  mint_one_eds_with_history: number | null
  max_mint_one_sale_usd: number | null
}

export type ApiResponse = {
  meta: { fetched_at: string | null; filters?: { class?: string } }
  cohort_stats: CohortStats
  rows: Row[]
  /** 2026 class from the server seed; null when that read failed, absent on an API refetch. */
  class_2026?: { cohort_stats: CohortStats; rows: Row[] } | null
}

type SortKey = "gmv" | "lock" | "avg_price" | "sales" | "mint_one"
type CohortClass = "2025" | "2026" | "nfl-2025"
const CLASSES: readonly CohortClass[] = ["2025", "2026", "nfl-2025"]

/** Where a class's players live: the collection slug for player links, its league and its tab label. */
const CLASS_HOME: Record<CohortClass, { collection: string; league: string; tab: string; year: string; topShot: boolean }> = {
  "2025": { collection: "nba-top-shot", league: "NBA", tab: "2025 class", year: "2025", topShot: true },
  "2026": { collection: "nba-top-shot", league: "NBA", tab: "2026 class", year: "2026", topShot: true },
  "nfl-2025": { collection: "nfl-all-day", league: "NFL", tab: "NFL 2025 class", year: "2025", topShot: false },
}

const CLASS_COPY: Record<CohortClass, { lede: string; tweet: string; cohort: string }> = {
  "2025": {
    lede: "The 2025 NBA rookie class on Top Shot as a cohort. 30-day GMV, lock-rate, average serial price, mint-#1 trophy presence. Refreshes daily.",
    tweet: "The 2025 NBA rookie class on Top Shot, ranked by 30d GMV + lock-rate.",
    cohort:
      "any player with at least one Top Shot edition in a Series 2025-26 rookie-themed set (Rookie Debut COMMON, Origins RARE, Rookie Revelation LEGENDARY, 2025 Rookie Ultimates ULTIMATE).",
  },
  "2026": {
    lede: "The 2026 NBA rookie class on Top Shot, as it mints. 30-day GMV, lock-rate, average serial price, mint-#1 trophy presence. The class grows as each rookie's first Moment drops.",
    tweet: "The 2026 NBA rookie class on Top Shot, as it mints — ranked by 30d GMV + lock-rate.",
    cohort:
      "any player with an edition in the Series 2026-27 Rookie Debut set, the set every rookie's first Moment enters. It is built from minted Moments, never from the draft, so it fills as Rookie Debut drops.",
  },
  "nfl-2025": {
    lede: "The 2025 NFL rookie class on NFL All Day as a cohort. 30-day GMV, lock-rate, average serial price, mint-#1 trophy presence.",
    tweet: "The 2025 NFL rookie class on NFL All Day, ranked by 30d GMV + lock-rate.",
    cohort:
      "any player with a Rookie Mint edition in All Day's 2025 season series; each player's editions from that season on (an older namesake never joins). Sales exclude pack buybacks; lock and squeeze count only editions whose counts were read.",
  },
}

function seedFor(initial: ApiResponse, cls: CohortClass): ApiResponse | null {
  if (cls === "nfl-2025") return null
  if (cls === "2025") return initial
  if (!initial.class_2026) return null
  return { meta: initial.meta, cohort_stats: initial.class_2026.cohort_stats, rows: initial.class_2026.rows }
}

function fmtInt(n: number | null | undefined): string {
  if (n == null) return "—"
  return Number(n).toLocaleString("en-US")
}
function fmtUsd(n: number | null | undefined): string {
  const neg = usdSignFirst(n, fmtUsd); if (neg !== null) return neg
  if (n == null || Number(n) === 0) return "—"
  const v = Number(n)
  if (v >= 1000) return `$${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k`
  if (v >= 100) return `$${v.toFixed(0)}`
  return `$${v.toFixed(2)}`
}
function fmtPct(n: number | null | undefined): string {
  if (n == null) return "—"
  return `${Number(n).toFixed(1)}%`
}

type Props = {
  initial: ApiResponse
  /** Non-null only when the server-side read FAILED (not when it was empty). */
  initialDegraded?: DegradedSummary | null
}

export default function RookiesBoardClient({ initial, initialDegraded = null }: Props) {
  // `heldClass` = which class `data` holds (the server seed is the 2025 class). The rows on
  // screen must be the selected class's — never the previous tab's while a live read is in
  // flight or after it failed.
  const [data, setData] = useState<(ApiResponse & { heldClass?: CohortClass }) | null>(initial)
  // Seed provenance in STATE so a successful sort refetch clears it — otherwise
  // the empty state below keeps saying "couldn't be loaded" over a good read.
  const [degraded, setDegraded] = useState<DegradedSummary | null>(initialDegraded)
  // Server already gave us the default (GMV-desc) view — not "loading" on
  // first paint; loading only flips true on a sort refetch.
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sort, setSort] = useState<SortKey>("gmv")
  // 2026-10-23: `?class=2026` on the PAGE URL opens that tab. The URL is read as
  // an external store (null on the server and at hydration — the page is ISR, so
  // the server cannot read the query); a tab click overrides it. A URL class
  // reaches the fetch effect below as a class change, so its 2026 rows come from
  // the server seed like a clicked tab's.
  const urlClass = useRookieClassParam(CLASSES) as CohortClass | null
  const [pickedClass, setCls] = useState<CohortClass | null>(null)
  const cls: CohortClass = pickedClass ?? urlClass ?? "2025"

  // Skip the very first fetch when params match the server-fetched default
  // (sort=gmv) — the server already provided those rows.
  // #33 (2026-11-02): ISR can serve a cached FAILED regeneration for the whole revalidate window. A board
  // whose server seed failed must refetch on mount instead of trusting it as the default view.
  const seedFailedOnArrival = useRef((initialDegraded?.failed?.length ?? 0) > 0)
  const isFirstRun = useRef(true)

  useEffect(() => {
    if (isFirstRun.current) {
      isFirstRun.current = false
      if (seedFailedOnArrival.current) { /* refetch: the seed failed */ } else if (sort === "gmv" && cls === "2025") return
    }
    // The default sort of either class is in the server seed — no refetch. A class
    // whose seed read FAILED (class_2026 null) falls through to a live fetch.
    const seeded = sort === "gmv" ? seedFor(initial, cls) : null
    if (seeded) {
      setData({ ...seeded, heldClass: cls })
      setDegraded(initialDegraded)
      setError(null)
      setLoading(false)
      return
    }
    const ctrl = new AbortController()
    async function run() {
      setLoading(true)
      setError(null)
      try {
        const r = await fetch(`/api/public/insights/rookies?class=${cls}&sort=${sort}&limit=100`, {
          signal: ctrl.signal,
          cache: "no-store",
        })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        const j = (await r.json()) as ApiResponse
        setData({ ...j, heldClass: cls })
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
  }, [sort, cls, initial, initialDegraded])

  const copy = CLASS_COPY[cls]
  const tweetIntent = useMemo(() => {
    const text = `${CLASS_COPY[cls].tweet}\n\nTop mover, mint-#1 trophies, locked-and-pricey leader — all live:`
    const url = rookieBoardShareUrl(`${SITE_URL}/insights/rookies`, cls)
    return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`
  }, [cls])

  const home = CLASS_HOME[cls]
  const pending = (data?.heldClass ?? "2025") !== cls
  const rows = pending ? [] : data?.rows ?? []
  const cohort = pending ? null : data?.cohort_stats

  return (
    <main style={styles.page}>
      <style>{CSS}</style>

      <section className="rpc-rk-hero">
        <div className="rpc-rk-eyebrow">RPC Insights · Public</div>
        <h1 className="rpc-rk-h1">{home.year} {home.league} Rookie Index</h1>
        <p className="rpc-rk-lede">{copy.lede}</p>
        {/*
          FRESHNESS IS NOT OPTIONAL ON A SNAPSHOT-CACHED BOARD. This page is served
          through readBoardOrLive, whose stale-cache leg hands back the last-good
          snapshot AT ANY AGE — measured 2026-08-21 at up to 5.6h on this board and
          15.1h on /insights/deals. degradedFromSource deliberately does NOT flag
          stale-cache, and its stated reason is that "the clients already surface
          as an age" — which was false here: the payload has carried meta.fetched_at
          since the board shipped and nothing rendered it. No banner AND no stamp
          means a reader cannot tell hours-old data from live.

          iso is passed through UNCOALESCED on purpose. FreshnessStamp renders "—"
          for a missing timestamp, which means exactly "none was supplied";
          defaulting to Date.now() here would stamp RENDER time on a stale snapshot
          and turn a silent gap into a false claim.
        */}
        <div className="rpc-rk-meta-row">
          <span>
            Updated <FreshnessStamp iso={pending ? null : data?.meta?.fetched_at ?? null} />
          </span>
          <span className="rpc-rk-meta-sep">·</span>
          <span>No signup</span>
        </div>
      </section>

      <DegradedDataNotice summary={degraded} />

      <section className="rpc-rk-kpi-row" aria-label="Cohort summary">
        <div className="rpc-rk-kpi">
          <div className="rpc-rk-kpi-label">Rookies tracked</div>
          <div className="rpc-rk-kpi-value">{fmtInt(cohort?.rookie_count)}</div>
        </div>
        <div className="rpc-rk-kpi">
          <div className="rpc-rk-kpi-label">Total GMV 30d</div>
          <div className="rpc-rk-kpi-value">{fmtUsd(cohort?.total_gmv_30d)}</div>
        </div>
        <div className="rpc-rk-kpi">
          <div className="rpc-rk-kpi-label">Sales 30d</div>
          <div className="rpc-rk-kpi-value">{fmtInt(cohort?.total_sales_30d)}</div>
        </div>
        <div className="rpc-rk-kpi">
          <div className="rpc-rk-kpi-label">Avg active price</div>
          <div className="rpc-rk-kpi-value">{fmtUsd(cohort?.avg_price_active)}</div>
        </div>
        <div className="rpc-rk-kpi">
          <div className="rpc-rk-kpi-label">Mint #1 trophies</div>
          <div className="rpc-rk-kpi-value">{fmtInt(cohort?.rookies_with_mint_one_sale)}</div>
        </div>
        <div className="rpc-rk-kpi">
          <div className="rpc-rk-kpi-label">Top mint-1 sale</div>
          <div className="rpc-rk-kpi-value">{fmtUsd(cohort?.top_mint_one_sale)}</div>
        </div>
      </section>

      <section className="rpc-rk-controls" aria-label="Rookie class">
        <span className="rpc-rk-pill-label">CLASS</span>
        {CLASSES.map((c) => (
          <button
            key={c}
            className={`rpc-rk-pill ${cls === c ? "rpc-rk-pill-active" : ""}`}
            aria-pressed={cls === c}
            onClick={() => setCls(c)}
          >
            {CLASS_HOME[c].tab}
          </button>
        ))}
      </section>

      <section className="rpc-rk-controls" aria-label="Sort">
        <span className="rpc-rk-pill-label">SORT</span>
        {[
          { v: "gmv", l: "GMV 30d" },
          { v: "lock", l: "Lock rate" },
          { v: "avg_price", l: "Avg price" },
          { v: "sales", l: "Sales 30d" },
          { v: "mint_one", l: "Top mint-1" },
        ].map((opt) => (
          <button
            aria-pressed={sort === opt.v}
            key={opt.v}
            className={`rpc-rk-pill ${sort === opt.v ? "rpc-rk-pill-active" : ""}`}
            onClick={() => setSort(opt.v as SortKey)}
          >
            {opt.l}
          </button>
        ))}
      </section>

      <section className="rpc-rk-table-wrap" aria-label="Rookie index">
        {error ? (
          <div className="rpc-rk-state">Failed to load: {error}</div>
        ) : loading || pending ? (
          <div className="rpc-rk-state">Loading…</div>
        ) : rows.length === 0 ? (
          <div className="rpc-rk-state">{sectionEmptyCopy(!(degraded?.failed?.length), "Rookie index", "No rookies found.")}</div>
        ) : (
          <table className="rpc-rk-table">
            <thead>
              <tr>
                <th scope="col">Player</th>
                <th scope="col" className="rpc-rk-th-num">Eds</th>
                <th scope="col" className="rpc-rk-th-num">Sales 30d</th>
                <th scope="col" className="rpc-rk-th-num">GMV 30d</th>
                <th scope="col" className="rpc-rk-th-num">Avg price</th>
                <th scope="col" className="rpc-rk-th-num">Max sale 30d</th>
                <th scope="col" className="rpc-rk-th-num">Lock %</th>
                <th scope="col" className="rpc-rk-th-num">Squeeze %</th>
                <th scope="col" className="rpc-rk-th-num">Top mint-1</th>
              </tr>
            </thead>
            <ShowMoreRows initial={25} mobileOnly>
              {rows.map((r) => (
                <tr key={r.player_name}>
                  <td>
                    <div className="rpc-rk-player-cell">
                      <Link
                        href={`/${home.collection}/player/${encodeURIComponent(slugifyPlayerName(r.player_name))}`}
                        className="rpc-rk-player-link"
                        title={`${r.player_name} on ${home.topShot ? "NBA Top Shot" : "NFL All Day"}`}
                      >
                        <span className="rpc-rk-player">{r.player_name}</span>
                      </Link>
                      {/* The squeeze board has an All Day leg since 10-27 — link the class's own collection. */}
                      <Link
                        href={`${squeezeBoardPath(home.collection)}?player=${encodeURIComponent(r.player_name)}`}
                        className="rpc-rk-trophy-link"
                        title={`See ${r.player_name}'s editions on the squeeze board`}
                      >
                        squeeze →
                      </Link>
                      {Number(r.mint_one_eds_with_history ?? 0) > 0 ? (
                        <Link
                          href={`/insights/first-mint?${home.topShot ? "" : "collection=nfl-all-day&"}player=${encodeURIComponent(r.player_name)}`}
                          className="rpc-rk-trophy-link"
                          title={`See ${r.player_name}'s first-mint trophies`}
                        >
                          trophies →
                        </Link>
                      ) : null}
                    </div>
                  </td>
                  <td className="rpc-rk-td-num">{fmtInt(r.edition_count)}</td>
                  <td className="rpc-rk-td-num">{fmtInt(r.sales_30d)}</td>
                  <td className="rpc-rk-td-num rpc-rk-td-emph">{fmtUsd(r.gmv_30d)}</td>
                  <td className="rpc-rk-td-num">{fmtUsd(r.avg_price_30d)}</td>
                  <td className="rpc-rk-td-num">{fmtUsd(r.max_sale_30d)}</td>
                  <td className="rpc-rk-td-num">{fmtPct(r.avg_lock_rate_pct)}</td>
                  <td className="rpc-rk-td-num">{fmtPct(r.cohort_squeeze_pct)}</td>
                  <td className="rpc-rk-td-num">{fmtUsd(r.max_mint_one_sale_usd)}</td>
                </tr>
              ))}
            </ShowMoreRows>
          </table>
        )}
      </section>

      <section className="rpc-rk-footer">
        <div className="rpc-rk-method">
          <h3 className="rpc-rk-h3">Methodology</h3>
          <p>
            <strong>Cohort</strong> = {copy.cohort} Currently{" "}
            {fmtInt(cohort?.rookie_count)} players.
          </p>
          <p>
            <strong>GMV 30d</strong> sums every USD-priced sale of those
            editions in the last 30 days. <strong>Avg price</strong> averages
            those sale prices.
          </p>
          <p>
            <strong>Lock %</strong> averages each edition&apos;s lock rate
            (locked / circulation after burns), from {home.topShot ? "Top Shot" : "All Day"}&apos;s own edition counts.{" "}
            <strong>Squeeze %</strong> = (locked + burned) / circulation
            summed across the player&apos;s editions. <strong>Top mint-1</strong>{" "}
            = highest USD sale of a serial #1 across the player&apos;s editions.
          </p>
        </div>
        <div className="rpc-rk-share">
          <a href={tweetIntent} target="_blank" rel="noopener noreferrer" className="rpc-rk-share-btn">
            Share on Twitter
          </a>
          <Link href="/insights/rookie-board" className="rpc-rk-back">
            Rookie board — by parallel →
          </Link>
          <Link href="/insights" className="rpc-rk-back">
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
.rpc-rk-hero { max-width: 1180px; margin: 0 auto 28px; padding-bottom: 24px; border-bottom: 1px solid var(--rpc-border-subtle); }
.rpc-rk-eyebrow { font-family: var(--font-mono); font-size: 12px; letter-spacing: 4px; text-transform: uppercase; color: var(--rpc-red-text); margin-bottom: 12px; }
.rpc-rk-h1 { font-family: var(--font-display); font-weight: 800; font-size: clamp(38px, 6vw, 64px); letter-spacing: 0.5px; line-height: 1.02; margin: 0 0 14px; text-transform: uppercase; }
.rpc-rk-h3 { font-family: var(--font-display); font-weight: 800; font-size: 22px; letter-spacing: 1px; text-transform: uppercase; margin: 0 0 10px; }
.rpc-rk-lede { font-size: 18px; line-height: 1.55; color: var(--rpc-text-secondary); max-width: 820px; margin: 0; }
.rpc-rk-lede strong { color: var(--rpc-text-primary); }
.rpc-rk-meta-row { font-family: var(--font-mono); font-size: 11px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-muted); margin-top: 14px; }
.rpc-rk-meta-sep { margin: 0 8px; color: var(--rpc-text-muted); }

.rpc-rk-kpi-row { max-width: 1180px; margin: 0 auto 24px; display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 12px; }
.rpc-rk-kpi { border: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface-raised); padding: 14px 16px; border-radius: 2px; }
.rpc-rk-kpi-label { font-family: var(--font-mono); font-size: 10px; letter-spacing: 2.5px; text-transform: uppercase; color: var(--rpc-text-muted); margin-bottom: 6px; }
.rpc-rk-kpi-value { font-family: var(--font-display); font-weight: 800; font-size: 26px; color: var(--rpc-red-text); }

.rpc-rk-controls { max-width: 1180px; margin: 0 auto 18px; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.rpc-rk-pill-label { font-family: var(--font-mono); font-size: 10px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-muted); margin-right: 4px; }
.rpc-rk-pill { font-family: var(--font-mono); font-size: 12px; letter-spacing: 1.5px; text-transform: uppercase; padding: 7px 14px; border: 1px solid var(--rpc-border); background: transparent; color: var(--rpc-text-secondary); cursor: pointer; border-radius: 2px; }
.rpc-rk-pill:hover { border-color: var(--rpc-border-hover); color: var(--rpc-text-primary); }
.rpc-rk-pill-active { background: var(--rpc-red-bg); border-color: var(--rpc-red); color: var(--rpc-red-text); }

.rpc-rk-table-wrap { max-width: 1180px; margin: 0 auto; border: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface); overflow-x: auto; border-radius: 2px; }
.rpc-rk-state { padding: 32px; text-align: center; font-family: var(--font-mono); font-size: 13px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-muted); }
.rpc-rk-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.rpc-rk-table th { font-family: var(--font-mono); font-size: 10px; letter-spacing: 2.5px; text-transform: uppercase; color: var(--rpc-text-muted); text-align: left; padding: 12px; border-bottom: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface-raised); white-space: nowrap; }
.rpc-rk-th-num { text-align: right; }
.rpc-rk-table td { padding: 12px; border-bottom: 1px solid var(--rpc-border-subtle); vertical-align: middle; }
.rpc-rk-player { font-weight: 700; font-size: 15px; color: var(--rpc-text-primary); transition: color 100ms; }
.rpc-rk-player-cell { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.rpc-rk-player-link { color: inherit; text-decoration: none; display: inline-flex; align-items: center; gap: 10px; }
.rpc-rk-player-link:hover .rpc-rk-player { color: var(--rpc-red-text); }
.rpc-rk-player-link:hover .rpc-rk-drill-hint { color: var(--rpc-red-text); opacity: 1; }
.rpc-rk-drill-hint { font-family: var(--font-mono); font-size: 10px; letter-spacing: 1.5px; text-transform: uppercase; color: var(--rpc-text-muted); opacity: 1; transition: color 100ms, opacity 100ms; }
.rpc-rk-trophy-link { font-family: var(--font-mono); font-size: 10px; letter-spacing: 1.5px; text-transform: uppercase; color: var(--rpc-text-muted); text-decoration: none; padding: 4px 8px; border: 1px solid var(--rpc-border); border-radius: 2px; white-space: nowrap; opacity: 1; transition: color 100ms, border-color 100ms, opacity 100ms; }
.rpc-rk-trophy-link:hover { color: var(--rpc-red-text); border-color: var(--rpc-red); opacity: 1; }
.rpc-rk-td-num { text-align: right; font-family: var(--font-mono); color: var(--rpc-text-primary); white-space: nowrap; }
.rpc-rk-td-emph { color: var(--rpc-red-text); font-weight: 700; }

.rpc-rk-footer { max-width: 1180px; margin: 36px auto 0; display: grid; grid-template-columns: 2fr 1fr; gap: 32px; }
.rpc-rk-method p { font-size: 14px; line-height: 1.65; color: var(--rpc-text-secondary); margin: 0 0 12px; }
.rpc-rk-method strong { color: var(--rpc-text-primary); }
.rpc-rk-share { display: flex; flex-direction: column; gap: 12px; align-items: stretch; }
.rpc-rk-share-btn { display: inline-flex; align-items: center; justify-content: center; background: var(--rpc-red-fill); color: #fff; font-family: var(--font-mono); font-size: 12px; letter-spacing: 2.5px; text-transform: uppercase; padding: 13px 18px; border-radius: 2px; text-decoration: none; }
.rpc-rk-share-btn:hover { background: var(--rpc-red-fill-hover); }
.rpc-rk-back { font-family: var(--font-mono); font-size: 12px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-secondary); text-decoration: none; padding: 10px; text-align: center; }
.rpc-rk-back:hover { color: var(--rpc-red-text); }

@media (max-width: 880px) {
  .rpc-rk-kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rpc-rk-footer { grid-template-columns: 1fr; }
}
`
