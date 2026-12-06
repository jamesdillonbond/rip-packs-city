// lib/flow-items/evm.ts
//
// BALLERZ on Flow EVM (2026-12-06). Gaia is onboarded to Flow's VM bridge: a Gaia NFT bridged
// to EVM is an ERC-721 on contract 0x798b…fAb6 ("Ballerz", token id = Gaia NFT id) and can be
// listed on OpenSea. On the Cadence side it sits in the bridge's escrow, where the holder census
// (lib/flow-items/census.ts) cannot see it, and an OpenSea sale emits no Cadence marketplace
// event, so the sale lane cannot see that either. Trevor asked on 12-06 whether RPC picks up
// Ballerz sales on OpenSea; it did not.
//
// Measured 12-06: 225 Gaia NFTs ever bridged (190 Sneakerz, 33 Ballerz, 2 others); 17 Ballerz on
// EVM in 6 wallets, 16 back on Cadence; 3 OpenSea (Seaport) sales of Ballerz, all 2026-07-25 PT,
// 2,000–3,000 FLOW each.
//
// One daily read of the EVM explorer (Blockscout API on evm.flowscan.io):
//   holders  every token of the contract with its owner and metadata. A Baller owned by anyone
//            but the bridge's own EVM account is ON EVM and stored with that 0x…40-hex holder.
//   sales    every transfer of a Ballerz token whose transaction was sent to Seaport. The price
//            is the FLOW the buyer sent, converted at the FLOW/USD price of that minute.
//
// Honesty rules:
//   * the token list is a CENSUS only when it is complete (rows == the contract's total supply).
//     An incomplete list still stores what it read, retires nobody, and fails the run.
//   * a sale is stored only when its price is certain: one NFT in the transaction, paid in FLOW
//     sent with the call or (an accepted offer) in wrapped FLOW from one wallet, and a FLOW/USD
//     price read for that time. Anything else is counted, never guessed.
//   * a Baller the token metadata cannot tie to exactly one catalog template is counted, not stored.

import { BALLERZ_COLLECTION_ID, BALLERZ_SET_IDS } from "@/lib/flow-items/registry"

export const GAIA_EVM_CONTRACT = "0x798b0effe43a1144acf1be107f2e04bc5688fab6"
/** The VM bridge's own EVM account: a token it owns has been bridged back to Cadence. */
export const BRIDGE_EVM_ACCOUNT = "0x00000000000000000000000249250a5c27ecab3b"
export const SEAPORT_NAME = "Seaport"
export const OPENSEA_VENUE = "opensea_flow_evm"
const EXPLORER = "https://evm.flowscan.io/api/v2"
const MAX_PAGES = 60


export type FetchJson = (url: string) => Promise<unknown>

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

/** PostgREST `like` pattern for a stored EVM holder: 0x + exactly 40 characters. */
const EVM_HOLDER_LIKE = "0x" + "_".repeat(40)

export interface EvmToken {
  nft_id: number
  owner: string | null
  set_id: number | null
  set_name: string | null
  baller_number: number | null
  image: string | null
  traits: Record<string, string>
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {})
const hashOf = (v: unknown): string | null => {
  const h = rec(v).hash
  return typeof h === "string" ? h.toLowerCase() : null
}

/** Pure: one explorer token instance → what RPC needs of it, or null when it has no numeric id. */
export function parseEvmToken(raw: unknown): EvmToken | null {
  const t = rec(raw)
  const id = Number(t.id)
  if (!Number.isSafeInteger(id) || id < 0) return null
  const meta = rec(t.metadata)
  const traits: Record<string, string> = {}
  for (const a of Array.isArray(meta.attributes) ? meta.attributes : []) {
    const k = rec(a).trait_type
    const v = rec(a).value
    if (typeof k === "string" && (typeof v === "string" || typeof v === "number")) traits[k] = String(v)
  }
  const name = typeof meta.name === "string" ? meta.name : null
  const m = name ? /^Baller #(\d+)$/i.exec(name.trim()) : null
  const setId = traits.setID !== undefined && /^\d+$/.test(traits.setID) ? Number(traits.setID) : null
  return {
    nft_id: id,
    owner: hashOf(t.owner),
    set_id: setId,
    set_name: traits.set ?? null,
    baller_number: m ? Number(m[1]) : null,
    image: typeof meta.image === "string" ? meta.image : null,
    traits,
  }
}

