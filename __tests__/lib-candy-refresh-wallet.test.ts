import { describe, it, expect, vi, beforeEach } from "vitest"

// lib/candy/refresh-wallet.ts — the live read behind a pasted Candy address (2026-11-08).
// The property that matters most: a wallet's rows are RETIRED only behind a complete walk.
// An incomplete walk (DAS error, a failed write, a failed escrow read) must retire nothing,
// or a transient failure deletes a collector's holdings.

const state: {
  pages: any[][]
  ownerThrows: boolean
  listings: { data: any[]; error: any }
  assets: Record<string, any>
  upsertError: any
  rpcs: Array<{ name: string; args: any }>
  upserted: any[][]
  knownEditions: string[]
  editionInserts: any[][]
  collections: Record<string, any>
} = { pages: [], ownerThrows: false, listings: { data: [], error: null }, assets: {}, upsertError: null, rpcs: [], upserted: [], knownEditions: [], editionInserts: [], collections: {} }

vi.mock("@/lib/chains/solana/das", () => ({
  getAssetsByOwner: async (_w: string, page: number) => {
    if (state.ownerThrows) throw new Error("DAS getAssetsByOwner HTTP 502")
    const mw = (state as any).midWalk as { left: number; after: any[][] } | null
    if (mw && page === 2 && mw.left > 0) {
      mw.left--
      if (mw.left === 0 || mw.after.length) state.pages = mw.after.length ? mw.after : state.pages
      throw new Error("DAS getAssetsByOwner HTTP 429: max usage reached — refused mid-walk at page 2; provider pages and chain pages cannot be joined, restart from page 1")
    }
    return { items: state.pages[page - 1] ?? [], total: 0, limit: 1000, page }
  },
  isMidWalkRefusal: (e: unknown) => /refused mid-walk at page/.test(e instanceof Error ? e.message : String(e)),
  getAssetBatch: async (ids: string[]) => ids.map((id) => state.collections[id] ?? null),
  getAsset: async (id: string) => {
    if (!(id in state.assets)) throw new Error("no asset " + id)
    return state.assets[id]
  },
}))
vi.mock("@/lib/chains/solana/candy-sets", () => ({ isCandySetAsset: (a: any) => a.candy === true, CANDY_COLLECTION_AUTHORITIES: ["CANDYAUTH"] }))
vi.mock("@/lib/chains/solana/normalize", () => ({
  CANDY_MLB_UUID: "c1",
  isBurnt: (a: any) => a.kind === "burnt",
  isPack: (a: any) => a.kind === "pack",
  normalizePack: (a: any) => ({ token_mint: a.id, owner: "DAS-OWNER", name: a.name ?? null, serial_number: null, pack_supply: null }),
  normalizeEdition: (a: any) => ({ external_id: a.ed ?? "k", collection_id: "c1", name: a.ed ?? "k" }),
  normalizeSerial: (a: any) => ({ moment_id: a.id, wallet_address: "DAS-OWNER", collection_id: "c1", edition_key: "k", serial_number: 1, image_url: null }),
}))

vi.mock("@/lib/chains/solana/hydrate", () => ({
  isUnhydrated: (a: any) => a.bare === true,
  hydrateFromJsonUri: async (assets: any[]) => {
    ;(state as any).hydrateCalls.push(assets.map((a) => a.id))
    if ((state as any).hydrateThrows) throw new Error("gateway down")
    const bad: string[] = (state as any).hydrateFails
    return {
      hydrated: assets.filter((a) => !bad.includes(a.id)).map((a) => ({ ...a, bare: false, kind: a.realKind })),
      failed: assets.filter((a) => bad.includes(a.id)).map((a) => ({ id: a.id, reason: "HTTP 429" })),
    }
  },
}))
vi.mock("@/lib/candy/collections", () => ({ loadCandyCollections: async () => ({ sets: [{ key: "c:x" }], error: null }) }))

import { refreshCandyWallet } from "@/lib/candy/refresh-wallet"

const ESCROW = "1BWutmTvYPwDtmw9abTkS4Ssr8no61spGAvW1X6NDix"
const W = "99UgF7Tt4HPDpJ7mK63kvucts21mhymgWkzu1EjsLjAy"

