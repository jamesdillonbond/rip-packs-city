import { describe, it, expect, beforeEach } from "vitest"
import {
  base58Decode, base58Encode, coreAssetToDas, decodeCoreAsset, fetchCoreAsset, fetchCoreAssets, fetchCoreAssetsById, indexAfterCursor,
  parseProgramAccountsStream, resetCoreChainPacing, sortByIdBytes, CORE_PROGRAM_ID, type CoreChainAsset,
} from "@/lib/chains/solana/core-chain"
import { isUnhydrated } from "@/lib/chains/solana/hydrate"

// Candy cards read from the chain with no key (the DAS provider's fallback, 2026-12-06).

const key = (n: number) => { const b = new Uint8Array(32); b[0] = n; b[31] = n; return b }
const addr = (n: number) => base58Encode(key(n))
const COLLECTION = addr(200)
const OWNER = addr(100)

function assetBytes(o: { owner?: Uint8Array; ua?: number; collection?: Uint8Array; name?: string; uri?: string; keyByte?: number }): Uint8Array {
  const name = Buffer.from(o.name ?? "2022 MLB ICON Leadoff 2745")
  const uri = Buffer.from(o.uri ?? "https://arweave.net/abc")
  const ua = o.ua ?? 2
  const parts: Buffer[] = [Buffer.from([o.keyByte ?? 1]), Buffer.from(o.owner ?? key(100)), Buffer.from([ua])]
  if (ua !== 0) parts.push(Buffer.from(o.collection ?? key(200)))
  const len = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b }
  parts.push(len(name.length), name, len(uri.length), uri, Buffer.from([0]))
  return Uint8Array.from(Buffer.concat(parts))
}
const account = (id: string, data: Uint8Array) =>
  `{"pubkey":"${id}","account":{"lamports":2321560,"data":["${Buffer.from(data).toString("base64")}","base64"],"owner":"${CORE_PROGRAM_ID}","executable":false,"rentEpoch":18446744073709551615,"space":${data.length}}}`
const gpaBody = (accounts: string[]) => `{"jsonrpc":"2.0","result":[${accounts.join(",")}],"id":1}`

async function* chunked(text: string, size: number): AsyncIterable<Uint8Array> {
  const bytes = new TextEncoder().encode(text)
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size)
}
const respond = (text: string, status = 200, size = 97) =>
  ({ ok: status >= 200 && status < 300, status, text: async () => text, body: chunked(text, size) }) as unknown as Response
const noSleep = async () => {}

beforeEach(() => resetCoreChainPacing())

describe("base58", () => {
  it("round-trips a key and keeps leading zero bytes", () => {
    const b = new Uint8Array(32); b[5] = 9
    expect(base58Decode(base58Encode(b))).toEqual(b)
    expect(base58Decode("not-base58!")).toBeNull()
  })
})

describe("decodeCoreAsset", () => {
  it("reads owner, collection, name and uri", () => {
    const a = decodeCoreAsset(addr(1), assetBytes({}))
    expect(a).toEqual({ id: addr(1), owner: OWNER, collection: COLLECTION, name: "2022 MLB ICON Leadoff 2745", uri: "https://arweave.net/abc" })
  })
  it("has no collection when the update authority is an address or none", () => {
    expect((decodeCoreAsset(addr(1), assetBytes({ ua: 1 })) as CoreChainAsset).collection).toBeNull()
    expect((decodeCoreAsset(addr(1), assetBytes({ ua: 0 })) as CoreChainAsset).collection).toBeNull()
  })
  it("refuses an account that is not an asset, and a truncated one", () => {
    expect(typeof decodeCoreAsset(addr(1), assetBytes({ keyByte: 5 }))).toBe("string")
    expect(typeof decodeCoreAsset(addr(1), assetBytes({}).subarray(0, 80))).toBe("string")
  })
  it("becomes an unhydrated DAS asset that carries its json_uri", () => {
    const das = coreAssetToDas(decodeCoreAsset(addr(1), assetBytes({})) as CoreChainAsset)
    expect(isUnhydrated(das)).toBe(true)
    expect(das.content?.json_uri).toBe("https://arweave.net/abc")
    expect(das.ownership?.owner).toBe(OWNER)
    expect(das.grouping).toEqual([{ group_key: "collection", group_value: COLLECTION }])
    expect(das.burnt).toBe(false)
  })
})

