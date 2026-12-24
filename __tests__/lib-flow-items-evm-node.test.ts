import { describe, expect, it } from "vitest"
import { createFlowEvmSource, decodeAbiString, LOG_RANGE, parseDataUri, type RpcPost } from "@/lib/flow-items/evm-node"

// Flow EVM read from the chain's own node (2026-12-24), after the explorer's API began answering 403.
const C = "0x798b0effe43a1144acf1be107f2e04bc5688fab6"
const HOLDER = "0x0000000000000000000000025109fc64db0360b7"
const SELLER = "0x629fe4042e52389a04426ea6d80cafc7cce0e657"
const WFLOW = "0xd3bf53dac106a0290b0483ecbc89d40fcc961f3e"
const T = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
const pad = (a: string) => "0x" + a.slice(2).padStart(64, "0")
const num = (n: number) => "0x" + n.toString(16).padStart(64, "0")
const abi = (s: string) => {
  const b = Buffer.from(s, "utf8")
  return "0x" + (32).toString(16).padStart(64, "0") + b.length.toString(16).padStart(64, "0") + b.toString("hex").padEnd(Math.ceil(b.length / 32) * 64, "0")
}
const meta = (name: string) => `data:application/json;utf8,${JSON.stringify({ name, image: "ipfs://Q/1.png", attributes: [{ trait_type: "setID", value: "2" }] })}`

type Handler = (method: string, params: unknown[]) => unknown
const node = (h: Handler, log: Array<{ method: string; params: unknown[] }> = []): RpcPost => async (batch) =>
  // Answers come back reversed: a batch answer has no promised order.
  batch.map((c) => {
    log.push({ method: c.method, params: c.params })
    const r = h(c.method, c.params)
    return r instanceof Error ? { id: c.id, error: { message: r.message } } : { id: c.id, result: r }
  }).reverse()

describe("decoders", () => {
  it("decodeAbiString reads a string return and refuses a truncated one", () => {
    expect(decodeAbiString(abi("Baller #346 — é"))).toBe("Baller #346 — é")
    expect(() => decodeAbiString(abi("Baller #346").slice(0, 140))).toThrow("truncated")
  })
  it("parseDataUri reads inline JSON (plain, encoded, base64) and nothing else", () => {
    expect(parseDataUri('data:application/json;utf8,{"name":"a"}')).toEqual({ name: "a" })
    expect(parseDataUri(`data:application/json;utf-8,${encodeURIComponent('{"name":"a"}')}`)).toEqual({ name: "a" })
    expect(parseDataUri(`data:application/json;base64,${Buffer.from('{"name":"a"}').toString("base64")}`)).toEqual({ name: "a" })
    expect(parseDataUri("ipfs://x")).toBeNull()
    expect(parseDataUri("data:application/json;utf8,nope")).toBeNull()
  })
})

describe("tokens", () => {
  const ids = [23259, 443]
  const answer: Handler = (method, params) => {
    if (method === "eth_blockNumber") return "0x55479e3"
    const data = (params[0] as { data: string }).data
    if (data === "0x18160ddd") return num(2)
    const arg = parseInt(data.slice(10), 16)
    if (data.startsWith("0x4f6ccce7")) return num(ids[arg])
    if (data.startsWith("0x6352211e")) return pad(arg === 443 ? HOLDER : SELLER)
    return abi(meta(arg === 443 ? "Baller #346" : "Baller #9"))
  }
  it("lists every token with its owner and metadata, all at one block", async () => {
    const log: Array<{ method: string; params: unknown[] }> = []
    const r = await createFlowEvmSource(node(answer, log)).tokens(C)
    expect(r).toMatchObject({ complete: true, error: null, supply: 2, block: 0x55479e3 })
    expect(r.items).toEqual([
      expect.objectContaining({ id: "23259", owner: { hash: SELLER }, metadata: expect.objectContaining({ name: "Baller #9" }) }),
      expect.objectContaining({ id: "443", owner: { hash: HOLDER }, metadata: expect.objectContaining({ name: "Baller #346" }) }),
    ])
    const calls = log.filter((c) => c.method === "eth_call")
    expect(calls).toHaveLength(7)
    expect(new Set(calls.map((c) => c.params[1]))).toEqual(new Set(["0x55479e3"]))
  })
  it("one failed call makes the whole list incomplete, never a shorter list", async () => {
    const r = await createFlowEvmSource(node((m, p) => (m === "eth_call" && (p[0] as { data: string }).data.startsWith("0x6352211e") ? new Error("header not found") : answer(m, p)))).tokens(C)
    expect(r).toMatchObject({ items: [], complete: false })
    expect(r.error).toContain("header not found")
  })
  it("a node that is down is reported, with no supply claimed", async () => {
    const r = await createFlowEvmSource(async () => { throw new Error("HTTP 503 mainnet.evm.nodes.onflow.org") }).tokens(C)
    expect(r).toEqual({ items: [], complete: false, error: "HTTP 503 mainnet.evm.nodes.onflow.org", supply: null, block: null })
  })
})

