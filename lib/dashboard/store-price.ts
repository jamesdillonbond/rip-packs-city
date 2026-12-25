// lib/dashboard/store-price.ts
//
// What a Top Shot rewards store purchase was paid with (get_wallet_transaction_history: store_price, store_currency).
// A count of Trade Tickets or points. Neither can be sold, so the count is what the timeline shows.

/** "63 tickets" for a rewards store purchase: what was paid, not the dollar estimate behind the cost basis. */
export function storePriceText(e: { method?: string | null; store_price?: number | string | null; store_currency?: string | null }): string | null {
  if (e.method !== "store_purchase" || e.store_price == null) return null
  const n = Number(e.store_price)
  const unit = e.store_currency === "tickets" ? "ticket" : e.store_currency === "points" ? "point" : null
  if (!Number.isFinite(n) || n <= 0 || !unit) return null
  return `${n.toLocaleString("en-US")} ${unit}${n === 1 ? "" : "s"}`
}
