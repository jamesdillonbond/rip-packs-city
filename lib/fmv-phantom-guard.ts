// lib/fmv-phantom-guard.ts
//
// Source-side mirror of the fmv_snapshots_block_phantoms_trg trigger.
// Phantom condition: fmv_usd > 10000 AND NOT (confidence === 'HIGH' AND sales_count_30d >= 3).
// When the condition is true on a row about to be written into fmv_snapshots,
// we null fmv_usd, asp_usd, and floor_price_usd before the INSERT so the
// trigger no longer needs to intercept the row. The trigger stays in place as
// a defensive backstop for any future write path that forgets this guard.
//
// Test cases (asserted in fmv-phantom-guard.test.ts logic comments):
//   1. { fmv_usd: 50,     confidence: 'HIGH', sales_count_30d: 5 } → unchanged
//   2. { fmv_usd: 500000, confidence: 'LOW',  sales_count_30d: 0 } → fmv/wap/floor nulled
//   3. { fmv_usd: 15000,  confidence: 'HIGH', sales_count_30d: 3 } → unchanged (legitimate rare-card)
//   4. { fmv_usd: 15000,  confidence: 'HIGH', sales_count_30d: 2 } → fmv/wap/floor nulled
//   5. { fmv_usd: null,   confidence: 'LOW',  sales_count_30d: 0 } → unchanged (already null; applyAllFmvGuards
//      then relabels it NO_DATA via applyNoPriceNoLabel)
//   A nulled phantom is labelled NO_DATA (2026-12-16), matching the trigger.

export function isFmvPhantom(row: {
  fmv_usd: number | null | undefined
  confidence: string | null | undefined
  sales_count_30d: number | null | undefined
}): boolean {
  const fmv = typeof row.fmv_usd === "number" ? row.fmv_usd : null
  if (fmv === null || !(fmv > 10000)) return false
  const isHighWithSales =
    row.confidence === "HIGH" && (row.sales_count_30d ?? 0) >= 3
  return !isHighWithSales
}

export function applyPhantomGuard<T extends Record<string, unknown>>(row: T): T {
  const fmv = typeof row.fmv_usd === "number" ? row.fmv_usd : null
  if (fmv === null || !(fmv > 10000)) return row
  const conf = typeof row.confidence === "string" ? row.confidence : null
  const sales30 =
    typeof row.sales_count_30d === "number" ? row.sales_count_30d : 0
  if (conf === "HIGH" && sales30 >= 3) return row

  console.warn(
    `[FMV-PHANTOM-GUARD] Nulled phantom snapshot — ` +
      `edition_id=${String(row.edition_id ?? "unknown")} ` +
      `fmv_usd=${fmv} ` +
      `asp_usd=${row.asp_usd ?? "null"} ` +
      `floor_price_usd=${row.floor_price_usd ?? "null"} ` +
      `confidence=${conf ?? "null"} ` +
      `sales_count_30d=${sales30}`,
  )

  return {
    ...row,
    fmv_usd: null,
    asp_usd: null,
    floor_price_usd: null,
    // 2026-12-16 (deep-audit C-3): the label goes with the price, as the DB trigger has done since
    // 20261215214802. This guard runs BEFORE the insert, so the trigger never saw these rows: it is
    // why post-fix snapshots still landed as MEDIUM/LOW with no price, and why fmv_phantom_attempts
    // went quiet after 11-26.
    confidence: "NO_DATA",
  } as T
}

// Source-side mirror of the SQL apply_fmv_thin_sales_guard cleanup. A
// sales-derived snapshot with fmv_usd > 200 and zero 30-day sales is, by
// definition, not backed by recent evidence — mark it STALE proactively at
// write time so the post-pass guard has nothing to clean up later.
//
// ASK_ONLY is exempt: it is an explicitly ask-derived label (priced from a
// live TS marketplace ask × 0.90, never from sales), so it is already honest
// about having no recent sales. Re-flagging it STALE would defeat the
// fmv-recalc source fix that prefers a fresh ask over a stale WAP for editions
// whose only sales are 60+ days old (Step 5b + Step 5 backfill). Without this
// exemption, every ASK_ONLY row above ~$222 (low_ask ≥ ~$247) would be flipped
// back to STALE the instant it was written.
//
// Test cases:
//   1. { fmv_usd: 250, sales_count_30d: 0, confidence: 'LOW'      } → confidence='STALE'
//   2. { fmv_usd: 250, sales_count_30d: 5, confidence: 'MEDIUM'   } → unchanged
//   3. { fmv_usd: 50,  sales_count_30d: 0, confidence: 'LOW'      } → unchanged (under threshold)
//   4. { fmv_usd: 250, sales_count_30d: 0, confidence: 'HIGH'     } → unchanged (HIGH never downgrades — caller already broke an invariant)
//   5. { fmv_usd: 850, sales_count_30d: 0, confidence: 'ASK_ONLY' } → unchanged (honest ask-derived label)