/** Pure: is this token a Baller (a Gaia set RPC's catalog covers, named "Baller #n")? */
export const isBallerToken = (t: EvmToken): boolean => t.set_id !== null && BALLERZ_SET_IDS.has(t.set_id) && t.baller_number !== null

/** `ipfs://CID/346.png` → `CID/346.png`, the part every gateway URL of the same file ends with. */
export const ipfsTail = (u: string | null): string | null => {
  if (!u) return null
  const m = /(?:ipfs:\/\/|\/ipfs\/)(.+)$/.exec(u)
  return m ? m[1] : null
}

export interface TemplateRow { template_id: number; set_id: number; baller_number: number; image_url: string | null }

/**
 * Pure: the ONE catalog template a bridged Baller is. Set + number names it; where Gaia gave a
 * number to two Ballerz of a set, the art file settles it. Two templates with the same art are
 * the same Baller minted twice — the token id cannot tell them apart from here, so: null.
 */
export function matchTemplate(t: EvmToken, templates: TemplateRow[]): number | null {
  const c = templates.filter((r) => r.set_id === t.set_id && r.baller_number === t.baller_number)
  if (c.length === 1) return c[0].template_id
  if (c.length === 0) return null
  const tail = ipfsTail(t.image)
  const byArt = tail ? c.filter((r) => ipfsTail(r.image_url) === tail) : []
  return byArt.length === 1 ? byArt[0].template_id : null
}

/** Every page of an explorer list. `complete` is false when a page failed or the page cap was hit. */
export async function readAllPages(path: string, fetchJson: FetchJson): Promise<{ items: unknown[]; complete: boolean; error: string | null }> {
  const items: unknown[] = []
  let next: Record<string, unknown> | null = null
  for (let page = 0; page < MAX_PAGES; page++) {
    const qs: string = next ? "?" + new URLSearchParams(Object.entries(next).map(([k, v]) => [k, String(v)])).toString() : ""
    let body: Record<string, unknown>
    try {
      body = rec(await fetchJson(`${EXPLORER}${path}${qs}`))
    } catch (e) {
      return { items, complete: false, error: e instanceof Error ? e.message : String(e) }
    }
    if (!Array.isArray(body.items)) return { items, complete: false, error: "explorer: no items array" }
    items.push(...body.items)
    const np = body.next_page_params
    if (!np || typeof np !== "object") return { items, complete: true, error: null }
    next = np as Record<string, unknown>
  }
  return { items, complete: false, error: `explorer: more than ${MAX_PAGES} pages` }
}

export interface EvmTransfer { nft_id: number; tx: string; from: string | null; to: string | null; at: string | null; block: number | null }

/** Pure: an explorer token transfer → its facts, or null without a token id and a transaction. */
export function parseEvmTransfer(raw: unknown): EvmTransfer | null {
  const t = rec(raw)
  const id = Number(rec(t.total).token_id)
  const tx = typeof t.transaction_hash === "string" ? t.transaction_hash.toLowerCase() : null
  if (!Number.isSafeInteger(id) || !tx) return null
  return { nft_id: id, tx, from: hashOf(t.from), to: hashOf(t.to), at: typeof t.timestamp === "string" ? t.timestamp : null, block: Number.isSafeInteger(Number(t.block_number)) ? Number(t.block_number) : null }
}

export type SaleVerdict =
  | { sale: true; flow: number; buyer: string | null }
  | { sale: false; reason: "not_seaport" | "failed_tx" | "no_flow_sent" }

/**
 * Pure: is this transaction an OpenSea purchase paid in FLOW? It must have succeeded, been sent
 * to the contract the explorer names Seaport, and carried FLOW. An accepted offer carries none
 * (`no_flow_sent`): its price is read from the wrapped FLOW that moved, by wflowPaid.
 */