describe("parseProgramAccountsStream", () => {
  it("finds every account however the response is chunked", async () => {
    const body = gpaBody([1, 2, 3, 4, 5].map((n) => account(addr(n), assetBytes({ name: `card ${n}` }))))
    for (const size of [1, 7, 64, 100_000]) {
      const p = await parseProgramAccountsStream(chunked(body, size))
      expect(p.accounts.map((a) => a.id)).toEqual([1, 2, 3, 4, 5].map(addr))
      expect(p.pubkeysSeen).toBe(5)
      expect(p.bytes).toBe(body.length)
    }
  })
  it("counts an account it could not match, so the reader can refuse the list", async () => {
    const broken = account(addr(2), assetBytes({})).replace('"lamports":2321560', '"lamports":"x"')
    const p = await parseProgramAccountsStream(chunked(gpaBody([account(addr(1), assetBytes({})), broken]), 50))
    expect(p.accounts.length).toBe(1)
    expect(p.pubkeysSeen).toBe(2)
  })
})

describe("byte order and the cursor", () => {
  const list = () => sortByIdBytes([9, 3, 250, 1, 58].map((n) => ({ id: addr(n), owner: OWNER, collection: COLLECTION, name: "", uri: "" })))
  it("sorts by the id's bytes, not its base58 text", () => {
    const ids = list().map((a) => a.id)
    expect(ids).toEqual([1, 3, 9, 58, 250].map(addr))
    // The property the provider's cursor depends on: text order differs from byte order here.
    expect([...ids].sort()).not.toEqual(ids)
  })
  it("resumes strictly after the cursor, including a cursor that is not in the list", () => {
    expect(indexAfterCursor(list(), addr(9))).toBe(3)
    expect(indexAfterCursor(list(), addr(10))).toBe(3)
    expect(indexAfterCursor(list(), addr(250))).toBe(5)
    expect(() => indexAfterCursor(list(), "opaque-cursor")).toThrow(/cursor/)
  })
})

