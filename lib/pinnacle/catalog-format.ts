// lib/pinnacle/catalog-format.ts
//
// Pure catalog-field formatters for the Disney Pinnacle moment page
// (app/pinnacle/moment/[id]/page.tsx). Lifted inline so the jsonb-array parse
// path is unit-tested. Byte-identical to the page's inline copy; the page
// imports this.

import { dedupeLabelParts } from "@/lib/format"

// materials/effects come back as jsonb/text arrays (e.g. '["GOLD"]',
// '["LED GLITCH"]'). Render them as plain joined text rather than raw JSON.
// A malformed JSON string is shown as-is (never throws); a plain (non-"[")
// string passes through; genuine repeats are de-duplicated (first occurrence
// wins, order preserved) so ["LED MARQUEE","LED MARQUEE"] renders once.
export function fmtList(v: string | string[] | null | undefined): string {
  if (v == null) return "—"
  let arr: unknown = v
  if (typeof v === "string") {
    const s = v.trim()
    if (s === "") return "—"
    if (s.startsWith("[")) {
      try { arr = JSON.parse(s) } catch { return s }
    } else {
      return s
    }
  }
  if (Array.isArray(arr)) {
    const cleaned = dedupeLabelParts(arr.map((x) => String(x)))
    return cleaned.length ? cleaned.join(", ") : "—"
  }
  return String(arr)
}

/**
 * The pin page's "Scarcity vs variant" card (2026-12-20, visitor check). A pin minted at the
 * variant average read "0% rarer than variant avg"; within half a point either side it is the
 * same. "More common" is unbounded as a percent (6.6x the average read as -559.2%), so it is a
 * multiple of the average instead.
 */
export function scarcityVsVariant(
  scarcityPct: number | null | undefined,
  totalMinted: number | null | undefined,
  variantAvgMint: number | null | undefined,
): { value: string; sub: string | null } {
  if (scarcityPct == null || !Number.isFinite(scarcityPct)) return { value: "—", sub: null }
  if (Math.abs(scarcityPct) < 0.5) return { value: "Even", sub: "same as variant avg" }
  if (scarcityPct > 0) return { value: `${scarcityPct.toFixed(0)}%`, sub: "rarer than variant avg" }
  const mult = totalMinted && variantAvgMint ? totalMinted / variantAvgMint : 1 - scarcityPct / 100
  return { value: `${mult.toFixed(1)}×`, sub: "more common than variant avg" }
}