export function seaportSale(txRaw: unknown): SaleVerdict {
  const tx = rec(txRaw)
  if (rec(tx.to).name !== SEAPORT_NAME) return { sale: false, reason: "not_seaport" }
  if (tx.status !== "ok") return { sale: false, reason: "failed_tx" }
  let wei: bigint
  try { wei = BigInt(String(tx.value ?? "0")) } catch { wei = BigInt(0) }
  if (wei <= BigInt(0)) return { sale: false, reason: "no_flow_sent" }
  return { sale: true, flow: Number(wei / BigInt(1e12)) / 1e6, buyer: hashOf(tx.from) }
}

/** Wrapped FLOW on Flow EVM: what an accepted OpenSea offer is paid in. */
export const WFLOW_CONTRACT = "0xd3bf53dac106a0290b0483ecbc89d40fcc961f3e"

/**
 * Pure: the FLOW an accepted offer paid, from the transaction's token transfers — or null when
 * the price is not certain. Certain = exactly one NFT moved, every other transfer is wrapped
 * FLOW, and all of it left ONE wallet (the buyer: seller's share + OpenSea's fee).
 */
export function wflowPaid(transfersRaw: unknown): { flow: number; buyer: string } | null {
  const body = rec(transfersRaw)
  if (!Array.isArray(body.items) || (body.next_page_params !== null && body.next_page_params !== undefined)) return null
  let nfts = 0
  let wei = BigInt(0)
  const payers = new Set<string>()
  for (const raw of body.items) {
    const x = rec(raw)
    const token = rec(x.token)
    if (token.type === "ERC-721") { nfts++; continue }
    const addr = typeof token.address_hash === "string" ? token.address_hash.toLowerCase() : null
    const from = hashOf(x.from)
    if (token.type !== "ERC-20" || addr !== WFLOW_CONTRACT || !from) return null
    try { wei += BigInt(String(rec(x.total).value ?? "")) } catch { return null }
    payers.add(from)
  }
  if (nfts !== 1 || payers.size !== 1 || wei <= BigInt(0)) return null
  return { flow: Number(wei / BigInt(1e12)) / 1e6, buyer: [...payers][0] }
}

/** FLOW/USD at a moment (DefiLlama's historical price), or null when it could not be read. */
export async function flowUsdAt(iso: string, fetchJson: FetchJson): Promise<number | null> {
  const ts = Math.floor(Date.parse(iso) / 1000)
  if (!Number.isFinite(ts)) return null
  try {
    const body = rec(await fetchJson(`https://coins.llama.fi/prices/historical/${ts}/coingecko:flow`))
    const p = Number(rec(rec(body.coins)["coingecko:flow"]).price)
    return Number.isFinite(p) && p > 0 ? p : null
  } catch {
    return null
  }
}

export interface EvmReport { ok: boolean; error: string | null; counts: Record<string, number | string | null> }

