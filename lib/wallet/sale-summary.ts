// lib/wallet/sale-summary.ts
//
// What a wallet sold in the last 30 days, and what it made on the sales whose cost is known (2026-12-31).
// The rows and their costs are the ones Transaction History shows (get_wallet_transaction_history + attachSaleCosts),
// so the total and the list cannot disagree. Read newest first, MAX_PAGES pages at most: one saved wallet sells 4,000+
// Moments a month, and for it the summary covers the newest 1,000 and says so (`capped`).
//
// ⛔ Profit covers only sales with a known dollar cost, and `priced` says how many. If any cost could not be read there is
// no profit figure at all: a sum over part of the sales reads as the whole.

import { boundedRead } from "@/lib/api/bounded-read"
import { attachSaleCosts, saleProfit, type CostableEvent } from "@/lib/wallet/sale-costs"

export const SUMMARY_DAYS = 30
const PAGE = 200 // the function's own cap
const MAX_PAGES = 5

export interface SaleSummary {
  days: number
  sales: number
  sold_usd: number
  /** Sales with a known dollar cost. NULL (with paid and profit) when some costs could not be read. */
  priced: number | null
  paid_usd: number | null
  profit_usd: number | null
  costs_failed: boolean
  /** More sales than were read: these are the newest `sales` of them, not all 30 days. */
  capped: boolean
}

const cents = (n: number) => Math.round(n * 100) / 100

export function summarizeSales(events: CostableEvent[], costsFailed: boolean, capped: boolean): SaleSummary {
  let sold = 0, paid = 0, profit = 0, priced = 0
  for (const e of events) {
    const amount = e.amount_usd == null ? NaN : Number(e.amount_usd)
    if (Number.isFinite(amount)) sold += amount
    const p = saleProfit(e)
    if (p == null) continue
    priced += 1
    profit += p
    paid += e.cost?.usd ?? 0
  }
  return {
    days: SUMMARY_DAYS, sales: events.length, sold_usd: cents(sold),
    priced: costsFailed ? null : priced, paid_usd: costsFailed ? null : cents(paid), profit_usd: costsFailed ? null : cents(profit),
    costs_failed: costsFailed, capped,
  }
}

/** THROWS the read error when a page of sales fails: a shorter list is not the answer. `budgetMs` covers every page. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readSaleSummary(sb: any, wallet: string, budgetMs: number, now: number = Date.now()): Promise<SaleSummary> {
  const since = now - SUMMARY_DAYS * 86_400_000
  const deadline = Date.now() + budgetMs
  const events: CostableEvent[] = []
  let capped = true
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await boundedRead(
      sb.rpc("get_wallet_transaction_history", { p_wallet: wallet, p_limit: PAGE, p_offset: page * PAGE, p_kind: "sells" }),
      "wallet/sale-summary/sells", Math.max(1, deadline - Date.now()))
    if (error) throw error
    const got: CostableEvent[] = Array.isArray(data?.events) ? data.events : []
    const recent = got.filter((e) => e.occurred_at != null && new Date(e.occurred_at).getTime() >= since)
    events.push(...recent)
    if (got.length < PAGE || recent.length < got.length) { capped = false; break }
  }
  const costs = await attachSaleCosts(sb, wallet, events)
  return summarizeSales(costs.events, costs.failed, capped)
}
