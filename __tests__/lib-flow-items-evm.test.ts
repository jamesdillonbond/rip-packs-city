import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

import {
  BRIDGE_EVM_ACCOUNT, GAIA_EVM_CONTRACT, OPENSEA_VENUE, flowUsdAt, ipfsTail, isBallerToken, matchTemplate,
  openSeaFlowItemUrl, parseOpenSeaListing, runBallerzOpenSeaAsks,
  parseEvmToken, parseEvmTransfer, runBallerzEvmRead, seaportSale, wflowPaid, WFLOW_CONTRACT,
  isSneakerToken, matchSneakerTemplate,
} from "@/lib/flow-items/evm"
import { flowscanTxHref, isEvmAddress } from "@/lib/flow-items/format"
import type { EvmSource } from "@/lib/flow-items/evm-node"

// BALLERZ on Flow EVM (2026-12-06): Trevor asked whether RPC picks up Ballerz sales on OpenSea.
// Shapes below are the EVM explorer's (Blockscout) as read that day.

const HOLDER = "0x000000000000000000000002acd88081197a0529"
const SELLER = "0x629fe4042e52389a04426ea6d80cafc7cce0e657"
const TX = "0x" + "ab".repeat(32)

const token = (id: number, owner: string, name: string, setId: string, file: string, set = "Ballerz") => ({
  id: String(id), owner: { hash: owner },
  metadata: { name, image: `ipfs://QmZ6dDfmAzbKq7V37DyUeB8uxbn7yHA4LtP1tyFCwMkF3x/${file}`, attributes: [{ trait_type: "team", value: "Tallahassee Tarantulas" }, { trait_type: "setID", value: setId }, { trait_type: "set", value: set }] },
})
const transfer = (id: number, tx: string, from: string, to: string) => ({ total: { token_id: String(id) }, transaction_hash: tx, from: { hash: from }, to: { hash: to }, timestamp: "2026-07-26T01:47:18.000000Z", block_number: 61000000 })
const seaportTx = (value: string, over: Record<string, unknown> = {}) => ({ to: { hash: "0x0000000000000068f116a894984e2db1123eb395", name: "Seaport" }, from: { hash: HOLDER }, status: "ok", value, ...over })

