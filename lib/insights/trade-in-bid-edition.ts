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