describe("fetchCoreAssets", () => {
  const two = gpaBody([account(addr(7), assetBytes({ name: "b" })), account(addr(2), assetBytes({ name: "a" }))])

  it("asks the Core program for one collection's assets and returns them byte-sorted", async () => {
    const calls: Array<{ u: string; body: { method: string; params: [string, { filters: Array<{ memcmp: { offset: number; bytes: string } }> }] } }> = []
    const r = await fetchCoreAssets({ collection: COLLECTION }, { fetchImpl: async (u, i) => { calls.push({ u, body: JSON.parse(String(i?.body)) }); return respond(two) }, urls: ["https://rpc.test"], sleep: noSleep })
    expect(r.assets.map((a) => a.id)).toEqual([addr(2), addr(7)])
    expect(r.bytes).toBe(two.length)
    const p = calls[0].body.params
    expect(calls[0].body.method).toBe("getProgramAccounts")
    expect(p[0]).toBe(CORE_PROGRAM_ID)
    expect(p[1].filters.map((f) => f.memcmp.offset)).toEqual([0, 33])
    // offset 33 = the Collection tag (2) followed by the collection key
    expect(Array.from(base58Decode(p[1].filters[1].memcmp.bytes)!)).toEqual([2, ...key(200)])
  })

  it("filters a wallet read on the asset tag followed by the owner", async () => {
    const calls: Array<{ params: [string, { filters: Array<{ memcmp: { offset: number; bytes: string } }> }] }> = []
    await fetchCoreAssets({ owner: OWNER }, { fetchImpl: async (_u, i) => { calls.push(JSON.parse(String(i?.body))); return respond(two) }, urls: ["https://rpc.test"], sleep: noSleep })
    const f = calls[0].params[1].filters
    expect(f.length).toBe(1)
    expect(Array.from(base58Decode(f[0].memcmp.bytes)!)).toEqual([1, ...key(100)])
  })

  it("an empty collection is an empty list, not an error", async () => {
    const r = await fetchCoreAssets({ collection: COLLECTION }, { fetchImpl: async () => respond(gpaBody([])), urls: ["https://rpc.test"], sleep: noSleep })
    expect(r.assets).toEqual([])
  })

  it("refuses a list it could not fully decode — never a partial census", async () => {
    const broken = account(addr(2), assetBytes({})).replace('"lamports":2321560', '"lamports":"x"')
    await expect(fetchCoreAssets({ collection: COLLECTION }, { fetchImpl: async () => respond(gpaBody([account(addr(1), assetBytes({})), broken])), urls: ["https://rpc.test"], sleep: noSleep }))
      .rejects.toThrow(/decoded 1 of 2/)
  })

  it("refuses a response that ended early", async () => {
    const cut = two.slice(0, two.length - 12)
    await expect(fetchCoreAssets({ collection: COLLECTION }, { fetchImpl: async () => respond(cut), urls: ["https://rpc.test"], sleep: noSleep })).rejects.toThrow(/ended early|decoded/)
  })

  it("refuses an asset the filter did not ask for", async () => {
    const other = gpaBody([account(addr(1), assetBytes({ collection: key(201) }))])
    await expect(fetchCoreAssets({ collection: COLLECTION }, { fetchImpl: async () => respond(other), urls: ["https://rpc.test"], sleep: noSleep })).rejects.toThrow(/does not match the filter/)
  })

  it("throws a JSON-RPC error instead of reading it as zero assets", async () => {
    const err = '{"jsonrpc":"2.0","error":{"code":-32602,"message":"Indexed requests require a personal token"},"id":1}'
    await expect(fetchCoreAssets({ collection: COLLECTION }, { fetchImpl: async () => respond(err), urls: ["https://rpc.test"], sleep: noSleep })).rejects.toThrow(/personal token/)
  })

  it("retries a 429 with a back-off, then answers", async () => {
    let n = 0
    const slept: number[] = []
    const r = await fetchCoreAssets({ collection: COLLECTION }, { fetchImpl: async () => (++n === 1 ? respond("slow down", 429) : respond(two)), urls: ["https://rpc.test"], sleep: async (ms) => { slept.push(ms) } })
    expect(n).toBe(2)
    expect(r.assets.length).toBe(2)
    expect(slept.some((ms) => ms >= 3000)).toBe(true)
  })

  it("gives up after three refused attempts and says HTTP 429", async () => {
    let n = 0
    await expect(fetchCoreAssets({ collection: COLLECTION }, { fetchImpl: async () => { n++; return respond("slow down", 429) }, urls: ["https://rpc.test"], sleep: noSleep })).rejects.toThrow(/HTTP 429/)
    expect(n).toBe(3)
  })

  it("spaces the next call by the size of the last answer", async () => {
    let clock = 1_000_000
    const slept: number[] = []
    const opts = { fetchImpl: async () => respond(two), urls: ["https://rpc.test"], now: () => clock, sleep: async (ms: number) => { slept.push(ms); clock += ms } }
    await fetchCoreAssets({ collection: COLLECTION }, opts)
    await fetchCoreAssets({ collection: COLLECTION }, opts)
    expect(slept.length).toBe(1)
    expect(slept[0]).toBeGreaterThanOrEqual(1200)
  })

  it("rejects an address that is not a Solana key before any call", async () => {
    let n = 0
    await expect(fetchCoreAssets({ collection: "0xabc" }, { fetchImpl: async () => { n++; return respond(two) }, sleep: noSleep })).rejects.toThrow(/not a Solana address/)
    expect(n).toBe(0)
  })
})

describe("fetchCoreAsset", () => {
  const info = (value: unknown) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: "2.0", id: 1, result: { value } }) }) as unknown as Response
  it("reads one asset", async () => {
    const a = await fetchCoreAsset(addr(1), { fetchImpl: async () => info({ owner: CORE_PROGRAM_ID, data: [Buffer.from(assetBytes({})).toString("base64"), "base64"] }), urls: ["https://rpc.test"] })
    expect(a.owner).toBe(OWNER)
  })
  it("says a burned asset has no account rather than inventing one", async () => {
    await expect(fetchCoreAsset(addr(1), { fetchImpl: async () => info(null), urls: ["https://rpc.test"] })).rejects.toThrow(/no account/)
  })
  it("retries a 429 (12-12: one refusal failed a whole wallet refresh) but not a burned asset", async () => {
    let n = 0
    const ok = { owner: CORE_PROGRAM_ID, data: [Buffer.from(assetBytes({})).toString("base64"), "base64"] }
    const a = await fetchCoreAsset(addr(1), { urls: ["https://rpc.test"], sleep: noSleep, fetchImpl: async () => (++n === 1 ? ({ ok: false, status: 429, json: async () => ({}) }) as unknown as Response : info(ok)) })
    expect(n).toBe(2)
    expect(a.owner).toBe(OWNER)
    n = 0
    await expect(fetchCoreAsset(addr(1), { urls: ["https://rpc.test"], sleep: noSleep, fetchImpl: async () => { n++; return info(null) } })).rejects.toThrow(/no account/)
    expect(n).toBe(1)
  })
  it("spaces concurrent calls instead of bursting them", async () => {
    const clock = 1_000_000
    const slept: number[] = []
    const ok = { owner: CORE_PROGRAM_ID, data: [Buffer.from(assetBytes({})).toString("base64"), "base64"] }
    const o = { urls: ["https://rpc.test"], now: () => clock, sleep: async (ms: number) => { slept.push(ms) }, fetchImpl: async () => info(ok) }
    await Promise.all([fetchCoreAsset(addr(1), o), fetchCoreAsset(addr(2), o), fetchCoreAsset(addr(3), o)])
    expect(slept.sort((x, y) => x - y)).toEqual([300, 600])
  })
  it("refuses an account another program owns", async () => {
    await expect(fetchCoreAsset(addr(1), { fetchImpl: async () => info({ owner: addr(55), data: ["AA==", "base64"] }), urls: ["https://rpc.test"] })).rejects.toThrow(/not a Core asset/)
  })
})