describe("pure parsers", () => {
  it("reads a Baller token: id, owner, set, number, art, traits", () => {
    const t = parseEvmToken(token(443, HOLDER.toUpperCase().replace("0X", "0x"), "Baller #346", "2", "346.png"))
    expect(t).toMatchObject({ nft_id: 443, owner: HOLDER, set_id: 2, baller_number: 346, traits: { team: "Tallahassee Tarantulas", setID: "2" } })
    expect(isBallerToken(t!)).toBe(true)
  })

  it("a Sneakerz token on the same contract is not a Baller", () => {
    const t = parseEvmToken(token(30995, HOLDER, "Sneakerz #14056", "7", "14056.gif", "Sneakerz"))
    expect(isBallerToken(t!)).toBe(false)
  })

  it("ipfsTail is the same for an ipfs:// URI and any gateway URL of that file", () => {
    expect(ipfsTail("ipfs://CID/346.png")).toBe("CID/346.png")
    expect(ipfsTail("https://ipfs.filebase.io/ipfs/CID/346.png")).toBe("CID/346.png")
    expect(ipfsTail(null)).toBeNull()
  })

  it("matchTemplate: set + number names it; the art settles a number Gaia used twice; identical twins stay unmatched", () => {
    const t = parseEvmToken(token(443, HOLDER, "Baller #346", "2", "346.png"))!
    const art = "https://ipfs.filebase.io/ipfs/QmZ6dDfmAzbKq7V37DyUeB8uxbn7yHA4LtP1tyFCwMkF3x/346.png"
    expect(matchTemplate(t, [{ template_id: 446, set_id: 2, baller_number: 346, image_url: art }, { template_id: 46, set_id: 1, baller_number: 346, image_url: "x" }])).toBe(446)
    expect(matchTemplate(t, [{ template_id: 446, set_id: 2, baller_number: 346, image_url: art }, { template_id: 447, set_id: 2, baller_number: 346, image_url: "https://h/ipfs/other/346.png" }])).toBe(446)
    expect(matchTemplate(t, [{ template_id: 446, set_id: 2, baller_number: 346, image_url: art }, { template_id: 447, set_id: 2, baller_number: 346, image_url: art }])).toBeNull()
    expect(matchTemplate(t, [])).toBeNull()
  })

  it("seaportSale: only a successful transaction sent to Seaport WITH FLOW is a priced sale", () => {
    expect(seaportSale(seaportTx("3000000000000000000000"))).toEqual({ sale: true, flow: 3000, buyer: HOLDER })
    expect(seaportSale(seaportTx("0"))).toEqual({ sale: false, reason: "no_flow_sent" })
    expect(seaportSale(seaportTx("1", { status: "error" }))).toEqual({ sale: false, reason: "failed_tx" })
    expect(seaportSale({ to: { name: null }, status: "ok", value: "5" })).toEqual({ sale: false, reason: "not_seaport" })
  })

  // Shape read 12-06 from three MFL Pack offers accepted on OpenSea (matchAdvancedOrders).
  const wf = (value: string, from: string, to: string) => ({ token: { address_hash: "0xd3bF53DAC106A0290B0483EcBC89d40FcC961f3e", type: "ERC-20" }, total: { value }, from: { hash: from }, to: { hash: to } })
  const nftMove = { token: { address_hash: GAIA_EVM_CONTRACT, type: "ERC-721" }, total: { token_id: "443" }, from: { hash: SELLER }, to: { hash: HOLDER } }

  it("wflowPaid: an accepted offer's price is the wrapped FLOW that left the buyer (seller's share + fee)", () => {
    expect(WFLOW_CONTRACT).toBe("0xd3bf53dac106a0290b0483ecbc89d40fcc961f3e")
    expect(wflowPaid({ items: [nftMove, wf("50000000000000000", HOLDER, "0xfee"), wf("4950000000000000000", HOLDER, SELLER)], next_page_params: null })).toEqual({ flow: 5, buyer: HOLDER })
  })

  it("wflowPaid is null, never a guess: two NFTs, another token, two payers, an unread page, nothing paid", () => {
    const pay = wf("1000000000000000000", HOLDER, SELLER)
    expect(wflowPaid({ items: [nftMove, nftMove, pay], next_page_params: null })).toBeNull()
    expect(wflowPaid({ items: [nftMove, { ...pay, token: { address_hash: "0xusdc", type: "ERC-20" } }], next_page_params: null })).toBeNull()
    expect(wflowPaid({ items: [nftMove, pay, wf("1", SELLER, HOLDER)], next_page_params: null })).toBeNull()
    expect(wflowPaid({ items: [nftMove, pay], next_page_params: { index: 50 } })).toBeNull()
    expect(wflowPaid({ items: [nftMove], next_page_params: null })).toBeNull()
    expect(wflowPaid({})).toBeNull()
  })

  it("parseEvmTransfer keeps the token, transaction, parties, time and block", () => {
    expect(parseEvmTransfer(transfer(443, TX, SELLER, HOLDER))).toEqual({ nft_id: 443, tx: TX, from: SELLER, to: HOLDER, at: "2026-07-26T01:47:18.000000Z", block: 61000000 })
    expect(parseEvmTransfer({ total: {}, transaction_hash: TX })).toBeNull()
  })

  it("an EVM transaction links to the EVM explorer, a Cadence one to Flowscan", () => {
    expect(flowscanTxHref(TX)).toBe(`https://evm.flowscan.io/tx/${TX}`)
    expect(flowscanTxHref("b1154ec6")).toBe("https://www.flowscan.io/tx/b1154ec6")
    expect(isEvmAddress(HOLDER)).toBe(true)
    expect(isEvmAddress("0x0a873b4e9d9a3be7")).toBe(false)
  })
})

describe("flowUsdAt", () => {
  it("flowUsdAt returns the price, and null (never 0) when it cannot be read", async () => {
    expect(await flowUsdAt("2026-07-26T01:47:18Z", async () => ({ coins: { "coingecko:flow": { price: 0.0251 } } }))).toBe(0.0251)
    expect(await flowUsdAt("2026-07-26T01:47:18Z", async () => ({ coins: {} }))).toBeNull()
    expect(await flowUsdAt("2026-07-26T01:47:18Z", async () => { throw new Error("429") })).toBeNull()
  })
})

