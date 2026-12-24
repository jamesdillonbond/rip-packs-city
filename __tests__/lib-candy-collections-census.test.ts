import { describe, it, expect, vi, beforeEach } from "vitest"

// lib/candy/collections-census.ts — the rotating census of the non-registry Candy
// collections. The properties that matter: the page cursor advances ONLY after a page's
// writes land; a failed page fails the run and is re-read next time; holdings are written
// insert-only; a completed walk resets the cursor and stamps last_census_at.
// 2026-11-09: paging is by DAS CURSOR (keyset), never `page=` (an offset that timed out at
// page 228 on four runs). The mock cursor is "<addr>#<next page index>".

const state: {
  queue: any[]
  pages: Record<string, any[][]>
  dasThrows: Set<string>
  dasNoCursor: boolean
  dasCalls: Array<string | null>
  wmcError: any
  existingWmc: any[]
  existingEds: any[]
  readError: any
  hydrate: { hydrated: any[]; failed: any[] } | ((assets: any[]) => { hydrated: any[]; failed: any[] }) | null
  hydrateCalls: any[][]
  updates: Array<{ address: string; patch: any }>
  wmcUpserts: Array<{ rows: any[]; opts: any }>
  edUpserts: Array<{ rows: any[]; opts: any }>
  rpcs: string[]
  rpcArgs: any[]
} = { queue: [], pages: {}, dasThrows: new Set(), dasNoCursor: false, dasCalls: [], wmcError: null, existingWmc: [], existingEds: [], readError: null, hydrate: null, hydrateCalls: [], updates: [], wmcUpserts: [], edUpserts: [], rpcs: [], rpcArgs: [] }

vi.mock("@/lib/chains/solana/das", () => ({
  getAssetsByGroupCursor: async (addr: string, cursor: string | null) => {
    state.dasCalls.push(cursor)
    const idx = cursor ? Number(cursor.split("#")[1]) : 0
    if (state.dasThrows.has(`${addr}:${idx + 1}`)) throw new Error((state as any).dasThrowText ?? "DAS getAssetsByGroup HTTP 502")
    return { items: state.pages[addr]?.[idx] ?? [], total: 0, limit: 1000, page: 0, cursor: state.dasNoCursor ? undefined : `${addr}#${idx + 1}` }
  },
}))
vi.mock("@/lib/chains/solana/hydrate", () => ({
  isUnhydrated: (a: any) => a.bare === true,
  failureClass: (r: string) => r,
  editionGroupKey: (a: any) => `g|${a.id}`,
  hydrateFromJsonUri: async (assets: any[], opts?: any) => {
    state.hydrateCalls.push(assets)
    ;(state as any).hydrateOpts.push(opts)
    if (typeof state.hydrate === "function") return state.hydrate(assets)
    return state.hydrate ?? { hydrated: assets.map((a) => ({ ...a, bare: false, ed: a.realEd ?? a.ed })), failed: [] }
  },
}))
vi.mock("@/lib/chains/solana/escrow", () => ({
  attributeEscrowHeldToSellers: async (_db: any, rows: any[]) =>
    (state as any).escrowError
      ? { rows, remapped: 0, unmatched: 1, error: (state as any).escrowError }
      : { rows, remapped: 0, unmatched: 0, error: null },
}))
vi.mock("@/lib/chains/solana/normalize", async (importOriginal) => ({
  serialFromName: ((await importOriginal()) as any).serialFromName,
  isBurnt: (a: any) => a.kind === "burnt",
  isPack: (a: any) => a.kind === "pack",
  CANDY_MLB_UUID: "c1",
  normalizePack: (a: any) => ({ token_mint: a.id, owner: a.owner ?? null, name: a.name ?? null, serial_number: null, pack_supply: null }),
  normalizeEdition: (a: any) => ({ external_id: "ed-" + a.ed, collection_id: "c1", player_name: "Seth Brown", team_name: "Athletics", set_name: "2022 Leadoff ICONs", tier: "COMMON", circulation_count: 850, thumbnail_url: a.noThumb ? null : (state as any).thumb }),
  normalizeSerial: (a: any) => ({ moment_id: a.id, wallet_address: a.owner, collection_id: "c1", edition_key: "ed-" + a.ed, serial_number: 1, image_url: null }),
}))
vi.mock("@/lib/chains/solana/candy-sets", () => ({ candySetForAsset: () => ({ key: "c:x" }) }))
vi.mock("@/lib/candy/collections", () => ({ loadCandyCollections: async () => ({ sets: [], error: null }) }))
// #247 (2026-11-13): edition-key aliases — empty unless a test sets them
const aliasState = vi.hoisted(() => ({ canonOf: new Map<string, string>(), labels: new Map<string, any>(), error: null as string | null }))
vi.mock("@/lib/candy/edition-key-aliases", () => ({
  NO_ALIASES: { canonOf: new Map(), labels: new Map() },
  loadEditionKeyAliases: async () => ({ aliases: { canonOf: aliasState.canonOf, labels: aliasState.labels }, error: aliasState.error }),
}))

import { runCollectionsCensus } from "@/lib/candy/collections-census"

const full = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, owner: "W", ed: "a" }))

function db() {
  return {
    rpc: async (name: string, args: any) => {
      state.rpcs.push(name); state.rpcArgs.push(args)
      if (name === "candy_repoint_listings_to_card_edition" && (state as any).listingsError) return { data: null, error: (state as any).listingsError }
      if (name === "candy_touch_wmc_seen") {
        if ((state as any).touchError) return { data: null, error: (state as any).touchError }
        return { data: (args.p_wallets as string[]).length, error: null }
      }
      if (name === "candy_retire_noncard_wmc") {
        const gone = state.existingWmc.filter((r) => args.p_moment_ids.includes(r.moment_id))
        ;(state as any).deleted.push(...gone)
        state.existingWmc = state.existingWmc.filter((r) => !args.p_moment_ids.includes(r.moment_id))
        return { data: gone.length, error: null }
      }
      if (name === "candy_retire_unseen_labelless_wmc") {
        // mirrors the SQL function: still-thumbnail-less keys only; refuse (delete nothing) over the cap
        const live = (args.p_edition_keys as string[]).filter((k) => state.existingEds.some((e) => e.external_id === k && e.thumbnail_url == null))
        const rows = state.existingWmc.filter((r) => live.includes(r.edition_key))
        if (rows.length > args.p_max_rows) return { data: { retired: 0, rows: rows.length, refused: true }, error: null }
        ;(state as any).deleted.push(...rows)
        state.existingWmc = state.existingWmc.filter((r) => !live.includes(r.edition_key))
        return { data: { retired: rows.length, rows: rows.length, refused: false }, error: null }
      }
      return { data: 4, error: null }
    },
    from: (table: string) => {
      if (table === "candy_collections") {
        const b: any = {
          _patch: null,
          select: () => b, neq: () => b, eq: (_c: string, v: string) => {
            if (b._patch) { state.updates.push({ address: v, patch: b._patch }); return Promise.resolve({ error: null }) }
            return b
          },
          not: () => b, order: () => b,
          limit: async () => ({ data: state.queue, error: null }),
          update: (patch: any) => { b._patch = patch; return b },
        }
        return b
      }
      const t = table
      return {
        // existing-row reads (REUSE / REPOINT)
        select: (_cols?: string, opts?: any) => {
          const q: any = {
            eq: () => q,
            is: () => q,
            // RETIRE's editions read: thumbnail-less editions under a prefix
            like: async (_c: string, pat: string) => {
              const pre = pat.replace(/%$/, "")
              // RETIRE's completeness count: holdings rows under the collection's prefix
              if (t === "wallet_moments_cache" && opts?.head) return { count: state.existingWmc.filter((r) => r.edition_key.startsWith(pre)).length, error: null }
              return { data: state.existingEds.filter((e) => e.thumbnail_url == null && e.external_id.startsWith(pre)), error: null }
            },
            in: async (col: string, vals: string[]) => {
              if (state.readError) return { data: null, error: state.readError }
              // #259: merged-edition cards already re-read
              if (t === "candy_edition_split_checked") return { data: ((state as any).splitChecked as string[]).filter((id) => vals.includes(id)).map((id) => ({ moment_id: id })), error: null }
              if (t === "wallet_moments_cache" && opts?.head) return { count: state.existingWmc.filter((r) => vals.includes(r.edition_key)).length, error: null }
              if (t === "wallet_moments_cache") return { data: state.existingWmc.filter((r) => vals.includes(r.moment_id)), error: null }
              return { data: state.existingEds.filter((e) => vals.includes(e.external_id)), error: null }
            },
          }
          return q
        },
        delete: () => {
          const d: any = { eq: () => d, in: (_c: string, vals: string[]) => ({ select: async () => {
            const gone = state.existingWmc.filter((r) => vals.includes(r.edition_key))
            ;(state as any).deleted.push(...gone)
            state.existingWmc = state.existingWmc.filter((r) => !vals.includes(r.edition_key))
            return { data: gone.map((r) => ({ moment_id: r.moment_id })), error: null }
          } }) }
          return d
        },
        update: (patch: any) => {
          const f: any = { filters: [] as any[] }
          const u: any = {
            eq: (c: string, v: any) => { f.filters.push(["eq", c, v]); return u },
            is: (c: string, v: any) => { f.filters.push(["is", c, v]); return u },
            select: async () => {
              ;(state as any).edUpdates.push({ table: t, patch, filters: f.filters })
              const key = f.filters.find((x: any[]) => x[1] === "external_id")?.[2]
              const row = state.existingEds.find((e) => e.external_id === key)
              const guarded = f.filters.some((x: any[]) => x[0] === "is" && x[1] === "thumbnail_url" && x[2] === null)
              if (!row || !guarded || row.thumbnail_url) return { data: [], error: null }
              Object.assign(row, patch)
              return { data: [{ external_id: key }], error: null }
            },
          }
          return u
        },
        upsert: (rows: any[], opts: any) => {
          if (t === "wallet_moments_cache") state.wmcUpserts.push({ rows, opts })
          else if (t === "candy_edition_split_checked") (state as any).splitUpserts.push({ rows, opts })
          else state.edUpserts.push({ rows, opts })
          return { select: async () => {
            if (t === "wallet_moments_cache" && (state as any).wmcErrOnce?.length) return { data: null, error: (state as any).wmcErrOnce.shift() }
            return t === "wallet_moments_cache" && state.wmcError ? { data: null, error: state.wmcError } : { data: rows.map((r) => ({ moment_id: r.moment_id, external_id: r.external_id })), error: null }
          } }
        },
      }
    },
  }
}

