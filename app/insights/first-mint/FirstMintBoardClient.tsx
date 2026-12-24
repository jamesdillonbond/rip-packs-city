"use client"

// app/insights/first-mint/FirstMintBoardClient.tsx
//
// Client interactivity layer for the public First-Mint Trophy Tracker. The
// server component (page.tsx) fetches the default-view cohort stats +
// multiplier-ranked trophies server-side and passes them in as `initial`, so
// the ranked table + per-row /nba-top-shot/edition/<id> drill-down links
// render in the raw server HTML (crawlable) instead of only after JS. This
// component layers on the multiplier / tier / drill-down filters as
// progressive enhancement and only refetches when those change.

import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { FreshnessStamp } from "@/components/insights/FreshnessStamp"
import type { DegradedSummary } from "@/lib/insights/board-status"
import { usdSignFirst } from "@/lib/usd-format"
import { accentText } from "@/lib/accent-text"
import PlayerResolvedNote from "@/components/filters/PlayerResolvedNote"
import { squeezeBoardPath } from "@/lib/insights/squeeze-collections"
import {
  FIRST_MINT_COLLECTIONS,
  FIRST_MINT_SOURCES,
  FIRST_MINT_TIERS,
  isFirstMintCollection,
  type FirstMintCollection,
} from "@/lib/insights/first-mint-collections"
import { onTablistKeyDown } from "@/lib/a11y/tablist-keys"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

type Stats = {
  trophies_90d: number | null
  mult_5x_plus: number | null
  mult_10x_plus: number | null
  mult_50x_plus: number | null
  mult_100x_plus: number | null
  avg_multiplier: number | null
  median_multiplier: number | null
  max_multiplier: number | null
  top_mint_one_price_usd: number | null
} | null

export type Trophy = {
  edition_id: string
  external_id: string | null
  player_name: string | null
  set_name: string | null
  tier: string | null
  circulation_count: number | null
  mint_one_sold_at: string | null
  mint_one_price_usd: number | null
  avg_other_serial_price_usd: number | null
  other_serial_sample_n: number | null
  multiplier: number | null
  /** A Top Shot parallel's name (e.g. "Rippled"); null for a standard print (2026-10-29). */
  subedition_name?: string | null
}

export type ApiResponse = {
  meta: { fetched_at: string; data_as_of?: string | null; collection?: string; player_resolved?: { from: string; to: string } }
  stats: Stats
  trophies: Trophy[]
}

type MultBucket = "ALL" | "5X" | "10X" | "50X" | "100X"
// Per-collection vocabularies live in FIRST_MINT_TIERS (All Day has UNCOMMON, no FANDOM).
type TierFilter = string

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
function fmtMult(n: number | null | undefined): string {
  if (n == null) return "—"
  return `${Number(n).toFixed(1)}×`
}
function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—"
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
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

type Props = {
  initial: ApiResponse
  /** Non-null only when the server-side read FAILED (not when it was empty). */
  initialDegraded?: DegradedSummary | null
}

