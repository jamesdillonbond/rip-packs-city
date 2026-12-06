import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

import {
  BRIDGE_EVM_ACCOUNT, GAIA_EVM_CONTRACT, OPENSEA_VENUE, flowUsdAt, ipfsTail, isBallerToken, matchTemplate,
  openSeaFlowItemUrl, parseOpenSeaItem, runBallerzOpenSeaAsks,
  parseEvmToken, parseEvmTransfer, readAllPages, runBallerzEvmRead, seaportSale, wflowPaid, WFLOW_CONTRACT,
} from "@/lib/flow-items/evm"
import { flowscanTxHref, isEvmAddress } from "@/lib/flow-items/format"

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

describe("readAllPages / flowUsdAt", () => {
  it("follows next_page_params to the end, and reports a failed page as incomplete with what it read", async () => {
    const pages: Record<string, unknown> = {
      "/x": { items: [1, 2], next_page_params: { unique_token: 5 } },
      "/x?unique_token=5": { items: [3], next_page_params: null },
    }
    const ok = await readAllPages("/x", async (u) => pages[u.replace("https://evm.flowscan.io/api/v2", "")])
    expect(ok).toEqual({ items: [1, 2, 3], complete: true, error: null })
    const bad = await readAllPages("/x", async (u) => { if (u.includes("unique_token")) throw new Error("HTTP 502"); return pages["/x"] })
    expect(bad).toEqual({ items: [1, 2], complete: false, error: "HTTP 502" })
  })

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
    const q: Record<string, unknown> = {}
    const chain = new Proxy(q, {
      get(_t, prop: string) {
        if (prop === "then") {
          const a = answers[`${table}:${op}`] ?? { data: [], error: null }
          return (res: (v: unknown) => void) => res(a)
        }
        return (...args: unknown[]) => {
          if (prop === "upsert" || prop === "update" || prop === "delete") { op = prop; writes.push({ table, op: prop, payload: args[0] }) }
          return chain
        }
      },
    })
    return chain
  }
  return { db: { from }, writes }
}

