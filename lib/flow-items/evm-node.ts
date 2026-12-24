// lib/flow-items/evm-node.ts
//
// Flow EVM read straight from Flow's own public node (2026-12-24). The BALLERZ EVM lane used the
// block explorer's API (evm.flowscan.io) until it began answering HTTP 403 on 2026-12-21; the
// chain itself answers every question the lane asks, so the lane now asks the chain:
//
//   tokens     the Gaia ERC-721 is enumerable: totalSupply → tokenByIndex → ownerOf + tokenURI
//              (metadata is stored on chain), all pinned to ONE block, so the list is a census of
//              that block. The reads go through Multicall3, so 225 tokens = about 10 requests:
//              asked one by one (676 calls) the node answers Vercel with HTTP 429.
//   transfers  eth_getLogs over a block range; the node allows 10,000 blocks per call (about
//              108,000 blocks a day, so 11 calls). The caller keeps a cursor.
//   one sale   the transaction (what was sent, to whom) and its receipt (what moved).
//
// Answers are returned in the shapes lib/flow-items/evm.ts already parses, so its rules for what a
// sale is did not change. Every failed call THROWS or is reported as incomplete — never an empty list.

export const FLOW_EVM_NODE = "https://mainnet.evm.nodes.onflow.org"
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
/** The node refuses a wider eth_getLogs range. */
export const LOG_RANGE = 10_000
const BATCH = 10
/** Multicall3's canonical address, deployed on Flow EVM: one eth_call answers many reads. */
export const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11"
/** Reads per Multicall3 call: metadata is about 1 KB a token. */
const MULTI = 100
/** Seaport 1.6 and 1.5: the contracts an OpenSea purchase on Flow EVM is sent to. */
export const SEAPORT_CONTRACTS: ReadonlySet<string> = new Set([
  "0x0000000000000068f116a894984e2db1123eb395",
  "0x00000000000000adc04c56bf30ac9d3c0aaf14dc",
])

export interface RpcCall { method: string; params: unknown[] }
/** Sends one JSON-RPC batch and returns the parsed body. Throws on a non-200 or a timeout. */
export type RpcPost = (batch: Array<RpcCall & { jsonrpc: "2.0"; id: number }>) => Promise<unknown>

export interface EvmList<T> { items: T[]; complete: boolean; error: string | null }
export interface EvmSource {
  /** Every token of the contract at one block, as explorer-shaped rows, with the contract's own supply. */
  tokens(contract: string): Promise<EvmList<unknown> & { supply: number | null; block: number | null }>
  /** Every transfer of the contract in (fromBlock … toBlock), explorer-shaped. */
  transfers(contract: string, fromBlock: number, toBlock: number): Promise<EvmList<unknown>>
  transaction(hash: string): Promise<unknown>
  tokenTransfers(hash: string): Promise<unknown>
}

const hex = (n: number) => "0x" + n.toString(16)
const word = (n: number) => n.toString(16).padStart(64, "0")
// base58-fold: intentional — a 32-byte EVM log/return word from a Flow EVM node, hex by construction.
const addr = (w: unknown): string | null => (typeof w === "string" && w.length >= 42 ? "0x" + w.slice(-40).toLowerCase() : null)

/** An ABI-encoded `string` return → text. Throws when the shape is not one. */
export function decodeAbiString(data: string): string {
  const h = data.startsWith("0x") ? data.slice(2) : data
  const off = Number(BigInt("0x" + h.slice(0, 64))) * 2
  const len = Number(BigInt("0x" + h.slice(off, off + 64))) * 2
  const body = h.slice(off + 64, off + 64 + len)
  if (body.length !== len) throw new Error("abi string: truncated")
  return Buffer.from(body, "hex").toString("utf8")
}

/** Calldata of Multicall3.aggregate3 over one target; a failed read fails the whole call (allowFailure false). */
export function encodeAggregate3(target: string, datas: string[]): string {
  const tuples = datas.map((d) => {
    const h = d.slice(2)
    return target.slice(2).toLowerCase().padStart(64, "0") + word(0) + word(0x60) + word(h.length / 2) + h.padEnd(Math.ceil(h.length / 64) * 64, "0")
  })
  let at = datas.length * 32
  const offsets = tuples.map((t) => { const o = word(at); at += t.length / 2; return o })
  return "0x82ad56cb" + word(32) + word(datas.length) + offsets.join("") + tuples.join("")
}

