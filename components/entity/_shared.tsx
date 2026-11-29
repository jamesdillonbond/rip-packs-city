// components/entity/_shared.tsx
// Phase 1A/1B/1C/1D/1E/1F.
// Server-safe formatting and tiny presentational helpers used across every
// entity detail page (edition, set, player, team, series). Keep this file
// free of "use client" directives — anything client-only lives in its own
// component.

import Link from "next/link"
import { displayAddress, truncateAddressForDisplay } from "@/lib/address"
import type { ReactNode } from "react"
import ShowMoreBox from "@/components/ui/ShowMoreBox"
import { fmvBasis } from "@/lib/fmv-basis"

export const EM_DASH = "—"

// ── "Recent low", never "Floor" (known-issues #143) ─────────────────────────
// fmv_snapshots.floor_price_usd has several writers with several meanings: on
// the main sales path it is the LOWEST SALE in the pricing window, on others a
// low ask or a fresh ask. None of them is a live floor a collector can buy at
// (Candy: 100 of 125 editions read BELOW the confirmed live floor, 2026-09-25),
// so every entity surface that shows it labels it as what it is.
export const RECENT_LOW_LABEL = "Recent Low"
export const RECENT_LOW_TOTAL_LABEL = "Recent-Low Total"
export const RECENT_LOW_HINT = "Lowest recent sale or ask — not a live floor"
// #143 option (b) (2026-10-10): the REAL ask, when the edition has one — from
// /api/best-asks (lib/asks/edition-live-ask.ts: per-collection floor sources,
// seen within 7 days, <= 3x FMV, FMV required). Only a tile that HOLDS one may
// use these labels; a tile without one keeps "Recent Low".
export const LIVE_ASK_LABEL = "Floor"
export const LIVE_ASK_HINT = "Lowest live ask — what a copy costs now"

// ── Disney Pinnacle header totals (#24, 2026-09-28) ─────────────────────────
// Pinnacle's entity RPCs return `listed_count` (pins with a live ask) and
// `fmv_ask_derived_usd` (the ASK_ONLY part of the FMV total — FMV estimated
// as 0.9 x the ask, 77% of the catalog's FMV total when measured). Other
// collections return neither, and their cells keep the generic hint.

// The header TOTAL is SUM(COALESCE(floor_price_usd, fmv_usd)) in get_player_detail /
// get_team_detail / get_series_detail / get_set_detail / get_team_sets, so an edition
// with no recent low contributes its FMV. 2026-10-20 live sweep: Stephen Curry read
// "Recent-Low Total $47,047" over tiles summing $37,047 (a $10,000 Supernova whose
// tile shows "Recent Low —"). The sub-line says what the total is made of.
export const RECENT_LOW_TOTAL_HINT = "Recent lows, FMV where there is none — not a live floor"

/** Sub-line for "Recent-Low Total": Pinnacle's total is live asks only. */
export function recentLowTotalSub(d: { listed_count?: number | null; edition_count?: number | null }): string {
  if (d.listed_count == null) return RECENT_LOW_TOTAL_HINT
  const of = d.edition_count != null ? ` of ${fmtCount(d.edition_count)}` : ""
  return `Lowest live asks · ${fmtCount(d.listed_count)}${of} listed`
}

/** Sub-line for "FMV Total": how much of it is estimated from asks, not sales. */
export function fmvTotalSub(d: { fmv_total_usd?: number | string | null; fmv_ask_derived_usd?: number | string | null }): string | undefined {
  const total = d.fmv_total_usd == null ? NaN : Number(d.fmv_total_usd)
  const ask = d.fmv_ask_derived_usd == null ? NaN : Number(d.fmv_ask_derived_usd)
  if (!Number.isFinite(total) || !Number.isFinite(ask) || total <= 0 || ask <= 0) return undefined
  return `${Math.round((ask / total) * 100)}% estimated from asks`
}