describe("runBallerzEvmRead", () => {
  const explorer = (over: Record<string, unknown> = {}) => async (url: string): Promise<unknown> => {
    const routes: Record<string, unknown> = {
      [`/tokens/${GAIA_EVM_CONTRACT}`]: { total_supply: "3" },
      [`/tokens/${GAIA_EVM_CONTRACT}/instances`]: { items: [
        token(8599, HOLDER, "Baller #5344", "2", "5344.png"),
        token(443, BRIDGE_EVM_ACCOUNT, "Baller #346", "2", "346.png"),
        token(30995, HOLDER, "Sneakerz #14056", "7", "14056.gif", "Sneakerz"),
      ], next_page_params: null },
      [`/tokens/${GAIA_EVM_CONTRACT}/transfers`]: { items: [
        transfer(443, TX, SELLER, HOLDER),
        transfer(8599, "0x" + "cd".repeat(32), "0x0000000000000000000000000000000000000000", HOLDER),
      ], next_page_params: null },
      [`/transactions/${TX}`]: seaportTx("2000000000000000000000"),
      ...over,
    }
    if (url.startsWith("https://coins.llama.fi/")) return "price" in over ? over.price : { coins: { "coingecko:flow": { price: 0.025 } } }
    const key = url.replace("https://evm.flowscan.io/api/v2", "")
    if (!(key in routes) || routes[key] === undefined) throw new Error(`HTTP 404 ${key}`)
    return routes[key]
  }
  const templates = { data: [{ template_id: 5400, set_id: 2, baller_number: 5344, image_url: "https://ipfs.filebase.io/ipfs/QmZ6dDfmAzbKq7V37DyUeB8uxbn7yHA4LtP1tyFCwMkF3x/5344.png" }, { template_id: 446, set_id: 2, baller_number: 346, image_url: null }], error: null }

  it("stores a Baller on EVM under its EVM holder, leaves one the bridge holds alone, and prices the OpenSea sale in dollars", async () => {
    const { db, writes } = fakeDb({
      "ballerz_templates:select": templates,
      "flow_items:upsert": { data: [{ nft_id: 8599 }], error: null },
      "flow_items:select": { data: [{ nft_id: 8599, holder_address: HOLDER }], error: null },
      "flow_item_sales:upsert": { data: [{ id: 1 }], error: null },
    })
    const r = await runBallerzEvmRead(db, explorer(), "2026-12-06T21:30:00.000Z")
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
  })

  it("an incomplete token list retires no EVM holder and fails the run", async () => {
    const { db, writes } = fakeDb({ "ballerz_templates:select": templates, "flow_items:upsert": { data: [{ nft_id: 8599 }], error: null }, "flow_item_sales:upsert": { data: [{ id: 1 }], error: null } })
    const r = await runBallerzEvmRead(db, explorer({ [`/tokens/${GAIA_EVM_CONTRACT}`]: { total_supply: "225" } }), "2026-12-06T21:30:00.000Z")
    expect(r.ok).toBe(false)
    expect(r.error).toContain("token list incomplete (3 of 225)")
    expect(r.counts.evm_holders_retired).toBeNull()
    expect(writes.some((w) => w.op === "update")).toBe(false)
  })

  it("retires a stored EVM holder the complete list no longer shows on EVM", async () => {
    const { db, writes } = fakeDb({
      "ballerz_templates:select": templates,
      "flow_items:upsert": { data: [{ nft_id: 8599 }], error: null },
      "flow_items:select": { data: [{ nft_id: 8599, holder_address: HOLDER }, { nft_id: 443, holder_address: SELLER }], error: null },
      "flow_items:update": { data: [{ nft_id: 443 }], error: null },
      "flow_item_sales:upsert": { data: [{ id: 1 }], error: null },
    })
    const r = await runBallerzEvmRead(db, explorer(), "2026-12-06T21:30:00.000Z")
    expect(r.counts.evm_holders_retired).toBe(1)
    expect(writes.find((w) => w.op === "update")!.payload).toMatchObject({ holder_address: null })
  })

  it("a sale whose FLOW price could not be read is not stored at a guessed price, and fails the run", async () => {
    const { db, writes } = fakeDb({ "ballerz_templates:select": templates, "flow_items:upsert": { data: [{ nft_id: 8599 }], error: null }, "flow_items:select": { data: [], error: null } })
    const r = await runBallerzEvmRead(db, explorer({ price: { coins: {} } }), "2026-12-06T21:30:00.000Z")
    expect(r.ok).toBe(false)
    expect(r.counts).toMatchObject({ sales_found: 0, sale_price_unread: 1, sales_written: 0 })
    expect(writes.some((w) => w.table === "flow_item_sales")).toBe(false)
  })

  it("an offer accepted in wrapped FLOW is priced from what the buyer paid; an unreadable payment is counted, not stored", async () => {
    const answers = { "ballerz_templates:select": templates, "flow_items:upsert": { data: [{ nft_id: 8599 }], error: null }, "flow_items:select": { data: [], error: null }, "flow_item_sales:upsert": { data: [{ id: 1 }], error: null } }
    const moved = { items: [{ token: { address_hash: GAIA_EVM_CONTRACT, type: "ERC-721" }, total: { token_id: "443" }, from: { hash: SELLER }, to: { hash: HOLDER } }, { token: { address_hash: WFLOW_CONTRACT, type: "ERC-20" }, total: { value: "4000000000000000000000" }, from: { hash: HOLDER }, to: { hash: SELLER } }], next_page_params: null }
    const a = fakeDb(answers)
    const r = await runBallerzEvmRead(a.db, explorer({ [`/transactions/${TX}`]: seaportTx("0"), [`/transactions/${TX}/token-transfers`]: moved }), "2026-12-06T21:30:00.000Z")
    expect(r.ok).toBe(true)
    expect(r.counts).toMatchObject({ sales_found: 1, sales_from_accepted_offers: 1, sale_no_flow_sent: 0 })
    expect(a.writes.find((w) => w.table === "flow_item_sales")!.payload).toEqual([expect.objectContaining({ nft_id: 443, price_usd: 100, currency: "FLOW" })])
    const b = fakeDb(answers)
    const r2 = await runBallerzEvmRead(b.db, explorer({ [`/transactions/${TX}`]: seaportTx("0"), [`/transactions/${TX}/token-transfers`]: { items: [moved.items[0]], next_page_params: null } }), "2026-12-06T21:30:00.000Z")
    expect(r2.counts).toMatchObject({ sales_found: 0, sale_no_flow_sent: 1 })
    expect(b.writes.some((w) => w.table === "flow_item_sales")).toBe(false)
  })

  it("a transfer that is not an OpenSea purchase is counted, never stored as a sale", async () => {
    const { db, writes } = fakeDb({ "ballerz_templates:select": templates, "flow_items:upsert": { data: [{ nft_id: 8599 }], error: null }, "flow_items:select": { data: [], error: null } })
    const r = await runBallerzEvmRead(db, explorer({ [`/transactions/${TX}`]: { to: { name: null }, status: "ok", value: "0" } }), "2026-12-06T21:30:00.000Z")
    expect(r.ok).toBe(true)
    expect(r.counts).toMatchObject({ not_seaport: 1, sales_found: 0 })
    expect(writes.some((w) => w.table === "flow_item_sales")).toBe(false)
  })

  it("a failed holder write fails the run (ok is derived from what landed)", async () => {
    const { db } = fakeDb({ "ballerz_templates:select": templates, "flow_items:upsert": { data: null, error: { message: "boom" } } })
    const r = await runBallerzEvmRead(db, explorer(), "2026-12-06T21:30:00.000Z")
    expect(r).toMatchObject({ ok: false, error: "flow_items write: boom" })
  })
})