const STALE_FMV_THRESHOLD_USD = 200

export function applyStaleGuard<T extends Record<string, unknown>>(row: T): T {
  const fmv = typeof row.fmv_usd === "number" ? row.fmv_usd : null
  if (fmv === null || !(fmv > STALE_FMV_THRESHOLD_USD)) return row
  const sales30 =
    typeof row.sales_count_30d === "number" ? row.sales_count_30d : null
  if (sales30 === null || sales30 > 0) return row
  const conf = typeof row.confidence === "string" ? row.confidence : null
  if (conf === "HIGH") return row
  if (conf === "STALE") return row
  if (conf === "ASK_ONLY") return row
  return { ...row, confidence: "STALE" } as T
}

// Convenience wrapper. Both guards are independent and idempotent —
// composing them lets fmv-recalc's many call sites pass through a single
// helper rather than nest applyStaleGuard(applyPhantomGuard(...)) at
// every push site.
export function applyAllFmvGuards<T extends Record<string, unknown>>(row: T): T {
  return applyNoPriceNoLabel(applyStaleGuard(applyPhantomGuard(row)))
}

// A snapshot with no FMV carries no confidence (deep-audit C-3, 2026-12-16). fmv-recalc's
// stale-touch re-stamp copies the previous snapshot forward; when that row was a pre-fix
// "MEDIUM with no price" it re-wrote the null AND the label every day, so the fossil never
// cleared on recompute (Top Shot 021dec40…: MEDIUM / NULL re-stamped 12-13, 12-14, 12-15, 12-16).
// A confidence count reads such a row as priced. Same withdrawn shape as the phantom trigger,
// fmv_snapshots_cap_ufc_to_aptos_ask and the cold-tail writer: NULL / NO_DATA.
//
// Only an explicit null is relabelled. A row with no fmv_usd key at all is left alone, since
// that is not a snapshot this helper was asked to judge.
export function applyNoPriceNoLabel<T extends Record<string, unknown>>(row: T): T {
  if (!("fmv_usd" in row) || row.fmv_usd !== null) return row
  if (row.confidence === "NO_DATA") return row
  return { ...row, confidence: "NO_DATA" } as T
}

// Ask-ceiling (Trevor, 2026-08-07): a non-special-serial edition's FMV must
// never exceed the cheapest CURRENT ask for that (sub)edition. You cannot have
// a "fair value" above what the moment can be bought for right now — an FMV of
// $46 on an edition whose cheapest live listing is $23 is a confident wrong
// number that manufactures fake "deals". This is a pure min() cap: it can only
// LOWER an overstated base FMV toward a real listed price, never raise it.
//
// SCOPE: the edition-level (base / typical) fmv_usd only — the fmv-recalc value
// is computed over the typical-serial set (premium/low serials excluded), so it
// IS the non-special-serial base. Special-serial premiums are applied via serial
// multipliers downstream and remain exempt (a #1 legitimately trades above floor).
//
// `cheapestAsk` null / non-finite / <= 0 → no cap (edition has no live ask feed;
// most collections other than Top Shot fall here today). Self-healing: if a
// listing is a transient lowball it disappears from the ask feed and the next
// recalc restores the sales-derived value.
//
// Test cases (asserted in fmv-phantom-guard.test.ts):
//   1. capFmvAtCheapestAsk(46, 23)   → 23   (overstated base pulled to the floor ask)
//   2. capFmvAtCheapestAsk(20, 23)   → 20   (already at/under the ask — unchanged)
//   3. capFmvAtCheapestAsk(46, null) → 46   (no ask feed — unchanged)
//   4. capFmvAtCheapestAsk(46, 0)    → 46   (non-positive ask ignored)
//   5. capFmvAtCheapestAsk(46, 23.5) → 23.5 (exact ask, not rounded here)
export function capFmvAtCheapestAsk(fmvUsd: number, cheapestAsk: number | null | undefined): number {
  const ask =
    typeof cheapestAsk === "number" && Number.isFinite(cheapestAsk) && cheapestAsk > 0
      ? cheapestAsk
      : null
  return ask === null ? fmvUsd : Math.min(fmvUsd, ask)
}