/** The return data of each read in an aggregate3 answer, in order. Throws unless all `n` are there and succeeded. */
export function decodeAggregate3(data: unknown, n: number): string[] {
  const h = typeof data === "string" && data.startsWith("0x") ? data.slice(2) : ""
  const num = (byte: number) => {
    const w = h.slice(byte * 2, byte * 2 + 64)
    if (w.length !== 64) throw new Error("multicall: truncated")
    return Number(BigInt("0x" + w))
  }
  const list = num(0)
  if (num(list) !== n) throw new Error(`multicall: ${num(list)} answers to ${n} reads`)
  return Array.from({ length: n }, (_, i) => {
    const t = list + 32 + num(list + 32 + i * 32)
    if (num(t) !== 1) throw new Error("multicall: a read failed")
    const b = t + num(t + 32)
    const len = num(b)
    const body = h.slice((b + 32) * 2, (b + 32 + len) * 2)
    if (body.length !== len * 2) throw new Error("multicall: truncated")
    return "0x" + body
  })
}

/** The JSON metadata in a `data:application/json;utf8,…` (or base64) token URI; null when it is not inline JSON. */
export function parseDataUri(uri: string): Record<string, unknown> | null {
  const m = /^data:application\/json(?:;charset=[^;,]+|;utf-?8)?(;base64)?,([\s\S]*)$/i.exec(uri)
  if (!m) return null
  const tries = m[1] ? [() => Buffer.from(m[2], "base64").toString("utf8")] : [() => m[2], () => decodeURIComponent(m[2])]
  for (const read of tries) {
    try {
      const v = JSON.parse(read()) as unknown
      if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>
    } catch { /* try the next reading */ }
  }
  return null
}

