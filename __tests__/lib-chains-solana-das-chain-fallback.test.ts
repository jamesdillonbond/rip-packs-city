import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import type { CoreChainAsset } from "@/lib/chains/solana/core-chain"

// lib/chains/solana/das.ts — when the DAS provider REFUSES (HTTP 429) the four card reads answer from
// the chain (2026-12-06). Three Candy lanes were dark for two days on `429: max usage reached`.

const chain = { lists: 0, singles: 0, fail: null as string | null, assets: [] as CoreChainAsset[] }

vi.mock("@/lib/chains/solana/core-chain", async (orig) => {
  const real = (await orig()) as typeof import("@/lib/chains/solana/core-chain")
  return {
    ...real,
    fetchCoreAssets: async () => {
      chain.lists++
      if (chain.fail) throw new Error(chain.fail)
      return { assets: real.sortByIdBytes(chain.assets), bytes: 1234, url: "https://rpc.test", ms: 1 }
    },
    fetchCoreAsset: async (id: string) => {
      chain.singles++
      if (chain.fail) throw new Error(chain.fail)
      return chain.assets.find((a) => a.id === id) ?? chain.assets[0]
    },
  }
})

const hyd = { calls: 0, sizes: [] as number[], failIds: new Set<string>() }
vi.mock("@/lib/chains/solana/hydrate", () => ({
  hydrateFromJsonUri: async (assets: Array<{ id: string; content?: { metadata?: Record<string, unknown> } }>) => {
    hyd.calls++
    hyd.sizes.push(assets.length)
    const ok = assets.filter((a) => !hyd.failIds.has(a.id))
    return {
      hydrated: ok.map((a) => ({ ...a, content: { ...a.content, metadata: { ...a.content?.metadata, attributes: [{ trait_type: "Rarity", value: "Core" }] } } })),
      failed: assets.filter((a) => hyd.failIds.has(a.id)).map((a) => ({ id: a.id, reason: "HTTP 429" })),
      fetches: 7, groups: 7, unverified_groups: 0, rate_limit_retries: 0, min_concurrency: 48, max_gap_ms: 0,
    }
  },
}))

type Das = typeof import("@/lib/chains/solana/das")
let das: Das
let base58Encode: (b: Uint8Array) => string
let provider: { status: number; body: string; calls: unknown[] }

const idFor = (n: number, enc: (b: Uint8Array) => string) => { const b = new Uint8Array(32); b[0] = n >> 8; b[1] = n & 255; b[31] = 7; return enc(b) }

beforeEach(async () => {
  vi.resetModules()
  process.env.HELIUS_PROXY_URL = "https://proxy.test"
  process.env.HELIUS_PROXY_SECRET = "secret-for-test"
  provider = { status: 429, body: "max usage reached", calls: [] }
  vi.stubGlobal("fetch", async (_u: string, init: { body: string }) => {
    provider.calls.push(JSON.parse(String(init.body)))
    return { ok: provider.status >= 200 && provider.status < 300, status: provider.status, text: async () => provider.body, json: async () => JSON.parse(provider.body) }
  })
  das = await import("@/lib/chains/solana/das")
  base58Encode = (await import("@/lib/chains/solana/core-chain")).base58Encode
  das.resetDasFallbackState()
  chain.lists = 0
  chain.singles = 0
  chain.fail = null
  hyd.calls = 0
  hyd.sizes = []
  hyd.failIds = new Set()
  // 2,500 assets handed over UNSORTED, so a page boundary proves the byte sort.
  chain.assets = Array.from({ length: 2500 }, (_, i) => ({ id: idFor((i * 7919) % 2500, base58Encode), owner: "owner", collection: "coll", name: `card ${i}`, uri: "https://arweave.net/x" }))
})

afterEach(() => vi.unstubAllGlobals())