// ── OpenSea asks ── page shapes copied from the two live pages read 2026-12-06 (token 2557 listed, 829 not).
const ld = (o: Record<string, unknown>) => `<html><head><script type="application/ld+json">${JSON.stringify({ "@type": "BreadcrumbList" })}</script><script type="application/ld+json">${JSON.stringify(o)}</script></head><body>`
const listedPage = (id: number, usd = 568.9255, unit = 50000) => ld({ "@context": "https://schema.org", "@type": "Product", name: "Baller #1749", sku: String(id), offers: { "@type": "Offer", priceCurrency: "USD", price: usd, availability: "https://schema.org/InStock", priceValidUntil: "2027-01-08T08:25:13.000Z", seller: { "@type": "Person", name: "KCTFL" } } })
  + `<script>x=pricePerItem:$R[70]={__typename:"Price",usd:${usd},token:$R[71]={__typename:"TokenPrice",unit:${unit},symbol:"FLOW",address:"0x0"}}</script></body></html>`
// An unlisted item's page still carries offers.price: the COLLECTION FLOOR, with no availability.
const unlistedPage = (id: number) => ld({ "@context": "https://schema.org", "@type": "Product", name: "Baller #736", sku: String(id), offers: { "@type": "Offer", priceCurrency: "USD", price: 11.37851 } }) + `<script>pricePerItem:$R[9]={__typename:"Price",usd:11.37851,token:$R[10]={__typename:"TokenPrice",unit:1000,symbol:"FLOW"}}</script></body></html>`

describe("parseOpenSeaItem", () => {
  it("a listed item: dollars, the ask in FLOW, seller and expiry", () => {
    expect(parseOpenSeaItem(listedPage(2557), 2557)).toEqual({ listed: true, usd: 568.93, native: 50000, currency: "FLOW", seller: "KCTFL", expiresAt: "2027-01-08T08:25:13.000Z" })
  })

  it("the collection floor on an unlisted item's page is NOT an ask", () => {
    expect(parseOpenSeaItem(unlistedPage(829), 829)).toEqual({ listed: false })
  })

  it("a page that is not this item's page is unread (null), never 'not listed'", () => {
    expect(parseOpenSeaItem(unlistedPage(829), 830)).toBeNull()
    expect(parseOpenSeaItem("<html><title>Ballerz - Collection | OpenSea</title></html>", 829)).toBeNull()
    expect(parseOpenSeaItem("", 829)).toBeNull()
  })

  it("the FLOW figure is taken only from the entry whose dollars are the offer's; otherwise it stays null", () => {
    const page = listedPage(2557).replace("usd:568.9255,token", "usd:11.38,token")
    expect(parseOpenSeaItem(page, 2557)).toMatchObject({ listed: true, usd: 568.93, native: null, currency: null })
  })

  it("the item URL shape", () => {
    expect(openSeaFlowItemUrl(829)).toBe("https://opensea.io/item/flow/0x798b0effe43a1144acf1be107f2e04bc5688fab6/829")
  })
})

