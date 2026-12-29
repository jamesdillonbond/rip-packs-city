// lib/analytics/market-period.ts
//
// The collection Analytics tab's time window (2026-12-06).
//
// WHY: the tab asked /api/market-analytics for `period=30d` and nothing else. On a market that clears about one
// sale a month (UFC Strike on Aptos: 0 sales in the 30 days to 12-06, 14 in 90, 4,343 since 1 January) every sales
// panel read "No data" — true for 30 days, and useless, while RPC held a year of sales one parameter away. The API
// has always accepted 90d and ytd.
//
// THE RULE, derived, not keyed per collection: the window is the collector's pick when they made one; otherwise
// 30 days, widened once the 30-day answer itself comes back thin (< THIN_30D_SALES sales). A collection that turns
// busy narrows itself again with nobody editing a list.
//
// 2026-12-29: it widened to the year to date, always. On January 1 the year to date is a few hours, so "widening"
// would have NARROWED UFC Strike (28 sales in 30 days, read 12-29) to an empty tab from 4 PM PT on December 31 until
// the spring. It widens to whichever of the year to date and 90 days is longer.

export const MARKET_PERIODS = ["30d", "90d", "ytd"] as const
export type MarketPeriod = (typeof MARKET_PERIODS)[number]

/** Same threshold the tab's "thin-volume" notice has used since D12. */
export const THIN_30D_SALES = 50

export function isMarketPeriod(v: unknown): v is MarketPeriod {
  return typeof v === "string" && (MARKET_PERIODS as readonly string[]).includes(v)
}

const DAY_MS = 24 * 60 * 60 * 1000

/** The longer of "this year so far" and 90 days. Years turn at midnight UTC, as the API's do on the server. */
export function widenedMarketPeriod(now: Date = new Date()): MarketPeriod {
  const daysThisYear = (now.getTime() - Date.UTC(now.getUTCFullYear(), 0, 1)) / DAY_MS
  return daysThisYear > 90 ? "ytd" : "90d"
}

/**
 * `picked` is the collector's own choice (null = none yet); `thinAt30` is true only once a SUCCESSFUL 30-day read
 * for this collection returned fewer than THIN_30D_SALES sales. A failed or pending read is not thin.
 */
export function effectiveMarketPeriod(
  picked: MarketPeriod | null,
  thinAt30: boolean,
  now: Date = new Date(),
): MarketPeriod {
  return picked ?? (thinAt30 ? widenedMarketPeriod(now) : "30d")
}

/** A 30-day answer is thin only when it is an answer: a number, below the threshold. */
export function isThinThirtyDayAnswer(period: unknown, totalSales: unknown): boolean {
  return period === "30d" && typeof totalSales === "number" && Number.isFinite(totalSales) && totalSales < THIN_30D_SALES
}

export interface MarketPeriodPhrases {
  /** Selector chip. */
  chip: string
  /** After "vs " on a KPI change badge. */
  versus: string
  /** After "Marketplace Breakdown / ". */
  heading: string
  /** Completes "No marketplace activity ". */
  emptyTail: string
}

export function marketPeriodPhrases(period: string): MarketPeriodPhrases {
  if (period === "ytd") {
    return { chip: "This year", versus: "the same span before", heading: "year to date", emptyTail: "this year" }
  }
  if (period === "90d") {
    return { chip: "90D", versus: "prev 90d", heading: "last 90 days", emptyTail: "in the last 90d" }
  }
  // 30d, and any period string this tab does not offer: say exactly what the API said.
  return { chip: period === "30d" ? "30D" : period, versus: `prev ${period}`, heading: `last ${period}`, emptyTail: `in the last ${period}` }
}
