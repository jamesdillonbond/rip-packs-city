"use client"

// app/insights/pinnacle-scarcity/PinnacleScarcityBoardClient.tsx
//
// Client interactivity layer for the public Pinnacle Scarcity Board. The
// server component (page.tsx) fetches the default-view rows (scarcity desc)
// from pinnacle_scarcity_supply server-side and passes them in as `initialRows`,
// so the ranked table + per-row /pinnacle/moment/<id> drill-down links render
// in the raw server HTML (crawlable) instead of only after JS. This component
// layers on studio / chasers / sort filters as progressive enhancement and
// only refetches when those change.

import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { FreshnessStamp } from "@/components/insights/FreshnessStamp"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import type { DegradedSummary } from "@/lib/insights/board-status"
import { sectionEmptyCopy } from "@/lib/entity/section-empty-copy"
import { usdSignFirst } from "@/lib/usd-format"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

export type Row = {
  render_id: string
  edition_id: string | null
  character_name: string | null
  franchise: string | null
  set_name: string | null
  variant_type: string | null
  mint_count: number | null
  /** Burned so far, copies left and the share of the mint gone; null = no issuer count for this pin. */
  burned_count?: number | null
  copies_left?: number | null
  pct_burned?: number | null
  is_chaser: boolean | null
  floor_ask: number | null
  variant_avg_mint: number | null
  scarcity_vs_variant_pct: number | null
  fmv_usd: number | null
  fmv_confidence: string | null
  image_url: string | null
}

type ApiResponse = {
  meta: { fetched_at: string; total_rows: number }
  rows: Row[]
}

type SortKey = "scarcity" | "mint" | "left" | "burned" | "fmv"
// The keys of PINNACLE_STUDIOS (lib/insights/pinnacle-scarcity-board.ts, which imports the server client).
const STUDIO_FILTERS = ["ALL", "Walt Disney", "Pixar", "Star Wars", "20th Century", "Other Disney"] as const
type StudioFilter = (typeof STUDIO_FILTERS)[number]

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

type Props = {
  initialRows: Row[]
  initialFetchedAt: string | null
  /** Non-null only when the server-side default fetch FAILED (not when it was empty). */
  initialDegraded?: DegradedSummary | null
}