// ── Team-moment subject ──────────────────────────────────────────────────────
// Tile/row subject line shared by every entity surface. Player moments → the
// player; team moments (player_name null — WNBA Skyline, Season Rewind, Squad
// Goals, ...) → "<team> <play>" (e.g. "Chicago Bulls Reel"), mirroring
// app/moment/[id]'s momentSubject and dapper.market. Lives here (server-safe,
// no "use client") so both server components (TeamActivity/TeamSqueeze/
// PopularOnCollection) and client components (the grids) can call it. Loose
// structural param so any row shape with these fields works.
// Disney Pinnacle: a pin is titled by its OWN name (`pin_name`, the catalog's
// character_name). Its player_name is only the pin's FIRST character — the
// link target — so "Spindle of Fate" read "Aurora" before #23 (2026-09-28).
export function tileSubject(e: {
  pin_name?: string | null
  player_name?: string | null
  team_name?: string | null
  play_type?: string | null
  name?: string | null
}): string {
  if (e.pin_name && e.pin_name.trim()) return e.pin_name
  if (e.player_name && e.player_name.trim()) return e.player_name
  if (e.team_name && e.team_name.trim()) {
    const play = e.play_type && e.play_type.trim() && e.play_type !== "Unknown" ? ` ${e.play_type}` : ""
    return `${e.team_name}${play}`
  }
  if (e.name && e.name.trim()) return e.name
  return "Edition"
}

// ── Formatters ──────────────────────────────────────────────────────────────

export function fmtUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EM_DASH
  if (value === 0) return EM_DASH
  if (value >= 100) {
    return value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })
  }
  return value.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function fmtCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EM_DASH
  return value.toLocaleString("en-US")
}

/** A signed DELTA ("+3.2%", "-1.0%"). For a share of a whole use `fmtShare`. */
export function fmtPercent(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EM_DASH
  const sign = value > 0 ? "+" : ""
  return `${sign}${value.toFixed(digits)}%`
}

/** An unsigned SHARE of a whole ("38.0%") — a share is not a change, so it
 *  never carries a "+" (the edition page's pack-distributed share read
 *  "~+38.0%" through `fmtPercent`, 09-24). */
export function fmtShare(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EM_DASH
  return `${value.toFixed(digits)}%`
}

/** Wallet address, truncated: `0x1234…abcd` on hex chains, `AGzq…SpcQ` on
 *  Solana. ⛔ This used to lowercase and `0x`-prefix unconditionally, which on a
 *  Candy MLB mint rendered a plausible address that does not exist — see
 *  lib/address.ts. The hex path is unchanged; only base58 stops being mangled.
 *  Used by EditionActivity and SalesTablePaginated, both of which render on
 *  Candy's edition pages. */
export function truncWallet(addr: string | null | undefined): string {
  return truncateAddressForDisplay(addr, EM_DASH)
}

/** Compact relative time. Uses Intl.RelativeTimeFormat.
 *
 *  2026-11-26: months and years are FLOORED, never rounded. Rounding put a
 *  sale 19 months old at "2 years ago" — on a UFC player page that dated an
 *  April 2025 sale of a "UFC Fight Night Mar 22 2025" Moment before the fight
 *  happened, while a 16-month-old sale on the same list read "last year". A
 *  stated age must never exceed the true one. Month/year use numeric:"always"
 *  so "1 year ago" is a span, not the calendar-relative "last year". */
export function relTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return EM_DASH
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return EM_DASH
  const diffSec = Math.round((t - now) / 1000)
  const abs = Math.abs(diffSec)
  const sign = diffSec < 0 ? -1 : 1
  const fmt = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" })
  const span = new Intl.RelativeTimeFormat("en-US", { numeric: "always" })
  if (abs < 60) return fmt.format(diffSec, "second")
  if (abs < 3600) return fmt.format(Math.round(diffSec / 60), "minute")
  if (abs < 86400) return fmt.format(Math.round(diffSec / 3600), "hour")
  if (abs < 86400 * 30) return fmt.format(Math.round(diffSec / 86400), "day")
  if (abs < 86400 * 365) return span.format(sign * Math.max(1, Math.floor(abs / (86400 * 30))), "month")
  return span.format(sign * Math.floor(abs / (86400 * 365)), "year")
}

// ── Tier badge ──────────────────────────────────────────────────────────────

const TIER_VAR_MAP: Record<string, { fg: string; bg: string; bd: string }> = {
  ULTIMATE:    { fg: "var(--tier-ultimate-text)",   bg: "var(--tier-ultimate-bg)",   bd: "var(--tier-ultimate-border)" },
  LEGENDARY:   { fg: "var(--tier-legendary-text)",  bg: "var(--tier-legendary-bg)",  bd: "var(--tier-legendary-border)" },
  // 2026-10-20: tier_type gained EPIC on 10-18 (20261018160852, 40 UFC Strike editions);
  // without this row those chips fell to the grey fallback on every entity page.
  EPIC:        { fg: "var(--tier-epic-text)",       bg: "var(--tier-epic-bg)",       bd: "var(--tier-epic-border)" },
  CHAMPION:    { fg: "var(--tier-champion-text)",   bg: "var(--tier-champion-bg)",   bd: "var(--tier-champion-border)" },
  CHALLENGER:  { fg: "var(--tier-challenger-text)", bg: "var(--tier-challenger-bg)", bd: "var(--tier-challenger-border)" },
  CONTENDER:   { fg: "var(--tier-contender-text)",  bg: "var(--tier-contender-bg)",  bd: "var(--tier-contender-border)" },
  RARE:        { fg: "var(--tier-rare-text)",       bg: "var(--tier-rare-bg)",       bd: "var(--tier-rare-border)" },
  UNCOMMON:    { fg: "var(--tier-uncommon-text)",   bg: "var(--tier-uncommon-bg)",   bd: "var(--tier-uncommon-border)" },
  FANDOM:      { fg: "var(--tier-fandom-text)",     bg: "var(--tier-fandom-bg)",     bd: "var(--tier-fandom-border)" },
  COMMON:      { fg: "var(--tier-common-text)",     bg: "var(--tier-common-bg)",     bd: "var(--tier-common-border)" },
}