// A recording supabase double: every chained call resolves to the table's canned answer.
function fakeDb(answers: Record<string, { data: unknown; error: unknown }>) {
  const writes: Array<{ table: string; op: string; payload: unknown }> = []
  const from = (table: string) => {
    let op = "select"
    let kind: string | null = null
    const q: Record<string, unknown> = {}
    const chain = new Proxy(q, {
      get(_t, prop: string) {
        if (prop === "then") {
          // A kind-scoped answer (`table:op:kind`, 2026-12-11) wins over the table's plain answer.
          const a = (kind !== null ? answers[`${table}:${op}:${kind}`] : undefined) ?? answers[`${table}:${op}`] ?? { data: [], error: null }
          return (res: (v: unknown) => void) => res(a)
        }
        return (...args: unknown[]) => {
          if (prop === "eq" && args[0] === "kind") kind = String(args[1])
          if (prop === "upsert" || prop === "update" || prop === "delete") { op = prop; writes.push({ table, op: prop, payload: args[0] }) }
          return chain
        }
      },
    })
    return chain
  }
  // get_ballerz_evm_held (2026-12-24): what RPC holds as on Flow EVM, both kinds in one answer.
  const rpc = async (fn: string) => answers[`rpc:${fn}`] ?? { data: [], error: null }
  return { db: { from, rpc }, writes }
}
const heldRows = (kind: string, ...ids: number[]) => ids.map((nft_id) => ({ kind, nft_id, holder_address: HOLDER }))