beforeEach(() => {
  state.queue = []; state.pages = {}; state.dasThrows = new Set(); state.dasNoCursor = false; state.dasCalls = []; state.wmcError = null
  ;(state as any).listingsError = null
  state.existingWmc = []; state.existingEds = []; state.readError = null; state.hydrate = null; state.hydrateCalls = []
  aliasState.canonOf = new Map(); aliasState.labels = new Map(); aliasState.error = null
  state.updates = []; state.wmcUpserts = []; state.edUpserts = []; state.rpcs = []; state.rpcArgs = []
  ;(state as any).wmcErrOnce = []
  ;(state as any).hydrateOpts = []; (state as any).splitChecked = []; (state as any).splitUpserts = []
  ;(state as any).edUpdates = []; (state as any).thumb = "https://arweave.net/x"; (state as any).deleted = []; (state as any).escrowError = null
  ;(state as any).dasThrowText = undefined
})

describe("runCollectionsCensus — re-walk floor (2026-12-04, Helius DAS credit cap)", () => {
  const HOUR = 3_600_000
  it("does not re-walk a collection whose last completed walk is under 24 h old: no DAS call, counted", async () => {
    const t = Date.parse("2026-12-04T20:00:00Z")
    state.queue = [{ address: "A", name: "Fresh", census_page: 1, census_walk_started_at: null, last_census_at: new Date(t - 23 * HOUR).toISOString() }]
    state.pages.A = [full(3, "p1-")]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000, now: () => t })
    expect(r.ok).toBe(true)
    expect(r.skipped_fresh).toBe(1)
    expect(state.dasCalls).toEqual([])
    expect(state.updates.filter((u) => u.address === "A")).toEqual([])
  })
  it("walks a collection last walked over 24 h ago, and never interrupts an in-flight walk however fresh its last one", async () => {
    const t = Date.parse("2026-12-04T20:00:00Z")
    state.queue = [
      { address: "B", name: "In flight", census_page: 2, census_cursor: "B#1", census_walk_started_at: new Date(t - HOUR).toISOString(), last_census_at: new Date(t - 2 * HOUR).toISOString() },
      { address: "A", name: "Stale", census_page: 1, census_walk_started_at: null, last_census_at: new Date(t - 25 * HOUR).toISOString() },
    ]
    state.pages.B = [full(1000, "b1-"), full(2, "b2-")]
    state.pages.A = [full(3, "p1-")]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000, now: () => t })
    expect(r.skipped_fresh).toBe(0)
    expect(state.dasCalls).toContain("B#1")
    expect(state.dasCalls).toContain(null)
    expect(r.completed).toBe(2)
  })
  // The state every one of the 393 collections was left in by the 12-04 refusals: a walk start stamped, page 1,
  // no cursor, an error recorded. It is retried however fresh its last completed walk, so the error can clear
  // (candy_retire_listings_owner_moved() trusts no census while last_census_error is set).
  it("a collection whose last attempt FAILED before its first page is retried inside the floor", async () => {
    const t = Date.parse("2026-12-04T20:00:00Z")
    state.queue = [{ address: "A", name: "Refused", census_page: 1, census_cursor: null, census_walk_started_at: new Date(t - HOUR).toISOString(), last_census_at: new Date(t - 5 * HOUR).toISOString(), last_census_error: "page 1: DAS getAssetsByGroup HTTP 429: max usage reached" }]
    state.pages.A = [full(2, "x")]
    state.dasNoCursor = true
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000, now: () => t })
    expect(state.dasCalls).toEqual([null])
    expect(r.completed).toBe(1)
    expect(r.skipped_fresh).toBe(0)
  })
})

// 2026-12-04: six runs each asked all ~393 collections and were refused ~393 times. A 429 refuses the account.
describe("runCollectionsCensus — provider refusal: repeated HTTP 429 stops the run", () => {
  const due = (address: string) => ({ address, name: address, census_page: 1, census_cursor: null, census_walk_started_at: null, last_census_at: null })
  // A short page with no cursor ends a walk in one call, so call counts below are one per collection.
  beforeEach(() => { state.dasNoCursor = true })

  it("after two collections in a row answer 429 the rest are NOT asked, and the run says how many", async () => {
    const t = Date.parse("2026-12-04T20:00:00Z")
    state.queue = [...["A", "B", "C", "D", "E"].map(due), { ...due("F"), last_census_at: new Date(t - 3_600_000).toISOString() }]
    for (const a of ["A", "B", "C", "D", "E", "F"]) { state.pages[a] = [full(1, a)]; state.dasThrows.add(`${a}:1`) }
    ;(state as any).dasThrowText = "DAS getAssetsByGroup HTTP 429: max usage reached"
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000, now: () => t })
    expect(r.ok).toBe(false)
    expect(state.dasCalls.length).toBe(2)
    // C, D, E were due and not asked; F is inside the floor — it is counted as fresh, never as "not asked".
    expect(r.not_attempted).toBe(3)
    expect(r.skipped_fresh).toBe(1)
    expect(r.collections.map((c) => c.address)).toEqual(["A", "B"])
    expect(r.error).toMatch(/^DAS answered HTTP 429 for 2 collections in a row; run stopped, 3 due collection\(s\) not asked/)
    // The collections not asked keep their state rows untouched: no walk start, no error stamp.
    expect(state.updates.some((u) => ["C", "D", "E", "F"].includes(u.address))).toBe(false)
  })

  it("a single 429 costs one collection: the next one is still walked and the count starts again", async () => {
    state.queue = ["A", "B", "C", "D"].map(due)
    for (const a of ["A", "B", "C", "D"]) state.pages[a] = [full(1, a)]
    state.dasThrows.add("A:1"); state.dasThrows.add("C:1")
    ;(state as any).dasThrowText = "DAS getAssetsByGroup HTTP 429: max usage reached"
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(state.dasCalls.length).toBe(4)
    expect(r.completed).toBe(2)
    expect(r.not_attempted).toBe(0)
    expect(r.ok).toBe(false)
  })

  it("control: a failure that is NOT a 429 never stops the run (every collection is still asked)", async () => {
    state.queue = ["A", "B", "C", "D"].map(due)
    for (const a of ["A", "B", "C", "D"]) { state.pages[a] = [full(1, a)]; state.dasThrows.add(`${a}:1`) }
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(state.dasCalls.length).toBe(4)
    expect(r.not_attempted).toBe(0)
    expect(r.error).not.toMatch(/run stopped/)
  })
})