const GRAY_FALLBACK = { fg: "var(--rpc-text-secondary)", bg: "var(--rpc-surface-raised)", bd: "var(--rpc-border)" }

export function TierBadge({ tier, label }: { tier: string | null | undefined; label?: string }) {
  if (!tier) return null
  const key = tier.toUpperCase()
  const colors = TIER_VAR_MAP[key] ?? GRAY_FALLBACK
  const text = label ?? tier
  return (
    <span style={{
      display: "inline-block",
      padding: "2px 8px",
      borderRadius: 4,
      fontFamily: "var(--font-mono)",
      fontSize: 10,
      letterSpacing: "0.12em",
      textTransform: "uppercase",
      color: colors.fg,
      background: colors.bg,
      border: `1px solid ${colors.bd}`,
    }}>{text}</span>
  )
}

// ── Confidence pill — REMOVED 2026-07-11 ───────────────────────────────────
// ConfidencePill / CONFIDENCE_COLORS / STALE_TOOLTIP deleted (Trevor: no
// confidence or stale/ask labeling anywhere on the UI; tiers are build-time
// signal only). Do not reintroduce a tier/stale chip on any public surface.

/** Canonical methodology explainer. */
export const FMV_METHODOLOGY_HREF = "/legal/fmv-methodology"

// ── FMV basis line ────────────────────────────────────────────────────────────
// Factual sub-line describing what backs an FMV value: sales count and/or the
// live ask. 2026-07-11 (Trevor): no confidence/stale/ask-only labeling anywhere
// on the UI — just the raw facts, nothing when there are none.
//
// AMENDED 2026-08-01 (Trevor: "disclose basis, platform-wide"). The no-tier rule
// still binds — HIGH/MEDIUM/LOW/STALE never reach the DOM. But one distinction is
// a FACT, not a tier: ~5,800 editions carry an FMV that is 0.90 × a single
// seller's ask because nothing has ever traded, and nothing distinguished them
// from a sale-derived price. `FmvBasis` now appends a plain-English "from asks"
// marker for exactly that case, via lib/fmv-basis.ts. `fmvBasisText` is
// deliberately UNCHANGED (it stays a pure string helper, still ignoring
// confidence) so its contract and callers are untouched.
//   sales-based + ask : "12 sales (30d) · ask $45"
//   sales-based       : "12 sales (30d)"
//   ask only          : "ask $45"
//   nothing           : null (renders nothing)
export function fmvBasisText({
  confidence: _confidence,
  salesCount30d,
  ask,
}: {
  confidence: string | null | undefined
  salesCount30d: number | null | undefined
  ask: number | null | undefined
}): string | null {
  const n = typeof salesCount30d === "number" && Number.isFinite(salesCount30d) ? salesCount30d : 0
  const hasAsk = typeof ask === "number" && Number.isFinite(ask) && ask > 0
  const askPart = hasAsk ? `ask ${fmtUsd(ask)}` : null
  const salesPart = n > 0 ? `${n} sale${n === 1 ? "" : "s"} (30d)` : null

  if (salesPart && askPart) return `${salesPart} · ${askPart}`
  if (salesPart) return salesPart
  if (askPart) return askPart
  return null
}

/**
 * Muted basis sub-line for an FMV value. Renders nothing when there's no basis to show.
 *
 * DECIDED 2026-10-25 (#209, under Trevor's delegation "make any decisions you can
 * based upon what's best for RPC long term and for our users"): a price with NO sale in
 * 30 days and NO live ask used to render NOTHING here — the one place the 08-01
 * "disclose basis, platform-wide" amendment had nothing to say, and exactly where the
 * price rests on a months-old sale. `daysSinceSale` (the TRUE age, advanced to now by
 * the caller) now renders "last sale 73d ago". A date fact, like "from asks" — never the
 * STALE tier word, so the 07-11 no-tier rule holds.
 */