export default function FirstMintBoardClient({ initial, initialDegraded = null }: Props) {
  const [data, setData] = useState<ApiResponse | null>(initial)
  // Server already gave us the default view — not "loading" on first paint;
  // loading only flips true on a filter refetch.
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [bucket, setBucket] = useState<MultBucket>("ALL")
  const [tier, setTier] = useState<TierFilter>("ALL")
  // Drill-down filters arriving via URL — typically from /insights/rookies
  // (player) or /insights/set-squeeze (set). One-shot read on mount.
  const [playerFilter, setPlayerFilter] = useState<string | null>(null)
  const [playerResolved, setPlayerResolved] = useState<{ from: string; to: string } | null>(null)
  const [setFilter, setSetFilter] = useState<string | null>(null)
  // NFL All Day joined 2026-10-26 (Top Shot parity pass 4); the server seed is always Top Shot's default view.
  const [collection, setCollection] = useState<FirstMintCollection>("nba-top-shot")
  const label = FIRST_MINT_SOURCES[collection].label
  const isTopShot = collection === "nba-top-shot"

  useEffect(() => {
    if (typeof window === "undefined") return
    const url = new URL(window.location.href)
    const p = url.searchParams.get("player")
    const s = url.searchParams.get("set")
    const c = url.searchParams.get("collection")
    if (isFirstMintCollection(c)) setCollection(c)
    if (p) setPlayerFilter(p)
    if (s) setSetFilter(s)
  }, [])

  // Skip the very first fetch when params match the server-fetched default
  // (no multiplier floor, all tiers, no drill-down).
  // #33 (2026-11-02): ISR can serve a cached FAILED regeneration for the whole revalidate window. A board
  // whose server seed failed must refetch on mount instead of trusting it as the default view.
  const seedFailedOnArrival = useRef((initialDegraded?.failed?.length ?? 0) > 0)
  const isFirstRun = useRef(true)

  useEffect(() => {
    if (isFirstRun.current) {
      isFirstRun.current = false
      if (seedFailedOnArrival.current) { /* refetch: the seed failed */ } else if (collection === "nba-top-shot" && bucket === "ALL" && tier === "ALL" && !playerFilter && !setFilter) {
        return
      }
    }
    const ctrl = new AbortController()
    async function run() {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams({ limit: "100" })
        if (collection !== "nba-top-shot") params.set("collection", collection)
        if (bucket === "5X") params.set("min_multiplier", "5")
        if (bucket === "10X") params.set("min_multiplier", "10")
        if (bucket === "50X") params.set("min_multiplier", "50")
        if (bucket === "100X") params.set("min_multiplier", "100")
        if (tier !== "ALL") params.set("tier", tier)
        if (playerFilter) params.set("player", playerFilter)
        if (setFilter) params.set("set", setFilter)
        const r = await fetch(`/api/public/insights/first-mint?${params.toString()}`, {
          signal: ctrl.signal,
          cache: "no-store",
        })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        const j = (await r.json()) as ApiResponse
        setData(j)
        setPlayerResolved(j.meta?.player_resolved ?? null)
      } catch (e: unknown) {
        if ((e as { name?: string })?.name === "AbortError") return
        setError(e instanceof Error ? e.message : "Failed to load")
      } finally {
        setLoading(false)
      }
    }
    run()
    return () => ctrl.abort()
  }, [collection, bucket, tier, playerFilter, setFilter])

  // Switching collection resets the tier (different vocabularies) and keeps the URL shareable.
  function pickCollection(c: FirstMintCollection) {
    setCollection(c)
    setTier("ALL")
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href)
      if (c === "nba-top-shot") url.searchParams.delete("collection")
      else url.searchParams.set("collection", c)
      window.history.replaceState({}, "", url.toString())
    }
  }

  // The share text quotes THIS board's own median, never a remembered figure (and never Top Shot's on All Day).
  const median = (data?.meta?.collection ?? "nba-top-shot") === collection ? data?.stats?.median_multiplier : null
  const tweetIntent = useMemo(() => {
    const head = `The "first mint" trophy thesis is real and quantifiable.`
    const body = median != null
      ? `On ${label}, serial #1 has sold for a median ${Number(median).toFixed(1)}× its edition's average serial price over the last 90 days.`
      : `Every ${label} serial #1 sale, against its edition's average serial price.`
    const text = `${head}\n\n${body}\n\nLive tracker:`
    const url = `${SITE_URL}/insights/first-mint${isTopShot ? "" : `?collection=${collection}`}`
    return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`
  }, [median, label, isTopShot, collection])

  // The rows on screen must be THIS collection's: the server seed is Top Shot's, so until the All Day read lands
  // (or when it fails) nothing of Top Shot's renders under the All Day toggle. A seed without meta.collection is Top Shot's.
  const shownCollection = data?.meta?.collection ?? "nba-top-shot"
  const pending = shownCollection !== collection
  const trophies = pending ? [] : data?.trophies ?? []
  const stats = pending ? null : data?.stats

  return (
    <main style={styles.page}>
      <style>{CSS}</style>

      <section className="rpc-fm-hero">
        <div className="rpc-fm-eyebrow">RPC Insights · Public</div>
        <h1 className="rpc-fm-h1">First-Mint Trophies</h1>
        <p className="rpc-fm-lede">
          Every {label} serial #1 sale of the last 90 days, paired with the
          average serial price for the same edition. Trophies aren&apos;t a
          vibe — they&apos;re math.
        </p>
        {/*
          FRESHNESS IS NOT OPTIONAL ON A SNAPSHOT-CACHED BOARD. This page is served
          through readBoardOrLive, whose stale-cache leg hands back the last-good
          snapshot AT ANY AGE — this board failed 63.7% of warm ticks over the 48h
          to 2026-08-21 and reached 336 min (5.6h) stale. degradedFromSource
          deliberately does NOT flag stale-cache, and its stated reason is that
          "the clients already surface as an age" — which was false here: the
          payload has carried meta.fetched_at since the board shipped and nothing
          rendered it. No banner AND no stamp means a reader cannot tell hours-old
          data from live.

          iso is passed through UNCOALESCED on purpose. FreshnessStamp renders "—"
          for a missing timestamp, which means exactly "none was supplied";
          defaulting to Date.now() here would stamp RENDER time on a stale snapshot
          and turn a silent gap into a false claim.
        */}
        <div className="rpc-fm-meta-row">
          <span>
            Updated <FreshnessStamp iso={pending ? null : data?.meta?.data_as_of ?? null} />
          </span>
          <span className="rpc-fm-meta-sep">·</span>
          <span>No signup</span>
        </div>
      </section>

      <DegradedDataNotice summary={initialDegraded} />

      {playerFilter || setFilter ? (
        <section className="rpc-fm-active-filter" aria-label="Active drill-down filter">
          {playerFilter ? (
            <>
              <span className="rpc-fm-active-label">FILTERED TO PLAYER</span>
              <span className="rpc-fm-active-value">{playerFilter}</span>
              <button
                type="button"
                className="rpc-fm-active-clear"
                onClick={() => {
                  setPlayerFilter(null)
                  if (typeof window !== "undefined") {
                    const url = new URL(window.location.href)
                    url.searchParams.delete("player")
                    window.history.replaceState({}, "", url.toString())
                  }
                }}
              >
                Clear ✕
              </button>
            </>
          ) : null}
          {setFilter ? (
            <>
              <span className="rpc-fm-active-label">FILTERED TO SET</span>
              <span className="rpc-fm-active-value">{setFilter}</span>
              <button
                type="button"
                className="rpc-fm-active-clear"
                onClick={() => {
                  setSetFilter(null)
                  if (typeof window !== "undefined") {
                    const url = new URL(window.location.href)
                    url.searchParams.delete("set")
                    window.history.replaceState({}, "", url.toString())
                  }
                }}
              >
                Clear ✕
              </button>
            </>
          ) : null}
        </section>
      ) : null}

      <section className="rpc-fm-kpi-row" aria-label="Cohort summary">
        <div className="rpc-fm-kpi">
          <div className="rpc-fm-kpi-label">Trophies 90d</div>
          <div className="rpc-fm-kpi-value">{fmtInt(stats?.trophies_90d)}</div>
        </div>
        <div className="rpc-fm-kpi">
          <div className="rpc-fm-kpi-label">Avg multiplier</div>
          <div className="rpc-fm-kpi-value">{fmtMult(stats?.avg_multiplier)}</div>
        </div>
        <div className="rpc-fm-kpi">
          <div className="rpc-fm-kpi-label">Median</div>
          <div className="rpc-fm-kpi-value">{fmtMult(stats?.median_multiplier)}</div>
        </div>
        <div className="rpc-fm-kpi">
          <div className="rpc-fm-kpi-label">Max multiplier</div>
          <div className="rpc-fm-kpi-value">{fmtMult(stats?.max_multiplier)}</div>
        </div>
        <div className="rpc-fm-kpi">
          <div className="rpc-fm-kpi-label">≥ 10× sales</div>
          <div className="rpc-fm-kpi-value">{fmtInt(stats?.mult_10x_plus)}</div>
        </div>
        <div className="rpc-fm-kpi">
          <div className="rpc-fm-kpi-label">Top $ sale</div>
          <div className="rpc-fm-kpi-value">{fmtUsd(stats?.top_mint_one_price_usd)}</div>
        </div>
      </section>

      <section className="rpc-fm-controls" aria-label="Filters">
        <div className="rpc-fm-pill-group" role="tablist" onKeyDown={onTablistKeyDown} tabIndex={-1} aria-label="Collection">
          {FIRST_MINT_COLLECTIONS.map((c) => (
            <button
              key={c}
              role="tab"
              aria-selected={collection === c}
              data-testid={`fm-collection-${c}`}
              className={`rpc-fm-pill ${collection === c ? "rpc-fm-pill-active" : ""}`}
              onClick={() => pickCollection(c)}
            >
              {FIRST_MINT_SOURCES[c].label}
            </button>
          ))}
        </div>

        <div className="rpc-fm-pill-group">
          <span className="rpc-fm-pill-label">MIN MULTIPLIER</span>
          {(["ALL", "5X", "10X", "50X", "100X"] as MultBucket[]).map((b) => (
            <button
              aria-pressed={bucket === b}
              key={b}
              className={`rpc-fm-pill ${bucket === b ? "rpc-fm-pill-active" : ""}`}
              onClick={() => setBucket(b)}
            >
              {b === "ALL" ? "All" : `≥ ${b}`}
            </button>
          ))}
        </div>

        <div className="rpc-fm-pill-group">
          <span className="rpc-fm-pill-label">TIER</span>
          {["ALL", ...FIRST_MINT_TIERS[collection]].map((t) => (
            <button
              aria-pressed={tier === t}
              key={t}
              className={`rpc-fm-pill ${tier === t ? "rpc-fm-pill-active" : ""}`}
              onClick={() => setTier(t)}
            >
              {t}
            </button>
          ))}
        </div>
      </section>

      {/* #207: an accent-only miss ("doncic") was retried with the catalog spelling — say so. */}
      {playerResolved && (
        <PlayerResolvedNote resolved={playerResolved} onUse={(n) => setPlayerFilter(n)} />
      )}

      <section className="rpc-fm-table-wrap" aria-label="Trophy list">
        {error ? (
          <div className="rpc-fm-state">Failed to load: {error}</div>
        ) : loading || pending ? (
          <div className="rpc-fm-state">Loading…</div>
        ) : trophies.length === 0 ? (
          <div className="rpc-fm-state">
            {playerFilter ? (
              <>
                No mint-#1 sales recorded for <strong>{playerFilter}</strong> in the last 90 days.
                <br />
                <Link href={`${squeezeBoardPath(collection)}?player=${encodeURIComponent(playerFilter)}`} className="rpc-fm-empty-link">
                  See {playerFilter}&apos;s editions on the squeeze board →
                </Link>
              </>
            ) : setFilter ? (
              <>
                No mint-#1 sales recorded for <strong>{setFilter}</strong> in the last 90 days.
                <br />
                <Link href={`${squeezeBoardPath(collection)}?set=${encodeURIComponent(setFilter)}`} className="rpc-fm-empty-link">
                  See {setFilter} on the squeeze board →
                </Link>
              </>
            ) : (
              "No trophies match."
            )}
          </div>
        ) : (
          <table className="rpc-fm-table">
            <thead>
              <tr>
                <th scope="col">Edition</th>
                <th scope="col" className="rpc-fm-th-num">Tier</th>
                <th scope="col" className="rpc-fm-th-num">Circ</th>
                <th scope="col" className="rpc-fm-th-num">#1 sold</th>
                <th scope="col" className="rpc-fm-th-num">#1 price</th>
                <th scope="col" className="rpc-fm-th-num">Avg other</th>
                <th scope="col" className="rpc-fm-th-num rpc-fm-th-emph">Multiplier</th>
              </tr>
            </thead>
            <ShowMoreRows initial={25} mobileOnly>
              {trophies.map((r) => (
                <tr key={`${r.edition_id}-${r.mint_one_sold_at}`}>
                  <td className="rpc-fm-td-edition">
                    <div className="rpc-fm-edition-cell">
                      <Link
                        href={r.external_id ? `/${collection}/edition/${encodeURIComponent(r.external_id)}` : `/moment/${r.edition_id}`}
                        className="rpc-fm-edition-link"
                      >
                        <div className="rpc-fm-edition-name">{r.player_name ?? "—"}</div>
                        <div className="rpc-fm-edition-set">
                          {r.set_name ?? "—"}
                          {/* A parallel is its own edition with its own #1; without its name two rows read as one. */}
                          {r.subedition_name ? <span data-testid="fm-parallel"> · {r.subedition_name}</span> : null}
                        </div>
                      </Link>
                      {/* The squeeze board has an All Day leg since 10-27 — link the row's own collection. */}
                      {r.player_name ? (
                        <Link
                          href={`${squeezeBoardPath(collection)}?player=${encodeURIComponent(r.player_name)}`}
                          className="rpc-fm-squeeze-link"
                          title={`See ${r.player_name}'s editions on the squeeze board`}
                        >
                          squeeze →
                        </Link>
                      ) : null}
                    </div>
                  </td>
                  <td className="rpc-fm-td-num">
                    <span className="rpc-fm-tier" style={{ color: accentText(tierColor(r.tier)) }}>
                      {r.tier ?? "—"}
                    </span>
                  </td>
                  <td className="rpc-fm-td-num">{fmtInt(r.circulation_count)}</td>
                  <td className="rpc-fm-td-num">{fmtDate(r.mint_one_sold_at)}</td>
                  <td className="rpc-fm-td-num">{fmtUsd(r.mint_one_price_usd)}</td>
                  <td className="rpc-fm-td-num">{fmtUsd(r.avg_other_serial_price_usd)}</td>
                  <td className="rpc-fm-td-num rpc-fm-td-emph">{fmtMult(r.multiplier)}</td>
                </tr>
              ))}
            </ShowMoreRows>
          </table>
        )}
      </section>

      <section className="rpc-fm-footer">
        <div className="rpc-fm-method">
          <h3 className="rpc-fm-h3">Methodology</h3>
          <p>
            <strong>Trophy</strong> = a serial #1 sale of any {label} edition
            in the last 90 days, with a USD price &gt; $0.
            {isTopShot ? null : (
              <> Pack buybacks, self-trades and the platform&apos;s own accounts are left out — they are not a collector&apos;s price.</>
            )}
          </p>
          <p>
            <strong>Avg other serial price</strong> = average of all non-#1
            serial sales of the same edition in the last 180 days (minimum 3
            comparison sales). Editions without 3 comparison sales are
            excluded — we don&apos;t want a single thin-volume sale forming
            the basis for a multiplier headline.
          </p>
          <p>
            <strong>Multiplier</strong> = #1 sale price ÷ avg other serial
            price. A 100× multiplier means the trophy sold for 100 times what
            a typical serial of the same edition sells for.
          </p>
        </div>
        <div className="rpc-fm-share">
          <a href={tweetIntent} target="_blank" rel="noopener noreferrer" className="rpc-fm-share-btn">
            Share on Twitter
          </a>
          <Link href="/insights" className="rpc-fm-back">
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
.rpc-fm-hero { max-width: 1180px; margin: 0 auto 28px; padding-bottom: 24px; border-bottom: 1px solid var(--rpc-border-subtle); }
.rpc-fm-active-filter { max-width: 1180px; margin: 0 auto 14px; display: inline-flex; align-items: center; gap: 10px; padding: 8px 12px; background: var(--rpc-red-bg); border: 1px solid var(--rpc-red-border); border-radius: 2px; flex-wrap: wrap; }
.rpc-fm-active-label { font-family: var(--font-mono); font-size: 10px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-red-text); }
.rpc-fm-active-value { font-family: var(--font-body); font-size: 14px; color: var(--rpc-text-primary); font-weight: 700; }
.rpc-fm-active-clear { font-family: var(--font-mono); font-size: 10px; letter-spacing: 1.5px; text-transform: uppercase; background: transparent; border: 1px solid var(--rpc-red-border); color: var(--rpc-red-text); padding: 4px 8px; border-radius: 2px; cursor: pointer; }
.rpc-fm-active-clear:hover { background: var(--rpc-red-fill); color: #fff; }
.rpc-fm-eyebrow { font-family: var(--font-mono); font-size: 12px; letter-spacing: 4px; text-transform: uppercase; color: var(--rpc-red-text); margin-bottom: 12px; }
.rpc-fm-h1 { font-family: var(--font-display); font-weight: 800; font-size: clamp(38px, 6vw, 64px); letter-spacing: 0.5px; line-height: 1.02; margin: 0 0 14px; text-transform: uppercase; }
.rpc-fm-h3 { font-family: var(--font-display); font-weight: 800; font-size: 22px; letter-spacing: 1px; text-transform: uppercase; margin: 0 0 10px; }
.rpc-fm-lede { font-size: 18px; line-height: 1.55; color: var(--rpc-text-secondary); max-width: 820px; margin: 0; }
.rpc-fm-lede strong { color: var(--rpc-text-primary); }
.rpc-fm-meta-row { font-family: var(--font-mono); font-size: 11px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-muted); margin-top: 14px; }
.rpc-fm-meta-sep { margin: 0 8px; color: var(--rpc-text-muted); }