export default function PinnacleScarcityBoardClient({
  initialRows,
  initialFetchedAt,
  initialDegraded = null,
}: Props) {
  const [rows, setRows] = useState<Row[]>(initialRows)
  // Held in state, not read straight from the prop, so a successful filter/sort
  // refetch CLEARS it — the rows on screen are then complete.
  const [degraded, setDegraded] = useState<DegradedSummary | null>(initialDegraded)
  // Server already gave us the default view — not "loading" on first paint.
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fetchedAt, setFetchedAt] = useState<string | null>(initialFetchedAt)

  const [sort, setSort] = useState<SortKey>("scarcity")
  const [studio, setStudio] = useState<StudioFilter>("ALL")
  const [chasersOnly, setChasersOnly] = useState(false)

  // Skip the very first fetch when params match the server-fetched default.
  // #33 (2026-11-02): ISR can serve a cached FAILED regeneration for the whole revalidate window. A board
  // whose server seed failed must refetch on mount instead of trusting it as the default view.
  const seedFailedOnArrival = useRef((initialDegraded?.failed?.length ?? 0) > 0)
  const isFirstRun = useRef(true)

  useEffect(() => {
    if (isFirstRun.current) {
      isFirstRun.current = false
      if (seedFailedOnArrival.current) { /* refetch: the seed failed */ } else if (sort === "scarcity" && studio === "ALL" && !chasersOnly) return
    }
    const ctrl = new AbortController()
    async function run() {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams({ sort, limit: "100" })
        if (studio !== "ALL") params.set("studio", studio)
        if (chasersOnly) params.set("chasers_only", "true")
        const r = await fetch(`/api/public/insights/pinnacle-scarcity?${params.toString()}`, {
          signal: ctrl.signal,
          cache: "no-store",
        })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        const j = (await r.json()) as ApiResponse
        setRows(j.rows ?? [])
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
  }, [sort, studio, chasersOnly])

  const tweetIntent = useMemo(() => {
    const text = `Pinnacle doesn't show you the supply story. We do.\n\nEditions ranked by how rare they actually are vs their variant family:`
    const url = `${SITE_URL}/insights/pinnacle-scarcity`
    return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`
  }, [])

  return (
    <main style={styles.page}>
      <style>{CSS}</style>

      <section className="rpc-ps-hero">
        <div className="rpc-ps-eyebrow">RPC Insights · Public</div>
        <h1 className="rpc-ps-h1">Pinnacle Scarcity Board</h1>
        <p className="rpc-ps-lede">
          Pins ranked by how far their mint sits below the average for their
          finish, with how many copies are <strong>left</strong> once burned
          pins are taken out. Some pins have lost more than half their mint:
          sort by <strong>most burned</strong> to see them.
        </p>
        <div className="rpc-ps-meta-row">
          <span className="rpc-ps-meta">
            Updated <FreshnessStamp iso={fetchedAt} />
          </span>
          <span className="rpc-ps-meta-sep">·</span>
          <span className="rpc-ps-meta">Refreshes hourly</span>
          <span className="rpc-ps-meta-sep">·</span>
          <span className="rpc-ps-meta">No signup</span>
        </div>
      </section>

      <DegradedDataNotice summary={degraded} />

      <section className="rpc-ps-callout" aria-label="Chasers status">
        <div className="rpc-ps-callout-line">
          <strong>Now per-pin:</strong> the board is keyed by{" "}
          <code>render_id</code> — every distinct character is its own row with its
          own scarcity, FMV, and live floor, instead of one blended set-level
          number. Chasers are in the ranking (tagged <strong>CHASER</strong>; use
          the filter to isolate them), and each row links to its per-pin page.
        </div>
      </section>

      <section className="rpc-ps-controls" aria-label="Filters">
        <div className="rpc-ps-pill-group">
          <span className="rpc-ps-pill-label">STUDIO</span>
          {STUDIO_FILTERS.map((f) => (
            <button
              aria-pressed={studio === f}
              key={f}
              className={`rpc-ps-pill ${studio === f ? "rpc-ps-pill-active" : ""}`}
              onClick={() => setStudio(f)}
            >
              {f}
            </button>
          ))}
        </div>

        <label className="rpc-ps-check">
          <input
            type="checkbox"
            checked={chasersOnly}
            onChange={(e) => setChasersOnly(e.target.checked)}
          />
          <span>Chasers only</span>
        </label>

        <label className="rpc-ps-sort">
          <span className="rpc-ps-pill-label">SORT</span>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            className="rpc-ps-select"
          >
            <option value="scarcity">Scarcity vs variant (desc)</option>
            <option value="burned">Most burned (% of mint)</option>
            <option value="left">Fewest copies left</option>
            <option value="mint">Mint count (asc)</option>
            <option value="fmv">FMV (desc)</option>
          </select>
        </label>
      </section>

      <section className="rpc-ps-table-wrap">
        {error ? (
          <div className="rpc-ps-state">Failed to load: {error}</div>
        ) : loading ? (
          <div className="rpc-ps-state">Loading…</div>
        ) : rows.length === 0 ? (
          <div className="rpc-ps-state">{sectionEmptyCopy(!(degraded?.failed?.length), "Pinnacle scarcity", "No editions match those filters.")}</div>
        ) : (
          <table className="rpc-ps-table">
            <thead>
              <tr>
                <th scope="col">Character / Set</th>
                <th scope="col" className="rpc-ps-th-num">Variant</th>
                <th scope="col" className="rpc-ps-th-num">Mint</th>
                <th scope="col" className="rpc-ps-th-num">Left</th>
                <th scope="col" className="rpc-ps-th-num">Var avg</th>
                <th scope="col" className="rpc-ps-th-num rpc-ps-th-emph">Scarcity</th>
                <th scope="col" className="rpc-ps-th-num">FMV</th>
                <th scope="col" className="rpc-ps-th-num">Ask</th>
              </tr>
            </thead>
            <ShowMoreRows initial={25} mobileOnly>
              {rows.map((r) => (
                <tr key={r.render_id}>
                  <td className="rpc-ps-td-edition">
                    <Link
                      href={`/pinnacle/moment/${encodeURIComponent(r.render_id)}`}
                      className="rpc-ps-edition-link"
                      title={`Open ${r.character_name ?? "this Pinnacle"} detail`}
                    >
                      <div className="rpc-ps-edition-name">
                        {r.character_name ?? "—"}
                        {r.is_chaser ? <span className="rpc-ps-chaser-chip">CHASER</span> : null}
                      </div>
                      <div className="rpc-ps-edition-set">{r.set_name ?? "—"}</div>
                    </Link>
                  </td>
                  <td className="rpc-ps-td-num">{r.variant_type ?? "—"}</td>
                  <td className="rpc-ps-td-num">{fmtInt(r.mint_count)}</td>
                  <td className="rpc-ps-td-num">
                    {fmtInt(r.copies_left)}
                    {r.burned_count != null && r.burned_count > 0 && r.pct_burned != null ? (
                      <div className="rpc-ps-edition-set">{r.pct_burned < 1 ? "<1" : Math.round(r.pct_burned)}% burned</div>
                    ) : null}
                  </td>
                  <td className="rpc-ps-td-num">
                    {r.variant_avg_mint ? fmtInt(Math.round(Number(r.variant_avg_mint))) : "—"}
                  </td>
                  <td className="rpc-ps-td-num rpc-ps-td-emph">{fmtPct(r.scarcity_vs_variant_pct)}</td>
                  <td className="rpc-ps-td-num">{fmtUsd(r.fmv_usd)}</td>
                  <td className="rpc-ps-td-num">{fmtUsd(r.floor_ask)}</td>
                </tr>
              ))}
            </ShowMoreRows>
          </table>
        )}
      </section>

      <section className="rpc-ps-footer">
        <div className="rpc-ps-method">
          <h3 className="rpc-ps-h3">Methodology</h3>
          <p>
            <strong>Scarcity vs variant</strong> = how much rarer this edition
            is than the average edition in its variant family. Positive % =
            rarer: a Standard pin minted to a third of the average Standard
            pin&apos;s count sits about 67% below it. A Digital Display at the
            same mint sits closer to its average because Digital Display itself
            is rare.
          </p>
          <p>
            <strong>Left</strong> = copies minted minus copies burned: Disney
            Pinnacle&apos;s own count, read daily, plus burns read from the
            blockchain since. It includes copies that are locked or not released
            yet, so fewer can be bought.
          </p>
          <p>
            <strong>Chaser</strong> = a pin Disney Pinnacle itself designates
            as a chase variant. <strong>FMV</strong> = RPC&apos;s per-pin value
            from that pin&apos;s own recent sales, or from its lowest live
            listing where it has not sold recently.{" "}
            <strong>Ask</strong> = the lowest live listing (floor).
          </p>
        </div>
        <div className="rpc-ps-share">
          <a href={tweetIntent} target="_blank" rel="noopener noreferrer" className="rpc-ps-share-btn">
            Share on Twitter
          </a>
          <Link href="/insights" className="rpc-ps-back">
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
.rpc-ps-hero { max-width: 1180px; margin: 0 auto 28px; padding-bottom: 24px; border-bottom: 1px solid var(--rpc-border-subtle); }
.rpc-ps-eyebrow { font-family: var(--font-mono); font-size: 12px; letter-spacing: 4px; text-transform: uppercase; color: var(--rpc-red-text); margin-bottom: 12px; }
.rpc-ps-h1 { font-family: var(--font-display); font-weight: 800; font-size: clamp(38px, 6vw, 64px); letter-spacing: 0.5px; line-height: 1.02; margin: 0 0 14px; text-transform: uppercase; }
.rpc-ps-h3 { font-family: var(--font-display); font-weight: 800; font-size: 22px; letter-spacing: 1px; text-transform: uppercase; margin: 0 0 10px; }
.rpc-ps-lede { font-size: 18px; line-height: 1.55; color: var(--rpc-text-secondary); max-width: 820px; margin: 0 0 16px; }
.rpc-ps-lede strong { color: var(--rpc-text-primary); }
.rpc-ps-meta-row { font-family: var(--font-mono); font-size: 11px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-muted); }
.rpc-ps-meta-sep { margin: 0 8px; color: var(--rpc-text-muted); }

.rpc-ps-callout { max-width: 1180px; margin: 0 auto 18px; }
.rpc-ps-callout-line {
  padding: 12px 14px;
  background: var(--rpc-red-bg);
  border-left: 3px solid var(--rpc-red);
  border-radius: 2px;
  font-size: 13px;
  line-height: 1.55;
  color: var(--rpc-text-secondary);
}
.rpc-ps-callout-line strong { color: var(--rpc-text-primary); margin-right: 4px; }
.rpc-ps-callout-line code {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--rpc-text-primary);
  background: rgba(255,255,255,0.06);
  padding: 1px 4px;
  border-radius: 2px;
}

.rpc-ps-controls { max-width: 1180px; margin: 0 auto 18px; display: flex; flex-wrap: wrap; gap: 16px 24px; align-items: center; }
.rpc-ps-pill-group { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.rpc-ps-pill-label { font-family: var(--font-mono); font-size: 10px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-muted); margin-right: 4px; }
.rpc-ps-pill { font-family: var(--font-mono); font-size: 12px; letter-spacing: 1.5px; text-transform: uppercase; padding: 7px 14px; border: 1px solid var(--rpc-border); background: transparent; color: var(--rpc-text-secondary); cursor: pointer; border-radius: 2px; }
.rpc-ps-pill:hover { border-color: var(--rpc-border-hover); color: var(--rpc-text-primary); }
.rpc-ps-pill-active { background: var(--rpc-red-bg); border-color: var(--rpc-red); color: var(--rpc-red-text); }
.rpc-ps-check { display: inline-flex; align-items: center; gap: 8px; font-family: var(--font-mono); font-size: 12px; letter-spacing: 1px; color: var(--rpc-text-secondary); cursor: pointer; }
.rpc-ps-check input { accent-color: var(--rpc-red); }
.rpc-ps-sort { display: inline-flex; align-items: center; gap: 8px; max-width: 100%; min-width: 0; }
/* A <select>'s intrinsic width is its LONGEST option and a flex item never shrinks
   below it, so a long sort label widened a phone's layout viewport past 320 px
   (allday-scarcity 347, pinnacle-scarcity 355 — measured 10-31). min-width: 0 lets it shrink. */
.rpc-ps-sort select { min-width: 0; max-width: 100%; flex: 1 1 auto; }
.rpc-ps-select { font-family: var(--font-mono); font-size: 12px; letter-spacing: 1px; background: transparent; border: 1px solid var(--rpc-border); color: var(--rpc-text-primary); padding: 7px 10px; border-radius: 2px; cursor: pointer; }

.rpc-ps-table-wrap { max-width: 1180px; margin: 0 auto; border: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface); overflow-x: auto; border-radius: 2px; }
.rpc-ps-state { padding: 32px; text-align: center; font-family: var(--font-mono); font-size: 13px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-muted); }
.rpc-ps-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.rpc-ps-table th { font-family: var(--font-mono); font-size: 10px; letter-spacing: 2.5px; text-transform: uppercase; color: var(--rpc-text-muted); text-align: left; padding: 12px; border-bottom: 1px solid var(--rpc-border-subtle); background: var(--rpc-surface-raised); white-space: nowrap; }
.rpc-ps-th-num { text-align: right; }
.rpc-ps-th-emph { color: var(--rpc-red-text); }
.rpc-ps-table td { padding: 12px; border-bottom: 1px solid var(--rpc-border-subtle); vertical-align: middle; }
.rpc-ps-td-edition { min-width: 280px; }
.rpc-ps-edition-link { text-decoration: none; color: inherit; display: block; }
.rpc-ps-edition-link:hover .rpc-ps-edition-name { color: var(--rpc-red-text); }
.rpc-ps-edition-name { font-weight: 700; font-size: 15px; color: var(--rpc-text-primary); display: flex; align-items: center; gap: 8px; transition: color 100ms; }
.rpc-ps-edition-set { font-family: var(--font-mono); font-size: 11px; color: var(--rpc-text-muted); letter-spacing: 1px; margin-top: 2px; }
.rpc-ps-td-num { text-align: right; font-family: var(--font-mono); color: var(--rpc-text-primary); white-space: nowrap; }
.rpc-ps-td-emph { color: var(--rpc-red-text); font-weight: 700; }
.rpc-ps-chaser-chip { font-family: var(--font-mono); font-size: 9px; letter-spacing: 1.5px; padding: 2px 6px; background: var(--rpc-red-bg); color: var(--rpc-red-text); border: 1px solid var(--rpc-red-border); border-radius: 2px; }

.rpc-ps-footer { max-width: 1180px; margin: 36px auto 0; display: grid; grid-template-columns: 2fr 1fr; gap: 32px; }
.rpc-ps-method p { font-size: 14px; line-height: 1.65; color: var(--rpc-text-secondary); margin: 0 0 12px; }
.rpc-ps-method strong { color: var(--rpc-text-primary); }
.rpc-ps-method code { font-family: var(--font-mono); font-size: 12px; color: var(--rpc-text-primary); }
.rpc-ps-share { display: flex; flex-direction: column; gap: 12px; align-items: stretch; }
.rpc-ps-share-btn { display: inline-flex; align-items: center; justify-content: center; background: var(--rpc-red-fill); color: #fff; font-family: var(--font-mono); font-size: 12px; letter-spacing: 2.5px; text-transform: uppercase; padding: 13px 18px; border-radius: 2px; text-decoration: none; }
.rpc-ps-share-btn:hover { background: var(--rpc-red-fill-hover); }
.rpc-ps-back { font-family: var(--font-mono); font-size: 12px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-text-secondary); text-decoration: none; padding: 10px; text-align: center; }
.rpc-ps-back:hover { color: var(--rpc-red-text); }

@media (max-width: 760px) { .rpc-ps-footer { grid-template-columns: 1fr; } }
`
