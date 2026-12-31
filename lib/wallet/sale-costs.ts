// lib/wallet/sale-costs.ts
//
// What a wallet PAID for the Moments and packs it sold, attached to the sell rows of
// /api/wallet/transaction-history (2026-12-30, @BasketballPurposes: "I see my tx history but not my hard cost").
//
// A Moment's cost is on file in up to four places, and none alone is enough. On that wallet's 34 sales of the last three
// days moment_acquisitions had 17; the wallet's own purchase row in `sales` had all 34.
//   1. moment_acquisitions  how it arrived (bought, pack, reward, loan ...) and the price
//   2. sales                the row where this wallet is the BUYER of the same Moment
// and, read only for sells those two leave open:
//   3. wallet_chain_history    older on-chain buys
//   4. atlas_wallet_purchases  the wallet's purchase history as Top Shot records it (2026-12-30; it filled 343 of the 982
//      sales one wallet had with no cost in 90 days: buys older than our ledger, of Moments sold before it was saved)
// A Moment with no purchase anywhere, that a record says another wallet SENT, is `kind: "transfer"`: nothing is missing,
// there is no price. It is a fallback only, so a Moment bought, sent away and sent back keeps what was paid for it.
// The purchase used is the newest one at or before the sale, so a Moment bought twice gets the right one.
// A pack's cost comes from get_wallet_pack_history, which already owns the retail / reward / ticket rules.
//
// ⛔ No purchase found is `kind: "unknown"`, never $0. A failed read is `failed: true`, never "unknown".

import { boundedRead } from "@/lib/api/bounded-read"

export type SaleCostKind = "paid" | "tickets" | "loan" | "pack" | "box" | "reward" | "gift" | "transfer" | "unknown"

export interface SaleCost {
  kind: SaleCostKind
  /** Dollars paid. NULL whenever there is no dollar figure of its own (a pull, a gift, not on file). */
  usd: number | null
  acquired_at: string | null
}

export interface CostableEvent {
  kind: string | null
  occurred_at?: string | null
  collection_id?: string | null
  nft_id?: string | null
  pack_nft_id?: string | null
  amount_usd?: number | string | null
  cost?: SaleCost | null
}

export interface AcquisitionRow {
  nft_id: string
  collection_id: string
  acquisition_method: string | null
  buy_price: number | string | null
  loan_principal: number | string | null
  acquired_date: string | null
  source?: string | null
}
export interface BuyRow { nft_id: string; collection_id: string; price_usd: number | string | null; sold_at: string }
export interface ChainInRow { nft_id: string; collection_id: string; kind: string; price_usd: number | string | null; occurred_at: string }
export interface MarketBuyRow { product: string; nft_id: string; price_usd: number | string | null; completed_at: string }
export interface OwnershipRow { nft_id: string; collection_id: string; acquisition_type: string | null; deposited_at: string | null }
export interface SoldPackRow { pack_nft_id: string | null; collection_id: string | null; buy_usd: number | string | null; buy_price_source: string | null; bought_at?: string | null }

const UNKNOWN: SaleCost = { kind: "unknown", usd: null, acquired_at: null }
// The purchase and the sale can land in one block; a clock wobble must not drop the purchase.
const SKEW_MS = 60_000
const PAID = new Set(["marketplace", "offer_accepted", "flowty_purchase"])

// atlas_wallet_purchases names the marketplace's product, not our collection.
const PRODUCT_COLLECTION: Record<string, string> = {
  nba: "95f28a17-224a-4025-96ad-adf8a4c63bfd",
  nfl: "dee28451-5d62-409e-a1ad-a83f763ac070",
  laliga: "06248cc4-b85f-47cd-af67-1855d14acd75",
  disney: "7dd9dd11-e8b6-45c4-ac99-71331f959714",
}

const positive = (v: number | string | null | undefined): number | null => {
  const n = v == null ? NaN : Number(v)
  return Number.isFinite(n) && n > 0 ? n : null
}
const keyOf = (collectionId: string | null | undefined, id: string | null | undefined) => `${collectionId ?? ""}|${id ?? ""}`

