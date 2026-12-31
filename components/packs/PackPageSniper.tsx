"use client"

// components/packs/PackPageSniper.tsx
//
// The Pack Sniper, folded into each pack's own page (2026-12-21, Trevor: "Do all
// of these" on the four usage-led feature ideas). The standalone board
// (/insights/pack-sniper and /<collection>/pack-sniper) had 10 buy clicks ever,
// so its rows now live where collectors already are — the pack page — and the
// old URLs 308 to the collection's Packs tab (next.config.ts). The full ranked
// list is still one click away: the Sniper tab's Packs toggle
// (/<collection>/sniper?section=packs), which mounts the same PackSniperClient.
//
// PRESENTATION ONLY. The deal logic (live asks joined to gated EV, high-variance
// flags, recency overlay, frozen-book witness) is lib/packs/pack-deals.ts,
// unchanged, read through the same public route the board uses.
//
// WHY A CLIENT FETCH. The pack page is ISR (revalidate 1800). A server read here
// would bake a "live" ask for up to 30 minutes and — worse — cache a FAILED read
// as the page (CLAUDE.md honesty canon, "ISR caches a failed read"). The public
// route is CDN-cached 60s, so this costs one cached request per view.
//
// THREE STATES, never two: loading · read failed (says so, concludes nothing) ·
// read ok, where "this pack is not on the Sniper" is stated with BOTH reasons it
// can be true (no live listing, or its EV is not fresh/complete enough to rank),
// because the feed cannot tell them apart.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import TrackedOutboundLink from "@/components/TrackedOutboundLink"
import { FreshnessStamp } from "@/components/insights/FreshnessStamp"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { usdSignFirst } from "@/lib/usd-format"

export type PackPageSniperDeal = {
  distId: string
  title: string
  tier: string
  slots: number
  lowestAsk: number
  grossEV: number
  liveValueRatio: number
  discountPct: number
  highVariance: boolean
  highVarianceReasons: string[]
  buyUrl: string
  detailHref: string
  isNew: boolean
  isPriceDrop: boolean
  askDropPct: number | null
  lowAsk24h: number | null
  lowAsk7d: number | null
  atLow24h: boolean
}

type Book = { lastChangedAt: string | null; chainSalesSince: number | null; frozen: boolean }

type ApiResponse = {
  meta?: { fetched_at?: string; book?: Book }
  deals?: PackPageSniperDeal[]
}

type State =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "ok"; deals: PackPageSniperDeal[]; book: Book | null; fetchedAt: string | null }

/** How many other listed packs the "best value right now" list shows. */
export const OTHER_DEALS_SHOWN = 5

const VARIANCE_REASON_LABEL: Record<string, string> = {
  ev_gt_3x_ask: "EV is more than 3× the ask, so a few big pulls drive it",
  depleted_60pct: "60%+ of the pack is already opened",
  thin_fmv_coverage: "few of its editions are priced",
  single_slot_chase: "a single-slot chase pack",
  old_sales: "most of its value rests on Moments that haven't sold in over 60 days",
}

function fmtUsd(n: number | null): string {
  const neg = usdSignFirst(n, fmtUsd)
  if (neg !== null) return neg
  if (n == null || !Number.isFinite(n)) return "—"
  if (n >= 1000) return `$${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`
  if (n >= 100) return `$${n.toFixed(0)}`
  return `$${n.toFixed(2)}`
}

function fmtRatio(n: number): string {
  if (!Number.isFinite(n)) return "—"
  if (n >= 10) return `${n.toFixed(0)}×`
  return `${n.toFixed(1)}×`
}

/** Where the listing link goes — mirrors PackSniperClient so clicks file the same way. */
function buyDestination(collection: string): string | null {
  if (collection === "nba-top-shot") return "topshot"
  if (collection === "nfl-all-day") return "dapper_market_packs"
  return null
}

/**
 * The best OTHER packs listed right now: genuine deals only (EV above the live
 * ask), lottery-shaped packs left out, best EV/ask first. Pure, so the ranking
 * is pinned by a test rather than by reading the render.
 */
