// lib/insights/topshot-rewards-store.ts
//
// "What a Trade Ticket buys" (/insights/topshot-rewards-store, 2026-12-24): single Moments collectors bought in Top Shot's
// rewards store in the last 7 days, the ticket price, and what each is worth today. Shared by the page, the public API and
// the concierge. Source: Top Shot's own store sales (Atlas ListStorefrontSales), recorded by run_topshot_store_sales_lane();
// views v_insights_topshot_store + _summary (migration 20261225052524).
//
// ── HONESTY ────────────────────────────────────────────────────────────────
//   · These are prices somebody PAID. A collector's own shelf is personal and changes daily, so a row is not an offer.
//   · A ticket price is a count, never dollars. Tickets cannot be sold.
//   · Worth = the lower of the lowest ask and the average of the last 10 sales; one of them missing = "—", never $0.
//   · The recorder walks the catalogue over days: `editions_read` of `editions_total` is said until it has been round once.

export const STORE_SORTS = ["value", "bought", "recent"] as const
export type StoreSort = (typeof STORE_SORTS)[number]
export const STORE_LIST_SIZE = 60

export type StoreRow = {
  external_id: string
  player_name: string | null
  team_name: string | null
  set_name: string | null
  printing: string
  tier: string | null
  circulation_count: number | null
  tickets: number
  tickets_low: number
  tickets_high: number
  sold_7d: number
  last_sold_at: string
  low_ask: number | null
  avg_sale: number | null
  worth_usd: number | null
  usd_per_ticket: number | null
}
export type StoreSummary = {
  sold_7d: number
  tickets_7d: number
  buyers_7d: number
  editions_7d: number
  usd_per_ticket_mid: number | null
  last_sold_at: string | null
  editions_read: number
  editions_total: number
}

type Result = { data: unknown; error: { message: string } | null }
type Query = PromiseLike<Result> & {
  select: (cols: string) => Query
  order: (col: string, opts: { ascending: boolean; nullsFirst?: boolean }) => Query
  limit: (n: number) => Query
}
export type StoreClient = { from: (table: string) => Query }

const COLS =
  "external_id,player_name,team_name,set_name,printing,tier,circulation_count,tickets,tickets_low,tickets_high,sold_7d,last_sold_at,low_ask,avg_sale,worth_usd,usd_per_ticket"

function num(v: unknown): number | null {
  if (v == null || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null)
const positive = (v: unknown): number | null => {
  const n = num(v)
  return n != null && n > 0 ? n : null
}

export function parseStoreSort(v: unknown): StoreSort {
  return STORE_SORTS.find((s) => s === v) ?? "value"
}

/** null = a row that cannot be shown (no edition, no price, no sale time). */
export function normalizeStoreRow(raw: Record<string, unknown>): StoreRow | null {
  const external_id = str(raw.external_id)
  const tickets = positive(raw.tickets)
  const sold = positive(raw.sold_7d)
  const last = str(raw.last_sold_at)
  if (!external_id || tickets == null || sold == null || !last) return null
  return {
    external_id, tickets, sold_7d: sold, last_sold_at: last,
    player_name: str(raw.player_name), team_name: str(raw.team_name), set_name: str(raw.set_name),
    printing: str(raw.printing) ?? "Standard", tier: str(raw.tier), circulation_count: positive(raw.circulation_count),
    tickets_low: positive(raw.tickets_low) ?? tickets, tickets_high: positive(raw.tickets_high) ?? tickets,
    low_ask: positive(raw.low_ask), avg_sale: positive(raw.avg_sale), worth_usd: positive(raw.worth_usd),
    usd_per_ticket: positive(raw.usd_per_ticket),
  }
}

export async function fetchStoreRows(db: StoreClient, sort: StoreSort, limit = STORE_LIST_SIZE): Promise<{ data: StoreRow[] | null; error: { message: string } | null }> {
  let q = db.from("v_insights_topshot_store").select(COLS)
  if (sort === "value") q = q.order("usd_per_ticket", { ascending: false, nullsFirst: false }).order("sold_7d", { ascending: false })
  if (sort === "bought") q = q.order("sold_7d", { ascending: false }).order("last_sold_at", { ascending: false })
  if (sort === "recent") q = q.order("last_sold_at", { ascending: false })
  const { data, error } = await q.order("external_id", { ascending: true }).limit(limit)
  if (error || !Array.isArray(data)) return { data: null, error: error ?? { message: "rewards store read returned no rows array" } }
  return { data: data.map((r) => normalizeStoreRow(r as Record<string, unknown>)).filter((r): r is StoreRow => r != null), error: null }
}

export async function fetchStoreSummary(db: StoreClient): Promise<{ data: StoreSummary | null; error: { message: string } | null }> {
  const { data, error } = await db
    .from("v_insights_topshot_store_summary")
    .select("sold_7d,tickets_7d,buyers_7d,editions_7d,usd_per_ticket_mid,last_sold_at,editions_read,editions_total")
    .limit(1)
  const raw = Array.isArray(data) ? (data[0] as Record<string, unknown> | undefined) : undefined
  if (error || !raw) return { data: null, error: error ?? { message: "rewards store summary returned no row" } }
  const n = (k: string) => num(raw[k])
  const [sold, tickets, buyers, editions, read, total] = [n("sold_7d"), n("tickets_7d"), n("buyers_7d"), n("editions_7d"), n("editions_read"), n("editions_total")]
  if (sold == null || tickets == null || buyers == null || editions == null || read == null || total == null) {
    return { data: null, error: { message: "rewards store summary row is incomplete" } }
  }
  return {
    data: {
      sold_7d: sold, tickets_7d: tickets, buyers_7d: buyers, editions_7d: editions, editions_read: read, editions_total: total,
      usd_per_ticket_mid: positive(raw.usd_per_ticket_mid), last_sold_at: str(raw.last_sold_at),
    },
    error: null,
  }
}

export function storeEditionHref(externalId: string): string {
  return `/nba-top-shot/edition/${encodeURIComponent(externalId)}`
}
export function ticketsText(n: number): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? "ticket" : "tickets"}`
}
/** "$0.21 a ticket"; null when the Moment's worth is not known. */
export function perTicketText(r: Pick<StoreRow, "usd_per_ticket">): string | null {
  return r.usd_per_ticket != null ? `$${r.usd_per_ticket.toFixed(2)}` : null
}
/** "38 to 50 tickets this week" when the store charged more than one price. */
export function priceRangeText(r: Pick<StoreRow, "tickets_low" | "tickets_high">): string | null {
  return r.tickets_low < r.tickets_high ? `${r.tickets_low.toLocaleString("en-US")} to ${ticketsText(r.tickets_high)} this week` : null
}
/** Said until every edition has been read once; after that the totals are the store's. */
export function coverageText(s: Pick<StoreSummary, "editions_read" | "editions_total">): string | null {
  if (s.editions_total <= 0 || s.editions_read >= s.editions_total) return null
  return `RPC started recording store sales on December 24, 2026 and has read ${s.editions_read.toLocaleString("en-US")} of ${s.editions_total.toLocaleString("en-US")} editions so far, so the store sold at least this much.`
}