describe("runBallerzEvmRead", () => {
  // The chain, as evm-node.ts answers it. `over` replaces one answer by name.
  const HEAD = 89_000_000
  const CURSOR = { "event_cursor:select": { data: { last_processed_block: 88_960_000 }, error: null }, "event_cursor:update": { data: [{ id: "ballerz-evm-logs" }], error: null } }
  type Over = { supply?: number; tx?: unknown; moved?: unknown; price?: unknown; transfers?: Awaited<ReturnType<EvmSource["transfers"]>> }
  const asked: Array<[number, number]> = []
  const chain = (over: Over = {}): EvmSource => ({
    tokens: async () => {
      const items = [
        token(8599, HOLDER, "Baller #5344", "2", "5344.png"),
        token(443, BRIDGE_EVM_ACCOUNT, "Baller #346", "2", "346.png"),
        token(30995, HOLDER, "Sneakerz #14056", "7", "14056.gif", "Sneakerz"),
      ]
      return { items, complete: true, error: null, supply: over.supply ?? 3, block: HEAD }
    },
    transfers: async (_c, from, to) => {
      asked.push([from, to])
      return over.transfers ?? { items: [
        transfer(443, TX, SELLER, HOLDER),
        transfer(8599, "0x" + "cd".repeat(32), "0x0000000000000000000000000000000000000000", HOLDER),
      ], complete: true, error: null }
    },
    transaction: async () => { if (over.tx instanceof Error) throw over.tx; return over.tx ?? seaportTx("2000000000000000000000") },
    tokenTransfers: async () => over.moved ?? { items: [], next_page_params: null },
  })
  const price = (over: Over = {}) => async (url: string): Promise<unknown> => {
    if (!url.startsWith("https://coins.llama.fi/")) throw new Error(`unexpected read ${url}`)
    return over.price ?? { coins: { "coingecko:flow": { price: 0.025 } } }
  }
  const read = (db: unknown, over: Over = {}, now = "2026-12-24T21:30:00.000Z") => runBallerzEvmRead(db, chain(over), price(over), now)
  const cursorWrites = (w: Array<{ table: string; op: string; payload: unknown }>) => w.filter((x) => x.table === "event_cursor" && x.op === "update")
  const templates = { data: [{ template_id: 5400, set_id: 2, baller_number: 5344, image_url: "https://ipfs.filebase.io/ipfs/QmZ6dDfmAzbKq7V37DyUeB8uxbn7yHA4LtP1tyFCwMkF3x/5344.png" }, { template_id: 446, set_id: 2, baller_number: 346, image_url: null }], error: null }

  it("stores a Baller on EVM under its EVM holder, leaves one the bridge holds alone, and prices the OpenSea sale in dollars", async () => {
    const { db, writes } = fakeDb({
      "ballerz_templates:select": templates, ...CURSOR,
      "flow_items:upsert": { data: [{ nft_id: 8599 }], error: null },
      "rpc:get_ballerz_evm_held": { data: heldRows("baller", 8599), error: null },
      "flow_item_sales:upsert": { data: [{ id: 1 }], error: null },
    })
    const r = await read(db)
    expect(r.error).toBeNull()
    expect(r.ok).toBe(true)
    expect(r.counts).toMatchObject({ tokens_read: 3, token_list_complete: 1, ballerz_bridged_ever: 2, ballerz_on_evm: 1, ballerz_back_on_cadence: 1, holders_written: 1, evm_holders_retired: 0, sales_found: 1, sales_written: 1 })
    const holder = writes.find((w) => w.table === "flow_items" && w.op === "upsert")!.payload as Array<Record<string, unknown>>
    expect(holder).toHaveLength(1)
    expect(holder[0]).toMatchObject({ nft_id: 8599, template_id: 5400, holder_address: HOLDER, name: "Baller #5344", kind: "baller" })
    const sale = writes.find((w) => w.table === "flow_item_sales")!.payload as Array<Record<string, unknown>>
    expect(sale).toEqual([expect.objectContaining({ nft_id: 443, price_usd: 50, currency: "FLOW", venue: OPENSEA_VENUE, seller_address: SELLER, buyer_address: HOLDER, transaction_hash: TX, block_height: 61000000 })])
    // The sold Baller is back on Cadence: its row is added insert-only, with no holder claimed.
    const back = writes.filter((w) => w.table === "flow_items" && w.op === "upsert")[1].payload as Array<Record<string, unknown>>
    expect(back).toEqual([expect.objectContaining({ nft_id: 443, template_id: 446, name: "Baller #346" })])
    expect(back[0]).not.toHaveProperty("holder_address")
    expect(back[0]).not.toHaveProperty("holder_checked_at")
    // The bridge-in mint of 8599 is not a sale candidate, so its transaction was never read.
    expect(r.counts.ballerz_transfer_txs).toBe(1)
    // The range starts right after the cursor and ends at the block the token list was read at.
    expect(asked.at(-1)).toEqual([88_960_001, HEAD])
    expect(cursorWrites(writes).map((w) => w.payload)).toEqual([expect.objectContaining({ last_processed_block: HEAD })])
    expect(r.counts).toMatchObject({ evm_cursor_before: 88_960_000, evm_cursor_after: HEAD })
  })

  it("holds the cursor when a transfer range, a transaction or a price was not read, so the sale is found next run", async () => {
    const answers = { "ballerz_templates:select": templates, ...CURSOR, "flow_items:upsert": { data: [{ nft_id: 8599 }], error: null } }
    for (const over of [{ transfers: { items: [], complete: false, error: "HTTP 503" } }, { tx: new Error("HTTP 503") }, { price: { coins: {} } }] as Over[]) {
      const { db, writes } = fakeDb(answers)
      const r = await read(db, over)
      expect(r.ok).toBe(false)
      expect(cursorWrites(writes)).toEqual([])
      expect(r.counts).toMatchObject({ evm_cursor_before: 88_960_000, evm_cursor_after: 88_960_000 })
    }
  })

  it("an unreadable cursor, or one that did not move, fails the run", async () => {
    const base = { "ballerz_templates:select": templates, "flow_items:upsert": { data: [{ nft_id: 8599 }], error: null }, "flow_item_sales:upsert": { data: [{ id: 1 }], error: null } }
    expect(await read(fakeDb({ ...base, "event_cursor:select": { data: null, error: null } }).db)).toMatchObject({ ok: false, error: "evm cursor unreadable" })
    const stuck = await read(fakeDb({ ...base, ...CURSOR, "event_cursor:update": { data: [], error: null } }).db)
    expect(stuck).toMatchObject({ ok: false, error: "evm cursor not advanced" })
  })

  it("a failed read of what RPC holds as on EVM retires nothing and fails the run", async () => {
    const { db, writes } = fakeDb({ "ballerz_templates:select": templates, ...CURSOR, "flow_items:upsert": { data: [{ nft_id: 8599 }], error: null }, "rpc:get_ballerz_evm_held": { data: null, error: { message: "timeout" } } })
    expect(await read(db)).toMatchObject({ ok: false, error: "evm holders read: timeout" })
    expect(writes.some((w) => w.op === "update")).toBe(false)
  })

  it("an incomplete token list retires no EVM holder and fails the run", async () => {
    const { db, writes } = fakeDb({ "ballerz_templates:select": templates, ...CURSOR, "flow_items:upsert": { data: [{ nft_id: 8599 }], error: null }, "flow_item_sales:upsert": { data: [{ id: 1 }], error: null } })
    const r = await read(db, { supply: 225 })
    expect(r.ok).toBe(false)
    expect(r.error).toContain("token list incomplete (3 of 225)")
    expect(r.counts.evm_holders_retired).toBeNull()
    expect(writes.some((w) => w.op === "update")).toBe(false)
    // It also reads no transfers: the cursor stays, so nothing in the range is skipped.
    expect(writes.some((w) => w.table === "flow_item_sales")).toBe(false)
  })

  it("retires a stored EVM holder the complete list no longer shows on EVM", async () => {
    const { db, writes } = fakeDb({
      "ballerz_templates:select": templates, ...CURSOR,
      "flow_items:upsert": { data: [{ nft_id: 8599 }], error: null },
      "rpc:get_ballerz_evm_held": { data: heldRows("baller", 8599, 443), error: null },
      "flow_items:update": { data: [{ nft_id: 443 }], error: null },
      "flow_item_sales:upsert": { data: [{ id: 1 }], error: null },
    })
    const r = await read(db)
    expect(r.counts.evm_holders_retired).toBe(1)
    expect(writes.find((w) => w.table === "flow_items" && w.op === "update")!.payload).toMatchObject({ holder_address: null })
  })

  it("a sale whose FLOW price could not be read is not stored at a guessed price, and fails the run", async () => {
    const { db, writes } = fakeDb({ "ballerz_templates:select": templates, ...CURSOR, "flow_items:upsert": { data: [{ nft_id: 8599 }], error: null } })
    const r = await read(db, { price: { coins: {} } })
    expect(r.ok).toBe(false)
    expect(r.counts).toMatchObject({ sales_found: 0, sale_price_unread: 1, sales_written: 0 })
    expect(writes.some((w) => w.table === "flow_item_sales")).toBe(false)
  })

  it("an offer accepted in wrapped FLOW is priced from what the buyer paid; an unreadable payment is counted, not stored", async () => {
    const answers = { "ballerz_templates:select": templates, ...CURSOR, "flow_items:upsert": { data: [{ nft_id: 8599 }], error: null }, "flow_item_sales:upsert": { data: [{ id: 1 }], error: null } }
    const moved = { items: [{ token: { address_hash: GAIA_EVM_CONTRACT, type: "ERC-721" }, total: { token_id: "443" }, from: { hash: SELLER }, to: { hash: HOLDER } }, { token: { address_hash: WFLOW_CONTRACT, type: "ERC-20" }, total: { value: "4000000000000000000000" }, from: { hash: HOLDER }, to: { hash: SELLER } }], next_page_params: null }
    const a = fakeDb(answers)
    const r = await read(a.db, { tx: seaportTx("0"), moved })
    expect(r.ok).toBe(true)
    expect(r.counts).toMatchObject({ sales_found: 1, sales_from_accepted_offers: 1, sale_no_flow_sent: 0 })
    expect(a.writes.find((w) => w.table === "flow_item_sales")!.payload).toEqual([expect.objectContaining({ nft_id: 443, price_usd: 100, currency: "FLOW" })])
    const b = fakeDb(answers)
    const r2 = await read(b.db, { tx: seaportTx("0"), moved: { items: [moved.items[0]], next_page_params: null } })
    expect(r2.counts).toMatchObject({ sales_found: 0, sale_no_flow_sent: 1 })
    expect(b.writes.some((w) => w.table === "flow_item_sales")).toBe(false)
  })

  it("a transfer that is not an OpenSea purchase is counted, never stored as a sale", async () => {
    const { db, writes } = fakeDb({ "ballerz_templates:select": templates, ...CURSOR, "flow_items:upsert": { data: [{ nft_id: 8599 }], error: null } })
    const r = await read(db, { tx: { to: { name: null }, status: "ok", value: "0" } })
    expect(r.ok).toBe(true)
    expect(r.counts).toMatchObject({ not_seaport: 1, sales_found: 0 })
    expect(writes.some((w) => w.table === "flow_item_sales")).toBe(false)
  })

  it("a failed holder write fails the run (ok is derived from what landed)", async () => {
    const { db } = fakeDb({ "ballerz_templates:select": templates, ...CURSOR, "flow_items:upsert": { data: null, error: { message: "boom" } } })
    const r = await read(db)
    expect(r).toMatchObject({ ok: false, error: "flow_items write: boom" })
  })
})