/** How one acquisition row reads as a cost. NULL = the row does not say. */
function fromAcquisition(a: AcquisitionRow): SaleCost | null {
  const at = a.acquired_date
  const m = a.acquisition_method ?? ""
  if (PAID.has(m)) { const usd = positive(a.buy_price); return usd == null ? null : { kind: "paid", usd, acquired_at: at } }
  if (m === "store_purchase") return { kind: "tickets", usd: positive(a.buy_price), acquired_at: at }
  if (m === "loan_default") { const usd = positive(a.loan_principal); return usd == null ? null : { kind: "loan", usd, acquired_at: at } }
  if (m === "pack_pull") return { kind: "pack", usd: null, acquired_at: at }
  if (m === "challenge_reward" || m === "airdrop") return { kind: "reward", usd: null, acquired_at: at }
  if (m === "gift") return { kind: "gift", usd: null, acquired_at: at }
  return null
}

function fromChain(c: ChainInRow): SaleCost | null {
  if (c.kind === "P") return { kind: "pack", usd: null, acquired_at: c.occurred_at }
  if (c.kind === "MP" || c.kind === "LC" || c.kind === "OC") {
    const usd = positive(c.price_usd)
    return usd == null ? null : { kind: "paid", usd, acquired_at: c.occurred_at }
  }
  return null // a transfer (transferAt) or a non-dollar trade: neither has a price
}

/** The newest known way this Moment came in, at or before `soldAt`; else that it was sent, when a record says so. */
export function pickMomentCost(
  soldAt: string | null | undefined,
  acquisitions: AcquisitionRow[],
  buys: BuyRow[],
  chain: ChainInRow[] = [],
  ownership: OwnershipRow[] = [],
): SaleCost {
  const limit = soldAt ? new Date(soldAt).getTime() + SKEW_MS : NaN
  if (!Number.isFinite(limit)) return UNKNOWN
  const dated: Array<{ t: number; cost: SaleCost }> = []
  const add = (cost: SaleCost | null) => {
    const t = cost?.acquired_at ? new Date(cost.acquired_at).getTime() : NaN
    if (cost && Number.isFinite(t) && t <= limit) dated.push({ t, cost })
  }
  for (const a of acquisitions) add(fromAcquisition(a))
  for (const b of buys) { const usd = positive(b.price_usd); add(usd == null ? null : { kind: "paid", usd, acquired_at: b.sold_at }) }
  for (const c of chain) add(fromChain(c))
  // stable sort: on a tie the acquisition row (added first) wins, since it also says how
  dated.sort((x, y) => y.t - x.t)
  if (dated[0]) return dated[0].cost
  const sent = [
    ...acquisitions.filter((a) => a.source === "chain_arrival_transfer").map((a) => a.acquired_date),
    ...chain.filter((c) => c.kind === "T").map((c) => c.occurred_at),
    ...ownership.filter((o) => o.acquisition_type === "ACQUISITION_TYPE_TRANSFER").map((o) => o.deposited_at),
  ].filter((at): at is string => at != null && new Date(at).getTime() <= limit)
    .sort((x, y) => new Date(y).getTime() - new Date(x).getTime())
  return sent[0] ? { kind: "transfer", usd: null, acquired_at: sent[0] } : UNKNOWN
}

/** A sold pack's cost, from its get_wallet_pack_history row. */
export function packCost(p: SoldPackRow | undefined): SaleCost {
  if (!p) return UNKNOWN
  const at = p.bought_at ?? null
  if (p.buy_price_source === "box") return { kind: "box", usd: null, acquired_at: at }
  if (p.buy_price_source === "reward") return { kind: "reward", usd: null, acquired_at: at }
  const n = p.buy_usd == null ? NaN : Number(p.buy_usd)
  if (!Number.isFinite(n) || n < 0) return UNKNOWN
  if (n === 0) return { kind: "reward", usd: null, acquired_at: at }
  return { kind: p.buy_price_source === "trade_tickets" ? "tickets" : "paid", usd: n, acquired_at: at }
}

/** Sale price minus cost, before marketplace fees. NULL unless both are known dollars. */
export function saleProfit(e: { amount_usd?: number | string | null; cost?: SaleCost | null }): number | null {
  const sold = e.amount_usd == null ? NaN : Number(e.amount_usd)
  const cost = e.cost?.usd
  if (!Number.isFinite(sold) || cost == null) return null
  return Math.round((sold - cost) * 100) / 100
}

