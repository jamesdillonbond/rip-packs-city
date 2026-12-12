// lib/flow-items/ingest.ts
//
// The ingest core for the item-grain collections (MFL, BALLERZ), shared by the live
// lane (/api/flow-items-indexer, block cursor) and its backfill mode (explicit range).
//
// Venues, all Dapper (Flowty's fork closed 2026-05-14):
//   NFTStorefront   v1  ListingCompleted — no price in the event; priced per NFT from the
//                       transaction by decodeV1MultiSaleTx (12/12 MFL sales matched an
//                       independent read, 2026-11-28).
//   NFTStorefrontV2     ListingCompleted — salePrice + salePaymentVaultType in the event.
//   OffersV2            OfferCompleted   — offerAmount + paymentVaultType in the event.
// Buyer and seller come from the standard NonFungibleToken.Withdrawn / Deposited events
// in the same transaction (v1: from the decoder, which reads the contract's own events).
//
// Honesty rules applied here:
//   * a failed event-window read THROWS up to the scan, which holds the cursor at that
//     chunk — an error is never an empty window;
//   * a sale whose price is not certain, or is paid in a non-$1 vault (FLOW via FUT), is
//     NOT written; it is counted by reason in the run's extra;
//   * traits *_at_sale are NULL unless read from the buyer in this run (traits_source).

import { attributeV1MultiSalePrices } from "@/lib/chains/flow/dapper-v1-tx-decode"
import { normalizeFlowEventAddress } from "@/lib/address"
import {
  CHUNK_SIZE,
  decodePayload,
  fetchEventRange,
  fetchTxEvents,
  readFromHolders,
  typeIdOf,
  type RawTxEvent,
} from "@/lib/flow-items/chain"
import {
  BALLERZ_SET_IDS,
  SNEAKERZ_SET_ID,
  MFL_PUBLISHER_WALLETS,
  USD_PEGGED_VAULTS,
  flowItemTypeFor,
  intTrait,
  parsePositions,
  type FlowItemKind,
  type FlowItemType,
} from "@/lib/flow-items/registry"
import { flowItemImageUrl } from "@/lib/flow-items/media"

export const V1_COMPLETED = "A.4eb8a10cb9f87357.NFTStorefront.ListingCompleted"
export const V2_COMPLETED = "A.4eb8a10cb9f87357.NFTStorefrontV2.ListingCompleted"
export const OFFER_COMPLETED = "A.b8ea91944fd51c43.OffersV2.OfferCompleted"
const NFT_WITHDRAWN = "A.1d7e57aa55817448.NonFungibleToken.Withdrawn"
const NFT_DEPOSITED = "A.1d7e57aa55817448.NonFungibleToken.Deposited"
const FT_WITHDRAWN = "A.f233dcee88fe0abe.FungibleToken.Withdrawn"

export type Venue = "dapper_storefront_v1" | "dapper_storefront_v2" | "dapper_offers_v2"

const SCANNED: Array<{ event: string; venue: Venue }> = [
  { event: V1_COMPLETED, venue: "dapper_storefront_v1" },
  { event: V2_COMPLETED, venue: "dapper_storefront_v2" },
  { event: OFFER_COMPLETED, venue: "dapper_offers_v2" },
]

export interface Candidate {
  venue: Venue
  type: FlowItemType
  nftId: string
  txId: string
  height: number
  soldAt: string
  eventPrice: number | null
  eventVault: string | null
}

export interface SaleRow {
  collection_id: string
  kind: FlowItemKind
  nft_id: number
  price_usd: number
  currency: string
  venue: Venue
  is_primary: boolean
  seller_address: string | null
  buyer_address: string | null
  transaction_hash: string
  block_height: number
  sold_at: string
  overall_at_sale: number | null
  positions_at_sale: string[] | null
  division_at_sale: number | null
  pack_template_id: number | null
  traits_source: "buyer_read_at_ingest" | null
}

export interface ItemRow {
  collection_id: string
  kind: FlowItemKind
  nft_id: number
  name: string | null
  image_url: string | null
  traits: Record<string, unknown>
  overall: number | null
  positions: string[] | null
  division: number | null
  pack_template_id: number | null
  template_id: number | null
  holder_address: string
  holder_checked_at: string
  traits_read_at: string
  updated_at: string
}

export interface ScanCounts {
  windows: number
  events_seen: number
  not_item_type: number
  not_purchased: number
}

export async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++
        out[k] = await fn(items[k])
      }
    }),
  )
  return out
}