export function FmvBasis(props: {
  confidence: string | null | undefined
  salesCount30d: number | null | undefined
  ask: number | null | undefined
  daysSinceSale?: number | null
  /** The payload's `basis_capped` (#215): an ASK_ONLY price held to the edition's sales. */
  capped?: boolean | "comparables" | "offers" | null
}) {
  const facts = fmvBasisText(props)
  const d = props.daysSinceSale
  const lastSale = !facts && typeof d === "number" && Number.isFinite(d) && d >= 0 ? `last sale ${d}d ago` : null
  const text = facts ?? lastSale
  // Ask-derived disclosure: this FMV is a discount on one seller's asking price,
  // not a market price. Plain words only — never the confidence enum.
  const basis = fmvBasis(props.confidence, props.capped)
  if (!text && !basis) return null
  return (
    <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)", letterSpacing: "0.04em" }}>
      {text}
      {basis ? (
        <span
          title={basis.title}
          style={{ marginLeft: text ? 6 : 0, color: "var(--rpc-warning, #e0a64b)", cursor: "help" }}
        >
          {basis.label}
        </span>
      ) : null}
    </span>
  )
}

// (isStaleConfidence / STALE_FMV_TOOLTIP removed 2026-07-11 — no consumers,
// and no stale labeling on the UI.)

// ── Stat cell ───────────────────────────────────────────────────────────────

export function StatCell({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rpc-card" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 9, letterSpacing: "0.18em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>{label}</div>
      <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 22, color: "var(--rpc-text-primary)", lineHeight: 1.1 }}>{value}</div>
      {sub !== undefined && (
        <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-secondary)", letterSpacing: "0.06em" }}>{sub}</div>
      )}
    </div>
  )
}

// ── Wallet link ─────────────────────────────────────────────────────────────

export function WalletLink({ address, name, collectionUrlSlug }: { address: string | null | undefined; name?: string | null; collectionUrlSlug?: string | null }) {
  if (!address) return <span style={{ color: "var(--rpc-text-muted)" }}>{EM_DASH}</span>
  // ⛔ 2026-09-19 — THIS WAS THE WORST INSTANCE OF THE FOLD-AND-PREFIX BUG,
  // because it is not only a label: the same mangled string was the link's HREF.
  // On a Candy MLB edition page every buyer / seller / owner link pointed at
  // `/candy-mlb/collection?wallet=0x12j1uhkq…` — a Solana mint lowercased (it
  // is CASE-SENSITIVE, so that is a different address) and given a Flow prefix.
  // The wallet analyzer then resolved nothing and rendered an EMPTY wallet,
  // which reads as "this collector holds nothing" rather than as a broken link.
  // ⚠ And the destination is the Collection tab that shipped for Candy earlier
  // the same day, so the flip is what put a reader in front of this.
  // `displayAddress` leaves hex output byte-identical.
  const lower = displayAddress(address) ?? address
  // 2026-09-06 (Search Console): this linked to /profile/<address>, a URL that
  // does NOT EXIST — /profile/<handle> resolves an RPC username only, so every
  // buyer/seller/owner link on every sales table was a 404 for the reader and
  // for Googlebot (GSC: 302 "Not found" + 865 "noindex" profile URLs, all
  // /profile/0x…). The page a collector actually wants behind a wallet is the
  // wallet analyzer, /<collection>/collection?wallet=<addr> — anon-public, and
  // robots-disallowed via `?wallet=` so it costs no crawl budget. rel=nofollow
  // says the same thing at the link. Without a collection to route to, the
  // address is plain text with the full value in the title.
  const label = name ? `@${name}` : truncWallet(address)
  if (!collectionUrlSlug) {
    return <span title={lower} style={{ color: "var(--rpc-text-primary)", fontFamily: "var(--font-mono)", fontSize: 11, }}>{label}</span>
  }
  const href = `/${collectionUrlSlug}/collection?wallet=${lower}`
  return (
    <Link
      href={href}
      rel="nofollow"
      title={name ? `${name} · ${lower}` : lower}
      style={{ color: "var(--rpc-text-primary)", textDecoration: "none", fontFamily: "var(--font-mono)", fontSize: 11 }}
    >
      {label}
    </Link>
  )
}

// ── Card section wrapper ────────────────────────────────────────────────────

