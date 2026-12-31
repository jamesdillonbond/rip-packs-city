// lib/moment-detail-format.ts
//
// Pure formatters + collection/slug mappers for the /moment/[id] detail page,
// extracted from app/moment/[id]/page.tsx (the ~2,000-line monolith) so the
// display logic behind every price, date, tier colour, and drill-down href is
// unit-testable. These are the "silent $0 / wrong date / broken drill-down link"
// class of bug — they carry real null/branch logic but were previously untested
// because a page body is measured by neither coverage gate.
//
// Behaviour is byte-identical to the in-page originals EXCEPT `slugifyTeam`,
// which was a divergent local copy that emitted a diacritic-stripped slug the
// team section RPCs cannot resolve; it is now an alias of
// lib/entity-labels.slugifyName (see its docstring below).
// `urlSlugForCollection` is still deliberately kept as its own copy (not
// re-pointed at lib/collections) to preserve the page's exact prior mapping.

import { usdSignFirst } from "@/lib/usd-format"

/** Decode a URL-encoded route segment (Pinnacle legacy keys arrive percent-
 *  encoded). No-op for numeric nft_ids and uuids; falls back to the raw input
 *  on a malformed sequence rather than throwing. */
export function decodeMomentId(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/** USD money: em-dash for null/non-finite (never a fake "$0"), thousands get
 *  comma grouping + whole dollars, small values keep cents. */
export function fmtUsd(n: number | null | undefined): string {
  const neg = usdSignFirst(n, fmtUsd); if (neg !== null) return neg
  if (n == null || !Number.isFinite(n)) return "—"
  if (Math.abs(n) >= 1000) return "$" + Math.round(n).toLocaleString("en-US")
  return "$" + n.toFixed(2)
}

/** Relative age ("today" / "1d ago" / "3mo ago" / "2y ago"). Empty string for
 *  missing/unparseable input so the caller renders nothing rather than "NaN". */
export function fmtRelDate(iso: string | null | undefined): string {
  if (!iso) return ""
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ""
  const diffMs = Date.now() - ms
  const days = Math.floor(diffMs / (24 * 60 * 60 * 1000))
  if (days <= 0) return "today"
  if (days === 1) return "1d ago"
  if (days < 30) return `${days}d ago`
  const months = Math.floor(days / 30)
  if (months === 1) return "1mo ago"
  if (months < 12) return `${months}mo ago`
  // days 360-364 give months===12 but floor(days/365)===0 — clamp so this dead
  // zone reads "1y ago", never the nonsensical "0y ago".
  const years = Math.max(1, Math.floor(days / 365))
  return `${years}y ago`
}

/** Absolute localized date ("Jan 5, 2026"). Empty string for missing/
 *  unparseable input. */
export function fmtAbsDate(iso: string | null | undefined): string {
  if (!iso) return ""
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ""
  return new Date(ms).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  })
}

/** A sale's calendar day in Pacific time ("Dec 30, 2026"). The server renders in UTC, so an evening sale read as
 *  tomorrow's date on the page of the person who had just made it (/moment/28480714, 2026-12-30). */
export function fmtSaleDay(iso: string | null | undefined): string {
  const ms = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(ms)) return "—"
  return new Date(ms).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "America/Los_Angeles" })
}

/** Tier → CSS colour var (with a text-muted fallback). Handles the Flow
 *  vocabulary (ULTIMATE/LEGENDARY/RARE/UNCOMMON/FANDOM/COMMON) and UFC Strike's
 *  on-chain TIER trait (adds EPIC and CHAMPION, 2026-10-18). CHALLENGER /
 *  CONTENDER are legacy RPC-fabricated labels, kept so an old row still colours.
 *  Unknown or null tiers (e.g. UFC catchphrase moments, which carry no tier on
 *  chain) fall back to muted — never to an invented tier. */