/** One EVM read: holders, then OpenSea sales. Never throws; `ok` is derived from what landed. */
export async function runBallerzEvmRead(db: Db, fetchJson: FetchJson, nowIso: string): Promise<EvmReport> {
  const counts: Record<string, number | string | null> = {}
  const problems: string[] = []
  try {
    // ── holders ──
    let supply: number | null = null
    try {
      const s = Number(rec(await fetchJson(`${EXPLORER}/tokens/${GAIA_EVM_CONTRACT}`)).total_supply)
      supply = Number.isSafeInteger(s) ? s : null
    } catch { supply = null }
    counts.evm_total_supply = supply

    const list = await readAllPages(`/tokens/${GAIA_EVM_CONTRACT}/instances`, fetchJson)
    const tokens = list.items.map(parseEvmToken).filter((t): t is EvmToken => t !== null)
    counts.tokens_read = tokens.length
    const complete = list.complete && supply !== null && tokens.length === supply
    counts.token_list_complete = complete ? 1 : 0
    if (!complete) problems.push(`token list incomplete (${tokens.length} of ${supply ?? "unknown"}${list.error ? `: ${list.error}` : ""})`)

    const ballerz = tokens.filter(isBallerToken)
    counts.ballerz_bridged_ever = ballerz.length
    const onEvm = ballerz.filter((t) => t.owner !== null && t.owner !== BRIDGE_EVM_ACCOUNT)
    counts.ballerz_on_evm = onEvm.length
    counts.ballerz_back_on_cadence = ballerz.filter((t) => t.owner === BRIDGE_EVM_ACCOUNT).length
    counts.ballerz_owner_unread = ballerz.filter((t) => t.owner === null).length

    const numbers = [...new Set(ballerz.map((t) => t.baller_number as number))]
    const templates: TemplateRow[] = []
    for (let i = 0; i < numbers.length; i += 200) {
      const { data, error } = await db.from("ballerz_templates").select("template_id,set_id,baller_number,image_url").gt("minted", 0).in("baller_number", numbers.slice(i, i + 200))
      if (error) throw new Error(`ballerz_templates read: ${error.message}`)
      for (const r of (data ?? []) as Array<Record<string, unknown>>) templates.push({ template_id: Number(r.template_id), set_id: Number(r.set_id), baller_number: Number(r.baller_number), image_url: (r.image_url as string | null) ?? null })
    }
    const byTemplate = new Map(templates.map((r) => [r.template_id, r]))

    const rows: Array<Record<string, unknown>> = []
    let unmatched = 0
    for (const t of onEvm) {
      const tpl = matchTemplate(t, templates)
      if (tpl === null) { unmatched++; continue }
      rows.push({
        collection_id: BALLERZ_COLLECTION_ID, kind: "baller", nft_id: t.nft_id,
        name: `Baller #${t.baller_number}`, image_url: byTemplate.get(tpl)?.image_url ?? null, traits: t.traits,
        template_id: tpl, holder_address: t.owner, holder_checked_at: nowIso, traits_read_at: nowIso, updated_at: nowIso,
      })
    }
    counts.ballerz_unmatched = unmatched
    let written = 0
    if (rows.length > 0) {
      const { data, error } = await db.from("flow_items").upsert(rows, { onConflict: "collection_id,kind,nft_id" }).select("nft_id")
      if (error) throw new Error(`flow_items write: ${error.message}`)
      written = Array.isArray(data) ? data.length : 0
    }
    counts.holders_written = written
    if (written !== rows.length) problems.push(`holders: ${written} of ${rows.length} written`)

    // A Baller that was bridged and is back on Cadence: RPC now knows which NFT it is (so a sale
    // of it is named and shown on its page) but not the Flow wallet holding it. Insert-only: a
    // row the census already wrote, with its holder, is never touched.
    const back: Array<Record<string, unknown>> = []
    for (const t of ballerz) {
      if (t.owner !== BRIDGE_EVM_ACCOUNT) continue
      const tpl = matchTemplate(t, templates)
      if (tpl === null) continue
      back.push({
        collection_id: BALLERZ_COLLECTION_ID, kind: "baller", nft_id: t.nft_id,
        name: `Baller #${t.baller_number}`, image_url: byTemplate.get(tpl)?.image_url ?? null, traits: t.traits,
        template_id: tpl, traits_read_at: nowIso, updated_at: nowIso,
      })
    }
    counts.returned_rows_added = 0
    if (back.length > 0) {
      const { data, error } = await db.from("flow_items").upsert(back, { onConflict: "collection_id,kind,nft_id", ignoreDuplicates: true }).select("nft_id")
      if (error) throw new Error(`flow_items returned-Ballerz write: ${error.message}`)
      counts.returned_rows_added = Array.isArray(data) ? data.length : 0
    }

    // Retire an EVM holder only on a COMPLETE list that no longer shows the token on EVM.
    counts.evm_holders_retired = null
    if (complete) {
      const { data: stored, error } = await db.from("flow_items").select("nft_id,holder_address").eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", "baller").like("holder_address", EVM_HOLDER_LIKE)
      if (error) throw new Error(`flow_items evm holders read: ${error.message}`)
      const still = new Set(onEvm.map((t) => t.nft_id))
      const gone = ((stored ?? []) as Array<Record<string, unknown>>).map((r) => Number(r.nft_id)).filter((id) => !still.has(id))
      let retired = 0
      if (gone.length > 0) {
        const { data, error: e2 } = await db.from("flow_items").update({ holder_address: null, holder_checked_at: nowIso, updated_at: nowIso })
          .eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", "baller").in("nft_id", gone).like("holder_address", EVM_HOLDER_LIKE).select("nft_id")
        if (e2) throw new Error(`flow_items evm holder retire: ${e2.message}`)
        retired = Array.isArray(data) ? data.length : 0
      }
      counts.evm_holders_retired = retired
    }

    // ── OpenSea sales ──
    const ballerIds = new Set(ballerz.map((t) => t.nft_id))
    const tl = await readAllPages(`/tokens/${GAIA_EVM_CONTRACT}/transfers`, fetchJson)
    if (!tl.complete) problems.push(`transfer list incomplete${tl.error ? `: ${tl.error}` : ""}`)
    const transfers = tl.items.map(parseEvmTransfer).filter((t): t is EvmTransfer => t !== null)
    counts.transfers_read = transfers.length
    const perTx = new Map<string, EvmTransfer[]>()
    for (const t of transfers) perTx.set(t.tx, [...(perTx.get(t.tx) ?? []), t])
    const candidates = [...perTx.entries()].filter(([, ts]) => ts.some((t) => ballerIds.has(t.nft_id)) && ts.every((t) => t.from !== "0x0000000000000000000000000000000000000000"))
    counts.ballerz_transfer_txs = candidates.length

    const { data: have, error: haveErr } = await db.from("flow_item_sales").select("transaction_hash").eq("collection_id", BALLERZ_COLLECTION_ID).eq("venue", OPENSEA_VENUE)
    if (haveErr) throw new Error(`flow_item_sales read: ${haveErr.message}`)
    const known = new Set(((have ?? []) as Array<Record<string, unknown>>).map((r) => String(r.transaction_hash)))
    counts.sales_known_before = known.size

    const sales: Array<Record<string, unknown>> = []
    let txUnread = 0, notSeaport = 0, multiItem = 0, noFlow = 0, priceUnread = 0, failedTx = 0, offers = 0
    for (const [tx, ts] of candidates) {
      if (known.has(tx)) continue
      let raw: unknown
      try { raw = await fetchJson(`${EXPLORER}/transactions/${tx}`) } catch { txUnread++; continue }
      const direct = seaportSale(raw)
      if (!direct.sale && direct.reason !== "no_flow_sent") { if (direct.reason === "not_seaport") notSeaport++; else failedTx++; continue }
      if (ts.length !== 1) { multiItem++; continue }
      // No FLOW sent with the call: an accepted offer, paid in wrapped FLOW inside the transaction.
      let v: { flow: number; buyer: string | null }
      if (direct.sale) v = direct
      else {
        let moved: unknown
        try { moved = await fetchJson(`${EXPLORER}/transactions/${tx}/token-transfers`) } catch { txUnread++; continue }
        const paid = wflowPaid(moved)
        if (paid === null) { noFlow++; continue }
        v = paid
        offers++
      }
      const t = ts[0]
      if (!t.at || t.block === null) { txUnread++; continue }
      const usd = await flowUsdAt(t.at, fetchJson)
      if (usd === null) { priceUnread++; continue }
      sales.push({
        collection_id: BALLERZ_COLLECTION_ID, kind: "baller", nft_id: t.nft_id,
        price_usd: Math.round(v.flow * usd * 100) / 100, currency: "FLOW", venue: OPENSEA_VENUE, is_primary: false,
        seller_address: t.from, buyer_address: t.to ?? v.buyer, transaction_hash: tx, block_height: t.block, sold_at: t.at,
      })
    }
    counts.sales_found = sales.length
    counts.sale_tx_unread = txUnread
    counts.not_seaport = notSeaport
    counts.sale_multi_item = multiItem
    counts.sale_no_flow_sent = noFlow
    counts.sales_from_accepted_offers = offers
    counts.sale_failed_tx = failedTx
    counts.sale_price_unread = priceUnread
    let salesWritten = 0
    if (sales.length > 0) {
      const { data, error } = await db.from("flow_item_sales").upsert(sales, { onConflict: "transaction_hash,kind,nft_id", ignoreDuplicates: true }).select("id")
      if (error) throw new Error(`flow_item_sales write: ${error.message}`)
      salesWritten = Array.isArray(data) ? data.length : 0
    }
    counts.sales_written = salesWritten
    if (txUnread > 0) problems.push(`${txUnread} sale transaction(s) unread`)
    if (priceUnread > 0) problems.push(`${priceUnread} sale(s) without a FLOW price`)

    return { ok: problems.length === 0, error: problems.length > 0 ? problems.join("; ") : null, counts }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), counts }
  }
}