// 2026-12-09: PostgREST carries .in() in the URL. Measured against production that day with Candy-shaped ids
// (~55 chars): 200 ids (14.2 KB) answered, 250-300 died in Node's fetch ("fetch failed"), 400 answered 400
// "Bad Request" (the editions_error 7 of 11 large-wallet refreshes logged 12-08/09) and 500 answered 431.
// The fake refuses a list over 15 KB the same way, so a chunk sized for short numeric ids fails here as it did there.
const IN_URL_LIMIT = 15_000
function inUrlTooLong(values: string[]): boolean {
  return encodeURIComponent(values.map((v) => (/[,():]/.test(v) ? `"${v}"` : v)).join(",")).length > IN_URL_LIMIT
}

function db() {
  return {
    rpc: async (name: string, args: any) => {
      state.rpcs.push({ name, args })
      if (name === "backfill_wmc_metadata_from_editions" && (state as any).denormError) return { data: null, error: { message: (state as any).denormError } }
      return { data: name === "candy_retire_wallet_unseen" ? 3 : name === "purge_candy_wmc_ghost_rows_for" ? 2 : null, error: null }
    },
    from: (table: string) => {
      if (table === "editions") {
        const b: any = {
          select: () => b, eq: () => b,
          in: async (_c: string, keys: string[]) =>
            inUrlTooLong(keys)
              ? { data: null, error: { message: "Bad Request" } }
              : { data: keys.filter((k) => state.knownEditions.includes(k)).map((k) => ({ external_id: k })), error: null },
          upsert: (rows: any[], opts: any) => {
            state.editionInserts.push(rows.map((r) => ({ ...r, _ignoreDuplicates: opts?.ignoreDuplicates })))
            return { select: async () => ({ data: rows.map((r) => ({ external_id: r.external_id })), error: null }) }
          },
        }
        return b
      }
      // 2026-11-14: a complete walk stamps wmc_clean_walks (its own table, recorded apart).
      if (table === "wmc_clean_walks") {
        return { upsert: async (row: any, opts: any) => { ;(state as any).stamps.push({ row, opts }); return { error: (state as any).stampError ?? null } } }
      }
      if (table === "candy_listings") {
        const b: any = { select: () => b, eq: () => b, order: () => b, limit: async () => state.listings }
        return b
      }
      return {
        update: (patch: any) => {
          const f: any[] = []
          const u: any = {
            eq: (c: string, v: any) => { f.push([c, v]); return u },
            in: (_c: string, ids: string[]) => ({
              select: async () => {
                if (inUrlTooLong(ids)) return { data: null, error: { message: "Bad Request" } }
                ;(state as any).touched.push({ patch, filters: f, ids })
                if ((state as any).touchError) return { data: null, error: (state as any).touchError }
                // rows this wallet already has; by default every id (the pre-12-06 cases)
                const has: string[] | null = (state as any).rowsUnderWallet
                return { data: ids.filter((id) => !has || has.includes(id)).map((id) => ({ moment_id: id })), error: null }
              },
            }),
          }
          return u
        },
        upsert: (rows: any[]) => {
          state.upserted.push(rows)
          return { select: async () => (state.upsertError ? { data: null, error: state.upsertError } : { data: rows.map((r) => ({ moment_id: r.moment_id })), error: null }) }
        },
      }
    },
  }
}

beforeEach(() => {
  ;(state as any).stamps = []
  ;(state as any).stampError = null
  ;(state as any).touched = []
  ;(state as any).touchError = null
  ;(state as any).rowsUnderWallet = null
  ;(state as any).hydrateCalls = []
  ;(state as any).hydrateFails = []
  ;(state as any).hydrateThrows = false
  ;(state as any).midWalk = null
  state.pages = []
  state.ownerThrows = false
  state.listings = { data: [], error: null }
  state.assets = {}
  state.upsertError = null
  state.rpcs = []
  state.upserted = []
  state.knownEditions = []
  state.editionInserts = []
  state.collections = {}
})