describe("transfers", () => {
  const log1 = { topics: [T, pad(SELLER), pad(HOLDER), num(443)], transactionHash: "0xaa", blockNumber: "0x45e02a9" }
  it("covers the range in calls the node accepts, with no gap and no overlap", async () => {
    const log: Array<{ method: string; params: unknown[] }> = []
    const r = await createFlowEvmSource(node((m) => (m === "eth_getLogs" ? [] : null), log)).transfers(C, 101, 100 + LOG_RANGE * 2 + 5)
    expect(r).toEqual({ items: [], complete: true, error: null })
    expect(log.map((c) => { const f = c.params[0] as { fromBlock: string; toBlock: string }; return [Number(f.fromBlock), Number(f.toBlock)] })).toEqual([[101, 10100], [10101, 20100], [20101, 20105]])
  })
  it("names the token, parties, transaction, block and time of each transfer", async () => {
    const r = await createFlowEvmSource(node((m) => (m === "eth_getLogs" ? [log1] : { timestamp: "0x6a656516" }))).transfers(C, 1, 5)
    expect(r.items).toEqual([{ total: { token_id: "443" }, transaction_hash: "0xaa", from: { hash: SELLER }, to: { hash: HOLDER }, timestamp: new Date(0x6a656516 * 1000).toISOString(), block_number: 0x45e02a9 }])
  })
  it("a failed range is incomplete with no rows, and an empty range asks nothing", async () => {
    const bad = await createFlowEvmSource(node(() => new Error("limited to a 10,000 range"))).transfers(C, 1, 5)
    expect(bad).toMatchObject({ items: [], complete: false })
    const log: Array<{ method: string; params: unknown[] }> = []
    expect(await createFlowEvmSource(node(() => null, log)).transfers(C, 6, 5)).toEqual({ items: [], complete: true, error: null })
    expect(log).toEqual([])
  })
})

describe("one sale", () => {
  const src = (tx: unknown, receipt: unknown) => createFlowEvmSource(node((m) => (m === "eth_getTransactionByHash" ? tx : receipt)))
  it("names Seaport only for its own contracts, and carries the FLOW sent and the outcome", async () => {
    const tx = { to: "0x0000000000000068F116a894984e2DB1123eB395", from: HOLDER, value: "0x6c6b935b8bbd400000" }
    expect(await src(tx, { status: "0x1" }).transaction("0xaa")).toEqual({ to: { hash: "0x0000000000000068f116a894984e2db1123eb395", name: "Seaport" }, from: { hash: HOLDER }, status: "ok", value: "2000000000000000000000" })
    expect(await src({ ...tx, to: SELLER }, { status: "0x0" }).transaction("0xaa")).toMatchObject({ to: { name: null }, status: "error" })
    await expect(src(null, null).transaction("0xaa")).rejects.toThrow("not found")
  })
  it("tells the NFT that moved from the wrapped FLOW that paid for it", async () => {
    const r = await src(null, { logs: [
      { address: C, topics: [T, pad(SELLER), pad(HOLDER), num(443)], data: "0x" },
      { address: WFLOW, topics: [T, pad(HOLDER), pad(SELLER)], data: num(5) },
      { address: WFLOW, topics: ["0xother"], data: "0x" },
    ] }).tokenTransfers("0xaa") as { items: unknown[]; next_page_params: null }
    expect(r.next_page_params).toBeNull()
    expect(r.items).toEqual([
      { token: { address_hash: C, type: "ERC-721" }, total: { token_id: "443" }, from: { hash: SELLER }, to: { hash: HOLDER } },
      { token: { address_hash: WFLOW, type: "ERC-20" }, total: { value: "5" }, from: { hash: HOLDER }, to: { hash: SELLER } },
    ])
  })
})