/** Stable anchor id for a Section title ("Sets featuring X" → "sec-sets-featuring-x"). */
export function sectionId(title: string): string {
  return "sec-" + title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
}

/**
 * A titled card. 2026-11-29: tagged for SectionJumpNav (id + data-jump-section).
 * 2026-11-28 (Trevor, on a phone): its content is clipped to
 * ~1.3 phone screens (1,600px on desktop) with "Show all" / "Collapse" when it
 * runs longer, so one long checklist or roster no longer buries every section
 * under it. Content that fits is untouched. Pass `collapse={false}` where the
 * child already collapses itself (EditionsGridPaginated shows 8 tiles + Show
 * all) so the reader never meets two nested "Show all" buttons.
 */
export function Section({ title, action, children, collapse = true }: { title: string; action?: ReactNode; children: ReactNode; collapse?: boolean }) {
  return (
    <section id={sectionId(title)} data-jump-section={title} className="rpc-card" style={{ padding: 18, marginTop: 14, ["--smb-fade-bg" as string]: "var(--rpc-surface-raised)" }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 12, gap: 8, flexWrap: "wrap" }}>
        <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 16, letterSpacing: "0.10em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: 0 }}>{title}</h2>
        {action}
      </div>
      {collapse ? <ShowMoreBox>{children}</ShowMoreBox> : children}
    </section>
  )
}

// ── Section-level failure ───────────────────────────────────────────────────

/**
 * Rendered INSIDE a section whose read failed, in place of that section's
 * content. Reports OUR failure and claims nothing about the data.
 *
 * ⚠ This is the difference between "we could not look" and "there are none",
 * on a surface where the second is a factual claim the reader will act on.
 * The alternative it replaces is not an empty grid — it is the page's
 * whole-page `*Unavailable`, which discards a hero and a stat strip that were
 * already read and already true (R19).
 *
 * `noun` is a noun PHRASE and completes "Couldn't load ___" — "the editions in
 * this series", "this team's roster". Keep it specific: the reader is looking
 * at a page that otherwise rendered, so a generic "data" reads as a bug rather
 * than as one section that did not come back.
 */
export function SectionUnavailable({ noun }: { noun: string }) {
  return (
    <div
      style={{
        border: "1px solid var(--rpc-red-border)",
        padding: "18px 16px",
        textAlign: "center",
      }}
    >
      <div
        className="rpc-mono"
        style={{ fontSize: 11, letterSpacing: "0.24em", textTransform: "uppercase", color: "var(--rpc-red-text)" }}
      >
        Couldn&rsquo;t load {noun}
      </div>
      <p style={{ margin: "10px auto 0", maxWidth: 460, fontSize: 13, lineHeight: 1.5, color: "var(--rpc-text-secondary)" }}>
        The data didn&rsquo;t come back in time. This is a problem on our side &mdash; it does{" "}
        <strong>not</strong> mean there are none. Reloading often works.
      </p>
    </div>
  )
}

// ── Marketplace label ───────────────────────────────────────────────────────

export function marketplaceLabel(raw: string | null | undefined): string {
  if (!raw) return EM_DASH
  const k = raw.toLowerCase()
  if (k === "topshot" || k === "nba_top_shot" || k === "top_shot") return "Top Shot"
  // `sales.marketplace` carries the LIVE keys `nflallday` (12,344 rows / 30d on
  // 2026-09-25) and `laligagolazos` (61); the generic capitalizer printed
  // "Nflallday" / "Laligagolazos" on every All Day and Golazos activity row.
  if (k === "allday" || k === "nfl_all_day" || k === "all_day" || k === "nflallday") return "All Day"
  if (k === "golazos" || k === "laliga_golazos" || k === "laligagolazos") return "Golazos"
  if (k === "ufc" || k === "ufc_strike") return "UFC Strike"
  if (k === "pinnacle" || k === "disney_pinnacle") return "Pinnacle"
  if (k === "flowty") return "Flowty (historical)"
  if (k === "onchain" || k === "on-chain") return "On-chain"
  // Candy MLB's only venue; `sales.marketplace` carries the underscored key,
  // and the generic fallback below rendered it as "Magic_eden" on every Candy
  // team / player row (live 2026-09-24).
  if (k === "magic_eden" || k === "magiceden") return "Magic Eden"
  if (k === "opensea") return "OpenSea"
  // Candy fills on Solana program 7Aru… — OpenSea's (lib/candy/chain-sales.ts); the old key is an alias.
  if (k === "solana_7aru") return "OpenSea"
  if (k === "tensor") return "Tensor"
  // Generic fallback: underscores are separators, never display characters.
  return raw
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ")
}
