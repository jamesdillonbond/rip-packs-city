// lib/pinnacle/pin-insight-chips.ts
//
// Disney Pinnacle pin → insights links (2026-11-23, parity pass 4 — the last "partial" cell of the Pinnacle parity
// matrix: Top Shot edition pages carry "Featured in Insights" chips, All Day and Candy got theirs 10-26, Pinnacle
// pages had only a footer link). Each chip is shown ONLY when its fact is true of THIS pin, and states the fact:
//   · scarcity     — scarcer than its variant family (pinnacle_scarcity_board, already on the page) → scarcity board
//   · squeeze      — ≤ 2 % of ≥ 25 collector-held copies listed (live-listings census ÷ market-cap supply split)
//                    → squeeze board
//   · hot floors   — swept (one collector, 3+ copies, no gap > 60 min) in the last 7 days → hot floors
//   · serial       — a #1 or perfect serial of this pin has sold → serial premiums board
//   · burned       — ≥ 25 copies, or ≥ 5 % of the mint, destroyed on chain since 12-10 (2026-12-24) → burns board
//   · pack reality — pulled from a drop opened since Sept 2026 (the board's window) → pack reality board
// A read that failed or was not supplied (null) earns no chip — a chip is a claim, never a guess.

import { isPinnacleChaseOnlyDist } from "@/lib/pinnacle/capsule-drops"

// The drops get_pinnacle_pack_reality excludes by definition (20261123210500): issuer-labelled non-products and the
// chase-only dist 8922. The chip links to that board, so it must not name a drop the board can never show
// (2026-11-24 review: three pins pulled only from "Internal Test" carried the chip). ⚠ The board's ≥ 25-opens floor is
// not mirrored: the page does not read open counts, so a very small drop can still earn the chip.
export function isPackRealityDrop(distId: string, title: string | null): boolean {
  if (isPinnacleChaseOnlyDist(distId)) return false
  if (title == null) return true
  return !/^\[OLD\]/.test(title) && title !== "Internal Test" && title !== "Distribution Mock Test"
}

export interface PinChip {
  key: "scarcity" | "squeeze" | "burned" | "hot" | "serial" | "pack"
  href: string
  label: string
}

export interface PinChipInput {
  scarcityPct: number | null
  /** Listings in the last complete sweep; null = the listings read failed. */
  listed: number | null
  /** Collector-held copies (market_cap_current); null = unknown. */
  collectorHeld: number | null
  /** Copies destroyed on chain since 2026-12-10 (pinnacle_burn_events); null = the read failed. */
  burned: number | null
  totalMinted: number | null
  /** Distinct sweepers in the last 7 days; null = read failed or not swept. */
  sweepers: number | null
  /** The latest #1 / perfect-serial sale of this pin; null = none or read failed. */
  specialSerial: { serial: number; perfect: boolean; priceUsd: number } | null
  /** Pack pulls the page already read (mv_pinnacle_render_pack_pulls); null = read failed. */
  packPulls: { dist_id: string; title: string | null; first_opened_at: string | null }[] | null
}

/** Pack Reality's window start — get_pinnacle_pack_reality's default p_since (2026-09-01 PT). */
export const PACK_REALITY_SINCE_MS = Date.parse("2026-09-01T07:00:00Z")
export const SQUEEZE_MIN_HELD = 25
/** A burn is worth a chip at this many copies, or this share of the mint with at least 2 copies gone. */
export const BURN_MIN_COPIES = 25
export const BURN_MIN_PCT = 5
export const SQUEEZE_MAX_PCT = 2

function usd(n: number): string {
  return n >= 100 ? `$${Math.round(n).toLocaleString("en-US")}` : `$${n.toFixed(2)}`
}

/** Pure: which chips this pin earns, in a fixed order. */
export function pinInsightChips(i: PinChipInput): PinChip[] {
  const out: PinChip[] = []
  if (i.scarcityPct != null && Number.isFinite(i.scarcityPct) && i.scarcityPct > 0) {
    out.push({ key: "scarcity", href: "/insights/pinnacle-scarcity", label: `${Math.round(i.scarcityPct)}% scarcer than its variant family →` })
  }
  if (i.listed != null && i.collectorHeld != null && i.collectorHeld >= SQUEEZE_MIN_HELD) {
    const pct = (100 * i.listed) / i.collectorHeld
    if (pct <= SQUEEZE_MAX_PCT) {
      out.push({
        key: "squeeze",
        href: "/insights/pinnacle-squeeze",
        label: i.listed === 0
          ? `None of ${i.collectorHeld.toLocaleString("en-US")} collector-held copies listed →`
          : `Only ${i.listed} of ${i.collectorHeld.toLocaleString("en-US")} collector-held copies listed →`,
      })
    }
  }
  if (i.burned != null && i.burned > 0) {
    const pct = i.totalMinted != null && i.totalMinted > 0 ? (100 * i.burned) / i.totalMinted : null
    if (i.burned >= BURN_MIN_COPIES || (i.burned >= 2 && pct != null && pct >= BURN_MIN_PCT)) {
      const share = pct != null && pct >= 1 && pct <= 100 ? `, ${Math.round(pct)}% of the mint` : ""
      out.push({ key: "burned", href: "/insights/pinnacle-burns", label: `${i.burned.toLocaleString("en-US")} copies burned since Dec 10${share} →` })
    }
  }
  if (i.sweepers != null && i.sweepers > 0) {
    out.push({ key: "hot", href: "/disney-pinnacle/hot-floors", label: `Bought in bulk by ${i.sweepers} ${i.sweepers === 1 ? "collector" : "collectors"} this week →` })
  }
  if (i.specialSerial && Number.isFinite(i.specialSerial.priceUsd) && i.specialSerial.priceUsd > 0) {
    const s = i.specialSerial
    out.push({ key: "serial", href: "/insights/pinnacle-serial-premiums", label: `${s.perfect ? `Perfect serial #${s.serial}` : "#1"} sold for ${usd(s.priceUsd)} →` })
  }
  const recent = (i.packPulls ?? []).find(
    (p) => p.first_opened_at != null && Date.parse(p.first_opened_at) >= PACK_REALITY_SINCE_MS && isPackRealityDrop(p.dist_id, p.title),
  )
  if (recent) {
    out.push({ key: "pack", href: "/insights/pinnacle-pack-reality", label: `Pulled from ${recent.title ?? "a recent drop"} — did the pack pay? →` })
  }
  return out
}