describe("DAS → chain fallback", () => {
  it("serves a refused cursor walk from the chain with the provider's page boundaries", async () => {
    const p1 = await das.getAssetsByGroupCursor("coll", null, 1000)
    expect(p1.items.length).toBe(1000)
    expect(p1.items[0].id).toBe(idFor(0, base58Encode))
    expect(p1.cursor).toBe(idFor(999, base58Encode))
    const p2 = await das.getAssetsByGroupCursor("coll", p1.cursor!, 1000)
    expect(p2.items[0].id).toBe(idFor(1000, base58Encode))
    expect(p2.cursor).toBe(idFor(1999, base58Encode))
    const p3 = await das.getAssetsByGroupCursor("coll", p2.cursor!, 1000)
    expect(p3.items.length).toBe(500)
    // A short last page carries NO cursor: the census ends the walk only then.
    expect(p3.cursor).toBeNull()
    expect(new Set([...p1.items, ...p2.items, ...p3.items].map((a) => a.id)).size).toBe(2500)
  })

  it("asks the provider once, then holds: three pages cost one refused call and one chain read", async () => {
    const p1 = await das.getAssetsByGroupCursor("coll", null, 1000)
    await das.getAssetsByGroupCursor("coll", p1.cursor!, 1000)
    await das.getAssetsByGroupCursor("coll", idFor(1999, base58Encode), 1000)
    expect(provider.calls.length).toBe(1)
    expect(chain.lists).toBe(1)
    expect(das.dasSourceStats()).toMatchObject({ das_calls: 1, das_refusals: 1, chain_reads: 1, chain_pages: 3, chain_assets: 2500 })
  })

  it("reports one run's counts, not the warm process's running total", async () => {
    await das.getAssetsByGroupCursor("coll", null, 1000)
    const before = das.dasSourceStats()
    await das.getAssetsByOwner("owner", 1, 1000)
    expect(das.dasSourceStatsSince(before)).toEqual({ das_calls: 0, das_refusals: 0, chain_reads: 1, chain_pages: 1, chain_bytes: 1234, chain_assets: 2500, chain_metadata_fetches: 0, chain_metadata_failed: 0, page_walk_restarts: 0 })
  })

  it("a full last page hands back a cursor and the page after it is empty", async () => {
    chain.assets = chain.assets.slice(0, 1000)
    const p1 = await das.getAssetsByGroupCursor("coll", null, 1000)
    expect(p1.items.length).toBe(1000)
    expect(typeof p1.cursor).toBe("string")
    const p2 = await das.getAssetsByGroupCursor("coll", p1.cursor!, 1000)
    expect(p2.items).toEqual([])
    expect(p2.cursor).toBeNull()
  })

  it("does NOT fall back on a failure that is not a refusal", async () => {
    provider.status = 500
    provider.body = "upstream error"
    await expect(das.getAssetsByGroupCursor("coll", null, 1000)).rejects.toThrow(/HTTP 500/)
    expect(chain.lists).toBe(0)
  })

  it("uses the provider's own answer when it is not refused", async () => {
    provider.status = 200
    provider.body = JSON.stringify({ result: { total: 1, limit: 1000, page: 1, items: [{ id: "from-das" }], cursor: null } })
    const p = await das.getAssetsByGroupCursor("coll", null, 1000)
    expect(p.items[0].id).toBe("from-das")
    expect(chain.lists).toBe(0)
  })

  it("names both failures when the chain read fails too, and keeps HTTP 429 in the message", async () => {
    chain.fail = "chain getProgramAccounts HTTP 503: down"
    await expect(das.getAssetsByGroupCursor("coll", null, 1000)).rejects.toThrow(/HTTP 429.*chain fallback failed.*503/)
  })

  // Page mode feeds candy-editions-ingest (the five registry sets), which needs traits: the collection is
  // read once and completed from its off-chain JSON once, and the pages are cut from that.
  it("serves page-mode group reads from the chain, completed from metadata ONCE for the whole collection", async () => {
    const p1 = await das.getAssetsByGroup("coll", 1, 1000)
    const p3 = await das.getAssetsByGroup("coll", 3, 1000)
    expect(p1.items.length).toBe(1000)
    expect(p1.items[0].id).toBe(idFor(0, base58Encode))
    expect(p3.items.length).toBe(500)
    expect(p1.items.every((a) => (a.content?.metadata?.attributes ?? []).length > 0)).toBe(true)
    expect(hyd.calls).toBe(1)
    expect(hyd.sizes).toEqual([2500])
    expect(chain.lists).toBe(1)
    expect(das.dasSourceStats()).toMatchObject({ chain_metadata_fetches: 7, chain_metadata_failed: 0 })
  })

  it("a card whose metadata could not be fetched stays in its page, unhydrated — never dropped", async () => {
    hyd.failIds = new Set([idFor(1, base58Encode)])
    const p1 = await das.getAssetsByGroup("coll", 1, 1000)
    expect(p1.items.length).toBe(1000)
    expect(p1.items[1].id).toBe(idFor(1, base58Encode))
    expect(p1.items[1].content?.metadata?.attributes).toBeUndefined()
    expect(das.dasSourceStats().chain_metadata_failed).toBe(1)
  })

  it("paginateGroup walks every chain page of a collection", async () => {
    let n = 0
    const total = await das.paginateGroup("coll", (items) => { n += items.length })
    expect(total).toBe(2500)
    expect(n).toBe(2500)
    expect(hyd.calls).toBe(1)
  })

  // 2026-12-06 11:57 AM PT: provider answered page 1 of a 1,761-asset wallet, refused page 2, the chain's
  // page 2 (a different order) mostly repeated page 1, and 736 held cards were retired by a "complete" walk.
  describe("a page-numbered walk never joins provider pages to chain pages", () => {
    const dasPage = (n: number) => JSON.stringify({ result: { total: n, limit: 1000, page: 1, items: Array.from({ length: n }, (_, i) => ({ id: `das-${i}` })) } })

    it("owner walk: provider page 1 then a refusal at page 2 FAILS the walk instead of serving a chain page", async () => {
      provider.status = 200
      provider.body = dasPage(1000)
      const p1 = await das.getAssetsByOwner("owner", 1, 1000)
      expect(p1.items[0].id).toBe("das-0")
      provider.status = 429
      provider.body = "max usage reached"
      await expect(das.getAssetsByOwner("owner", 2, 1000)).rejects.toThrow(/HTTP 429.*mid-walk at page 2/)
      expect(chain.lists).toBe(0)
      // paginateOwner surfaces it too: the caller's walk is incomplete, so nothing is retired
      provider.status = 200
      provider.body = dasPage(1000)
      das.resetDasFallbackState()
      let calls = 0
      vi.stubGlobal("fetch", async (_u: string, init: { body: string }) => {
        provider.calls.push(JSON.parse(String(init.body)))
        const refuse = ++calls > 1
        return { ok: !refuse, status: refuse ? 429 : 200, text: async () => (refuse ? "max usage reached" : dasPage(1000)), json: async () => JSON.parse(dasPage(1000)) }
      })
      // paginateOwner restarts ONCE; the hold then serves every page from the chain
      const seen: string[] = []
      let restarts = 0
      const n = await das.paginateOwner("owner", (items) => { for (const a of items) seen.push(a.id) }, () => { restarts++; seen.length = 0 })
      expect(restarts).toBe(1)
      expect(n).toBe(2500)
      expect(new Set(seen).size).toBe(2500)
      expect(seen.some((id) => id.startsWith("das-"))).toBe(false)
      expect(das.dasSourceStats().page_walk_restarts).toBe(1)
    })

    it("the restart is served from the chain from page 1, every page", async () => {
      provider.status = 200
      provider.body = dasPage(1000)
      await das.getAssetsByOwner("owner", 1, 1000)
      provider.status = 429
      provider.body = "max usage reached"
      await expect(das.getAssetsByOwner("owner", 2, 1000)).rejects.toThrow(/mid-walk/)
      const seen: string[] = []
      const n = await das.paginateOwner("owner", (items) => { for (const a of items) seen.push(a.id) })
      expect(n).toBe(2500)
      expect(new Set(seen).size).toBe(2500)
      expect(seen.some((id) => id.startsWith("das-"))).toBe(false)
    })

    it("a chain-sourced walk stays on the chain even if the provider would answer again", async () => {
      const p1 = await das.getAssetsByGroup("coll", 1, 1000) // refused -> chain
      const callsAfterP1 = provider.calls.length
      provider.status = 200
      provider.body = dasPage(1000)
      vi.spyOn(Date, "now").mockReturnValue(Date.now() + 11 * 60_000) // past the refusal hold
      const p2 = await das.getAssetsByGroup("coll", 2, 1000)
      vi.restoreAllMocks()
      expect(provider.calls.length).toBe(callsAfterP1)
      expect(p2.items[0].id).toBe(idFor(1000, base58Encode))
      expect(new Set([...p1.items, ...p2.items].map((a) => a.id)).size).toBe(2000)
    })

    it("group walk: provider page 1 then a refusal at page 2 fails the same way", async () => {
      provider.status = 200
      provider.body = dasPage(1000)
      await das.getAssetsByGroup("coll", 1, 1000)
      provider.status = 429
      provider.body = "max usage reached"
      await expect(das.getAssetsByGroup("coll", 2, 1000)).rejects.toThrow(/mid-walk at page 2/)
      expect(hyd.calls).toBe(0)
    })

    it("page 2 with no page 1 seen by this process is provider-only", async () => {
      await expect(das.getAssetsByOwner("owner", 2, 1000)).rejects.toThrow(/HTTP 429/)
      expect(chain.lists).toBe(0)
    })
  })

  it("serves owner reads and single assets the same way", async () => {
    const o = await das.getAssetsByOwner("owner", 1, 1000)
    expect(o.items.length).toBe(1000)
    const one = await das.getAsset(idFor(5, base58Encode))
    expect(one.id).toBe(idFor(5, base58Encode))
    expect(one.content?.json_uri).toBe("https://arweave.net/x")
    expect(chain.singles).toBe(1)
  })

  it("paginateOwner walks every chain page of a large wallet", async () => {
    const seen: string[] = []
    const n = await das.paginateOwner("owner", (items) => { for (const a of items) seen.push(a.id) })
    expect(n).toBe(2500)
    expect(new Set(seen).size).toBe(2500)
  })

  it("getAssetBatch has no fallback: a refusal is still thrown", async () => {
    await expect(das.getAssetBatch(["a"])).rejects.toThrow(/HTTP 429/)
  })
})