// ── OpenSea asks ── listing shape copied from OpenSea's API as read 2026-12-06 (4 live listings).
const listing = (id: number, flow: string, over: Record<string, unknown> = {}) => ({
  order_hash: "0x" + String(id), chain: "flow", type: "basic", status: "ACTIVE", remaining_quantity: 1,
  price: { current: { currency: "FLOW", decimals: 18, value: flow + "000000000000000000" } },
  protocol_data: { parameters: { offerer: "0x000000000000000000000002379CDB7D045607DB", endTime: "1799396713", offer: [{ itemType: 2, token: "0x798b0eFfe43a1144Acf1be107F2E04BC5688fAb6", identifierOrCriteria: String(id) }] } },
  ...over,
})

describe("parseOpenSeaListing", () => {
  it("a live fixed-price listing of one Gaia token: id, FLOW, seller, expiry", () => {
    expect(parseOpenSeaListing(listing(2557, "50000"))).toEqual({ nft_id: 2557, native: 50000, currency: "FLOW", seller: "0x000000000000000000000002379cdb7d045607db", expiresAt: "2027-01-08T08:25:13.000Z" })
  })

  it("null for anything that is not that: inactive, filled, another contract, a bundle, a criteria order, no price", () => {
    expect(parseOpenSeaListing(listing(1, "5", { status: "CANCELLED" }))).toBeNull()
    expect(parseOpenSeaListing(listing(1, "5", { remaining_quantity: 0 }))).toBeNull()
    const p = (offer: unknown[]) => ({ ...listing(1, "5"), protocol_data: { parameters: { offer } } })
    expect(parseOpenSeaListing(p([{ itemType: 2, token: "0x0000000000000000000000000000000000000001", identifierOrCriteria: "1" }]))).toBeNull()
    expect(parseOpenSeaListing(p([{ itemType: 2, token: GAIA_EVM_CONTRACT, identifierOrCriteria: "1" }, { itemType: 2, token: GAIA_EVM_CONTRACT, identifierOrCriteria: "2" }]))).toBeNull()
    expect(parseOpenSeaListing(p([{ itemType: 4, token: GAIA_EVM_CONTRACT, identifierOrCriteria: "1" }]))).toBeNull()
    expect(parseOpenSeaListing({ ...listing(1, "5"), price: {} })).toBeNull()
    expect(parseOpenSeaListing(null)).toBeNull()
  })

  it("the item URL shape", () => {
    expect(openSeaFlowItemUrl(829)).toBe("https://opensea.io/item/flow/0x798b0effe43a1144acf1be107f2e04bc5688fab6/829")
  })
})

