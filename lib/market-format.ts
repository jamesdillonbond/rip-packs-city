// Pure display/link helpers for the collection market page
// (app/(collections)/[collection]/market/page.tsx). Extracted so the deal-badge
// classification and the dead-outbound-link rejection are unit-tested (the page
// is outside the coverage include). Generic over a minimal listing shape so this
// module doesn't depend on the page's local types.

import { usdSignFirst } from "@/lib/usd-format"

/** Comma-separated string → trimmed, non-empty parts. */
export function parseList(value: string | null | undefined): string[] {
  if (!value) return []
  return value.split(",").map((s) => s.trim()).filter(Boolean)
}

/**
 * Deal-discount badge: text + color band. >=25% and >=10% are green shades,
 * a small positive discount is muted, a NEGATIVE discount is a PREMIUM (shown
 * "+N%" in red), and exactly 0 is neutral. A regression here mis-colors deals
 * (e.g. a premium rendered as a discount).
 */
/**
 * A discount as a whole percent off (2026-12-20, visitor check): a $1 ask on a $200 FMV is 99.5 %
 * off and `Math.round` printed "−100%", which reads as free. Anything short of a full 100 % off is
 * shown as at most 99.
 */
export function wholePctOff(d: number): number {
  const r = Math.round(d)
  return d < 100 && r >= 100 ? 99 : r
}

/**
 * The same, for a discount that arrives ALREADY ROUNDED (2026-12-23). Panini's deal views round
 * in SQL, so a $1 ask on a $280 FMV arrives as 100 and `wholePctOff(100)` has nothing left to
 * tell it from a real 100: three surfaces printed "100% under FMV" on a listing that costs a
 * dollar. A listing with a price above zero is never a full 100 % off, so with a positive ask
 * the figure is shown as at most 99. No ask, or a zero ask, changes nothing.
 */
export function pctOffForAsk(d: number, ask: number | null | undefined): number {
  const r = wholePctOff(d)
  return r >= 100 && typeof ask === "number" && ask > 0 ? 99 : r
}

/** `pctOffForAsk` for a column that prints the figure AS STORED (Panini's "12.5%"): the value
 *  is returned untouched unless it would read as 100 on a listing with a price, then 99. */
export function storedPctOffForAsk(d: number, ask: number | null | undefined): number {
  return Math.round(d) >= 100 && typeof ask === "number" && ask > 0 ? 99 : d
}

export function fmtDiscount(d: number | null): { text: string; color: string } {
  if (d == null) return { text: "—", color: "var(--rpc-text-muted)" }
  // Band on the ROUNDED value: 0.3 used to render "-0%" and -0.3 a red "+0%".
  if (Math.round(d) === 0) return { text: "0%", color: "var(--rpc-text-muted)" }
  if (d >= 25) return { text: `-${wholePctOff(d)}%`, color: "#22C55E" }
  if (d >= 10) return { text: `-${wholePctOff(d)}%`, color: "#84CC16" }
  if (d > 0) return { text: `-${d.toFixed(0)}%`, color: "var(--rpc-text-secondary)" }
  if (d < 0) return { text: `+${Math.abs(d).toFixed(0)}%`, color: "#EF4444" }
  return { text: "0%", color: "var(--rpc-text-muted)" }
}

/** Minimal listing shape resolveListingUrl needs (the page's Listing satisfies it). */
export interface ListingLinkFields {
  buyUrl?: string | null
  flowId?: string | null
}

/**
 * Resolve the outbound "View listing" URL, REJECTING known-dead links before
 * returning them: Flowty (marketplace shut 2026-05), and the TopShot
 * `listings/p2p?editionFlowID=<setID:playID>` form (that param carries
 * setID:playID, NOT the numeric edition flowID, so the link is dead). Falls back
 * to the native moment page only when a real on-chain moment id (flowId) exists.
 */
export function resolveListingUrl(
  listing: ListingLinkFields,
  momentUrl: (id: string) => string | null,
): string | null {
  const url = listing.buyUrl?.trim()
  const isDead =
    !url ||
    url.includes("flowty.io") ||
    url.includes("editionFlowID=") ||
    url.includes("/listings/p2p")
  if (url && !isDead) return url
  return listing.flowId ? momentUrl(listing.flowId) : null
}

/** Distinct non-empty values picked from rows, locale-sorted. Generic over the row type. */
export function collectDistinct<T>(rows: T[], pick: (l: T) => string | null | undefined): string[] {
  const seen = new Set<string>()
  for (const r of rows) {
    const v = pick(r)
    if (v != null && v !== "") seen.add(String(v))
  }
  return Array.from(seen).sort((a, b) => a.localeCompare(b))
}

/** Market USD: whole dollars at |n| >= $1000, else 2dp; null/non-finite → em dash.
 *
 *  BUGFIX 2026-08-01: the threshold was `n >= 1000`, so a large negative never
 *  got the whole-dollar/grouped treatment its positive twin got. Math.abs now.
 *  Negatives render sign-first ("-$1,501") since 2026-09-25 (#137 b). */
export function fmtUsd(n: number | null | undefined): string {
  const neg = usdSignFirst(n, fmtUsd); if (neg !== null) return neg
  if (n == null || !Number.isFinite(n)) return "—"
  if (Math.abs(n) >= 1000) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** Per-tier accent colour tokens (UPPERCASE keys). */
export const TIER_COLORS: Record<string, string> = {
  COMMON:     "var(--tier-common)",
  UNCOMMON:   "var(--tier-uncommon)",
  FANDOM:     "var(--tier-fandom)",
  RARE:       "var(--tier-rare)",
  EPIC:       "var(--tier-epic)",
  LEGENDARY:  "var(--tier-legendary)",
  ULTIMATE:   "var(--tier-ultimate)",
  CHAMPION:   "var(--tier-champion)",
  // Legacy RPC-fabricated UFC labels (chain TIER trait replaced them 2026-10-18).
  CHALLENGER: "var(--tier-challenger)",
  CONTENDER:  "var(--tier-contender)",
}

/** Tier accent colour; null/unknown tier → muted token. Case-insensitive. */
export function tierColor(tier: string | null): string {
  if (!tier) return "var(--rpc-text-muted)"
  return TIER_COLORS[tier.toUpperCase()] ?? "var(--rpc-text-muted)"
}

/** "owned / locked" label; no-holdings (null or owned<=0) → em dash. */
export function ownLockLabel(stats: { owned: number; locked: number } | null | undefined, hasLocking = true): string {
  if (!stats || stats.owned <= 0) return "—"
  // A collection with no locking (Disney Pinnacle) shows the owned count alone.
  return hasLocking ? `${stats.owned} / ${stats.locked}` : String(stats.owned)
}