/**
 * Scans [from, to] in 250-block windows for the three sale events. Returns candidates
 * from every window that read, and the start of the FIRST window that failed (null when
 * none) — the caller must not move a cursor past it.
 */
export async function scanSales(from: number, to: number, concurrency = 12) {
  const jobs: Array<{ event: string; venue: Venue; start: number; end: number }> = []
  for (let s = from; s <= to; s += CHUNK_SIZE) {
    const e = Math.min(s + CHUNK_SIZE - 1, to)
    for (const x of SCANNED) jobs.push({ ...x, start: s, end: e })
  }
  const counts: ScanCounts = { windows: jobs.length, events_seen: 0, not_item_type: 0, not_purchased: 0 }
  let firstFailed: number | null = null
  let firstError: string | null = null
  const candidates: Candidate[] = []
  await pool(jobs, concurrency, async (j) => {
    // Up to 4 attempts with backoff: the access node answers 429 under a parallel
    // backfill (measured 2026-11-28: 15 of 22 runs at 4 slices × 12 in flight).
    let blocks
    let lastErr: unknown = null
    for (let attempt = 0; attempt < 4 && blocks === undefined; attempt++) {
      try {
        blocks = await fetchEventRange(j.event, j.start, j.end)
      } catch (err) {
        lastErr = err
        await new Promise((r) => setTimeout(r, 400 * 2 ** attempt + Math.floor(Math.random() * 200)))
      }
    }
    if (blocks === undefined) {
      if (firstFailed === null || j.start < firstFailed) {
        firstFailed = j.start
        firstError = lastErr instanceof Error ? lastErr.message : String(lastErr)
      }
      return
    }
    for (const b of blocks) {
      for (const ev of b.events ?? []) {
        counts.events_seen++
        const p = decodePayload(ev.payload)
        if (!p) continue
        const type = flowItemTypeFor(typeIdOf(p.nftType))
        if (!type) {
          counts.not_item_type++
          continue
        }
        if (p.purchased !== true) {
          counts.not_purchased++
          continue
        }
        const nftId = String(p.nftID ?? p.nftId ?? "")
        if (!/^\d+$/.test(nftId)) continue
        const priceRaw = j.venue === "dapper_storefront_v2" ? p.salePrice : j.venue === "dapper_offers_v2" ? p.offerAmount : null
        const vault = j.venue === "dapper_storefront_v2" ? typeIdOf(p.salePaymentVaultType) : j.venue === "dapper_offers_v2" ? typeIdOf(p.paymentVaultType) : null
        candidates.push({
          venue: j.venue,
          type,
          nftId,
          txId: ev.transaction_id,
          height: Number(b.block_height),
          soldAt: new Date(b.block_timestamp).toISOString(),
          eventPrice: priceRaw === null || priceRaw === undefined ? null : Number(priceRaw),
          eventVault: vault,
        })
      }
    }
  })
  return { candidates, counts, firstFailed: firstFailed as number | null, firstError: firstError as string | null }
}

export interface ResolveCounts {
  tx_read_failed: number
  price_uncertain: number
  non_usd_vault: number
  not_ballerz_set: number
  /** Gaia set-7 sales kept as Sneaker sales (2026-12-11); absent when none. */
  sneaker_sales?: number
  holder_read_failed: number
  holder_not_found: number
}

/** Pure: buyer / seller of one NFT from a tx's standard NFT events. */
export function partiesFromTx(events: RawTxEvent[], nftTypeId: string, nftId: string) {
  let seller: string | null = null
  let buyer: string | null = null
  for (const e of events) {
    if (e.type !== NFT_WITHDRAWN && e.type !== NFT_DEPOSITED) continue
    const p = decodePayload(e.payload)
    if (!p || String(p.id) !== nftId || typeIdOf(p.type) !== nftTypeId) continue
    if (e.type === NFT_WITHDRAWN && typeof p.from === "string" && seller === null) seller = normalizeFlowEventAddress(p.from)
    if (e.type === NFT_DEPOSITED && typeof p.to === "string") buyer = normalizeFlowEventAddress(p.to)
  }
  return { seller, buyer }
}

/** Pure: the vault type of a FungibleToken.Withdrawn of exactly `amount` in the tx, or null. */
export function paidVaultFromTx(events: RawTxEvent[], amount: number | null): string | null {
  if (amount === null || !Number.isFinite(amount)) return null
  for (const e of events) {
    if (e.type !== FT_WITHDRAWN) continue
    const p = decodePayload(e.payload)
    if (!p) continue
    const a = Number(p.amount)
    if (Number.isFinite(a) && Math.abs(a - amount) < 0.000001 && typeof p.type === "string") return p.type
  }
  return null
}

