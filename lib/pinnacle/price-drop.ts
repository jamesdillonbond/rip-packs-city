// lib/pinnacle/price-drop.ts
//
// Disney Pinnacle PRICE DROP, for one pin (2026-12-06).
//
// A Pinnacle price is held to the pin's lowest live ask (the 12-02 ask cap), so "ask below FMV" is
// empty by construction. What a collector can act on is an ask well under what the pin has recently
// SOLD for. The Sniper lists those across the catalog (lib/sniper/pinnacle.ts, reading
// get_pinnacle_recent_sales_medians); this is the same rule for one pin, computed from the sales the
// pin page already holds, so the page can say it beside the floor ask.
//
// The rule, identical to the SQL reader's:
//   · the pin is priced from sales (HIGH / MEDIUM);
//   · 3 or more sales in the last 30 days, the newest within 14 days;
//   · the comparison is the MEDIAN of those sales — never the average: one $40 sale among five $1
//     sales made a $1 ask read "76% under";
//   · the ask is 10% or more under that median.
// ⛔ It answers null whenever it cannot see the whole 30-day window (the page reads the newest 25
// sales; a pin with more than that in 30 days is not judged from a truncated list). Null means "no
// claim", and the page then says nothing.

/** A deal against the published price needs 5%; a price drop against recent sales needs 10%. */
export const PINNACLE_MIN_PRICE_DISCOUNT_PCT = 5
export const PINNACLE_MIN_PRICE_DROP_PCT = 10
export const PINNACLE_PRICE_DROP_MIN_SALES = 3
export const PINNACLE_PRICE_DROP_WINDOW_DAYS = 30
export const PINNACLE_PRICE_DROP_RECENT_DAYS = 14

export interface PinPriceDrop {
  median_usd: number
  drop_pct: number
  sales_30d: number
}

const DAY_MS = 86_400_000

export function median(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  if (v.length === 0) return null
  const mid = Math.floor(v.length / 2)
  return v.length % 2 === 1 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}

export function pinPriceDrop(input: {
  /** The newest sales first, as the pin page reads them. */
  sales: Array<{ sale_price_usd: number | string | null; sold_at: string | null }>
  /** How many sales that read asked for; a full list may be truncated inside the window. */
  salesLimit: number
  floorAskUsd: number | null | undefined
  confidence: string | null | undefined
  nowMs: number
}): PinPriceDrop | null {
  const conf = String(input.confidence ?? "").toUpperCase()
  if (conf !== "HIGH" && conf !== "MEDIUM") return null
  const ask = Number(input.floorAskUsd)
  if (!(ask > 0)) return null
  const windowStart = input.nowMs - PINNACLE_PRICE_DROP_WINDOW_DAYS * DAY_MS
  const inWindow: Array<{ price: number; at: number }> = []
  for (const s of input.sales) {
    const at = s.sold_at ? Date.parse(s.sold_at) : NaN
    const price = Number(s.sale_price_usd)
    if (!Number.isFinite(at) || !(price > 0)) continue
    if (at > windowStart) inWindow.push({ price, at })
  }
  // The whole list is inside the window and the list is full: older in-window sales may be missing.
  if (input.sales.length >= input.salesLimit && inWindow.length >= input.sales.length) return null
  if (inWindow.length < PINNACLE_PRICE_DROP_MIN_SALES) return null
  const newest = Math.max(...inWindow.map((s) => s.at))
  if (!(newest > input.nowMs - PINNACLE_PRICE_DROP_RECENT_DAYS * DAY_MS)) return null
  const med = median(inWindow.map((s) => s.price))
  if (med == null || !(med > 0)) return null
  const drop = Math.round(((med - ask) / med) * 1000) / 10
  if (!(drop >= PINNACLE_MIN_PRICE_DROP_PCT)) return null
  return { median_usd: Math.round(med * 100) / 100, drop_pct: drop, sales_30d: inWindow.length }
}