describe("runBallerzOpenSeaAsks", () => {
  const held = { data: heldRows("baller", 2557, 829), error: null }
  const price = async () => ({ coins: { "coingecko:flow": { price: 0.0114 } } })
  const api = (pages: Array<Record<string, unknown> | Error>, over: { key?: () => Promise<string>; slug?: unknown } = {}) => {
    const calls: Array<{ url: string; key: string }> = []
    let i = 0
    return {
      calls,
      key: over.key ?? (async () => "KEY-NOT-TO-BE-LOGGED"),
      get: async (url: string, key: string) => {
        calls.push({ url, key })
        if (url.includes("/chain/flow/contract/")) return { collection: "slug" in over ? over.slug : "ballerz-3" }
        const p = pages[i++]
        if (p instanceof Error) throw p
        return p
      },
    }
  }
  // 12-06's real book: three Sneakerz and one Baller.
  const book = { listings: [listing(15797, "1000"), listing(22079, "1000"), listing(16849, "1000"), listing(2557, "50000")] }

  it("stores the ask on a Baller held on EVM, in FLOW and dollars, and leaves other Gaia sets' listings out", async () => {
    const { db, writes } = fakeDb({ "rpc:get_ballerz_evm_held": held, "flow_item_asks:upsert": { data: [{ nft_id: 2557 }], error: null }, "flow_item_asks:select:baller": { data: [{ nft_id: 2557 }], error: null } })
    const a = api([book])
    const r = await runBallerzOpenSeaAsks(db, a, price, "2026-12-06T23:40:00.000Z")
    expect(r).toMatchObject({ ok: true, error: null })
    expect(r.counts).toMatchObject({ ballerz_on_evm: 2, listings_read: 4, book_complete: 1, other_listings: 3, asks_found: 1, asks_written: 1, asks_retired: 0, asks_without_usd: 0 })
    expect(writes.find((w) => w.op === "upsert")!.payload).toEqual([expect.objectContaining({ nft_id: 2557, venue: "opensea_flow_evm", price_native: 50000, currency: "FLOW", price_usd: 570, last_seen_at: "2026-12-06T23:40:00.000Z", venue_url: openSeaFlowItemUrl(2557) })])
    expect(a.calls[1].url).toBe("https://api.opensea.io/api/v2/listings/collection/ballerz-3/all?limit=100")
    // The key travels only as the request's key: never into the report.
    expect(JSON.stringify(r)).not.toContain("KEY-NOT-TO-BE-LOGGED")
  })

  it("follows `next`, and a complete book that no longer shows a stored ask deletes it", async () => {
    const { db, writes } = fakeDb({ "rpc:get_ballerz_evm_held": held, "flow_item_asks:select:baller": { data: [{ nft_id: 2557 }], error: null }, "flow_item_asks:delete": { data: [{ nft_id: 2557 }], error: null } })
    const a = api([{ listings: [listing(15797, "1000")], next: "cursor1" }, { listings: [] }])
    const r = await runBallerzOpenSeaAsks(db, a, price, "2026-12-06T23:40:00.000Z")
    expect(r.ok).toBe(true)
    expect(a.calls[2].url).toContain("&next=cursor1")
    expect(r.counts).toMatchObject({ listings_read: 1, asks_found: 0, asks_retired: 1 })
    expect(writes.filter((w) => w.op === "delete")).toHaveLength(1)
  })

  it("an incomplete book stores what it read, deletes nothing and fails the run", async () => {
    const { db, writes } = fakeDb({ "rpc:get_ballerz_evm_held": held, "flow_item_asks:upsert": { data: [{ nft_id: 2557 }], error: null }, "flow_item_asks:select:baller": { data: [{ nft_id: 2557 }, { nft_id: 829 }], error: null } })
    const r = await runBallerzOpenSeaAsks(db, api([{ listings: [listing(2557, "50000")], next: "c" }, new Error("HTTP 429 /api/v2/listings")]), price, "2026-12-06T23:40:00.000Z")
    expect(r.ok).toBe(false)
    expect(r.error).toBe("OpenSea book incomplete: HTTP 429 /api/v2/listings")
    expect(r.counts).toMatchObject({ asks_written: 1, asks_retired: null })
    expect(writes.some((w) => w.op === "delete")).toBe(false)
  })

  it("no key, or no collection for the contract, fails the run before anything is written", async () => {
    const a = fakeDb({ "rpc:get_ballerz_evm_held": held })
    expect(await runBallerzOpenSeaAsks(a.db, api([book], { key: async () => { throw new Error("HTTP 403 api.opensea.io/auth/keys") } }), price, "t")).toMatchObject({ ok: false, error: "opensea key: HTTP 403 api.opensea.io/auth/keys" })
    expect(await runBallerzOpenSeaAsks(a.db, api([book], { slug: null }), price, "t")).toMatchObject({ ok: false, error: "opensea contract: no collection slug" })
    expect(a.writes).toHaveLength(0)
  })

  it("an unread FLOW price stores the ask in FLOW with no dollar figure, never a guessed one", async () => {
    const { db, writes } = fakeDb({ "rpc:get_ballerz_evm_held": held, "flow_item_asks:upsert": { data: [{ nft_id: 2557 }], error: null }, "flow_item_asks:select:baller": { data: [{ nft_id: 2557 }], error: null } })
    const r = await runBallerzOpenSeaAsks(db, api([book]), async () => { throw new Error("429") }, "2026-12-06T23:40:00.000Z")
    expect(r.ok).toBe(true)
    expect(r.counts).toMatchObject({ asks_without_usd: 1, flow_usd: null })
    expect((writes.find((w) => w.op === "upsert")!.payload as Array<Record<string, unknown>>)[0]).toMatchObject({ price_native: 50000, price_usd: null })
  })

  it("a failed ask write fails the run", async () => {
    const { db } = fakeDb({ "rpc:get_ballerz_evm_held": held, "flow_item_asks:upsert": { data: null, error: { message: "boom" } } })
    expect(await runBallerzOpenSeaAsks(db, api([book]), price, "t")).toMatchObject({ ok: false, error: "flow_item_asks write: boom" })
  })
})