export function tierColorVar(tier: string | null | undefined): string {
  const t = (tier ?? "").toUpperCase()
  if (t === "ULTIMATE") return "var(--rpc-ultimate, var(--rpc-red))"
  if (t === "LEGENDARY") return "var(--rpc-legendary, var(--rpc-red))"
  if (t === "EPIC") return "var(--tier-epic, var(--rpc-text-primary))"
  if (t === "RARE") return "var(--rpc-rare, var(--rpc-text-primary))"
  if (t === "UNCOMMON") return "var(--tier-uncommon, var(--rpc-text-muted))"
  if (t === "CHAMPION") return "var(--tier-champion, var(--rpc-red))"
  if (t === "FANDOM") return "var(--rpc-fandom, var(--rpc-text-muted))"
  if (t === "COMMON") return "var(--rpc-common, var(--rpc-text-muted))"
  // Legacy RPC-fabricated UFC labels.
  if (t === "CHALLENGER") return "var(--tier-challenger, var(--rpc-red))"
  if (t === "CONTENDER") return "var(--tier-contender, var(--rpc-text-muted))"
  return "var(--rpc-text-muted)"
}

/** Human display label for a DB collection slug (uppercased brand name);
 *  unknown slugs fall back to the slug with underscores → spaces, uppercased. */
export function collectionLabel(slug: string | null | undefined): string {
  switch (slug) {
    case "nba_top_shot": return "NBA TOP SHOT"
    case "nfl_all_day": return "NFL ALL DAY"
    case "laliga_golazos": return "LALIGA GOLAZOS"
    case "ufc_strike": return "UFC STRIKE"
    case "disney_pinnacle": return "DISNEY PINNACLE"
    default: return (slug ?? "").toUpperCase().replace(/_/g, " ")
  }
}

/** DB collection slug → URL slug used in /<collection>/... links. Returns null
 *  for an unknown slug so the caller can suppress a link rather than build a
 *  broken one. */
export function urlSlugForCollection(dbSlug: string | null | undefined): string | null {
  switch (dbSlug) {
    case "nba_top_shot": return "nba-top-shot"
    case "nfl_all_day": return "nfl-all-day"
    case "laliga_golazos": return "laliga-golazos"
    // Emit the CANONICAL slug "ufc" (lib/collections.ts id + sitemap + fromDbSlug),
    // not the "ufc-strike" alias. The alias is still accepted on INPUT (old links
    // resolve via collection-slug.ts), but emitting it here made the /moment/[id]
    // page link every UFC entity to /ufc-strike/... — a duplicate-canonical of the
    // /ufc/... form the sitemap and the moment page's own canonical tag use.
    case "ufc_strike": return "ufc"
    case "disney_pinnacle": return "disney-pinnacle"
    // Candy MLB (Solana), 2026-09-25. Missing until then, so every Candy moment
    // page had a NULL collection slug: no team link, no collection link in the
    // breadcrumb, no "View on Magic Eden" CTA (the template in lib/collections.ts
    // existed but was never reached), and the generic "Floor ask" label.
    case "candy_mlb": return "candy-mlb"
    default: return null
  }
}

/** Team name → the CANONICAL team-page URL slug.
 *
 *  Now a straight alias of `slugifyName` (lib/entity-labels), which is
 *  byte-equivalent to the Postgres expression every team RPC matches on:
 *      regexp_replace(lower(trim(name)), '[^a-z0-9]+', '-', 'g')
 *
 *  ⚠ It used to be a LOCAL copy that additionally did `.normalize("NFKD")` +
 *  combining-mark stripping + edge-dash trimming, while its own docstring
 *  claimed it was identical to slugifyName. It was not, and that divergence was
 *  a live bug: "Atlético de Madrid" got a link to /team/atletico-de-madrid,
 *  which `get_team_detail` resolves only through its diacritic-stripping
 *  FALLBACK lane — the six section RPCs have no such lane, so the page rendered
 *  with an empty body (0 players / 0 editions / 0 activity / 0 sets, vs
 *  28 / 24 / 40 / 14 on the canonical slug). Emit the canonical slug. */
export { slugifyName as slugifyTeam } from "@/lib/entity-labels"