describe("refreshCandyWallet", () => {
  it("writes only Candy cards (no burnt, no packs) under the QUERIED wallet, and retires behind a complete walk", async () => {
    state.pages = [[
      { id: "a", candy: true },
      { id: "b", candy: true, kind: "burnt" },
      { id: "c", candy: true, kind: "pack", grouping: [{ group_key: "collection", group_value: "ASG" }] },
      { id: "d", candy: false },
    ]]
    const r = await refreshCandyWallet(db(), W, { retire: true })
    expect(r.complete).toBe(true)
    expect(r.catalog_collections).toBe(1)
    expect(r.found).toBe(1)
    expect(state.upserted.flat().map((x) => x.moment_id)).toEqual(["a"])
    expect(state.upserted.flat()[0].wallet_address).toBe(W)
    const names = state.rpcs.map((x) => x.name)
    expect(names).toContain("candy_retire_wallet_unseen")
    expect(names).toContain("purge_candy_wmc_ghost_rows_for")
    expect(names).not.toContain("purge_candy_wmc_ghost_rows")
    // Scoped to the cards this walk wrote.
    expect(state.rpcs.find((x) => x.name === "purge_candy_wmc_ghost_rows_for")!.args).toEqual({ p_moment_ids: ["a"] })
    expect(r.retired).toBe(3)
    expect(r.ghosts_purged).toBe(2)
    // 2026-12-24: the pack is filed under the queried wallet, and a whole read may drop the packs it did not see.
    const noted = state.rpcs.find((x) => x.name === "candy_note_sealed_packs")!.args
    expect(noted.p_rows).toEqual([{ token_mint: "c", pack_collection: "ASG", owner: W, name: null, serial_number: null, pack_supply: null }])
    expect(noted.p_wallet).toBe(W)
    expect(r.sealed_packs).toBe(1)
  })

  it("a walk that could not name every asset, or did not finish, never drops a sealed pack", async () => {
    ;(state as any).rowsUnderWallet = []
    ;(state as any).hydrateFails = ["u"]
    state.pages = [[{ id: "u", candy: true, bare: true, realKind: "pack" }, { id: "c", candy: true, kind: "pack", grouping: [{ group_key: "collection", group_value: "ASG" }] }]]
    await refreshCandyWallet(db(), W, { retire: true })
    expect(state.rpcs.find((x) => x.name === "candy_note_sealed_packs")!.args.p_wallet).toBeNull()
    state.rpcs = []
    state.ownerThrows = true
    await refreshCandyWallet(db(), W, { retire: true })
    expect(state.rpcs.map((x) => x.name)).not.toContain("candy_note_sealed_packs")
  })

  it("a wallet that holds no Candy cards is a COMPLETE walk that retires its old rows (it sold everything)", async () => {
    state.pages = [[{ id: "x", candy: false }]]
    const r = await refreshCandyWallet(db(), W, { retire: true })
    expect(r.complete).toBe(true)
    expect(r.found).toBe(0)
    expect(state.rpcs.map((x) => x.name)).toContain("candy_retire_wallet_unseen")
  })

  it("a failed DAS walk retires NOTHING and reports itself incomplete", async () => {
    state.ownerThrows = true
    const r = await refreshCandyWallet(db(), W, { retire: true })
    expect(r.complete).toBe(false)
    expect(r.walk_error).toMatch(/502/)
    expect(state.rpcs.map((x) => x.name)).not.toContain("candy_retire_wallet_unseen")
  })

  // 2026-11-14: the clean-walk stamp is the only record that a Candy wallet holding
  // NOTHING was actually looked at (/api/candy-set-progress reads it).
  it("a complete, cleanly-retired walk stamps wmc_clean_walks under the VERBATIM key", async () => {
    state.pages = [[{ id: "a", candy: true }]]
    const r = await refreshCandyWallet(db(), W, { retire: true })
    expect(r.complete).toBe(true)
    const stamps = (state as any).stamps
    expect(stamps).toHaveLength(1)
    expect(stamps[0].row).toMatchObject({ wallet_address: W, collection_id: "c1", observed_count: 1 })
    expect(r.clean_walk_stamp_error).toBeNull()
  })
  it("an incomplete walk leaves NO stamp (absence must not read as 'not held')", async () => {
    state.pages = [[{ id: "a", candy: true }]]
    state.upsertError = { message: "deadlock detected" }
    await refreshCandyWallet(db(), W, { retire: true })
    expect((state as any).stamps).toHaveLength(0)
  })
  it("a failed stamp is reported, never thrown", async () => {
    state.pages = [[{ id: "a", candy: true }]]
    ;(state as any).stampError = { message: "boom" }
    const r = await refreshCandyWallet(db(), W, { retire: true })
    expect(r.complete).toBe(true)
    expect(r.clean_walk_stamp_error).toBe("boom")
  })

  it("a rejected write retires NOTHING", async () => {
    state.pages = [[{ id: "a", candy: true }]]
    state.upsertError = { message: "deadlock detected" }
    const r = await refreshCandyWallet(db(), W, { retire: true })
    expect(r.complete).toBe(false)
    expect(r.write_errors.length).toBe(1)
    expect(state.rpcs.map((x) => x.name)).not.toContain("candy_retire_wallet_unseen")
  })

  it("a failed listings read retires NOTHING — the wallet's listed cards would otherwise be deleted", async () => {
    state.pages = [[{ id: "a", candy: true }]]
    state.listings = { data: null as any, error: { message: "timeout" } }
    const r = await refreshCandyWallet(db(), W, { retire: true })
    expect(r.complete).toBe(false)
    expect(state.rpcs.map((x) => x.name)).not.toContain("candy_retire_wallet_unseen")
  })

  it("a card the wallet has listed on Magic Eden is written under the wallet while the escrow holds it", async () => {
    state.pages = [[]]
    state.listings = { data: [{ token_mint: "L1" }, { token_mint: "L2" }], error: null }
    state.assets = { L1: { id: "L1", candy: true, ownership: { owner: ESCROW } }, L2: { id: "L2", candy: true, ownership: { owner: "SOMEONE-ELSE" } } }
    const r = await refreshCandyWallet(db(), W, { retire: true })
    expect(r.complete).toBe(true)
    expect(r.escrow_listed).toBe(1)
    expect(r.escrow_listed_stale).toBe(1)
    expect(state.upserted.flat().map((x) => x.moment_id)).toEqual(["L1"])
    expect(state.upserted.flat()[0].wallet_address).toBe(W)
  })

  it("without retire it never deletes, even after a complete walk", async () => {
    state.pages = [[{ id: "a", candy: true }]]
    const r = await refreshCandyWallet(db(), W)
    expect(r.complete).toBe(true)
    expect(state.rpcs.map((x) => x.name)).not.toContain("candy_retire_wallet_unseen")
  })

  it("inserts ONLY editions the catalog has not seen, insert-only (an existing edition is never rewritten)", async () => {
    state.pages = [[{ id: "a", candy: true, ed: "asg26:shohei-ohtani-core" }, { id: "b", candy: true, ed: "shohei-ohtani" }, { id: "c", candy: true, ed: "asg26:shohei-ohtani-core" }]]
    state.knownEditions = ["shohei-ohtani"]
    const r = await refreshCandyWallet(db(), W, { retire: true })
    expect(r.editions_inserted).toBe(1)
    const ins = state.editionInserts.flat()
    expect(ins.map((x) => x.external_id)).toEqual(["asg26:shohei-ohtani-core"])
    expect(ins[0]._ignoreDuplicates).toBe(true)
  })

  // 2026-12-09: the known-editions read chunked Candy ids 500 at a time (~35 KB of URL) and PostgREST refused it
  // ("Bad Request") on every wallet with more than ~200 distinct editions, so none of their new editions was named.
  it("a wallet holding 400 distinct editions reads them in URL-safe slices and inserts every new one", async () => {
    const ed = (i: number) => `c:2022-all-star-tricons:2022-tricon-machado-acua-jr-${String(i).padStart(6, "0")}`
    state.pages = [Array.from({ length: 400 }, (_, i) => ({ id: `m${i}`, candy: true, ed: ed(i) }))]
    state.knownEditions = [ed(0), ed(399)]
    const r = await refreshCandyWallet(db(), W, { retire: true })
    expect(r.editions_error).toBeNull()
    expect(r.editions_inserted).toBe(398)
    expect(state.editionInserts.flat().map((x) => x.external_id)).not.toContain(ed(0))
    expect(r.complete).toBe(true)
  })

  it("a page with 600 metadata-less cards touches them all in URL-safe slices (walk stays complete)", async () => {
    const mint = (i: number) => `${String(i).padStart(4, "0")}UgF7Tt4HPDpJ7mK63kvucts21mhymgWkzu1EjsLj`
    state.pages = [Array.from({ length: 600 }, (_, i) => ({ id: mint(i), candy: true, bare: true }))]
    const r = await refreshCandyWallet(db(), W, { retire: true })
    expect(r.write_errors).toEqual([])
    expect(r.unhydrated_kept).toBe(600)
    expect((state as any).touched.flatMap((t: { ids: string[] }) => t.ids)).toHaveLength(600)
    expect(r.complete).toBe(true)
  })

  it("counts the wallet's OTHER Candy collectibles (collection authority = Candy) and ignores everything else it holds", async () => {
    const g = (c: string) => [{ group_key: "collection", group_value: c }]
    state.pages = [[
      { id: "a", candy: true },
      { id: "l1", grouping: g("LEADOFF22") }, { id: "l2", grouping: g("LEADOFF22") }, { id: "l3", grouping: g("LEADOFF22"), kind: "burnt" },
      { id: "p1", grouping: g("PIN23") },
      { id: "x1", grouping: g("SOMEONE_ELSES_NFTS") },
    ]]
    state.collections = {
      LEADOFF22: { id: "LEADOFF22", authorities: [{ address: "CANDYAUTH" }], content: { metadata: { name: "2022 Leadoff ICONs" } } },
      PIN23: { id: "PIN23", authorities: [{ address: "CANDYAUTH" }], content: { metadata: { name: "2023 Opening Day Pin" } } },
      SOMEONE_ELSES_NFTS: { id: "SOMEONE_ELSES_NFTS", authorities: [{ address: "OTHER" }], content: { metadata: { name: "Degens" } } },
    }
    const r = await refreshCandyWallet(db(), W, { retire: true })
    expect(r.other_candy).toEqual({ items: 3, collections: [{ name: "2022 Leadoff ICONs", items: 2 }, { name: "2023 Opening Day Pin", items: 1 }] })
    // Untracked Candy collectibles are never written to the cache.
    expect(state.upserted.flat().map((x) => x.moment_id)).toEqual(["a"])
  })

  it("a spent time budget stops the walk as incomplete", async () => {
    state.pages = [[{ id: "a", candy: true }]]
    const r = await refreshCandyWallet(db(), W, { retire: true, deadlineAt: Date.now() - 1 })
    expect(r.complete).toBe(false)
    expect(state.rpcs.map((x) => x.name)).not.toContain("candy_retire_wallet_unseen")
  })

  // 2026-11-12 (#246 source): a card DAS returns without metadata is never written under a name-only key —
  // its existing row is only touched (last_seen_at), so retirement keeps it under the key it already has.
  it("never WRITES a metadata-less card; touches its existing row so retirement keeps it", async () => {
    state.pages = [[{ id: "a", candy: true }, { id: "bare1", candy: true, bare: true, ed: "c:x:name-only" }]]
    const r = await refreshCandyWallet(db(), W, { retire: true })
    expect(state.upserted.flat().map((x) => x.moment_id)).toEqual(["a"])
    expect(state.editionInserts.flat().map((e: any) => e.external_id)).not.toContain("c:x:name-only")
    const t = (state as any).touched
    expect(t).toHaveLength(1)
    expect(t[0].ids).toEqual(["bare1"])
    expect(Object.keys(t[0].patch)).toEqual(["last_seen_at"])
    expect(t[0].filters).toContainEqual(["wallet_address", W])
    expect(r.unhydrated_kept).toBe(1)
    // the card HAS a row under this wallet, so nothing is fetched for it
    expect((state as any).hydrateCalls).toEqual([])
    expect(r.complete).toBe(true)
    expect(state.rpcs.map((x) => x.name)).toContain("candy_retire_wallet_unseen")
  })

  it("a failed touch makes the walk INCOMPLETE, so nothing is retired", async () => {
    state.pages = [[{ id: "bare1", candy: true, bare: true }]]
    ;(state as any).touchError = { message: "lock timeout" }
    const r = await refreshCandyWallet(db(), W, { retire: true })
    expect(r.complete).toBe(false)
    expect(state.rpcs.map((x) => x.name)).not.toContain("candy_retire_wallet_unseen")
  })

  // 2026-12-06: when the provider refuses, the walk reads the chain and EVERY card arrives without
  // metadata. A card with no row under this wallet (bought, pulled or received since the census) used to be
  // touched-into-nothing: held, complete walk, never shown. It is completed from its own JSON and written.
  describe("unhydrated cards with no row under the wallet", () => {
    it("fetches ONLY the row-less ones and writes them under the wallet", async () => {
      state.pages = [[{ id: "old", candy: true, bare: true }, { id: "new", candy: true, bare: true, ed: "c:x:new" }]]
      ;(state as any).rowsUnderWallet = ["old"]
      const r = await refreshCandyWallet(db(), W, { retire: true })
      expect((state as any).hydrateCalls).toEqual([["new"]])
      expect(state.upserted.flat().map((x) => [x.moment_id, x.wallet_address])).toEqual([["new", W]])
      expect(r).toMatchObject({ unhydrated_kept: 2, unhydrated_fetched: 1, unhydrated_unwritten: 0, found: 1, complete: true })
      expect(state.editionInserts.flat().map((e: any) => e.external_id)).toContain("c:x:new")
    })

    it("a row-less asset that turns out to be a PACK is not written", async () => {
      state.pages = [[{ id: "p", candy: true, bare: true, realKind: "pack" }]]
      ;(state as any).rowsUnderWallet = []
      const r = await refreshCandyWallet(db(), W, { retire: true })
      expect(state.upserted.flat()).toEqual([])
      expect(r.found).toBe(0)
    })

    it("a failed fetch writes nothing for that card and says so; the rest still land", async () => {
      state.pages = [[{ id: "n1", candy: true, bare: true }, { id: "n2", candy: true, bare: true }]]
      ;(state as any).rowsUnderWallet = []
      ;(state as any).hydrateFails = ["n2"]
      const r = await refreshCandyWallet(db(), W, { retire: true })
      expect(state.upserted.flat().map((x) => x.moment_id)).toEqual(["n1"])
      expect(r).toMatchObject({ unhydrated_fetched: 1, unhydrated_unwritten: 1 })
    })

    it("a fetch that throws leaves every row-less card unwritten and counted, never a crash", async () => {
      state.pages = [[{ id: "n1", candy: true, bare: true }]]
      ;(state as any).rowsUnderWallet = []
      ;(state as any).hydrateThrows = true
      const r = await refreshCandyWallet(db(), W, { retire: true })
      expect(state.upserted.flat()).toEqual([])
      expect(r.unhydrated_unwritten).toBe(1)
    })

    it("a FAILED touch fetches nothing: those cards are unknown, not row-less", async () => {
      state.pages = [[{ id: "n1", candy: true, bare: true }]]
      ;(state as any).touchError = { message: "lock timeout" }
      await refreshCandyWallet(db(), W, { retire: true })
      expect((state as any).hydrateCalls).toEqual([])
    })
  })

  // 2026-12-06 11:57 AM PT: the provider answered page 1 of a 1,761-asset wallet and refused page 2; the
  // chain's page 2 (another order) repeated page 1, the walk read "complete", and 736 held cards were retired.
  describe("the provider refuses after page 1", () => {
    const full = (prefix: string) => Array.from({ length: 1000 }, (_, i) => ({ id: `${prefix}${i}`, candy: true }))

    it("restarts once from page 1 and retires only behind the restarted, complete walk", async () => {
      const chainP1 = full("x"), chainP2 = [{ id: "tail", candy: true }]
      state.pages = [full("x")]
      ;(state as any).midWalk = { left: 1, after: [chainP1, chainP2] }
      const r = await refreshCandyWallet(db(), W, { retire: true })
      expect(r.walk_restarts).toBe(1)
      expect(r.walk_error).toBeNull()
      expect(r.complete).toBe(true)
      expect(state.upserted.flat().map((x) => x.moment_id)).toContain("tail")
      expect(state.rpcs.map((x) => x.name)).toContain("candy_retire_wallet_unseen")
    })

    it("a second mid-walk refusal leaves the walk INCOMPLETE: nothing is retired", async () => {
      state.pages = [full("x")]
      ;(state as any).midWalk = { left: 2, after: [] }
      const r = await refreshCandyWallet(db(), W, { retire: true })
      expect(r.walk_restarts).toBe(1)
      expect(r.walk_error).toMatch(/mid-walk/)
      expect(r.complete).toBe(false)
      expect(state.rpcs.map((x) => x.name)).not.toContain("candy_retire_wallet_unseen")
    })
  })

  // 2026-12-09: 5 of 31 refreshes in 24 h ran out of the 40 s budget on 3-7K-card wallets — the walk was read-IO
  // bound and serial. Chunks are now written a few at a time and the next page is fetched during the writes.
  describe("overlapped writes and page prefetch", () => {
    const full = (prefix: string, n = 1000) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, candy: true }))

    it("writes every card of a multi-page wallet exactly once, in bounded chunks, and completes", async () => {
      state.pages = [full("a"), full("b"), full("c", 7)]
      const r = await refreshCandyWallet(db(), W, { retire: true })
      const ids = state.upserted.flat().map((x) => x.moment_id)
      expect(ids.length).toBe(2007)
      expect(new Set(ids).size).toBe(2007)
      expect(Math.max(...state.upserted.map((c) => c.length))).toBeLessThanOrEqual(250)
      expect(r.pages).toBe(3)
      expect(r.complete).toBe(true)
      expect(state.rpcs.map((x) => x.name)).toContain("candy_retire_wallet_unseen")
    })

    it("never asks for a page before the page before it answered, and never past a short page", async () => {
      const asked: number[] = []
      const answered: number[] = []
      state.pages = [full("a"), full("b"), full("c", 3)]
      const das = await import("@/lib/chains/solana/das")
      const orig = das.getAssetsByOwner
      const spy = vi.spyOn(das, "getAssetsByOwner").mockImplementation(async (w: string, page?: number, limit?: number) => {
        // page N may be requested only once page N-1 has answered
        if ((page ?? 1) > 1) expect(answered).toContain((page ?? 1) - 1)
        asked.push(page ?? 1)
        const out = await orig(w, page, limit)
        answered.push(page ?? 1)
        return out
      })
      try {
        await refreshCandyWallet(db(), W, { retire: true })
      } finally {
        spy.mockRestore()
      }
      expect(asked).toEqual([1, 2, 3])
    })

    it("a prefetched page that FAILS leaves the walk incomplete: nothing is retired", async () => {
      state.pages = [full("a")]
      const das = await import("@/lib/chains/solana/das")
      const orig = das.getAssetsByOwner
      const spy = vi.spyOn(das, "getAssetsByOwner").mockImplementation(async (w: string, page?: number, limit?: number) => {
        if (page === 2) throw new Error("DAS getAssetsByOwner HTTP 502")
        return orig(w, page, limit)
      })
      try {
        const r = await refreshCandyWallet(db(), W, { retire: true })
        expect(r.walk_error).toMatch(/502/)
        expect(r.complete).toBe(false)
        expect(state.rpcs.map((x) => x.name)).not.toContain("candy_retire_wallet_unseen")
      } finally {
        spy.mockRestore()
      }
    })

    it("one rejected chunk among concurrent ones still makes the walk incomplete", async () => {
      state.pages = [full("a", 900)]
      let n = 0
      const base = db()
      const wrapped: any = {
        ...base,
        from: (t: string) => {
          const b: any = base.from(t)
          if (t !== "wallet_moments_cache") return b
          return { ...b, upsert: (rows: any[]) => ({ select: async () => (++n === 2 ? { data: null, error: { message: "boom" } } : { data: rows.map((x) => ({ moment_id: x.moment_id })), error: null }) }) }
        },
      }
      const r = await refreshCandyWallet(wrapped, W, { retire: true })
      expect(r.write_errors.join()).toMatch(/boom/)
      expect(r.complete).toBe(false)
      expect(state.rpcs.map((x) => x.name)).not.toContain("candy_retire_wallet_unseen")
    })
  })
})

// 2026-12-12 — the metadata denorm's failure was console-only; it is recorded on the result now and never
// touches `complete` (a COALESCE fill that re-runs on every refresh and census).
describe("refreshCandyWallet — the metadata denorm's failure is recorded", () => {
  it("records null on a clean denorm, and the denorm runs", async () => {
    state.pages = [[{ id: "a", candy: true }]]
    ;(state as any).denormError = null
    const r = await refreshCandyWallet(db(), W, { retire: true })
    expect(state.rpcs.map((x) => x.name)).toContain("backfill_wmc_metadata_from_editions")
    expect(r.denorm_error).toBeNull()
  })
  it("records a failed denorm, and the walk stays complete", async () => {
    state.pages = [[{ id: "a", candy: true }]]
    ;(state as any).denormError = "canceling statement due to lock timeout"
    const r = await refreshCandyWallet(db(), W, { retire: true })
    expect(r.denorm_error).toContain("lock timeout")
    expect(r.complete).toBe(true)
    ;(state as any).denormError = null
  })
})
