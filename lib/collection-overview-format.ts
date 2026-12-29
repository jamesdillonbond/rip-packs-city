// Pure freshness/time helpers for the collection Overview page
// (app/(collections)/[collection]/overview/page.tsx — a ~670-line client neither
// coverage gate measures). freshnessFromAge is load-bearing: it decides the
// LIVE/DELAYED/OUTDATED pill, and the frozen-market ARCHIVED override that keeps
// a legitimately-stale market from reading as a broken pipeline to a visitor.
// Bodies are byte-identical to the originals; the page imports these.

import { usdSignFirst } from "@/lib/usd-format"

export const EM_DASH = "—"

/** First non-empty candidate, else an em-dash. */
export function nameOrDash(...candidates: Array<string | null | undefined>): string {
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return c
  }
  return EM_DASH
}

// ⚠ 2026-09-28: whole-dollar rounding printed a $0.36 Candy sale as "$0" (a sale
// for nothing) and $2.46 as "$2". Under $100 the cents are the price, so show
// them; from $100 up whole dollars carry it. Locale pinned: a bare
// toLocaleString() follows the runtime, so server and client could disagree.
export function fmtPrice(n: number): string {
  const neg = usdSignFirst(n, fmtPrice); if (neg !== null) return neg
  if (n < 100) {
    return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  }
  return "$" + Math.round(n).toLocaleString("en-US")
}

/** "just now" / N min ago / Nh ago / Nd ago; em-dash for null. */
export function fmtAge(minutes: number | null): string {
  if (minutes == null) return EM_DASH
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${Math.round(minutes)} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

/** Minutes since an ISO timestamp (never negative); null for empty/unparseable. */
export function minutesSince(iso: string | null | undefined): number | null {
  if (!iso) return null
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return null
  return Math.max(0, (Date.now() - t) / 60000)
}

export type Freshness = { color: string; label: string; loading?: boolean }

/** How a collection's prices are written: only "continuous" is held to the 30/60-minute buckets. */
export type FmvCadence = "continuous" | "sale-driven" | "three-hourly" | "on-change"

/** Freshness pill state. Loading and frozen-market (ARCHIVED) short-circuit
 * before the age buckets: < 30m LIVE, < 60m DELAYED, else OUTDATED; unknown age
 * (null) → UNKNOWN. */
export function freshnessFromAge(
  minutes: number | null,
  loading: boolean,
  frozenMarket = false,
  cadence: FmvCadence = "continuous",
): Freshness {
  if (loading) return { color: "var(--rpc-text-muted)", label: "Loading…", loading: true }
  // Sale-driven FMV (Candy MLB, 2026-09-06): snapshots are written when a sale
  // lands, not on a clock — measured gaps of 14 h between recomputes on a
  // 125-edition catalogue that trades a few times a day. Against the 30/60-min
  // buckets that reads as a broken pipeline for most of every day; it is not.
  // Report the cadence, keep the age visible, never colour it as a fault.
  if (cadence === "sale-driven" && !frozenMarket) {
    if (minutes == null) return { color: "var(--rpc-text-muted)", label: "UNKNOWN" }
    // "PER SALE", not "ON SALE": the 2026-10-20 sweep read "Pipeline Status | ON SALE" on
    // /candy-mlb/overview as a claim the market is selling (no Candy sale since 10-11).
    // The label names the cadence — recomputed per sale — and asserts no activity.
    return { color: "var(--rpc-text-muted)", label: "PER SALE" }
  }
  // Three-hourly FMV (Disney Pinnacle): the render recalc has run every 3 hours since 2026-10-09
  // (pg_cron `37 1-22/3 * * *`; pipeline_runs 'pinnacle-fmv-recalc' read 12-06: 27 runs in 72 h,
  // longest gap 180 min). The box used to say "12-HOURLY" from the 09-29 twice-a-day schedule and
  // allowed 14 h, so four missed runs in a row still read as on schedule. Within 3 h plus a 1 h
  // margin it is on schedule; past that a run was MISSED, and that is red. The 30/60-min buckets
  // would read OUTDATED most of every day on a healthy lane.
  if (cadence === "three-hourly" && !frozenMarket) {
    if (minutes == null) return { color: "var(--rpc-text-muted)", label: "UNKNOWN" }
    if (minutes < 4 * 60) return { color: "var(--rpc-text-muted)", label: "3-HOURLY" }
    return { color: "var(--rpc-red-text)", label: "OUTDATED" }
  }
  // On-change FMV (LaLiga Golazos, 2026-12-28): the recalc looks every 20 minutes and writes only where a sale or an
  // ask moved a price. Over the 14 days before, half the writes were over 39 minutes apart, the longest gap was 12 h,
  // and the pill was red 49 % of the time on a healthy lane. A full day with nothing written is a fault, and is red.
  if (cadence === "on-change" && !frozenMarket) {
    if (minutes == null) return { color: "var(--rpc-text-muted)", label: "UNKNOWN" }
    if (minutes < 24 * 60) return { color: "var(--rpc-text-muted)", label: "ON CHANGE" }
    return { color: "var(--rpc-red-text)", label: "OUTDATED" }
  }
  // Frozen-by-design markets (UFC Strike migrated to Aptos; the Flow market has
  // been frozen since 2026-05-13) have legitimately stale FMV — a red "OUTDATED"
  // pill reads as a broken pipeline to a public visitor. Show a neutral archival
  // pill instead; the MarketplaceStatusBanner already explains the migration.
  if (frozenMarket) return { color: "var(--rpc-text-muted)", label: "ARCHIVED" }
  if (minutes == null) return { color: "var(--rpc-text-muted)", label: "UNKNOWN" }
  if (minutes < 30) return { color: "var(--rpc-success-text)", label: "LIVE" }
  if (minutes < 60) return { color: "var(--rpc-warning-text)", label: "DELAYED" }
  return { color: "var(--rpc-red-text)", label: "OUTDATED" }
}