export function createFlowEvmSource(post: RpcPost): EvmSource {
  /** Runs calls in batches; every answer must be present and error-free, or this throws. */
  async function run(calls: RpcCall[]): Promise<unknown[]> {
    const out: unknown[] = []
    for (let i = 0; i < calls.length; i += BATCH) {
      const slice = calls.slice(i, i + BATCH)
      const body = await post(slice.map((c, j) => ({ jsonrpc: "2.0" as const, id: j, ...c })))
      if (!Array.isArray(body)) {
        const msg = (body as { error?: { message?: string } } | null)?.error?.message
        throw new Error(`flow evm node: ${msg ?? "not a batch answer"}`)
      }
      const byId = new Map(body.map((r) => [Number((r as { id?: unknown }).id), r as { result?: unknown; error?: { message?: string } }]))
      for (let j = 0; j < slice.length; j++) {
        const r = byId.get(j)
        if (!r) throw new Error(`flow evm node: no answer to ${slice[j].method}`)
        if (r.error) throw new Error(`flow evm node: ${slice[j].method}: ${r.error.message ?? "error"}`)
        out.push(r.result)
      }
    }
    return out
  }
  const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

  return {
    async tokens(contract) {
      let supply: number | null = null
      let block: number | null = null
      try {
        const [head] = await run([{ method: "eth_blockNumber", params: [] }])
        block = Number(head)
        if (!Number.isSafeInteger(block) || block <= 0) throw new Error("flow evm node: unreadable block number")
        const at = hex(block)
        const call = (data: string): RpcCall => ({ method: "eth_call", params: [{ to: contract, data }, at] })
        const [s] = await run([call("0x18160ddd")])
        supply = Number(BigInt(String(s)))
        const many = async (datas: string[]): Promise<string[]> => {
          const out: string[] = []
          for (let i = 0; i < datas.length; i += MULTI) {
            const part = datas.slice(i, i + MULTI)
            const [r] = await run([{ method: "eth_call", params: [{ to: MULTICALL3, data: encodeAggregate3(contract, part) }, at] }])
            out.push(...decodeAggregate3(r, part.length))
          }
          return out
        }
        const ids = (await many(Array.from({ length: supply }, (_, i) => "0x4f6ccce7" + word(i)))).map((r) => Number(BigInt(r)))
        const owners = await many(ids.map((id) => "0x6352211e" + word(id)))
        const uris = await many(ids.map((id) => "0xc87b56dd" + word(id)))
        const items = ids.map((id, i) => ({ id: String(id), owner: { hash: addr(owners[i]) }, metadata: parseDataUri(decodeAbiString(String(uris[i]))) ?? {} }))
        return { items, complete: true, error: null, supply, block }
      } catch (e) {
        return { items: [], complete: false, error: msgOf(e), supply, block }
      }
    },

    async transfers(contract, fromBlock, toBlock) {
      if (toBlock < fromBlock) return { items: [], complete: true, error: null }
      try {
        const calls: RpcCall[] = []
        for (let f = fromBlock; f <= toBlock; f += LOG_RANGE) {
          calls.push({ method: "eth_getLogs", params: [{ address: contract, topics: [TRANSFER_TOPIC], fromBlock: hex(f), toBlock: hex(Math.min(toBlock, f + LOG_RANGE - 1)) }] })
        }
        const logs = (await run(calls)).flatMap((r) => {
          if (!Array.isArray(r)) throw new Error("flow evm node: eth_getLogs returned no list")
          return r as Array<{ topics: string[]; transactionHash: string; blockNumber: string }>
        }).filter((l) => l.topics.length === 4)
        const blocks = [...new Set(logs.map((l) => l.blockNumber))]
        const heads = await run(blocks.map((b) => ({ method: "eth_getBlockByNumber", params: [b, false] })))
        const at = new Map(blocks.map((b, i) => [b, new Date(Number((heads[i] as { timestamp: string }).timestamp) * 1000).toISOString()]))
        return {
          items: logs.map((l) => ({
            total: { token_id: String(BigInt(l.topics[3])) }, transaction_hash: l.transactionHash, from: { hash: addr(l.topics[1]) }, to: { hash: addr(l.topics[2]) },
            timestamp: at.get(l.blockNumber), block_number: Number(l.blockNumber),
          })),
          complete: true, error: null,
        }
      } catch (e) {
        return { items: [], complete: false, error: msgOf(e) }
      }
    },

    async transaction(hash) {
      const [tx, receipt] = await run([{ method: "eth_getTransactionByHash", params: [hash] }, { method: "eth_getTransactionReceipt", params: [hash] }])
      const t = tx as { to?: string | null; from?: string; value?: string } | null
      const r = receipt as { status?: string } | null
      if (!t || !r) throw new Error("flow evm node: transaction not found")
      const to = typeof t.to === "string" ? t.to.toLowerCase() : null
      return {
        to: { hash: to, name: to && SEAPORT_CONTRACTS.has(to) ? "Seaport" : null }, from: { hash: t.from?.toLowerCase() ?? null },
        status: Number(r.status) === 1 ? "ok" : "error", value: String(BigInt(t.value ?? "0x0")),
      }
    },

    async tokenTransfers(hash) {
      const [receipt] = await run([{ method: "eth_getTransactionReceipt", params: [hash] }])
      const logs = (receipt as { logs?: Array<{ address: string; topics: string[]; data: string }> } | null)?.logs
      if (!Array.isArray(logs)) throw new Error("flow evm node: receipt has no logs")
      return {
        // ERC-721 indexes the token id (4 topics); ERC-20 carries the amount as data (3 topics).
        items: logs.filter((l) => l.topics[0] === TRANSFER_TOPIC).map((l) => l.topics.length === 4
          ? { token: { address_hash: l.address, type: "ERC-721" }, total: { token_id: String(BigInt(l.topics[3])) }, from: { hash: addr(l.topics[1]) }, to: { hash: addr(l.topics[2]) } }
          : { token: { address_hash: l.address, type: "ERC-20" }, total: { value: String(BigInt(l.data)) }, from: { hash: addr(l.topics[1]) }, to: { hash: addr(l.topics[2]) } }),
        next_page_params: null,
      }
    },
  }
}

/** Waits before each retry of a request the node refused for its rate or could not serve just then. */
const RETRY_MS = [2_000, 5_000, 10_000, 20_000]

/** The production transport: one bounded POST per batch, retried on 429 and 5xx; any other answer throws at once. */
export function createFlowEvmPost(fetchFn: typeof fetch = fetch, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): RpcPost {
  return async (batch) => {
    for (let attempt = 0; ; attempt++) {
      const res = await fetchFn(FLOW_EVM_NODE, {
        method: "POST", headers: { "content-type": "application/json", "user-agent": "rippackscity.com flow-items-indexer" },
        body: JSON.stringify(batch), signal: AbortSignal.timeout(20_000), cache: "no-store",
      })
      if (res.ok) return res.json()
      if ((res.status !== 429 && res.status < 500) || attempt >= RETRY_MS.length) throw new Error(`HTTP ${res.status} ${new URL(FLOW_EVM_NODE).host}`)
      await sleep(RETRY_MS[attempt])
    }
  }
}
export const postFlowEvm: RpcPost = createFlowEvmPost()
