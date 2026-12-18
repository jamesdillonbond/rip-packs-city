// lib/insights/trade-in-bid-edition.ts
//
// SERVER-ONLY: one Top Shot edition's trade-in AUCTION bid value for the edition page (2026-12-11). Reads
// public.topshot_trade_in_bid_values (see lib/insights/trade-in-bid-board.ts for the rule) by its primary key, bounded by
// withBoardBudget so a slow read cannot hold the page. Never throws. Three states, never two:
//   { kind: "failed" }      the read failed or timed out — the section renders nothing (it is decorative)
//   { kind: "absent" }      not computed yet (the seed) — nothing renders
//   { kind: "none", … }     computed: no qualifying sale in a year — the page says it cannot be committed
//   { kind: "value", … }    computed with a bid value

import { supabaseAdmin } from "@/lib/supabase"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { normalizeOfficialValues } from "@/lib/insights/trade-in-open-auctions"

export type EditionBidRead =
  | { kind: "failed" }
  | { kind: "absent" }
  | { kind: "none"; computedAt: string | null }
  | { kind: "value"; bid: number; sales: number; lastSaleAt: string | null; computedAt: string | null }

export function toEditionBidRead(data: unknown, error: unknown): EditionBidRead {
  if (error) return { kind: "failed" }
  if (!data || typeof data !== "object") return { kind: "absent" }
  const r = data as Record<string, unknown>
  const computedAt = typeof r.computed_at === "string" ? r.computed_at : null
  const bid = r.bid_value == null ? null : Number(r.bid_value)
  if (bid == null || !Number.isFinite(bid) || bid <= 0) return { kind: "none", computedAt }
  const sales = Number(r.n_sales)
  return {
    kind: "value",
    bid,
    sales: Number.isFinite(sales) ? sales : 0,
    lastSaleAt: typeof r.last_sale_at === "string" ? r.last_sale_at : null,
    computedAt,
  }
}

export async function readEditionTradeInBid(editionId: string): Promise<EditionBidRead> {
  try {
    const res = await withBoardBudget(
      Promise.resolve(
        supabaseAdmin
          .from("topshot_trade_in_bid_values")
          .select("bid_value, n_sales, last_sale_at, computed_at")
          .eq("edition_id", editionId)
          .maybeSingle(),
      ),
      "edition-trade-in-bid",
    )
    return toEditionBidRead(res.data, res.error)
  } catch {
    return { kind: "failed" }
  }
}

// ── 2026-12-18: Top Shot's OWN value for this edition in a trade-in auction that is open now ─────────────────────
// public.get_topshot_open_auction_values (lib/insights/trade-in-open-auctions.ts has the rules: a stale auction
// list or a price row dropped from the eligible list answers nothing). Three states, never two:
//   { kind: "failed" }  the read failed, timed out or came back in the wrong shape — nothing renders
//   { kind: "none" }    read ok: this edition is not eligible in an auction open now (or none is open) — nothing renders
//   { kind: "value" }   Top Shot's value, the auction's title and when it closes
// It is a fact Top Shot publishes, not an estimate; it sits beside RPC's estimate, never replaces it.

export type EditionOfficialRead =
  | { kind: "failed" }
  | { kind: "none" }
  | { kind: "value"; value: number; auctionTitle: string | null; closesAt: string | null; valuesReadAt: string | null }

export function toEditionOfficialRead(data: unknown, error: unknown, editionId: string, nowMs: number): EditionOfficialRead {
  if (error) return { kind: "failed" }
  const map = normalizeOfficialValues(data)
  if (!map) return { kind: "failed" }
  const hit = map[editionId]
  if (!hit) return { kind: "none" }
  // The reader already drops an ended auction; this is the same rule for an answer that sat in a cache.
  if (hit.closes_at) {
    const end = Date.parse(hit.closes_at)
    if (Number.isFinite(end) && end <= nowMs) return { kind: "none" }
  }
  return { kind: "value", value: hit.official_value, auctionTitle: hit.auction_title, closesAt: hit.closes_at, valuesReadAt: hit.values_read_at }
}

export async function readEditionOfficialValue(editionId: string): Promise<EditionOfficialRead> {
  try {
    const res = await withBoardBudget(
      Promise.resolve(supabaseAdmin.rpc("get_topshot_open_auction_values", { p_edition_ids: [editionId] })),
      "edition-trade-in-official",
    )
    return toEditionOfficialRead(res.data, res.error, editionId, Date.now())
  } catch {
    return { kind: "failed" }
  }
}

/**
 * What the edition page's "Trade-in auction value" section prints. With Top Shot's own value on the page, RPC's
 * "no bid value … cannot be committed" sentence is NOT printed: Top Shot is taking the edition, so it would be false.
 * `any: false` = render no section at all (both reads failed / absent / not eligible).
 */
export function tradeInSectionShows(read: EditionBidRead, official: EditionOfficialRead): { official: boolean; estimate: boolean; none: boolean; any: boolean } {
  const showOfficial = official.kind === "value"
  const estimate = read.kind === "value"
  const none = read.kind === "none" && !showOfficial
  return { official: showOfficial, estimate, none, any: showOfficial || estimate || none }
}