// 2026-12-11: Sneakerz (Gaia set 7) are most of the bridged Gaia NFTs; the EVM lane now reads them too.
describe("Sneakerz on Flow EVM", () => {
  it("parses a Sneaker token and matches its template by number", () => {
    const t = parseEvmToken(token(30995, HOLDER, "Sneakerz #14056", "7", "14056.gif", "Sneakerz"))!
    expect(t.sneaker_number).toBe(14056)
    expect(t.baller_number).toBeNull()
    expect(isSneakerToken(t)).toBe(true)
    expect(isBallerToken(t)).toBe(false)
    expect(matchSneakerTemplate(t, [{ template_id: 24000, sneaker_number: 14056, image_url: null }])).toBe(24000)
    expect(matchSneakerTemplate(t, [])).toBeNull()
  })

  it("stores a Sneaker on EVM under its EVM holder as kind sneaker, and names an OpenSea sale of one as a Sneaker sale", async () => {
    const SALE_TX = "0x" + "ef".repeat(32)
    const price = async () => ({ coins: { "coingecko:flow": { price: 0.5 } } })
    const chain: EvmSource = {
      tokens: async () => ({ items: [token(30995, HOLDER, "Sneakerz #14056", "7", "14056.gif", "Sneakerz"), token(30996, BRIDGE_EVM_ACCOUNT, "Sneakerz #14057", "7", "14057.gif", "Sneakerz")], complete: true, error: null, supply: 2, block: 89_000_000 }),
      transfers: async () => ({ items: [transfer(30995, SALE_TX, SELLER, HOLDER)], complete: true, error: null }),
      transaction: async () => seaportTx("20000000000000000000"),
      tokenTransfers: async () => ({ items: [], next_page_params: null }),
    }
    const { db, writes } = fakeDb({
      "sneakerz_templates:select": { data: [{ template_id: 24000, sneaker_number: 14056, image_url: null }, { template_id: 24001, sneaker_number: 14057, image_url: null }], error: null },
      "flow_items:upsert": { data: [{ nft_id: 30995 }], error: null },
      "event_cursor:select": { data: { last_processed_block: 88_960_000 }, error: null },
      "event_cursor:update": { data: [{ id: "ballerz-evm-logs" }], error: null },
      "flow_item_sales:upsert": { data: [{ id: 1 }], error: null },
    })
    const r = await runBallerzEvmRead(db, chain, price, "2026-12-11T18:30:00.000Z")
    expect(r.error).toBeNull()
    expect(r.counts).toMatchObject({ sneakerz_bridged_ever: 2, sneakerz_on_evm: 1, sneakerz_back_on_cadence: 1, sneaker_holders_written: 1, sneakerz_transfer_txs: 1, sneaker_sales_found: 1, ballerz_bridged_ever: 0 })
    const ups = writes.filter((w) => w.table === "flow_items" && w.op === "upsert").map((w) => w.payload as Array<Record<string, unknown>>)
    expect(ups[0]).toEqual([expect.objectContaining({ kind: "sneaker", nft_id: 30995, template_id: 24000, holder_address: HOLDER, name: "Sneaker #14056" })])
    // Back on Cadence: insert-only, no holder claimed.
    expect(ups[1]).toEqual([expect.objectContaining({ kind: "sneaker", nft_id: 30996, template_id: 24001 })])
    expect(ups[1][0]).not.toHaveProperty("holder_address")
    const sale = writes.find((w) => w.table === "flow_item_sales")!.payload as Array<Record<string, unknown>>
    expect(sale).toEqual([expect.objectContaining({ kind: "sneaker", nft_id: 30995, price_usd: 10, venue: OPENSEA_VENUE })])
  })
})

