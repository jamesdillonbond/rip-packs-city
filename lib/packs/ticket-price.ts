// lib/packs/ticket-price.ts
//
// A Top Shot Trade Ticket pack's `retail_price_usd` is its TICKET COUNT, not dollars (10 = ten tickets, about $1.80).
// The database's pack_retail_usd(value, title) has said so since 2026-09-26, but pack_table_rows, get_pack_market_row,
// v_topshot_pack_market and get_pack_for_simulator hand the number on as it is, so about 40 pack pages read "Retail $10.00" and
// "trades 0.22× retail" and measured pulls against "the drop price ($10)" (found 2026-12-31). Every reader of those
// goes through here: no dollar retail, and no ratio against one.

const TICKET_TITLE = /trade ticket/i

export function isTicketPricedPack(title: string | null | undefined): boolean {
  return TICKET_TITLE.test(title ?? "")
}

type Titled = { title?: string | null }

/** The row with its dollar-retail fields blank when the pack is priced in Trade Tickets; otherwise the row itself. */
export function withoutTicketRetail<T extends Titled>(row: T): T {
  if (!isTicketPricedPack(row.title)) return row
  const out: Record<string, unknown> = { ...row }
  for (const k of ["retail_price_usd", "retail_price", "secondary_vs_retail_ratio"]) if (k in out) out[k] = null
  return out as T
}

/** How many tickets the pack costs, or null when it is not a ticket pack or the count is not on file. */
export function packTicketCount(title: string | null | undefined, retail: unknown, ticketPrice?: unknown): number | null {
  const own = Number(ticketPrice ?? NaN)
  if (Number.isInteger(own) && own > 0) return own
  if (!isTicketPricedPack(title)) return null
  const raw = Number(retail ?? NaN)
  // the older drops store it in 1e-8 units, like a dollar price
  const n = raw >= 1_000_000 ? raw / 1e8 : raw
  return Number.isInteger(n) && n > 0 ? n : null
}