export function pickOtherDeals(deals: PackPageSniperDeal[], distId: string, n = OTHER_DEALS_SHOWN): PackPageSniperDeal[] {
  return deals
    .filter((d) => String(d.distId) !== String(distId) && !d.highVariance && d.liveValueRatio > 1)
    .sort((a, b) => b.liveValueRatio - a.liveValueRatio)
    .slice(0, n)
}

const label: React.CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 10,
  letterSpacing: "0.18em",
  textTransform: "uppercase",
  color: "var(--rpc-text-muted)",
}
const mono: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)" }
const chip: React.CSSProperties = {
  display: "inline-block",
  padding: "1px 7px",
  borderRadius: 4,
  fontFamily: "var(--font-mono)",
  fontSize: 10,
  letterSpacing: "0.06em",
  border: "1px solid var(--rpc-border)",
  color: "var(--rpc-text-secondary)",
  background: "var(--rpc-surface-raised)",
}

export default function PackPageSniper({ collection, distId }: { collection: string; distId: string }) {
  const [state, setState] = useState<State>({ kind: "loading" })

  useEffect(() => {
    let cancelled = false
    const url = `/api/public/insights/pack-sniper?collection=${encodeURIComponent(collection)}&include_high_variance=true&limit=200`
    fetchJson<ApiResponse>(url).then((r) => {
      if (cancelled) return
      if (!r.ok || !r.json || !Array.isArray(r.json.deals)) {
        setState({ kind: "failed" })
        return
      }
      setState({
        kind: "ok",
        deals: r.json.deals,
        book: r.json.meta?.book ?? null,
        fetchedAt: r.json.meta?.fetched_at ?? null,
      })
    })
    return () => {
      cancelled = true
    }
  }, [collection])

  const mine = useMemo(
    () => (state.kind === "ok" ? state.deals.find((d) => String(d.distId) === String(distId)) ?? null : null),
    [state, distId],
  )
  const others = useMemo(() => (state.kind === "ok" ? pickOtherDeals(state.deals, distId) : []), [state, distId])
  const fullListHref = `/${collection}/sniper?section=packs`
  const frozen = state.kind === "ok" && !!state.book?.frozen

  return (
    <section
      id="pack-sniper"
      data-jump-section="Pack Sniper"
      data-testid="pack-page-sniper"
      style={{
        background: "var(--rpc-surface)",
        border: "1px solid var(--rpc-border-subtle)",
        borderRadius: 6,
        padding: "12px 16px",
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
    >
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "4px 12px" }}>
        <span style={label}>Pack Sniper</span>
        <span style={{ ...mono, fontSize: 11, color: "var(--rpc-text-muted)" }}>
          {state.kind === "ok"
            ? frozen
              ? "Asks NOT live — the listing feed stalled"
              : <>Live asks{state.fetchedAt ? <> · <FreshnessStamp iso={state.fetchedAt} /></> : null}</>
            : state.kind === "loading"
              ? "Checking live asks…"
              : null}
        </span>
      </div>

      {state.kind === "failed" ? (
        <p role="status" style={{ ...mono, margin: 0 }}>
          Couldn&apos;t load the live pack asks just now, so there&apos;s no listing check for this pack.
          Reload to try again.
        </p>
      ) : null}

      {frozen && state.kind === "ok" ? (
        <p role="status" style={{ ...mono, margin: 0 }}>
          <strong>These asks may be out of date.</strong> Dapper&apos;s pack listing feed hasn&apos;t changed
          {state.book?.lastChangedAt ? <> since <FreshnessStamp iso={state.book.lastChangedAt} /></> : null}
          {state.book?.chainSalesSince != null ? (
            <>, while {state.book.chainSalesSince.toLocaleString("en-US")} packs have sold on chain</>
          ) : null}
          . Check the listing before you buy.
        </p>
      ) : null}

      {/* ── This pack ─────────────────────────────────────────────────── */}
      {state.kind === "ok" && mine ? (
        <div data-testid="pack-page-sniper-this" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 14px" }}>
          <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 20, color: "var(--rpc-text-primary)" }}>
            {fmtUsd(mine.lowestAsk)}
            <span style={{ fontSize: 11, fontWeight: 600, color: "var(--rpc-text-muted)" }}> lowest ask</span>
          </span>
          <span style={mono}>
            EV {fmtUsd(mine.grossEV)} · EV/ask <b style={{ color: "var(--rpc-text-primary)" }}>{fmtRatio(mine.liveValueRatio)}</b>
            {!frozen && mine.liveValueRatio > 1 ? " · listed below its EV" : null}
          </span>
          <span style={{ display: "inline-flex", flexWrap: "wrap", gap: 6 }}>
            {mine.isNew ? <span style={chip}>NEW</span> : null}
            {mine.isPriceDrop && mine.askDropPct != null ? (
              <span style={chip}>▼ {Math.round(mine.askDropPct * 100)}% price drop</span>
            ) : null}
            {mine.atLow24h && mine.lowAsk7d != null && mine.lowAsk7d < mine.lowestAsk ? <span style={chip}>AT 24H LOW</span> : null}
            {mine.lowAsk24h != null && mine.lowAsk24h < mine.lowestAsk ? (
              <span style={chip}>24h low {fmtUsd(mine.lowAsk24h)}</span>
            ) : null}
            {mine.highVariance ? (
              <span
                style={{ ...chip, color: "var(--rpc-text-primary)" }}
                title={mine.highVarianceReasons.map((r) => VARIANCE_REASON_LABEL[r] ?? r).join("; ")}
              >
                HIGH VARIANCE
              </span>
            ) : null}
          </span>
          <TrackedOutboundLink
            href={mine.buyUrl}
            payload={{
              surface: "pack-page-sniper",
              collection,
              linkKind: "pack",
              destination: buyDestination(collection),
              editionKey: mine.distId,
              setName: mine.title.trim() || null,
              tier: mine.tier ?? null,
              askPrice: Number.isFinite(mine.lowestAsk) ? mine.lowestAsk : null,
              fmv: Number.isFinite(mine.grossEV) ? mine.grossEV : null,
              discount: Number.isFinite(mine.discountPct) ? mine.discountPct : null,
              buyUrl: mine.buyUrl,
            }}
            style={{ ...mono, color: "var(--rpc-red-text)", textDecoration: "underline" }}
          >
            View listing ↗
          </TrackedOutboundLink>
          {mine.highVariance ? (
            <span style={{ ...mono, fontSize: 11, width: "100%", color: "var(--rpc-text-muted)" }}>
              High variance: {mine.highVarianceReasons.map((r) => VARIANCE_REASON_LABEL[r] ?? r).join("; ")}. Most
              rips land well below this EV.
            </span>
          ) : null}
        </div>
      ) : null}
      {state.kind === "ok" && !mine ? (
        <p data-testid="pack-page-sniper-absent" style={{ ...mono, margin: 0 }}>
          This pack isn&apos;t on the Sniper right now: it has no live listing, or its EV isn&apos;t fresh or
          complete enough to rank against an ask.
        </p>
      ) : null}

      {/* ── Best value elsewhere ─────────────────────────────────────── */}
      {state.kind === "ok" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={label}>Best value listed right now</span>
          {others.length > 0 ? (
            <ol data-testid="pack-page-sniper-others" style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4 }}>
              {others.map((d) => (
                <li key={d.distId} style={mono}>
                  <Link href={d.detailHref} style={{ color: "var(--rpc-text-primary)", textDecoration: "underline" }}>
                    {d.title.trim() || `Pack #${d.distId}`}
                  </Link>{" "}
                  · {fmtUsd(d.lowestAsk)} ask · EV/ask {fmtRatio(d.liveValueRatio)}
                </li>
              ))}
            </ol>
          ) : (
            <p style={{ ...mono, margin: 0 }}>No other listed pack is priced below its EV right now.</p>
          )}
          <Link href={fullListHref} style={{ ...mono, fontSize: 11, color: "var(--rpc-red-text)" }}>
            Every listed pack, ranked by ask vs EV →
          </Link>
        </div>
      ) : null}
    </section>
  )
}