describe("fetchCoreAssetsById", () => {
  const multi = (value: unknown) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: "2.0", id: 1, result: { value } }) }) as unknown as Response
  const acct = () => ({ owner: CORE_PROGRAM_ID, data: [Buffer.from(assetBytes({})).toString("base64"), "base64"] })
  const urls = ["https://rpc.test"]

  it("answers every id asked: the asset, or null for a burned / foreign account", async () => {
    const ids = [addr(1), addr(2), addr(3)]
    const m = await fetchCoreAssetsById(ids, { urls, fetchImpl: async () => multi([acct(), null, { owner: addr(55), data: ["AA==", "base64"] }]) })
    expect([...m.keys()]).toEqual(ids)
    expect(m.get(addr(1))?.collection).toBe(COLLECTION)
    expect(m.get(addr(2))).toBeNull()
    expect(m.get(addr(3))).toBeNull()
  })

  it("a failed call THROWS — an id is never reported gone because the read failed", async () => {
    await expect(fetchCoreAssetsById([addr(1)], { urls, sleep: noSleep, fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({}) }) as unknown as Response })).rejects.toThrow(/HTTP 429/)
  })

  // 2026-12-12: one 429 from the public endpoint failed a whole Candy wallet refresh; the small reads now
  // retry like fetchCoreAssets does.
  it("retries a 429 with a back-off, then answers", async () => {
    let n = 0
    const slept: number[] = []
    const m = await fetchCoreAssetsById([addr(1)], { urls, sleep: async (ms) => { slept.push(ms) }, fetchImpl: async () => (++n === 1 ? ({ ok: false, status: 429, json: async () => ({}) }) as unknown as Response : multi([acct()])) })
    expect(n).toBe(2)
    // Seconds, not the collection read's 3 s + 8 s: the Collection tab's refresh reaches this read.
    expect(slept).toContain(1_500)
    expect(Math.max(...slept)).toBeLessThan(3_000)
    expect(m.get(addr(1))?.collection).toBe(COLLECTION)
  })

  it("gives up after three refused attempts, and never retries an answer that arrived", async () => {
    let n = 0
    await expect(fetchCoreAssetsById([addr(1)], { urls, sleep: noSleep, fetchImpl: async () => { n++; return ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response } })).rejects.toThrow(/HTTP 503/)
    expect(n).toBe(3)
    n = 0
    await expect(fetchCoreAssetsById([addr(1), addr(2)], { urls, sleep: noSleep, fetchImpl: async () => { n++; return multi([acct()]) } })).rejects.toThrow(/1 accounts for 2 ids/)
    expect(n).toBe(1)
  })

  it("refuses an answer with the wrong number of accounts", async () => {
    await expect(fetchCoreAssetsById([addr(1), addr(2)], { urls, fetchImpl: async () => multi([acct()]) })).rejects.toThrow(/1 accounts for 2 ids/)
  })

  it("asks nothing for an empty list and refuses more than 100 ids or a non-address", async () => {
    let calls = 0
    const f = async () => { calls++; return multi([]) }
    expect((await fetchCoreAssetsById([], { urls, fetchImpl: f })).size).toBe(0)
    expect(calls).toBe(0)
    await expect(fetchCoreAssetsById(Array.from({ length: 101 }, (_, i) => addr(i % 250)), { urls, fetchImpl: f })).rejects.toThrow(/at most 100/)
    await expect(fetchCoreAssetsById(["0xnope"], { urls, fetchImpl: f })).rejects.toThrow(/not a Solana address/)
  })
})