// ───────────────────────── OpenSea asks (2026-12-06) ─────────────────────────
//
// A Seaport listing is a signed order held by OpenSea, not a chain event, and OpenSea's API needs
// a key RPC does not have. But OpenSea's own item page states the ask in schema.org data
// (JSON-LD `Product.offers`), on a path its robots.txt allows. Read 12-06 over all 17 Ballerz on
// EVM: one listed (Baller #1749, 50,000 FLOW), sixteen not.
//
// ⚠ An UNLISTED item's page ALSO carries `offers.price` — the collection's floor (16 of 16).
// Only `availability: InStock` marks a live ask; every "Buy Now" page had it and no other did.
//
// ⛔ NOT SCHEDULED (12-06 2:26 PM PT). The read works from a session like the one that measured
// it, but OpenSea answers `HTTP 403` to every item page requested from Vercel (17 of 17, two
// runs). That is OpenSea refusing automated reads from RPC's servers; RPC does not route around
// it through another network. The supported source is OpenSea's API with a key (Trevor's call).
// Until one exists nothing writes flow_item_asks, readers find no row, and the pages make no
// claim about a listing: they link to OpenSea's item page instead.
//
// Honesty: an ask is written from a page read THIS run; it is deleted only when a page read this
// run shows none, or when the Baller is no longer on EVM (the ask cannot be filled). A page that
// could not be read changes nothing and fails the run.