describe("runBallerzOpenSeaAsks", () => {
  const held = { data: [{ nft_id: 2557 }, { nft_id: 829 }], error: null }
  const pages = (over: Record<number, string | Error> = {}) => async (url: string) => {
    const id = Number(url.split("/").pop())
    const p = id in over ? over[id] : id === 2557 ? listedPage(2557) : unlistedPage(id)
    if (p instanceof Error) throw p
    return p
  }

  it("stores the ask a page shows, and deletes a stored ask whose page now shows none", async () => {
    const { db, writes } = fakeDb({
      "flow_items:select": held,
      "flow_item_asks:upsert": { data: [{ nft_id: 2557 }], error: null },
      "flow_item_asks:select": { data: [{ nft_id: 2557 }, { nft_id: 829 }], error: null },
      "flow_item_asks:delete": { data: [{ nft_id: 829 }], error: null },
    })
    const r = await runBallerzOpenSeaAsks(db, pages(), "2026-12-06T22:30:00.000Z")
    expect(r).toMatchObject({ ok: true, error: null })
    expect(r.counts).toMatchObject({ ballerz_on_evm: 2, pages_unread: 0, asks_found: 1, not_listed: 1, asks_written: 1, asks_retired: 1 })
    expect(writes.find((w) => w.op === "upsert")!.payload).toEqual([expect.objectContaining({ nft_id: 2557, venue: "opensea_flow_evm", price_usd: 568.93, price_native: 50000, currency: "FLOW", last_seen_at: "2026-12-06T22:30:00.000Z", venue_url: openSeaFlowItemUrl(2557) })])
    expect(writes.filter((w) => w.op === "delete")).toHaveLength(1)
  })

  it("a page that could not be read retires nothing for that Baller and fails the run", async () => {
    const { db, writes } = fakeDb({
      "flow_items:select": held,
      "flow_item_asks:upsert": { data: [{ nft_id: 2557 }], error: null },
      "flow_item_asks:select": { data: [{ nft_id: 2557 }, { nft_id: 829 }], error: null },
    })
    const r = await runBallerzOpenSeaAsks(db, pages({ 829: new Error("HTTP 403 opensea.io") }), "2026-12-06T22:30:00.000Z")
    expect(r.ok).toBe(false)
    expect(r.error).toBe("1 of 2 OpenSea page(s) unread")
    expect(r.counts).toMatchObject({ pages_unread: 1, asks_retired: 0, first_unread_reason: "HTTP 403 opensea.io" })
    expect(writes.some((w) => w.op === "delete")).toBe(false)
  })

  it("an ask on a Baller that is no longer on EVM is retired (it cannot be filled)", async () => {
    const { db, writes } = fakeDb({
      "flow_items:select": { data: [{ nft_id: 829 }], error: null },
      "flow_item_asks:select": { data: [{ nft_id: 2557 }], error: null },
      "flow_item_asks:delete": { data: [{ nft_id: 2557 }], error: null },
    })
    const r = await runBallerzOpenSeaAsks(db, pages(), "2026-12-06T22:30:00.000Z")
    expect(r.ok).toBe(true)
    expect(r.counts).toMatchObject({ asks_found: 0, asks_retired: 1 })
    expect(writes.some((w) => w.op === "upsert")).toBe(false)
  })

  it("a failed ask write fails the run", async () => {
    const { db } = fakeDb({ "flow_items:select": held, "flow_item_asks:upsert": { data: null, error: { message: "boom" } } })
    expect(await runBallerzOpenSeaAsks(db, pages(), "2026-12-06T22:30:00.000Z")).toMatchObject({ ok: false, error: "flow_item_asks write: boom" })
  })
})