.rpc-fm-kpi-row { max-width: 1180px; margin: 0 auto 18px; display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 12px; }
.rpc-fm-kpi { border: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface-raised); padding: 14px 16px; border-radius: 2px; }
.rpc-fm-kpi-label { font-family: var(--font-mono); font-size: 10px; letter-spacing: 2.5px; text-transform: uppercase; color: var(--rpc-text-muted); margin-bottom: 6px; }
.rpc-fm-kpi-value { font-family: var(--font-display); font-weight: 800; font-size: 26px; color: var(--rpc-red-text); }

.rpc-fm-controls { max-width: 1180px; margin: 0 auto 18px; display: flex; flex-wrap: wrap; gap: 16px 24px; align-items: center; }
.rpc-fm-pill-group { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.rpc-fm-pill-label { font-family: var(--font-mono); font-size: 10px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-muted); margin-right: 4px; }
.rpc-fm-pill { font-family: var(--font-mono); font-size: 12px; letter-spacing: 1.5px; text-transform: uppercase; padding: 7px 14px; border: 1px solid var(--rpc-border); background: transparent; color: var(--rpc-text-secondary); cursor: pointer; border-radius: 2px; }
.rpc-fm-pill:hover { border-color: var(--rpc-border-hover); color: var(--rpc-text-primary); }
.rpc-fm-pill-active { background: var(--rpc-red-bg); border-color: var(--rpc-red); color: var(--rpc-red-text); }