export const OPENSEA_ASKS_PIPELINE = "ballerz-opensea-asks"

/** OpenSea's item page for a Gaia NFT on Flow EVM (shape confirmed 12-06: 200 with the Baller's name; an unknown id redirects to the collection). */
export function openSeaFlowItemUrl(nftId: number | string): string {
  return `https://opensea.io/item/flow/${GAIA_EVM_CONTRACT}/${nftId}`
}

export type OpenSeaItem =
  | { listed: true; usd: number; native: number | null; currency: string | null; seller: string | null; expiresAt: string | null }
  | { listed: false }

/** Pure: what OpenSea's item page says about an ask, or null when the page is not this item's page. */
export function parseOpenSeaItem(html: string, nftId: number): OpenSeaItem | null {
  let product: Record<string, unknown> | null = null
  for (const m of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      const d = rec(JSON.parse(m[1]))
      if (d["@type"] === "Product") product = d
    } catch { /* not JSON: not the block we want */ }
  }
  if (!product || String(product.sku) !== String(nftId)) return null
  const offer = rec(product.offers)
  if (offer.availability !== "https://schema.org/InStock") return { listed: false }
  const usd = Number(offer.price)
  if (!Number.isFinite(usd) || usd <= 0 || offer.priceCurrency !== "USD") return null
  // The ask in its own token, from the page's embedded data: the entry whose dollar figure is the offer's.
  let native: number | null = null
  let currency: string | null = null
  for (const m of html.matchAll(/usd\\?"?:\s*([0-9.]+),\s*(?:\\?"__typename\\?":\s*\\?"Price\\?",\s*)?\\?"?token\\?"?:\s*(?:\$R\[\d+\]=)?\{(?:\\?"?__typename\\?"?:\s*\\?"TokenPrice\\?",\s*)?\\?"?unit\\?"?:\s*([0-9.]+),\s*\\?"?symbol\\?"?:\s*\\?"(\w+)\\?"/g)) {
    if (Number(m[1]) === usd && Number(m[2]) > 0) { native = Number(m[2]); currency = m[3]; break }
  }
  const until = typeof offer.priceValidUntil === "string" && Number.isFinite(Date.parse(offer.priceValidUntil)) ? new Date(offer.priceValidUntil).toISOString() : null
  const seller = rec(offer.seller).name
  return { listed: true, usd: Math.round(usd * 100) / 100, native, currency, seller: typeof seller === "string" ? seller : null, expiresAt: until }
}