// 2026-12-11: OpenSea asks for Sneakerz held on EVM, stored under kind sneaker.
describe("runBallerzOpenSeaAsks — Sneakerz", () => {
  it("stores a Sneaker's ask as kind sneaker, and a Baller's as kind baller", async () => {
    const price = async () => ({ coins: { "coingecko:flow": { price: 0.01 } } })
    const api = { key: async () => "K", get: async (url: string) => url.includes("/chain/flow/contract/") ? { collection: "ballerz-3" } : { listings: [listing(15797, "1000"), listing(2557, "50000")] } }
    const { db, writes } = fakeDb({
      "rpc:get_ballerz_evm_held": { data: [...heldRows("baller", 2557), ...heldRows("sneaker", 15797)], error: null },
      "flow_item_asks:upsert": { data: [{ nft_id: 2557 }, { nft_id: 15797 }], error: null },
    })
    const r = await runBallerzOpenSeaAsks(db, api, price, "2026-12-11T19:00:00.000Z")
    expect(r).toMatchObject({ ok: true })
    expect(r.counts).toMatchObject({ ballerz_on_evm: 1, sneakerz_on_evm: 1, asks_found: 2, sneaker_asks_found: 1, other_listings: 0 })
    const rows = writes.find((w) => w.op === "upsert")!.payload as Array<Record<string, unknown>>
    expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ nft_id: 15797, kind: "sneaker", price_native: 1000, price_usd: 10 }), expect.objectContaining({ nft_id: 2557, kind: "baller" })]))
  })
})