const groupBy = <T extends { nft_id: string; collection_id: string }>(rows: T[]) => {
  const m = new Map<string, T[]>()
  for (const r of rows) { const k = keyOf(r.collection_id, r.nft_id); const list = m.get(k); if (list) list.push(r); else m.set(k, [r]) }
  return m
}

const READ_MS = 6_000
const ID_CHUNK = 100 // ids per `.in()`, and far under PostgREST's 1,000-row clamp per slice
const PACK_PAGE = 200
const MAX_PACK_PAGES = 3

type Read<T> = { rows: T[]; failed: boolean }

async function inChunks<T>(ids: string[], read: (slice: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<Read<T>> {
  const slices: string[][] = []
  for (let i = 0; i < ids.length; i += ID_CHUNK) slices.push(ids.slice(i, i + ID_CHUNK))
  const res = await Promise.all(slices.map((s) => read(s)))
  return { rows: res.flatMap((r) => (r.error ? [] : r.data ?? [])), failed: res.some((r) => r.error != null) }
}

/** The sold-pack rows for these packs. Newest first in the RPC, so one page nearly always covers a page of history. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readPacks(sb: any, wallet: string, want: Set<string>): Promise<Read<SoldPackRow>> {
  const rows: SoldPackRow[] = []
  for (let page = 0; page < MAX_PACK_PAGES; page++) {
    const { data, error } = await boundedRead(
      sb.rpc("get_wallet_pack_history", { p_wallet: wallet, p_status: "sold_any", p_limit: PACK_PAGE, p_offset: page * PACK_PAGE }),
      "wallet/sale-costs/packs", READ_MS)
    if (error || !Array.isArray(data?.packs)) return { rows, failed: true }
    const got: SoldPackRow[] = data.packs
    rows.push(...got)
    for (const p of got) want.delete(keyOf(p.collection_id, p.pack_nft_id))
    if (want.size === 0 || got.length < PACK_PAGE) return { rows, failed: false }
  }
  // Older than the packs read: not found is not "not on file" (2026-12-31; 14 saved wallets have sold more than 600).
  return { rows, failed: true }
}

/** Adds `cost` to every sell event. `failed` = some costs could not be read; those events carry no `cost` at all. */
export async function attachSaleCosts<E extends CostableEvent>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any, wallet: string, events: E[], opts: { packs?: boolean } = {},
): Promise<{ events: E[]; failed: boolean }> {
  const moments = events.filter((e) => e.kind === "moment_sell" && e.nft_id && e.collection_id)
  const packs = opts.packs === false ? [] : events.filter((e) => e.kind === "pack_sell" && e.pack_nft_id && e.collection_id)
  if (moments.length === 0 && packs.length === 0) return { events, failed: false }

  const ids = [...new Set(moments.map((e) => e.nft_id as string))]
  // A Moment id is unique only inside its collection, so every read is scoped to the collections on the page.
  const collections = [...new Set(moments.map((e) => e.collection_id as string))]
  const [acq, buys, packRows] = await Promise.all([
    inChunks<AcquisitionRow>(ids, (s) => boundedRead(sb.from("moment_acquisitions")
      .select("nft_id, collection_id, acquisition_method, buy_price, loan_principal, acquired_date, source")
      .eq("wallet", wallet).in("collection_id", collections).in("nft_id", s), "wallet/sale-costs/acquisitions", READ_MS)),
    inChunks<BuyRow>(ids, (s) => boundedRead(sb.from("sales")
      .select("nft_id, collection_id, price_usd, sold_at")
      .eq("buyer_address", wallet).in("collection_id", collections).in("nft_id", s), "wallet/sale-costs/buys", READ_MS)),
    packs.length ? readPacks(sb, wallet, new Set(packs.map((e) => keyOf(e.collection_id, e.pack_nft_id)))) : { rows: [], failed: false } as Read<SoldPackRow>,
  ])
  const acqBy = groupBy(acq.rows)
  const buyBy = groupBy(buys.rows)
  const isOpen = (c: SaleCost) => c.kind === "unknown" || c.kind === "transfer"
  const costFrom = (e: E, late?: { buys: Map<string, BuyRow[]>; chain: Map<string, ChainInRow[]>; ownership: Map<string, OwnershipRow[]> }) => {
    const k = keyOf(e.collection_id, e.nft_id)
    return pickMomentCost(e.occurred_at, acqBy.get(k) ?? [], [...(buyBy.get(k) ?? []), ...(late?.buys.get(k) ?? [])],
      late?.chain.get(k) ?? [], late?.ownership.get(k) ?? [])
  }

  const openIds = [...new Set(moments.filter((e) => isOpen(costFrom(e))).map((e) => e.nft_id as string))]
  const products = Object.keys(PRODUCT_COLLECTION).filter((p) => collections.includes(PRODUCT_COLLECTION[p]))
  const [chain, market, ownership] = await Promise.all([
    inChunks<ChainInRow>(openIds, (s) => boundedRead(sb.from("wallet_chain_history")
      .select("nft_id, collection_id, kind, price_usd, occurred_at")
      .eq("wallet", wallet).eq("direction", "in").in("collection_id", collections).in("nft_id", s),
      "wallet/sale-costs/chain", READ_MS)),
    inChunks<MarketBuyRow>(products.length ? openIds : [], (s) => boundedRead(sb.from("atlas_wallet_purchases")
      .select("product, nft_id, price_usd, completed_at")
      .eq("wallet", wallet).in("product", products).in("nft_id", s),
      "wallet/sale-costs/market-history", READ_MS)),
    inChunks<OwnershipRow>(openIds, (s) => boundedRead(sb.from("atlas_ownership_stage")
      .select("nft_id, collection_id, acquisition_type, deposited_at")
      .eq("wallet", wallet).eq("status", "ok").in("collection_id", collections).in("nft_id", s),
      "wallet/sale-costs/ownership", READ_MS)),
  ])
  const late = {
    chain: groupBy(chain.rows),
    buys: groupBy(market.rows.map((m): BuyRow => ({ nft_id: m.nft_id, collection_id: PRODUCT_COLLECTION[m.product] ?? "", price_usd: m.price_usd, sold_at: m.completed_at }))),
    ownership: groupBy(ownership.rows),
  }
  const lateFailed = chain.failed || market.failed || ownership.failed
  const packBy = new Map(packRows.rows.map((p) => [keyOf(p.collection_id, p.pack_nft_id), p]))
  // A source that failed can hide a NEWER purchase, so no Moment cost is claimed from the ones that answered.
  const momentsFailed = acq.failed || buys.failed

  return {
    failed: momentsFailed || lateFailed || packRows.failed,
    events: events.map((e) => {
      if (e.kind === "moment_sell" && e.nft_id && e.collection_id) {
        if (momentsFailed) return e
        const cost = costFrom(e, late)
        // With a late source unread, neither "not on file" nor "transferred in" is known: a purchase may be in it.
        return isOpen(cost) && lateFailed ? e : { ...e, cost }
      }
      if (opts.packs !== false && e.kind === "pack_sell" && e.pack_nft_id && e.collection_id) {
        const row = packBy.get(keyOf(e.collection_id, e.pack_nft_id))
        return !row && packRows.failed ? e : { ...e, cost: packCost(row) }
      }
      return e
    }),
  }
}

/** "Paid $0.34", "From a pack". NULL when there is nothing to say (cost not read). */
export function saleCostText(cost: SaleCost | null | undefined, money: (n: number) => string): string | null {
  if (!cost) return null
  switch (cost.kind) {
    case "paid": return cost.usd != null ? `Paid ${money(cost.usd)}` : "Cost not on file"
    case "tickets": return cost.usd != null ? `Tickets, about ${money(cost.usd)}` : "Bought with tickets"
    case "loan": return cost.usd != null ? `Loan ${money(cost.usd)}` : "From a loan"
    case "pack": return "From a pack"
    case "box": return "From a box"
    case "reward": return "Reward"
    case "gift": return "Gift"
    case "transfer": return "Transferred in"
    default: return "Cost not on file"
  }
}

export const SALE_PROFIT_TITLE = "Sale price minus what you paid, before marketplace fees."