describe("runCollectionsCensus", () => {
  it("walks a collection to its short page, insert-only, then resets the cursor and stamps the walk", async () => {
    state.queue = [{ address: "A", name: "2022 Leadoff ICONs", census_page: 1, census_walk_started_at: null }]
    state.pages.A = [full(1000, "p1-"), [...full(3, "p2-"), { id: "pk", owner: "W", ed: "a", kind: "pack" }, { id: "bt", owner: "W", ed: "a", kind: "burnt" }]]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.ok).toBe(true)
    expect(r.cards).toBe(1003)
    expect(r.completed).toBe(1)
    expect(state.wmcUpserts.every((u) => u.opts.ignoreDuplicates === true)).toBe(true)
    expect(state.edUpserts.every((u) => u.opts.ignoreDuplicates === true)).toBe(true)
    const last = state.updates.filter((u) => u.address === "A").at(-1)!.patch
    expect(last).toMatchObject({ census_page: 1, census_cursor: null, census_walk_started_at: null, last_census_items: 1003, last_census_error: null })
    // the second page was asked BY CURSOR, not by page number; DAS handed a cursor on the short page, so it was
    // followed to an empty page before the walk ended (2026-11-13: a short page alone does not end a walk)
    expect(state.dasCalls).toEqual([null, "A#1", "A#2"])
    expect(typeof last.last_census_at).toBe("string")
    // 2026-11-20: a clean walk records when it BEGAN (holder rows are insert-only, so this is the only
    // record of when every card's owner was last confirmed; the owner-moved retirer reads it).
    const began = state.updates.find((u) => u.address === "A" && u.patch.census_walk_started_at)!.patch.census_walk_started_at
    expect(last.last_census_clean_walk_started_at).toBe(began)
    // The ghost purge is SCOPED to the moments this run inserted — never the unscoped
    // whole-collection rank that timed out at 120 s on 1.4M rows.
    const purge = state.rpcs.filter((n) => n !== "candy_note_sealed_packs")
    expect(purge).toEqual(["purge_candy_wmc_ghost_rows_for"])
    expect(new Set(state.rpcArgs[state.rpcs.indexOf(purge[0])].p_moment_ids)).toEqual(new Set([...full(1000, "p1-"), ...full(3, "p2-")].map((x) => x.id)))
    // Holdings are born labelled — never left for a whole-collection denorm.
    expect(state.wmcUpserts[0].rows[0]).toMatchObject({ tier: "COMMON", player_name: "Seth Brown", set_name: "2022 Leadoff ICONs", mint_count: 850, team_name: "Athletics" })
  })

  // #247 (2026-11-13): one card, one key — an alias key is written as its canonical, and a card already on the
  // canonical is not "repointed" back to the alias every walk.
  describe("edition-key aliases", () => {
    const CANON = { external_id: "ed-canon", tier: "COMMON", player_name: null, team_name: null, set_name: "S", circulation_count: 5000, thumbnail_url: "art" }
    it("a card whose computed key is an alias is written on the canonical, with its labels", async () => {
      aliasState.canonOf = new Map([["ed-cut", "ed-canon"]])
      aliasState.labels = new Map([["ed-canon", CANON]])
      state.queue = [{ address: "A", name: "A", edition_prefix: "c:x", census_page: 1, census_walk_started_at: null }]
      state.pages.A = [[{ id: "m1", owner: "W", ed: "cut" }, { id: "m2", owner: "W", ed: "other" }]]
      await runCollectionsCensus(db(), { budgetMs: 60_000 })
      const rows = state.wmcUpserts.flatMap((u) => u.rows)
      expect(rows.find((r: any) => r.moment_id === "m1")).toMatchObject({ edition_key: "ed-canon", mint_count: 5000, set_name: "S" })
      expect(rows.find((r: any) => r.moment_id === "m2")).toMatchObject({ edition_key: "ed-other" })
      expect(state.edUpserts.flatMap((u) => u.rows).map((r: any) => r.external_id).sort()).toEqual(["ed-canon", "ed-other"])
    })
    it("a card already held on the canonical is not repointed back to the alias", async () => {
      aliasState.canonOf = new Map([["ed-cut", "ed-canon"]])
      aliasState.labels = new Map([["ed-canon", CANON]])
      state.queue = [{ address: "A", name: "A", edition_prefix: "c:x", census_page: 1, census_walk_started_at: null }]
      state.pages.A = [[{ id: "m1", owner: "W", ed: "cut" }]]
      state.existingWmc = [{ moment_id: "m1", wallet_address: "W", edition_key: "ed-canon", serial_number: 1 }]
      await runCollectionsCensus(db(), { budgetMs: 60_000 })
      expect(state.rpcs).not.toContain("candy_repoint_listings_to_card_edition")
    })
    it("a failed alias read fails the collection: nothing is walked or written", async () => {
      aliasState.error = "edition key aliases read: timeout"
      state.queue = [{ address: "A", name: "A", edition_prefix: "c:x", census_page: 1, census_walk_started_at: null }]
      state.pages.A = [[{ id: "m1", owner: "W", ed: "cut" }]]
      const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
      expect(r.ok).toBe(false)
      expect(state.dasCalls).toEqual([])
      expect(state.wmcUpserts).toEqual([])
    })
  })

  // 2026-11-13: ending on any short page would stamp a walk complete (and run RETIRE) when DAS returned a short page
  // mid-collection with a cursor to more. The walk ends on an empty page, or a short page with no cursor.
  it("a short page WITH a cursor is followed: the cards after it are walked, not dropped", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_walk_started_at: null }]
    state.pages.A = [full(1000, "p1-"), full(400, "p2-"), full(7, "p3-"), []]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.cards).toBe(1407)
    expect(state.dasCalls).toEqual([null, "A#1", "A#2", "A#3"])
    expect(state.updates.filter((u) => u.address === "A").at(-1)!.patch).toMatchObject({ census_page: 1, census_cursor: null, last_census_items: 1407 })
  })

  it("a short page with NO cursor ends the walk without an extra call", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_walk_started_at: null }]
    state.pages.A = [full(5, "p1-"), full(9, "never-")]
    state.dasNoCursor = true
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.cards).toBe(5)
    expect(state.dasCalls).toEqual([null])
    expect(r.completed).toBe(1)
  })

  it("a failed DAS page does not advance the cursor and fails the run", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 3, census_cursor: "A#2", census_walk_started_at: "2026-11-08T00:00:00Z" }]
    state.dasThrows.add("A:3")
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/page 3: .*502/)
    expect(state.updates.some((u) => u.patch.census_page !== undefined)).toBe(false)
  })

  it("a rejected holdings write does not advance the cursor (the page is re-read next run)", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 2, census_cursor: "A#1", census_walk_started_at: "2026-11-08T00:00:00Z" }]
    state.pages.A = [full(1000, "x"), full(1000, "y")]
    state.wmcError = { message: "deadlock detected" }
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000, lockSleep: async () => {} })
    expect(r.ok).toBe(false)
    expect(state.updates.some((u) => u.patch.census_page !== undefined)).toBe(false)
  })

  it("a resumed walk keeps going from its saved CURSOR and reports its item count as unknown", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 2, census_cursor: "A#1", census_walk_started_at: "2026-11-08T00:00:00Z" }]
    state.pages.A = [full(1000, "x"), full(5, "y")]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.cards).toBe(5)
    expect(state.dasCalls).toEqual(["A#1", "A#2"])
    const last = state.updates.at(-1)!.patch
    expect(last.census_page).toBe(1)
    expect(last.census_cursor).toBeNull()
    expect(last.last_census_items).toBeNull()
    // not tracked from its start: when it began is not known to be clean -> NULL, never a guess
    expect(last.last_census_clean_walk_started_at).toBeNull()
  })

  it("a TRACKED, clean walk resumed across runs records the start saved when it began", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 2, census_cursor: "A#1", census_walk_started_at: "2026-11-08T00:00:00Z", census_walk_tracked: true, census_walk_skipped: 0, census_walk_labelless_seen: [] }]
    state.pages.A = [full(1000, "x"), full(5, "y")]
    await runCollectionsCensus(db(), { budgetMs: 60_000 })
    const last = state.updates.at(-1)!.patch
    expect(last.last_census_items).toBeNull()
    expect(last.last_census_clean_walk_started_at).toBe("2026-11-08T00:00:00Z")
  })

  it("a tracked walk that skipped a card in an EARLIER run records no clean start", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 2, census_cursor: "A#1", census_walk_started_at: "2026-11-08T00:00:00Z", census_walk_tracked: true, census_walk_skipped: 1, census_walk_labelless_seen: [] }]
    state.pages.A = [full(1000, "x"), full(5, "y")]
    await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(state.updates.at(-1)!.patch.last_census_clean_walk_started_at).toBeNull()
  })

  it("a walk the old PAGE-mode code left in flight (page > 1, no cursor) restarts from the top", async () => {
    // 2022 Leadoff ICONs sat at census_page 228 with no cursor on 2026-11-09
    state.queue = [{ address: "A", name: "2022 Leadoff ICONs", census_page: 228, census_cursor: null, census_walk_started_at: "2026-11-08T00:00:00Z" }]
    state.pages.A = [full(1000, "x"), full(2, "y")]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.ok).toBe(true)
    expect(state.dasCalls).toEqual([null, "A#1", "A#2"])
    expect(state.updates[0].patch).toMatchObject({ census_page: 1, census_cursor: null })
    // read whole in this run, so its count is known
    expect(state.updates.at(-1)!.patch).toMatchObject({ last_census_items: 1002, census_cursor: null })
  })

  it("a FULL page without a cursor is an error, never the end of the walk", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
    state.pages.A = [full(1000, "x"), full(2, "y")]
    state.dasNoCursor = true
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.ok).toBe(false)
    expect(r.completed).toBe(0)
    expect(r.error).toMatch(/full page without a cursor/)
    // no completion stamp, no advanced position
    expect(state.updates.some((u) => u.patch.last_census_at !== undefined)).toBe(false)
    expect(state.updates.some((u) => typeof u.patch.census_cursor === "string")).toBe(false)
  })

  // ── unhydrated assets (2026-11-09: 4,844 fabricated editions, 328,317 cards) ──

  it("REUSE: an unhydrated card whose existing row names a COMPLETE edition takes it, with no fetch", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
    state.pages.A = [[{ id: "m1", owner: "W2", ownership: { owner: "W2" }, ed: "ignored", bare: true }]]
    state.existingWmc = [{ moment_id: "m1", wallet_address: "W1", edition_key: "ed-good", serial_number: 7 }]
    state.existingEds = [{ external_id: "ed-good", tier: "RARE", player_name: "Josh VanMeter", team_name: "Pirates", set_name: "S", circulation_count: 50, thumbnail_url: "https://img" }]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.ok).toBe(true)
    expect(state.hydrateCalls).toEqual([])
    expect(r.hydrated_reused).toBe(1)
    const row = state.wmcUpserts.flatMap((u) => u.rows).find((x) => x.moment_id === "m1")
    // new owner, the card's real edition and labels
    expect(row).toMatchObject({ wallet_address: "W2", edition_key: "ed-good", serial_number: 7, tier: "RARE", player_name: "Josh VanMeter", image_url: "https://img" })
    expect(r.cards).toBe(1)
  })

  // 2026-11-09: a name-keyed 1/1 edition merged different cards (Tricons; Bat Cowl 4,404).
  it("⚠ NO REUSE of a 1-of-1 edition that is not this card's own key — the card is fetched and re-keyed", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
    state.pages.A = [[{ id: "m1", owner: "W", ed: "merged", realEd: "own", bare: true }]]
    state.existingWmc = [{ moment_id: "m1", wallet_address: "W", edition_key: "ed-merged", serial_number: 1 }]
    state.existingEds = [{ external_id: "ed-merged", tier: null, player_name: null, team_name: null, set_name: "Tricons", circulation_count: 1, thumbnail_url: "https://img" }]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.ok).toBe(true)
    expect(r.hydrated_reused).toBe(0)
    expect(state.hydrateCalls.flat().map((a) => a.id)).toEqual(["m1"])
    const overwrite = state.wmcUpserts.find((u) => u.opts.ignoreDuplicates === false)!
    expect(overwrite.rows[0]).toMatchObject({ moment_id: "m1", edition_key: "ed-own" })
  })

  // 2026-11-15: 9,238 holdings in NUMBERED editions stored serial NULL — the reuse path carried the NULL forward
  // and the insert-only write discarded any serial a later walk read. The name carries it: "… (11/46)".
  it("SERIAL FILL (reuse): a stored NULL serial is filled from the card's name and the row OVERWRITTEN, with no fetch", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
    state.pages.A = [[{ id: "m1", owner: "W", ownership: { owner: "W" }, ed: "x", bare: true, content: { metadata: { name: "Paul Skenes - Debut (11/46)" } } }]]
    state.existingWmc = [{ moment_id: "m1", wallet_address: "W", edition_key: "ed-debut", serial_number: null }]
    state.existingEds = [{ external_id: "ed-debut", tier: null, player_name: null, team_name: null, set_name: "S", circulation_count: 46, thumbnail_url: "https://img" }]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.ok).toBe(true)
    expect(state.hydrateCalls).toEqual([])
    const overwrite = state.wmcUpserts.find((u) => u.opts.ignoreDuplicates === false)!
    expect(overwrite.rows).toHaveLength(1)
    expect(overwrite.rows[0]).toMatchObject({ moment_id: "m1", wallet_address: "W", edition_key: "ed-debut", serial_number: 11 })
    expect(r.wmc_serial_filled).toBe(1)
    expect(r.wmc_repointed).toBe(0)
  })

  it("SERIAL FILL (hydrated): a fresh serial for a row stored NULL on the SAME edition overwrites it", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
    state.pages.A = [[{ id: "m1", owner: "W", ed: "a" }]]
    state.existingWmc = [{ moment_id: "m1", wallet_address: "W", edition_key: "ed-a", serial_number: null }]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    const overwrite = state.wmcUpserts.find((u) => u.opts.ignoreDuplicates === false)!
    expect(overwrite.rows[0]).toMatchObject({ moment_id: "m1", edition_key: "ed-a", serial_number: 1 })
    expect(r.wmc_serial_filled).toBe(1)
  })

  it("no SERIAL FILL when the name has no number ('(TBD/171)') or the stored serial is already set", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
    state.pages.A = [[
      { id: "m1", owner: "W", ownership: { owner: "W" }, ed: "x", bare: true, content: { metadata: { name: "Team Ball (TBD/171)" } } },
      { id: "m2", owner: "W", ownership: { owner: "W" }, ed: "x", bare: true, content: { metadata: { name: "Paul Skenes - Debut (12/46)" } } },
    ]]
    state.existingWmc = [
      { moment_id: "m1", wallet_address: "W", edition_key: "ed-ball", serial_number: null },
      { moment_id: "m2", wallet_address: "W", edition_key: "ed-debut", serial_number: 5 },
    ]
    state.existingEds = [
      { external_id: "ed-ball", tier: null, player_name: null, team_name: null, set_name: "S", circulation_count: null, thumbnail_url: "https://img" },
      { external_id: "ed-debut", tier: null, player_name: null, team_name: null, set_name: "S", circulation_count: 46, thumbnail_url: "https://img" },
    ]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.wmc_serial_filled).toBe(0)
    expect(state.wmcUpserts.some((u) => u.opts.ignoreDuplicates === false)).toBe(false)
    const rows = state.wmcUpserts.flatMap((u) => u.rows)
    expect(rows.find((x) => x.moment_id === "m2")).toMatchObject({ serial_number: 5 })
  })

  // #259 (2026-11-15): 90 editions merged different cards; REUSE kept a card on the wrong one forever.
  const MERGED = "c:batman-1940-2011-1:batman-1940-2011-uncommon"
  const mergedEd = { external_id: MERGED, tier: "UNCOMMON", player_name: null, team_name: null, set_name: "Batman", circulation_count: 1500, thumbnail_url: "https://img" }
  it("SPLIT: a card stored on a MERGED edition is re-read ALONE (not reused), repointed, its sales follow, and it is recorded", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
    state.pages.A = [[{ id: "m1", owner: "W", ownership: { owner: "W" }, ed: "x", realEd: "core", bare: true }]]
    state.existingWmc = [{ moment_id: "m1", wallet_address: "W", edition_key: MERGED, serial_number: 1996 }]
    state.existingEds = [mergedEd]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.ok).toBe(true)
    expect(r.hydrated_reused).toBe(0)
    expect(state.hydrateCalls.flat().map((a) => a.id)).toEqual(["m1"])
    expect([...((state as any).hydrateOpts[0]?.soloIds ?? [])]).toEqual(["m1"])
    const overwrite = state.wmcUpserts.find((u) => u.opts.ignoreDuplicates === false)!
    expect(overwrite.rows[0]).toMatchObject({ moment_id: "m1", edition_key: "ed-core" })
    const si = state.rpcs.indexOf("candy_repoint_sales_to_card_edition")
    expect(si).toBeGreaterThanOrEqual(0)
    expect(state.rpcArgs[si]).toEqual({ p_mints: ["m1"] })
    expect(r.sales_repointed).toBe(4) // the rpc mock answers 4
    expect((state as any).splitUpserts.flatMap((u: any) => u.rows)).toEqual([{ moment_id: "m1", result_key: "ed-core" }])
    expect(r.split_rechecked).toBe(1)
  })

  it("SPLIT: a merged-edition card already RECORDED is reused like any other (never fetched twice)", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
    state.pages.A = [[{ id: "m1", owner: "W", ownership: { owner: "W" }, ed: "x", bare: true }]]
    state.existingWmc = [{ moment_id: "m1", wallet_address: "W", edition_key: MERGED, serial_number: 7 }]
    state.existingEds = [mergedEd]
    ;(state as any).splitChecked = ["m1"]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(state.hydrateCalls).toEqual([])
    expect(r.hydrated_reused).toBe(1)
    expect(r.split_rechecked).toBe(0)
  })

  it("SPLIT: a failed re-read is NOT recorded (the next walk tries again)", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
    state.pages.A = [[{ id: "m1", owner: "W", ownership: { owner: "W" }, ed: "x", bare: true }]]
    state.existingWmc = [{ moment_id: "m1", wallet_address: "W", edition_key: MERGED, serial_number: 7 }]
    state.existingEds = [mergedEd]
    state.hydrate = { hydrated: [], failed: [{ id: "m1", reason: "HTTP 502" }] }
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect((state as any).splitUpserts).toEqual([])
    expect(r.split_rechecked).toBe(0)
  })

  it("a 1-of-1 edition that IS this card's own key is still reused, with no fetch", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
    state.pages.A = [[{ id: "m1234567890123", owner: "W", ed: "x", bare: true }]]
    state.existingWmc = [{ moment_id: "m1234567890123", wallet_address: "W", edition_key: "ed-tricon-m12345678901", serial_number: 1 }]
    state.existingEds = [{ external_id: "ed-tricon-m12345678901", tier: null, player_name: null, team_name: null, set_name: "Tricons", circulation_count: 1, thumbnail_url: "https://img" }]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.hydrated_reused).toBe(1)
    expect(state.hydrateCalls).toEqual([])
  })

  it("FETCH + REPOINT: an unhydrated card on a FABRICATED edition is fetched and its row overwritten", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
    state.pages.A = [[{ id: "m1", owner: "W", ed: "name-only", realEd: "real", bare: true }]]
    // existing row points at the fabricated edition (no thumbnail -> not complete -> no reuse)
    state.existingWmc = [{ moment_id: "m1", wallet_address: "W", edition_key: "ed-name-only", serial_number: null }]
    state.existingEds = [{ external_id: "ed-name-only", tier: null, player_name: null, team_name: null, set_name: null, circulation_count: null, thumbnail_url: null }]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.ok).toBe(true)
    expect(state.hydrateCalls.flat().map((a) => a.id)).toEqual(["m1"])
    expect(r.hydrated_fetched).toBe(1)
    const overwrite = state.wmcUpserts.find((u) => u.opts.ignoreDuplicates === false)!
    expect(overwrite.rows).toHaveLength(1)
    expect(overwrite.rows[0]).toMatchObject({ moment_id: "m1", wallet_address: "W", edition_key: "ed-real" })
    expect(r.wmc_repointed).toBe(1)
    // its listings follow it: one set-based call with the repointed mints
    const lr = state.rpcs.indexOf("candy_repoint_listings_to_card_edition")
    expect(lr).toBeGreaterThanOrEqual(0)
    expect(state.rpcArgs[lr]).toEqual({ p_mints: ["m1"] })
    expect(r.listings_repointed).toBe(4) // the rpc mock answers 4
    // the repointed row is NOT also offered insert-only
    expect(state.wmcUpserts.filter((u) => u.opts.ignoreDuplicates === true).flatMap((u) => u.rows).some((x) => x.moment_id === "m1")).toBe(false)
  })

  it("SKIP: a card whose metadata fetch fails is never written, is counted, and makes the walk count unknown", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
    state.pages.A = [[{ id: "m1", owner: "W", ed: "name-only", bare: true }, { id: "m2", owner: "W", ed: "a" }]]
    state.hydrate = { hydrated: [], failed: [{ id: "m1", reason: "HTTP 404" }] }
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.unhydrated_skipped).toBe(1)
    const written = state.wmcUpserts.flatMap((u) => u.rows).map((x) => x.moment_id)
    expect(written).toEqual(["m2"])
    // no edition was written under the name-only key
    expect(state.edUpserts.flatMap((u) => u.rows).map((e) => e.external_id)).not.toContain("ed-name-only")
    expect(state.updates.at(-1)!.patch).toMatchObject({ last_census_items: null, last_census_clean_walk_started_at: null })
    // WHY is reported, and 1 failed of 1 attempted (> 10 %) FAILS the run
    expect(r.hydrate_fail_reasons).toEqual({ "HTTP 404": 1 })
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/metadata fetch failed for 1 of 1 unhydrated cards \(HTTP 404 1\)/)
  })

  it("BREAKER: once >= 200 fetches ran and > 80 % failed, the rest of the run fetches nothing and keeps walking", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
    const bare = (p: string) => Array.from({ length: 1000 }, (_, i) => ({ id: `${p}${i}`, owner: "W", ed: "n", bare: true }))
    state.pages.A = [bare("a"), bare("b"), full(3, "c")]
    // every fetch fails
    state.hydrate = (assets) => ({ hydrated: [], failed: assets.map((a) => ({ id: a.id, reason: "HTTP 403" })) })
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(state.hydrateCalls).toHaveLength(1) // page 2 was not fetched: breaker open
    expect(r.hydrate_fail_reasons).toEqual({ "HTTP 403": 1000, "breaker open": 1000 })
    expect(r.completed).toBe(1) // the walk still reached its end
    expect(r.ok).toBe(false)
  })

  it("a failed LISTINGS repoint fails the page and does not advance the cursor", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 2, census_cursor: "A#1", census_walk_started_at: "2026-11-08T00:00:00Z" }]
    state.pages.A = [full(1000, "x"), [{ id: "m1", owner: "W", ed: "name-only", realEd: "real", bare: true }]]
    state.existingWmc = [{ moment_id: "m1", wallet_address: "W", edition_key: "ed-name-only", serial_number: null }]
    ;(state as any).listingsError = { message: "statement timeout" }
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/listings repoint: statement timeout/)
    expect(state.updates.some((u) => u.patch.census_page !== undefined)).toBe(false)
  })

  it("a hydrated card already on the RIGHT edition is not rewritten", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
    state.pages.A = [[{ id: "m1", owner: "W", ed: "a" }]]
    state.existingWmc = [{ moment_id: "m1", wallet_address: "W", edition_key: "ed-a", serial_number: 1 }]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.wmc_repointed).toBe(0)
    expect(state.wmcUpserts.every((u) => u.opts.ignoreDuplicates === true)).toBe(true)
  })

  // 2026-11-29: the insert-only write never advanced last_seen_at, so prune_stale_wmc deleted held cards
  // 14 days after they were first cached and the census re-inserted them with no FMV (1.28M rows pruned).
  describe("TOUCH — rows this walk SEES are marked seen once > 3 days stale", () => {
    const old = new Date(Date.now() - 10 * 86_400_000).toISOString()
    const fresh = new Date(Date.now() - 3_600_000).toISOString()
    const touchCalls = () => state.rpcArgs.filter((_, i) => state.rpcs[i] === "candy_touch_wmc_seen")

    it("a held card whose row is stale is touched (wallet + moment), and counted", async () => {
      state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
      state.pages.A = [[{ id: "m1", owner: "W", ed: "a" }]]
      state.existingWmc = [{ moment_id: "m1", wallet_address: "W", edition_key: "ed-a", serial_number: 1, last_seen_at: old }]
      const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
      expect(touchCalls()).toEqual([{ p_wallets: ["W"], p_moments: ["m1"] }])
      expect(r.wmc_touched).toBe(1)
      expect(r.wmc_touch_errors).toBe(0)
    })

    it("a row seen recently is NOT re-written (each row at most every ~3 days, not every lap)", async () => {
      state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
      state.pages.A = [[{ id: "m1", owner: "W", ed: "a" }]]
      state.existingWmc = [{ moment_id: "m1", wallet_address: "W", edition_key: "ed-a", serial_number: 1, last_seen_at: fresh }]
      const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
      expect(touchCalls()).toEqual([])
      expect(r.wmc_touched).toBe(0)
    })

    it("a SOLD card's old-owner row is NOT touched — the walk sees the new owner, so prune can still retire it", async () => {
      state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
      state.pages.A = [[{ id: "m1", owner: "W", ed: "a" }]]
      state.existingWmc = [{ moment_id: "m1", wallet_address: "OLD", edition_key: "ed-a", serial_number: 1, last_seen_at: old }]
      await runCollectionsCensus(db(), { budgetMs: 60_000 })
      // No touch at all: the walk's wallet (W) has no row for m1 yet, and OLD's row was not seen.
      // (The SQL also matches on wallet, but the code must not even ask — mutation-checked 11-29.)
      expect(touchCalls()).toEqual([])
    })

    it("a FAILED touch is counted and does NOT fail the page (the next lap retries inside the 14-day window)", async () => {
      ;(state as any).touchError = { message: "lock timeout" }
      state.queue = [{ address: "A", name: "A", census_page: 1, census_cursor: null, census_walk_started_at: null }]
      state.pages.A = [[{ id: "m1", owner: "W", ed: "a" }]]
      state.existingWmc = [{ moment_id: "m1", wallet_address: "W", edition_key: "ed-a", serial_number: 1, last_seen_at: old }]
      const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
      ;(state as any).touchError = null
      expect(r.wmc_touch_errors).toBe(1)
      expect(r.wmc_touched).toBe(0)
      expect(r.ok).toBe(true)
    })
  })

  it("a failed existing-row read fails the page and does not advance the cursor", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 2, census_cursor: "A#1", census_walk_started_at: "2026-11-08T00:00:00Z" }]
    state.pages.A = [full(1000, "x"), full(5, "y")]
    state.readError = { message: "statement timeout" }
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/wmc read: statement timeout/)
    expect(state.updates.some((u) => u.patch.census_page !== undefined)).toBe(false)
    expect(state.wmcUpserts).toEqual([])
  })

  it("a spent budget walks nothing and claims nothing", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_walk_started_at: null }]
    state.pages.A = [full(5, "x")]
    let t = 0
    const r = await runCollectionsCensus(db(), { budgetMs: 10, now: () => (t += 100) })
    expect(r.cards).toBe(0)
    expect(r.completed).toBe(0)
  })

  // 2026-11-12 (#246 residual): 690 editions written label-less from unhydrated cards before
  // the 11-09 fix kept 51,318 correctly-keyed cards on a thumbnail-less row, because the
  // insert-only edition upsert discarded the labels every later hydrated card computed.
  it("FILLS a label-less edition the page's hydrated cards key to — NULL labels only, guarded on thumbnail IS NULL", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_walk_started_at: null }]
    state.pages.A = [[{ id: "m1", owner: "W", ed: "a" }, { id: "m2", owner: "W", ed: "a" }]]
    state.existingWmc = [{ moment_id: "m1", wallet_address: "W", edition_key: "ed-a", serial_number: 1 }, { moment_id: "m2", wallet_address: "W", edition_key: "ed-a", serial_number: 2 }]
    state.existingEds = [{ external_id: "ed-a", tier: null, player_name: "Kept Name", team_name: null, set_name: null, circulation_count: null, thumbnail_url: null, video_url: null }]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.ok).toBe(true)
    expect(r.editions_filled).toBe(1)
    expect(r.wmc_repointed).toBe(0)
    const ups = (state as any).edUpdates
    expect(ups).toHaveLength(1)
    // a present label is NEVER overwritten — only NULLs are filled
    expect(ups[0].patch).toEqual({ thumbnail_url: "https://arweave.net/x", circulation_count: 850, tier: "COMMON", team_name: "Athletics" })
    expect(ups[0].patch).not.toHaveProperty("player_name")
    expect(ups[0].filters).toContainEqual(["is", "thumbnail_url", null])
    expect(state.existingEds[0]).toMatchObject({ thumbnail_url: "https://arweave.net/x", player_name: "Kept Name", circulation_count: 850 })
  })

  it("does NOT fill from a computed edition that itself has no thumbnail, and never touches a complete edition", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_walk_started_at: null }]
    state.pages.A = [[{ id: "m1", owner: "W", ed: "a", noThumb: true }, { id: "m2", owner: "W", ed: "b" }]]
    state.existingWmc = [{ moment_id: "m1", wallet_address: "W", edition_key: "ed-a", serial_number: 1 }, { moment_id: "m2", wallet_address: "W", edition_key: "ed-b", serial_number: 1 }]
    state.existingEds = [
      { external_id: "ed-a", tier: null, player_name: null, team_name: null, set_name: null, circulation_count: null, thumbnail_url: null, video_url: null },
      { external_id: "ed-b", tier: null, player_name: null, team_name: null, set_name: null, circulation_count: 10, thumbnail_url: "https://arweave.net/old", video_url: null },
    ]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.ok).toBe(true)
    expect(r.editions_filled).toBe(0)
    expect((state as any).edUpdates).toHaveLength(0)
    expect(state.existingEds[1].thumbnail_url).toBe("https://arweave.net/old")
  })

  // 2026-11-12 (#246 residual): Aquaman (2025-) #3 held 360 rows against a 350-card walk — the 10 extra were
  // exactly the fabricated label-less edition's, cards DAS no longer returns. The add-only census never retired them.
  describe("RETIRE — rows on a label-less edition no card of a clean walk resolved to", () => {
    const setup = () => {
      state.queue = [{ address: "A", name: "Aquaman", edition_prefix: "c:aq", census_page: 1, census_walk_started_at: null }]
      state.pages.A = [[{ id: "m1", owner: "W", ed: "c:aq:real" }, { id: "m2", owner: "W", ed: "c:aq:real" }, { id: "m3", owner: "W", ed: "c:aq:real" }, { id: "m4", owner: "W", ed: "c:aq:real" }]]
      state.existingWmc = [
        { moment_id: "m1", wallet_address: "W", edition_key: "ed-c:aq:real", serial_number: 1 },
        { moment_id: "gone1", wallet_address: "X", edition_key: "c:aq:fabricated", serial_number: null },
        { moment_id: "gone2", wallet_address: "Y", edition_key: "c:aq:fabricated", serial_number: null },
      ]
      state.existingEds = [
        { external_id: "ed-c:aq:real", thumbnail_url: "https://arweave.net/r", circulation_count: 100, tier: "RARE" },
        { external_id: "c:aq:fabricated", thumbnail_url: null, circulation_count: null, tier: null },
      ]
    }
    it("deletes them after a clean complete walk started in this run, and counts them", async () => {
      setup()
      const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
      expect(r.ok).toBe(true)
      expect(r.wmc_retired).toBe(2)
      expect((state as any).deleted.map((x: any) => x.moment_id).sort()).toEqual(["gone1", "gone2"])
      // the walked card's row is untouched
      expect(state.existingWmc.map((x) => x.moment_id)).toContain("m1")
    })
    it("fails OPEN on a walk resumed from an earlier run (it did not see the whole collection)", async () => {
      setup()
      state.queue[0] = { ...state.queue[0], census_page: 2, census_cursor: "A#0", census_walk_started_at: "2026-11-12T00:00:00Z" }
      const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
      expect(r.wmc_retired).toBe(0)
      expect((state as any).deleted).toHaveLength(0)
    })
    it("never retires a label-less edition a card of this walk RESOLVED to (it was seen, just not filled)", async () => {
      setup()
      ;(state as any).thumb = null // computed editions carry no thumbnail → no FILL
      state.pages.A = [[...state.pages.A[0], { id: "seen1", owner: "X", ed: "c:aq:fabricated-x" }]]
      state.existingEds.push({ external_id: "ed-c:aq:fabricated-x", thumbnail_url: null, circulation_count: null, tier: null })
      state.existingWmc.push({ moment_id: "seen1", wallet_address: "X", edition_key: "ed-c:aq:fabricated-x", serial_number: null })
      state.queue[0].edition_prefix = "ed-c:aq"
      // control: an UNSEEN label-less edition under the same prefix IS retired in the same walk
      state.existingEds.push({ external_id: "ed-c:aq:unseen", thumbnail_url: null, circulation_count: null, tier: null })
      state.existingWmc.push({ moment_id: "u1", wallet_address: "Q", edition_key: "ed-c:aq:unseen", serial_number: null })
      const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
      expect(r.ok).toBe(true)
      expect((state as any).deleted.map((x: any) => x.edition_key)).toEqual(["ed-c:aq:unseen"])
      expect(state.existingWmc.find((x) => x.moment_id === "seen1")?.edition_key).toBe("ed-c:aq:fabricated-x")
    })
    it("REFUSES (and fails the run) when the unseen rows exceed the cap against the walk", async () => {
      setup()
      for (let i = 0; i < 40; i++) state.existingWmc.push({ moment_id: `g${i}`, wallet_address: "Z", edition_key: "c:aq:fabricated", serial_number: null })
      const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
      expect(r.ok).toBe(false)
      expect(r.wmc_retired).toBe(0)
      expect((state as any).deleted).toHaveLength(0)
      expect(r.error).toMatch(/retire: refused/)
    })
  })

  // 2026-11-12: the 3:57 PM PT run failed on a wmc "lock timeout" (2022 Play of the Day, page 25).
  it("a holdings write that hits a lock timeout once is RETRIED and the run stays ok", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_walk_started_at: null }]
    state.pages.A = [full(3, "z")]
    ;(state as any).wmcErrOnce = [{ message: "canceling statement due to lock timeout", code: "55P03" }]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000, lockSleep: async () => {} })
    expect(r.ok).toBe(true)
    expect(r.wmc_inserted).toBe(3)
  })

  // 2026-11-12: a walk spanning runs keeps its label-less seen keys + skip count on candy_collections.
  describe("CROSS-RUN record — RETIRE at the end of a walk that spanned runs", () => {
    const base = () => {
      state.pages.A = [[], [{ id: "m1", owner: "W", ed: "c:aq:real" }]]
      state.existingWmc = [
        { moment_id: "m1", wallet_address: "W", edition_key: "ed-c:aq:real", serial_number: 1 },
        { moment_id: "seenEarlier", wallet_address: "X", edition_key: "c:aq:seen-earlier", serial_number: null },
        { moment_id: "gone", wallet_address: "Y", edition_key: "c:aq:fabricated", serial_number: null },
      ]
      state.existingEds = [
        { external_id: "ed-c:aq:real", thumbnail_url: "https://arweave.net/r", circulation_count: 100, tier: "RARE" },
        { external_id: "c:aq:seen-earlier", thumbnail_url: null, circulation_count: null, tier: null },
        { external_id: "c:aq:fabricated", thumbnail_url: null, circulation_count: null, tier: null },
      ]
    }
    it("a TRACKED resumed walk retires the unseen key and keeps the key an earlier run saw", async () => {
      base()
      state.queue = [{ address: "A", name: "A", edition_prefix: "c:aq", census_page: 2, census_cursor: "A#1", census_walk_started_at: "2026-11-12T20:00:00Z",
        census_walk_tracked: true, census_walk_labelless_seen: ["c:aq:seen-earlier"], census_walk_skipped: 0, census_walk_cards: 40 }]
      const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
      expect(r.ok).toBe(true)
      expect((state as any).deleted.map((x: any) => x.edition_key)).toEqual(["c:aq:fabricated"])
      expect(state.existingWmc.some((x) => x.moment_id === "seenEarlier")).toBe(true)
      // the finished walk resets its record
      expect(state.updates.filter((u) => u.address === "A").at(-1)!.patch).toMatchObject({ census_walk_tracked: false, census_walk_labelless_seen: [], census_walk_skipped: 0 })
    })
    it("an UNTRACKED resumed walk (begun before this code) retires nothing", async () => {
      base()
      state.queue = [{ address: "A", name: "A", edition_prefix: "c:aq", census_page: 2, census_cursor: "A#1", census_walk_started_at: "2026-11-12T20:00:00Z" }]
      const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
      expect(r.wmc_retired).toBe(0)
      expect((state as any).deleted).toHaveLength(0)
    })
    it("a tracked walk that SKIPPED a card in an earlier run retires nothing", async () => {
      base()
      state.queue = [{ address: "A", name: "A", edition_prefix: "c:aq", census_page: 2, census_cursor: "A#1", census_walk_started_at: "2026-11-12T20:00:00Z",
        census_walk_tracked: true, census_walk_labelless_seen: [], census_walk_skipped: 2, census_walk_cards: 40 }]
      const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
      expect(r.wmc_retired).toBe(0)
      expect((state as any).deleted).toHaveLength(0)
    })
    it("each unfinished page persists the label-less keys it resolved and the cumulative counts", async () => {
      state.queue = [{ address: "A", name: "A", edition_prefix: "ed-c:aq", census_page: 1, census_walk_started_at: null }]
      ;(state as any).thumb = null
      state.pages.A = [full(1000, "p").map((a: any) => ({ ...a, ed: "c:aq:lab" })), []]
      state.existingEds = [{ external_id: "ed-c:aq:lab", thumbnail_url: null, circulation_count: null, tier: null }]
      await runCollectionsCensus(db(), { budgetMs: 60_000 })
      const mid = state.updates.find((u) => u.address === "A" && u.patch.census_page === 2)!.patch
      expect(mid.census_walk_labelless_seen).toEqual(["ed-c:aq:lab"])
      expect(mid.census_walk_cards).toBe(1000)
      expect(mid.census_walk_skipped).toBe(0)
    })
  })

  // 2026-11-13 (independent review): a multi-run walk must not retire the holdings it wrote itself.
  describe("the cross-run record covers editions created mid-walk, and a capped read retires nothing", () => {
    it("a thumbnail-less edition this run CREATES is recorded for the walk's later runs", async () => {
      state.queue = [{ address: "A", name: "A", edition_prefix: "ed-c:aq", census_page: 1, census_walk_started_at: null }]
      // page 1 is full (the walk continues next run); its cards resolve to a NEW edition with no image
      state.pages.A = [full(1000, "p").map((a: any) => ({ ...a, ed: "c:aq:new", noThumb: true })), []]
      state.existingEds = []
      await runCollectionsCensus(db(), { budgetMs: 60_000 })
      const mid = state.updates.find((u) => u.address === "A" && u.patch.census_page === 2)!.patch
      expect(mid.census_walk_labelless_seen).toContain("ed-c:aq:new")
    })

    it("a new edition WITH a thumbnail is not recorded (control: the record stays label-less only)", async () => {
      state.queue = [{ address: "A", name: "A", edition_prefix: "ed-c:aq", census_page: 1, census_walk_started_at: null }]
      state.pages.A = [full(1000, "p").map((a: any) => ({ ...a, ed: "c:aq:new" })), []]
      state.existingEds = []
      await runCollectionsCensus(db(), { budgetMs: 60_000 })
      const mid = state.updates.find((u) => u.address === "A" && u.patch.census_page === 2)!.patch
      expect(mid.census_walk_labelless_seen).toEqual([])
    })

    it("a label-less read that hits the 1,000-row cap is an unknown record: the walk retires nothing", async () => {
      state.queue = [{ address: "A", name: "A", edition_prefix: "c:cap", census_page: 1, census_walk_started_at: null }]
      state.pages.A = [Array.from({ length: 5 }, (_, i) => ({ id: `w${i}`, owner: "W", ed: "c:cap:real" }))]
      state.existingEds = Array.from({ length: 1000 }, (_, i) => ({ external_id: `c:cap:ghost-${i}`, thumbnail_url: null, circulation_count: null, tier: null }))
      state.existingWmc = [{ moment_id: "g0", wallet_address: "X", edition_key: "c:cap:ghost-0", serial_number: null }]
      await runCollectionsCensus(db(), { budgetMs: 60_000 })
      expect(state.rpcs).not.toContain("candy_retire_unseen_labelless_wmc")
      expect((state as any).deleted).toHaveLength(0)
    })
  })

  // 2026-11-12, Absolute Batman (2024-) #2: 267 burnt cards on the fabricated key vs a 718-card walk that
  // matched the 718 rows on every other edition. The 25 % cap refused a correct retire.
  describe("RETIRE over the share cap — allowed only when the walk saw everything else we hold", () => {
    const setup = (walked: number, otherHeld: number, unseen: number) => {
      state.queue = [{ address: "A", name: "AB2", edition_prefix: "c:ab", census_page: 1, census_walk_started_at: null }]
      state.pages.A = [Array.from({ length: walked }, (_, i) => ({ id: `w${i}`, owner: "W", ed: "c:ab:real" }))]
      state.existingEds = [
        { external_id: "ed-c:ab:real", thumbnail_url: "https://arweave.net/r", circulation_count: 100, tier: "RARE" },
        { external_id: "c:ab:fabricated", thumbnail_url: null, circulation_count: null, tier: null },
      ]
      state.existingWmc = [
        ...Array.from({ length: otherHeld }, (_, i) => ({ moment_id: `w${i}`, wallet_address: "W", edition_key: "c:ab:real-held", serial_number: 1 })),
        ...Array.from({ length: unseen }, (_, i) => ({ moment_id: `g${i}`, wallet_address: `X${i}`, edition_key: "c:ab:fabricated", serial_number: null })),
      ]
    }
    it("a walk that accounts for every other row it holds retires the unseen rows even above 25 %", async () => {
      setup(40, 40, 15)
      const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
      expect(r.ok).toBe(true)
      expect(r.wmc_retired).toBe(15)
    })
    // 2026-11-13 (review): a failed escrow-seller lookup leaves listed cards on the escrow address — the walk can
    // no longer vouch for who holds them, so it must not retire (control: the case above retires 15).
    it("a walk whose escrow-seller lookup FAILED retires nothing", async () => {
      setup(40, 40, 15)
      ;(state as any).escrowError = "candy_listings: statement timeout"
      const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
      expect(r.wmc_retired).toBe(0)
      expect((state as any).deleted).toHaveLength(0)
      expect(state.rpcs).not.toContain("candy_retire_unseen_labelless_wmc")
    })
    it("a SHORT walk (saw 20 of 40 rows held elsewhere) still refuses — nothing deleted, run fails", async () => {
      setup(20, 40, 15)
      const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
      expect(r.ok).toBe(false)
      expect(r.wmc_retired).toBe(0)
      expect((state as any).deleted).toHaveLength(0)
      expect(r.error).toMatch(/walk saw 20 of 40 rows held outside them/)
    })
  })

  it("a walk that returned NO cards retires nothing and does not fail the run (it confirms nothing)", async () => {
    state.queue = [{ address: "A", name: "Overdrive", edition_prefix: "c:od", census_page: 1, census_walk_started_at: null }]
    state.pages.A = [[]]
    state.existingEds = [{ external_id: "c:od:reward-pack", thumbnail_url: null, circulation_count: null, tier: null }]
    state.existingWmc = Array.from({ length: 24 }, (_, i) => ({ moment_id: `o${i}`, wallet_address: `W${i}`, edition_key: "c:od:reward-pack", serial_number: null }))
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.ok).toBe(true)
    expect(r.wmc_retired).toBe(0)
    expect((state as any).deleted).toHaveLength(0)
    expect(r.collections[0].retire_note).toMatch(/no cards/)
  })

  // 2026-11-12, Overdrive Rewards: 24 reward PACKS stored as cards on 11-08; every walk hydrated them and wrote 0 cards.
  it("retires the holdings rows of assets the walk SAW as packs or burnt — and only those", async () => {
    state.queue = [{ address: "A", name: "Overdrive", edition_prefix: "c:od", census_page: 1, census_walk_started_at: null }]
    state.pages.A = [[
      { id: "pk1", owner: "W1", ed: "a", kind: "pack", grouping: [{ group_key: "collection", group_value: "A" }] },
      { id: "bt1", owner: "W2", ed: "a", kind: "burnt" },
      { id: "pk2", owner: "W3", ed: "a", kind: "pack" }, // no row held → nothing to retire
      { id: "c1", owner: "W4", ed: "a" },
      { id: "u1", owner: "W5", ed: "a", kind: "pack", bare: true }, // hydration FAILS → never classified
    ]]
    state.hydrate = { hydrated: [], failed: [{ id: "u1", reason: "404" }] }
    state.existingWmc = [
      { moment_id: "pk1", wallet_address: "W1", edition_key: "c:od:reward-pack", serial_number: null },
      { moment_id: "bt1", wallet_address: "W2", edition_key: "ed-a", serial_number: 1 },
      { moment_id: "c1", wallet_address: "W4", edition_key: "ed-a", serial_number: 2 },
      { moment_id: "u1", wallet_address: "W5", edition_key: "c:od:reward-pack", serial_number: null },
    ]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.wmc_noncard_retired).toBe(2)
    expect((state as any).deleted.map((x: any) => x.moment_id).sort()).toEqual(["bt1", "pk1"])
    expect(state.existingWmc.map((x) => x.moment_id)).toEqual(expect.arrayContaining(["c1", "u1"]))
    // 2026-12-24: the pack is filed under its holder, the burnt one named as gone, the unread one neither.
    const i = state.rpcs.indexOf("candy_note_sealed_packs")
    expect(state.rpcArgs[i].p_rows.map((x: any) => [x.token_mint, x.pack_collection, x.owner])).toEqual([["pk1", "A", "W1"]])
    expect(state.rpcArgs[i].p_gone).toEqual(["bt1"])
    expect(state.rpcArgs[i].p_wallet).toBeNull()
    expect(r.sealed_packs_seen).toBe(1)
    expect(r.sealed_packs_error).toBeNull()
  })
  it("a failed sealed-pack write is recorded on the run and does not stop the card walk", async () => {
    state.queue = [{ address: "A", name: "A", edition_prefix: "c:a", census_page: 1, census_walk_started_at: null }]
    state.pages.A = [[{ id: "pk1", owner: "W1", ed: "a", kind: "pack", grouping: [{ group_key: "collection", group_value: "A" }] }, { id: "c1", owner: "W4", ed: "a" }]]
    const d = db()
    const rpc = d.rpc
    d.rpc = async (name: string, args: any) => (name === "candy_note_sealed_packs" ? { data: null, error: { message: "lock timeout" } } : rpc(name, args))
    const r = await runCollectionsCensus(d, { budgetMs: 60_000 })
    expect(r.sealed_packs_error).toBe("lock timeout")
    expect(r.sealed_packs_written).toBe(0)
    expect(r.cards).toBeGreaterThan(0)
  })

  // 2026-11-12: 263 historical offers kept 43 emptied #246 editions "referenced" — offers follow their card too.
  it("a repointed card moves its OFFERS as well as its listings; a failed offers move fails the page", async () => {
    state.queue = [{ address: "A", name: "A", census_page: 1, census_walk_started_at: null }]
    state.pages.A = [[{ id: "m1", owner: "W", ed: "a" }]]
    state.existingWmc = [{ moment_id: "m1", wallet_address: "W", edition_key: "c:x:fabricated", serial_number: 1 }]
    const r = await runCollectionsCensus(db(), { budgetMs: 60_000 })
    expect(r.ok).toBe(true)
    const i = state.rpcs.indexOf("candy_repoint_offers_to_card_edition")
    expect(i).toBeGreaterThan(-1)
    expect(state.rpcArgs[i]).toEqual({ p_mints: ["m1"] })
    expect(r.offers_repointed).toBe(4)
  })
})
