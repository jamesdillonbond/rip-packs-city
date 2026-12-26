// lib/insights/panini-new-collectors.ts
//
// Panini New Collectors (2026-12-11) — the Panini twin of Top Shot's New Collectors board. Reads the one-row
// table panini_new_collectors_board (rebuilt daily by pg_cron rpc-panini-new-collectors →
// refresh_panini_new_collectors(), ~18 s over panini_sales). Pure parse + a throwing fetch: the page and the
// JSON twin both call fetchPaniniNewCollectors; a failed read THROWS so neither can render "0 new collectors".
//
// Why MONTHS, not Top Shot's 7d / 30d / 90d windows: Panini sales reach RPC late (the walk reads each edition's
// sales page on rotation — measured 12-11: half of a month's sales arrive within ~1–4 weeks, a tail far longer,
// and a newly admitted product brings its whole history at once). A trailing 7-day window would read as a
// collapse that is only the lag. So every month carries `complete` (its last day is ≥ 45 days old) and the
// client marks the rest "still arriving"; repeat rates are withheld (null) until the window AND the lag passed.
//
// A "new collector" = a Panini username's FIRST marketplace purchase RPC has on record (records reach back to
// June 2021). Pack rips never appear in panini_sales, so a collector who only rips packs is not counted, and a
// buyer whose earlier purchases sit on a card RPC has not read yet counts as new in the month of the first one
// it has. Buyers are counted, never named (Panini counts-only rule, 10-21).

import { errorKeepingCode } from "@/lib/error-keeping-code"

export interface PaniniNCMonth {
  month: string // YYYY-MM-01 (PT month)
  complete: boolean
  new_buyers: number
  active_buyers: number
  returning_buyers: number
  market_usd: number
  new_usd: number
  median_first_buy: number | null
  repeat_30d_pct: number | null
  repeat_60d_pct: number | null
  repeat_90d_pct: number | null
  median_spend_90d: number | null
}

export interface PaniniNCGatewayProduct {
  name: string
  slug: string | null
  sport: string | null
  buyers: number
}

export interface PaniniNCGatewayPlayer {
  name: string
  buyers: number
}

export interface PaniniNCSpendMix {
  lt5: number
  b5_25: number
  b25_100: number
  b100_500: number
  b500plus: number
  total: number
}

export interface PaniniNewCollectorsPayload {
  months: PaniniNCMonth[] // newest first
  gatewayWindow: { fromMonth: string | null; toMonth: string | null; newBuyers: number } | null
  gatewayProducts: PaniniNCGatewayProduct[]
  gatewayPlayers: PaniniNCGatewayPlayer[]
  spendMix: PaniniNCSpendMix | null
  buyersOnRecord: number | null
  firstSaleOnRecord: string | null
  newestSaleOnRecord: string | null
  completeThroughMonth: string | null
  computedAt: string | null
}

export const EMPTY_PANINI_NEW_COLLECTORS: PaniniNewCollectorsPayload = {
  months: [],
  gatewayWindow: null,
  gatewayProducts: [],
  gatewayPlayers: [],
  spendMix: null,
  buyersOnRecord: null,
  firstSaleOnRecord: null,
  newestSaleOnRecord: null,
  completeThroughMonth: null,
  computedAt: null,
}

export const PANINI_NEW_COLLECTORS_METHOD =
  "A new collector is a Panini username's first marketplace purchase RPC has on record (records start June 2021). Pack rips are not marketplace purchases, so a collector who only rips packs is not counted. Panini sales reach RPC days to weeks after they happen, so the newest months are still arriving and grow as the walk reads them; their counts are floors. Repeat = bought again on a later day within 30 / 60 / 90 days of the first purchase, shown only once that window has closed and its sales have had time to arrive. Buyers are counted, never named."

// The repo's untyped supabase client convention (see panini-set-completers.ts).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
function int0(v: unknown): number {
  const n = num(v)
  return n == null ? 0 : Math.round(n)
}
function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null
}