.rpc-fm-table-wrap { max-width: 1180px; margin: 0 auto; border: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface); overflow-x: auto; border-radius: 2px; }
.rpc-fm-state { padding: 32px; text-align: center; font-family: var(--font-mono); font-size: 13px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-muted); line-height: 1.8; }
.rpc-fm-empty-link { font-family: var(--font-mono); color: var(--rpc-red-text); text-decoration: none; letter-spacing: 1.5px; display: inline-block; margin-top: 14px; }
.rpc-fm-empty-link:hover { text-decoration: underline; }
.rpc-fm-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.rpc-fm-table th { font-family: var(--font-mono); font-size: 10px; letter-spacing: 2.5px; text-transform: uppercase; color: var(--rpc-text-muted); text-align: left; padding: 12px; border-bottom: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface-raised); white-space: nowrap; }
.rpc-fm-th-num { text-align: right; }
.rpc-fm-th-emph { color: var(--rpc-red-text); }
.rpc-fm-table td { padding: 12px; border-bottom: 1px solid var(--rpc-border-subtle); vertical-align: middle; }
.rpc-fm-td-edition { min-width: 240px; }
.rpc-fm-edition-cell { display: flex; align-items: center; gap: 14px; }
.rpc-fm-edition-link { text-decoration: none; color: inherit; display: block; flex: 1; min-width: 0; }
.rpc-fm-edition-link:hover .rpc-fm-edition-name { color: var(--rpc-red-text); }
.rpc-fm-edition-name { font-weight: 700; font-size: 15px; color: var(--rpc-text-primary); transition: color 100ms; }
.rpc-fm-squeeze-link { font-family: var(--font-mono); font-size: 10px; letter-spacing: 1.5px; text-transform: uppercase; color: var(--rpc-text-muted); text-decoration: none; padding: 4px 8px; border: 1px solid var(--rpc-border); border-radius: 2px; white-space: nowrap; opacity: 1; transition: color 100ms, border-color 100ms, opacity 100ms; }
.rpc-fm-squeeze-link:hover { color: var(--rpc-red-text); border-color: var(--rpc-red); opacity: 1; }
.rpc-fm-edition-set { font-family: var(--font-mono); font-size: 11px; color: var(--rpc-text-muted); letter-spacing: 1px; margin-top: 2px; }
.rpc-fm-td-num { text-align: right; font-family: var(--font-mono); color: var(--rpc-text-primary); white-space: nowrap; }
.rpc-fm-td-emph { color: var(--rpc-red-text); font-weight: 700; font-size: 15px; }
.rpc-fm-tier { font-family: var(--font-mono); font-size: 10px; letter-spacing: 2px; text-transform: uppercase; }

.rpc-fm-footer { max-width: 1180px; margin: 36px auto 0; display: grid; grid-template-columns: 2fr 1fr; gap: 32px; }
.rpc-fm-method p { font-size: 14px; line-height: 1.65; color: var(--rpc-text-secondary); margin: 0 0 12px; }
.rpc-fm-method strong { color: var(--rpc-text-primary); }
.rpc-fm-share { display: flex; flex-direction: column; gap: 12px; align-items: stretch; }
.rpc-fm-share-btn { display: inline-flex; align-items: center; justify-content: center; background: var(--rpc-red-fill); color: #fff; font-family: var(--font-mono); font-size: 12px; letter-spacing: 2.5px; text-transform: uppercase; padding: 13px 18px; border-radius: 2px; text-decoration: none; }
.rpc-fm-share-btn:hover { background: var(--rpc-red-fill-hover); }
.rpc-fm-back { font-family: var(--font-mono); font-size: 12px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-secondary); text-decoration: none; padding: 10px; text-align: center; }
.rpc-fm-back:hover { color: var(--rpc-red-text); }

@media (max-width: 880px) {
  .rpc-fm-kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rpc-fm-footer { grid-template-columns: 1fr; }
}
`
