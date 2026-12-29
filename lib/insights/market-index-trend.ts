// lib/insights/market-index-trend.ts
//
// The RPC Index's price level and 30-day change, shared by the boards (MarketIndexClient) and their OG cards.
// PURE — no imports — because a client component reads it.
//
// ⚠ 2026-12-28: both used to compare ONE day's median with ONE other day's. Top Shot Ultimate read "+809% 30d" (one
// $2,499 sale against one $275 sale of a different Moment) and Disney Pinnacle Open "+100%" (a single $2 day after
// six $1 days). A level is now the sales-weighted median of the daily medians over 7 days, and a change is printed
// only when both 7-day windows hold MIN_WINDOW_SALES.

export const TREND_WINDOW_DAYS = 7
export const TREND_LOOKBACK_DAYS = 30
export const MIN_WINDOW_SALES = 20

export type TrendDay = { d: string; median: number; sales: number }

function addDays(d: string, n: number): string {
  return new Date(Date.parse(`${d.slice(0, 10)}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
}

/** The 7-day price ending on `end` (inclusive): sales-weighted median of the daily medians. Null when nothing sold. */
export function windowLevel(days: readonly TrendDay[], end: string): { level: number | null; sales: number } {
  const start = addDays(end, -(TREND_WINDOW_DAYS - 1))
  const inWindow = days.filter((x) => x.sales > 0 && x.d >= start && x.d <= end).sort((a, b) => a.median - b.median)
  const sales = inWindow.reduce((n, x) => n + x.sales, 0)
  if (sales === 0) return { level: null, sales: 0 }
  let seen = 0
  for (const [i, x] of inWindow.entries()) {
    seen += x.sales
    if (seen * 2 === sales && inWindow[i + 1]) return { level: (x.median + inWindow[i + 1].median) / 2, sales }
    if (seen * 2 > sales) return { level: x.median, sales }
  }
  return { level: inWindow[inWindow.length - 1].median, sales }
}

/** A tier's latest 7-day price and its change against the 7 days ending 30 days earlier. */
export function tierTrend(days: readonly TrendDay[], latestDate: string | null): { level: number | null; change30d: number | null } {
  if (!latestDate) return { level: null, change30d: null }
  const now = windowLevel(days, latestDate)
  const prior = windowLevel(days, addDays(latestDate, -TREND_LOOKBACK_DAYS))
  const enough = now.sales >= MIN_WINDOW_SALES && prior.sales >= MIN_WINDOW_SALES
  const change30d = enough && now.level != null && prior.level ? ((now.level - prior.level) / prior.level) * 100 : null
  return { level: now.level, change30d }
}