export type FetchText = (url: string) => Promise<string>

/** One pass over the Ballerz RPC holds as on EVM. Never throws; `ok` is derived from pages read and writes landed. */
export async function runBallerzOpenSeaAsks(db: Db, fetchText: FetchText, nowIso: string): Promise<EvmReport> {
  const counts: Record<string, number | string | null> = {}
  try {
    const { data: held, error } = await db.from("flow_items").select("nft_id").eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", "baller").like("holder_address", EVM_HOLDER_LIKE)
    if (error) throw new Error(`flow_items evm holders read: ${error.message}`)
    const ids = ((held ?? []) as Array<Record<string, unknown>>).map((r) => Number(r.nft_id)).filter((n) => Number.isSafeInteger(n))
    counts.ballerz_on_evm = ids.length

    const listed: Array<Record<string, unknown>> = []
    const unlisted: number[] = []
    let unread = 0
    for (const id of ids) {
      let item: OpenSeaItem | null = null
      let why = "page is not this item's page"
      try { item = parseOpenSeaItem(await fetchText(openSeaFlowItemUrl(id)), id) } catch (e) { item = null; why = e instanceof Error ? e.message : String(e) }
      if (item === null) { unread++; if (counts.first_unread_reason === undefined) counts.first_unread_reason = why.slice(0, 200); continue }
      if (!item.listed) { unlisted.push(id); continue }
      listed.push({
        collection_id: BALLERZ_COLLECTION_ID, kind: "baller", nft_id: id, venue: OPENSEA_VENUE,
        price_usd: item.usd, price_native: item.native, currency: item.currency, seller_name: item.seller,
        expires_at: item.expiresAt, venue_url: openSeaFlowItemUrl(id), last_seen_at: nowIso,
      })
    }
    counts.pages_unread = unread
    counts.asks_found = listed.length
    counts.not_listed = unlisted.length

    let written = 0
    if (listed.length > 0) {
      const { data, error: e } = await db.from("flow_item_asks").upsert(listed, { onConflict: "collection_id,kind,nft_id,venue" }).select("nft_id")
      if (e) throw new Error(`flow_item_asks write: ${e.message}`)
      written = Array.isArray(data) ? data.length : 0
    }
    counts.asks_written = written

    // Retire: a page read this run that shows no ask, and any ask on a Baller no longer on EVM.
    const { data: stored, error: se } = await db.from("flow_item_asks").select("nft_id").eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", "baller").eq("venue", OPENSEA_VENUE)
    if (se) throw new Error(`flow_item_asks read: ${se.message}`)
    const onEvm = new Set(ids)
    const notListed = new Set(unlisted)
    const gone = ((stored ?? []) as Array<Record<string, unknown>>).map((r) => Number(r.nft_id)).filter((id) => notListed.has(id) || !onEvm.has(id))
    let retired = 0
    if (gone.length > 0) {
      const { data, error: de } = await db.from("flow_item_asks").delete().eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", "baller").eq("venue", OPENSEA_VENUE).in("nft_id", gone).select("nft_id")
      if (de) throw new Error(`flow_item_asks retire: ${de.message}`)
      retired = Array.isArray(data) ? data.length : 0
    }
    counts.asks_retired = retired

    const problems: string[] = []
    if (unread > 0) problems.push(`${unread} of ${ids.length} OpenSea page(s) unread`)
    if (written !== listed.length) problems.push(`asks: ${written} of ${listed.length} written`)
    return { ok: problems.length === 0, error: problems.length > 0 ? problems.join("; ") : null, counts }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), counts }
  }
}