/**
 * Prices every candidate from its transaction, reads traits from the buyer, and returns
 * the rows to write. Nothing uncertain becomes a row; every drop is counted by reason.
 */
export async function resolveSales(candidates: Candidate[], nowIso: string) {
  const counts: ResolveCounts = { tx_read_failed: 0, price_uncertain: 0, non_usd_vault: 0, not_ballerz_set: 0, holder_read_failed: 0, holder_not_found: 0 }
  const byTx = new Map<string, Candidate[]>()
  for (const c of candidates) byTx.set(c.txId, [...(byTx.get(c.txId) ?? []), c])
  const txIds = [...byTx.keys()]
  const txEvents = new Map<string, RawTxEvent[] | null>()
  // 2026-11-28: retried like the event scan. Without it a tx read that hit a 429 dropped the sale
  // and the run still said ok — 345 of 615 backfill calls dropped sales (14,547 reads; one
  // 6-hour window on 11-27/28 recorded nothing).
  await pool(txIds, 8, async (tx) => {
    let ev: RawTxEvent[] | null = null
    for (let attempt = 0; attempt < 4 && ev === null; attempt++) {
      ev = await fetchTxEvents(tx)
      if (ev === null && attempt < 3) await new Promise((r) => setTimeout(r, 400 * 2 ** attempt + Math.floor(Math.random() * 200)))
    }
    txEvents.set(tx, ev)
  })
  // The lowest block holding a sale whose tx could not be read: the caller holds its cursor
  // below it (live) or fails the range (backfill) — a dropped sale must never read as done.
  let firstTxFailedHeight: number | null = null

  const priced: Array<Candidate & { price: number; currency: string; seller: string | null; buyer: string | null }> = []
  for (const [tx, list] of byTx) {
    const events = txEvents.get(tx)
    if (!events) {
      counts.tx_read_failed += list.length
      for (const c of list) if (firstTxFailedHeight === null || c.height < firstTxFailedHeight) firstTxFailedHeight = c.height
      continue
    }
    for (const c of list) {
      const parties = partiesFromTx(events, c.type.nftTypeId, c.nftId)
      if (c.venue === "dapper_storefront_v1") {
        const r = attributeV1MultiSalePrices(events, {
          depositEventType: c.type.depositEvent,
          withdrawEventType: c.type.withdrawEvent,
          nftType: c.type.nftTypeId,
        })
        const one = r.perNft.get(c.nftId)
        if (!r.ok || !one || !one.priceCertain || one.priceDuc === null) {
          counts.price_uncertain++
          continue
        }
        priced.push({
          ...c,
          price: one.priceDuc,
          currency: "DUC",
          seller: one.seller ? normalizeFlowEventAddress(one.seller) : parties.seller,
          buyer: one.buyer ? normalizeFlowEventAddress(one.buyer) : parties.buyer,
        })
      } else {
        // OffersV2 records the payment CAPABILITY type ({FungibleToken.Vault}), not the
        // currency, so its vault is read from the transaction: a $1-pegged withdrawal of
        // exactly the offer amount (2026-11-28: every MFL offer read this way was DUC).
        const vault = c.venue === "dapper_offers_v2" ? paidVaultFromTx(events, c.eventPrice) : c.eventVault
        if (!vault || !USD_PEGGED_VAULTS.has(vault)) {
          counts.non_usd_vault++
          continue
        }
        if (c.eventPrice === null || !Number.isFinite(c.eventPrice) || c.eventPrice < 0) {
          counts.price_uncertain++
          continue
        }
        priced.push({ ...c, price: c.eventPrice, currency: "DUC", seller: parties.seller, buyer: parties.buyer })
      }
    }
  }

  // Traits from the buyer (batches of 40; one failed batch marks only its own items unread).
  const reads = new Map<string, { found: boolean; name?: string | null; img?: string | null; traits?: Record<string, unknown>; extra?: Record<string, string | number> }>()
  const readable = priced.filter((p) => p.buyer)
  const batches: (typeof readable)[] = []
  for (let i = 0; i < readable.length; i += 40) batches.push(readable.slice(i, i + 40))
  await pool(batches, 4, async (batch) => {
    try {
      const res = await readFromHolders(batch.map((p) => ({ holder: p.buyer!, kind: p.type.kind, id: p.nftId })))
      res.forEach((r, i) => reads.set(`${batch[i].txId}:${batch[i].type.kind}:${batch[i].nftId}`, r))
    } catch {
      counts.holder_read_failed += batch.length
    }
  })

  const sales: SaleRow[] = []
  const items = new Map<string, ItemRow>()
  for (const p of priced) {
    const read = reads.get(`${p.txId}:${p.type.kind}:${p.nftId}`)
    if (read && !read.found) counts.holder_not_found++
    const traits = read?.found ? (read.traits ?? {}) : null
    const extra = read?.found ? (read.extra ?? {}) : {}
    let kind: FlowItemKind = p.type.kind
    if (p.type.kind === "baller") {
      // Gaia also mints non-Ballerz sets; a sale is a Ballerz sale only when the set is read.
      // Since 2026-12-11 a set-7 sale is kept as a Sneaker sale (kind "sneaker").
      const setId = intTrait(extra.setID)
      if (setId === SNEAKERZ_SET_ID) {
        kind = "sneaker"
        counts.sneaker_sales = (counts.sneaker_sales ?? 0) + 1
      } else if (setId === null || !BALLERZ_SET_IDS.has(setId)) {
        counts.not_ballerz_set++
        continue
      }
    }
    const overall = traits ? intTrait(traits.overall) : null
    const positions = traits ? parsePositions(traits.positions) : null
    const division = traits ? intTrait(traits.division) : null
    const packTemplateId = intTrait(extra.packTemplateID)
    sales.push({
      collection_id: p.type.collectionId,
      kind,
      nft_id: Number(p.nftId),
      price_usd: Math.round(p.price * 100) / 100,
      currency: p.currency,
      venue: p.venue,
      is_primary: p.seller !== null && MFL_PUBLISHER_WALLETS.has(p.seller),
      seller_address: p.seller,
      buyer_address: p.buyer,
      transaction_hash: p.txId,
      block_height: p.height,
      sold_at: p.soldAt,
      overall_at_sale: overall,
      positions_at_sale: positions,
      division_at_sale: division,
      pack_template_id: packTemplateId,
      traits_source: traits ? "buyer_read_at_ingest" : null,
    })
    if (traits && p.buyer) {
      const key = `${p.type.collectionId}:${kind}:${p.nftId}`
      const prev = items.get(key)
      // Keep the NEWEST sale's read when one NFT sold twice in a window.
      if (!prev || prev.traits_read_at <= p.soldAt) {
        items.set(key, {
          collection_id: p.type.collectionId,
          kind,
          nft_id: Number(p.nftId),
          name: read?.name ?? null,
          image_url: flowItemImageUrl(read?.img), // Gaia thumbnails are ipfs:// (2026-11-29)
          traits,
          overall,
          positions,
          division,
          pack_template_id: packTemplateId,
          template_id: intTrait(extra.templateID),
          holder_address: p.buyer,
          holder_checked_at: nowIso,
          traits_read_at: nowIso,
          updated_at: nowIso,
        })
      }
    }
  }
  return { sales, items: [...items.values()], counts, priced: priced.length, firstTxFailedHeight }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

/**
 * Writes sales (duplicates ignored on transaction_hash+kind+nft_id) and item reads.
 * Returns how many sale rows were NEWLY written. THROWS on any write error — the caller
 * fails the run and holds its cursor, so a failed write is never a logged success.
 */
export async function writeIngest(db: Db, sales: SaleRow[], items: ItemRow[]) {
  let written = 0
  for (let i = 0; i < sales.length; i += 500) {
    const { data, error } = await db
      .from("flow_item_sales")
      .upsert(sales.slice(i, i + 500), { onConflict: "transaction_hash,kind,nft_id", ignoreDuplicates: true })
      .select("id")
    if (error) throw new Error(`flow_item_sales write: ${error.message}`)
    written += Array.isArray(data) ? data.length : 0
  }
  let itemsWritten = 0
  for (let i = 0; i < items.length; i += 500) {
    const { data, error } = await db
      .from("flow_items")
      .upsert(items.slice(i, i + 500), { onConflict: "collection_id,kind,nft_id" })
      .select("nft_id")
    if (error) throw new Error(`flow_items write: ${error.message}`)
    itemsWritten += Array.isArray(data) ? data.length : 0
  }
  return { written, itemsWritten }
}
