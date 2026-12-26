// lib/concierge/topshot-rewards-store.ts
//
// The concierge's read of the Top Shot rewards store board (/insights/topshot-rewards-store, 2026-12-24). Same readers as the
// page. A failed read is an ERROR payload, never an empty store; missing totals are null with a note.

import { safeApiError } from "@/lib/api-error"
import { coverageText, fetchStoreRows, fetchStoreSummary, storeEditionHref, type StoreClient, type StoreSort } from "@/lib/insights/topshot-rewards-store"
import { errorKeepingCode } from "@/lib/error-keeping-code"

/** The board tool's shared `list` vocabulary → this board's sorts. */
function sortFor(list: unknown): StoreSort {
  return list === "latest" ? "recent" : list === "sold" ? "bought" : "value"
}

export async function readTopShotRewardsStoreForConcierge(db: StoreClient, input: { list?: unknown; limit: number }): Promise<string> {
  try {
    const sort = sortFor(input.list)
    const [rows, totals] = await Promise.all([fetchStoreRows(db, sort, input.limit), fetchStoreSummary(db)])
    if (!rows.data) throw errorKeepingCode(rows.error, "rewards store read failed")
    return JSON.stringify({
      status: "ok",
      board: "topshot_rewards_store",
      url: "/insights/topshot-rewards-store",
      window: "last 7 days",
      sorted_by: sort,
      totals: totals.data
        ? {
            moments_sold: totals.data.sold_7d, trade_tickets_spent: totals.data.tickets_7d, collectors: totals.data.buyers_7d,
            usd_of_moment_per_ticket_middle: totals.data.usd_per_ticket_mid, coverage: coverageText(totals.data),
          }
        : null,
      ...(totals.data ? {} : { totals_note: "The totals could not be read; say so." }),
      rows: rows.data.map((r) => ({
        moment: r.player_name ?? r.team_name, set: r.set_name, printing: r.printing, tier: r.tier, circulation: r.circulation_count,
        trade_tickets: r.tickets, trade_tickets_low: r.tickets_low, trade_tickets_high: r.tickets_high, sold: r.sold_7d,
        last_sold_pt: new Date(r.last_sold_at).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
        lowest_ask_usd: r.low_ask, average_recent_sale_usd: r.avg_sale, usd_of_moment_per_ticket: r.usd_per_ticket, page: storeEditionHref(r.external_id),
      })),
      how_to_read: "Prices other collectors PAID in Top Shot's rewards store, in Trade Tickets. Each collector's shelf is personal and changes daily: NEVER say a Moment is available to them, tell them to check their own shelf in Top Shot. usd_of_moment_per_ticket is the lower of lowest ask and average recent sale divided by the tickets, before fees; tickets cannot be sold. Packs are not covered: Top Shot does not publish which packs were bought. If coverage is set, the totals are a floor.",
    })
  } catch (err) {
    return JSON.stringify({ status: "error", message: safeApiError(err, "The rewards store board could not be loaded").error })
  }
}