/** PURE. The table's jsonb payload → the board shape. Unknown/missing fields stay null, never 0-as-measured. */
export function parsePaniniNewCollectors(payload: unknown, computedAt: string | null): PaniniNewCollectorsPayload {
  const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>
  const monthsRaw = Array.isArray(p.months) ? (p.months as Record<string, unknown>[]) : []
  const months: PaniniNCMonth[] = monthsRaw
    .map((r) => {
      const active = int0(r.active_buyers)
      const nw = int0(r.new_buyers)
      return {
        month: String(r.m ?? r.month ?? "").slice(0, 10),
        complete: r.complete === true,
        new_buyers: nw,
        active_buyers: active,
        returning_buyers: Math.max(0, active - nw),
        market_usd: int0(r.market_usd),
        new_usd: int0(r.new_usd),
        median_first_buy: num(r.median_first_buy),
        repeat_30d_pct: num(r.repeat_30d_pct),
        repeat_60d_pct: num(r.repeat_60d_pct),
        repeat_90d_pct: num(r.repeat_90d_pct),
        median_spend_90d: num(r.median_spend_90d),
      }
    })
    .filter((m) => /^\d{4}-\d{2}-\d{2}$/.test(m.month))
    .sort((a, b) => (a.month < b.month ? 1 : a.month > b.month ? -1 : 0))

  const gw = (p.gateway_window && typeof p.gateway_window === "object" ? p.gateway_window : null) as Record<string, unknown> | null
  const products = Array.isArray(p.gateway_products) ? (p.gateway_products as Record<string, unknown>[]) : []
  const players = Array.isArray(p.gateway_players) ? (p.gateway_players as Record<string, unknown>[]) : []
  const sm = (p.spend_mix && typeof p.spend_mix === "object" ? p.spend_mix : null) as Record<string, unknown> | null

  return {
    months,
    gatewayWindow: gw
      ? { fromMonth: str(gw.from_month), toMonth: str(gw.to_month), newBuyers: int0(gw.new_buyers) }
      : null,
    gatewayProducts: products
      .filter((r) => typeof r.name === "string" && r.name !== "")
      .map((r) => ({ name: String(r.name), slug: str(r.slug), sport: str(r.sport), buyers: int0(r.buyers) })),
    gatewayPlayers: players
      .filter((r) => typeof r.name === "string" && r.name !== "")
      .map((r) => ({ name: String(r.name), buyers: int0(r.buyers) })),
    spendMix: sm
      ? { lt5: int0(sm.lt5), b5_25: int0(sm.b5_25), b25_100: int0(sm.b25_100), b100_500: int0(sm.b100_500), b500plus: int0(sm.b500plus), total: int0(sm.total) }
      : null,
    buyersOnRecord: num(p.buyers_on_record),
    firstSaleOnRecord: str(p.first_sale_on_record),
    newestSaleOnRecord: str(p.newest_sale_on_record),
    completeThroughMonth: str(p.complete_through_month),
    computedAt,
  }
}

/** Reads the board row. THROWS on a failed read. No row yet = the empty payload with computedAt null (unbuilt). */
export async function fetchPaniniNewCollectors(db: Db): Promise<PaniniNewCollectorsPayload> {
  const { data, error } = await db
    .from("panini_new_collectors_board")
    .select("payload, computed_at")
    .eq("id", 1)
    .maybeSingle()
  if (error) throw errorKeepingCode(error)
  if (!data) return EMPTY_PANINI_NEW_COLLECTORS
  return parsePaniniNewCollectors(data.payload, (data.computed_at as string) ?? null)
}

/** "2026-06-01" → "Jun 2026" (UTC parse of a date-only string, so no zone shift). */
export function paniniMonthLabel(month: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(month)
  if (!m) return month
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
  return `${names[Number(m[2]) - 1] ?? m[2]} ${m[1]}`
}
