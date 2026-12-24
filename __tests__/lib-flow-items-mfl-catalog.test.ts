import { describe, it, expect } from "vitest"
import { MFL_BACKFILL_MAX_IDS, MFL_CATALOG_SLICES, MFL_PLAYER_BATCH, MFL_PLAYER_DATA_SCRIPT, catalogRow, runMflCatalogWalk, sliceForDay, sliceSampleIds, stalestSlice, walkMflPlayers } from "@/lib/flow-items/mfl-catalog"

// 2026-12-06: the MFL Player catalog — every Player's traits read from the contract with no holder.
// Pinned: the daily walk refreshes the ids RPC KNOWS and discovers held ids it lacks — it owns no
// id range (the first full walk missed 4,880 Players outside its ranges); a failed script or write batch
// changes nothing it did not land and fails the run; ok is derived from rows written; the coverage
// check never fabricates a 0; the script reads through the two public, holder-free functions.

const NOW = "2026-12-06T22:00:00Z"
/** Every slice's sampled Players, read `days` ago by slice (default: slice 4 is the oldest). */
const AGES = [1, 2, 3, 4, 12, 5, 6]
const sample = (ages: Array<number | null> = AGES) => sliceSampleIds().map((id) => {
  const d = ages[Math.floor(id / 500) % 7]
  return { nft_id: id, traits_read_at: d === null ? null : new Date(Date.parse(NOW) - d * 86_400_000).toISOString() }
})
const traits = (o: Record<string, unknown> = {}) => ({ name: "Thor Damm", overall: "52", positions: "CAM, LW", ageAtMint: "20", ...o })

function fakeDb(opts: { failWrite?: boolean; shortWrite?: boolean; count?: number | null; slice?: number[] | null; held?: number[] | null; histogram?: "fail" | "empty"; multipliers?: "fail" | "empty"; facets?: "fail" | "short"; ages?: ReturnType<typeof sample> | "fail" } = {}) {
  const calls: Array<{ rows: Array<{ nft_id: number }>; now: string }> = []
  return {
    calls,
    lists: [] as Array<[string, unknown]>,
    rpc(fn: string, a: { p_rows: Array<{ nft_id: number }>; p_now: string }) {
      if (fn === "mfl_refresh_rating_counts") {
        this.lists.push([fn, a])
        return Promise.resolve(opts.histogram === "fail" ? { data: null, error: { message: "statement timeout" } } : { data: { ratings: 68, players: opts.histogram === "empty" ? 0 : 421_335 }, error: null })
      }
      if (fn === "mfl_refresh_player_facets") {
        this.lists.push([fn, a])
        return Promise.resolve(opts.facets === "fail" ? { data: null, error: { message: "statement timeout" } } : { data: { players: 421_335, written: 12, facets: opts.facets === "short" ? 421_000 : 421_335 }, error: null })
      }
      if (fn === "mfl_refresh_age_multipliers") {
        this.lists.push([fn, a])
        return Promise.resolve(opts.multipliers === "fail" ? { data: null, error: { message: "statement timeout" } } : { data: { bands: 5, sales: opts.multipliers === "empty" ? 0 : 687 }, error: null })
      }
      if (fn === "get_mfl_catalog_slice" || fn === "get_mfl_uncataloged_held_ids") {
        this.lists.push([fn, a])
        const v = fn === "get_mfl_catalog_slice" ? opts.slice : opts.held
        return Promise.resolve(v === null ? { data: null, error: { message: "statement timeout" } } : { data: v ?? [], error: null })
      }
      calls.push({ rows: a.p_rows, now: a.p_now })
      if (opts.failWrite) return Promise.resolve({ data: null, error: { message: "Service temporarily unavailable." } })
      return Promise.resolve({ data: { offered: a.p_rows.length, written: opts.shortWrite ? a.p_rows.length - 1 : a.p_rows.length, inserted: 1, rating_changes: 2 }, error: null })
    },
    from() {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.in = () => Promise.resolve(opts.ages === "fail" ? { data: null, error: { message: "statement timeout" } } : { data: opts.ages ?? sample(), error: null })
      b.then = (res: (v: unknown) => void) => res(opts.count === null ? { count: null, error: { message: "timeout" } } : { count: opts.count ?? 400_000, error: null })
      return b
    },
  }
}

describe("the script and the row", () => {
  it("reads through getPlayerData + resolveViewFromData and never borrows from a holder", () => {
    expect(MFL_PLAYER_DATA_SCRIPT).toContain("MFLPlayer.getPlayerData(id: id)")
    expect(MFL_PLAYER_DATA_SCRIPT).toContain("MFLPlayer.resolveViewFromData(Type<MetadataViews.Traits>(), playerData: d)")
    expect(MFL_PLAYER_DATA_SCRIPT).not.toMatch(/getAccount|capabilities|borrow/)
    expect(MFL_PLAYER_DATA_SCRIPT).toContain("0x8ebcbfd516b1da27")
  })

  it("catalogRow: rating, positions and the contract's own card URL; no rating → no card, never a default", () => {
    expect(catalogRow(228341, traits())).toEqual({
      nft_id: 228341, name: "Thor Damm", overall: 52, positions: ["CAM", "LW"],
      image_url: "https://d13e14gtps4iwl.cloudfront.net/players/v2/228341/card.png?co=52", traits: traits(),
    })
    expect(catalogRow(7, traits({ overall: null, name: "" }))).toMatchObject({ overall: null, image_url: null, name: null })
    for (const bad of [null, [], "x", {}]) expect(catalogRow(7, bad)).toBeNull()
    expect(catalogRow(0, traits())).toBeNull()
  })
})

describe("walkMflPlayers / runMflCatalogWalk", () => {
  const ids = Array.from({ length: MFL_PLAYER_BATCH * 2 }, (_, i) => i + 1)

  it("writes what the chain returned; an id it did not return is not written", async () => {
    const db = fakeDb()
    const w = await walkMflPlayers(db, { runScript: async (_c, args) => {
      const asked = ((args as Array<{ value: Array<{ value: string }> }>)[0].value).map((v) => Number(v.value))
      return Object.fromEntries(asked.filter((i) => i % 2 === 0).map((i) => [String(i), traits()]))
    } }, ids, NOW, 1)
    expect(w).toMatchObject({ idsAsked: 1000, found: 500, offered: 500, written: 500, failedBatches: 0, inserted: 2, ratingChanges: 4 })
    expect(db.calls).toHaveLength(2)
    expect(db.calls[0].now).toBe(NOW)
    expect(db.calls.flatMap((c) => c.rows).every((r) => r.nft_id % 2 === 0)).toBe(true)
  })

  it("a failed script batch, an unreadable Player, a failed write and a short write each fail their batch and the run", async () => {
    let call = 0
    const scriptFail = await runMflCatalogWalk(fakeDb(), { runScript: async (code) => { if (code.includes("totalSupply")) return "421335"; call++; if (call === 1) throw new Error("429"); return { "600": traits() } } }, { from: 1, to: 1000 }, NOW)
    expect(scriptFail.ok).toBe(false)
    expect(scriptFail.error).toContain("1 batch(es) failed (429)")
    const ok1 = { runScript: async (code: string) => (code.includes("totalSupply") ? "421335" : { "5": traits() }) }
    const unreadable = await runMflCatalogWalk(fakeDb(), { runScript: async (code) => (code.includes("totalSupply") ? "421335" : { "5": traits(), "6": {} }) }, { from: 1, to: 10 }, NOW)
    expect(unreadable.ok).toBe(false)
    expect(unreadable.counts.rows_written).toBe(0)
    const failed = await runMflCatalogWalk(fakeDb({ failWrite: true }), ok1, { from: 1, to: 10 }, NOW)
    expect(failed.ok).toBe(false)
    expect(failed.error).toContain("mfl player write")
    const short = await runMflCatalogWalk(fakeDb({ shortWrite: true }), ok1, { from: 1, to: 10 }, NOW)
    expect(short.ok).toBe(false)
    expect(short.error).toContain("wrote 0 of 1")
  })

  it("reports chain supply beside the Players known; a failed coverage read is an error field, never a 0", async () => {
    const ok1 = { runScript: async (code: string) => (code.includes("totalSupply") ? "421335" : { "5": traits() }) }
    const r = await runMflCatalogWalk(fakeDb({ count: 421_000 }), ok1, { from: 1, to: 10 }, NOW)
    expect(r).toMatchObject({ ok: true, error: null })
    expect(r.counts).toMatchObject({ mode: "range 1-10", ids_asked: 10, players_found: 1, rows_written: 1, chain_supply: 421_335, players_known: 421_000, supply_minus_known: 335 })
    const blind = await runMflCatalogWalk(fakeDb({ count: null }), ok1, { from: 1, to: 10 }, NOW)
    expect(blind.ok).toBe(true)
    expect(blind.counts.coverage_error).toBe("timeout")
    expect(blind.counts.supply_minus_known).toBeUndefined()
  })

  it("no from/to = REFRESH the slice read longest ago of the ids RPC knows + DISCOVER held ids it lacks (asked once each, de-duplicated)", async () => {
    const asked: number[] = []
    const db = fakeDb({ slice: [1, 2, 3, 700_001], held: [3, 465_665, 690_000] })
    const r = await runMflCatalogWalk(db, { runScript: async (code, args) => { if (code.includes("totalSupply")) return "1"; asked.push(...(args as Array<{ value: Array<{ value: string }> }>)[0].value.map((v) => Number(v.value))); return {} } }, {}, NOW)
    expect(String(r.counts.mode)).toBe("slice 4 of 7")
    expect(sliceForDay(NOW)).not.toBe(4) // the calendar would have picked another
    expect(db.lists[0]).toEqual(["get_mfl_catalog_slice", { p_slice: 4, p_slices: MFL_CATALOG_SLICES }])
    expect(asked.sort((a, b) => a - b)).toEqual([1, 2, 3, 465_665, 690_000, 700_001])
    expect(r.counts).toMatchObject({ refresh_ids: 4, discovered_ids: 3, ids_asked: 6 })
    expect(r.ok).toBe(true)
    expect(r.counts.slice_pick_error).toBeUndefined()
  })

  it("a missed day is caught up next: the oldest slice wins, one stuck Player does not pin it, a never-read slice is oldest", () => {
    expect(sliceSampleIds()).toHaveLength(7 * 15)
    expect(Math.max(...sliceSampleIds())).toBeLessThan(412_000)
    expect(stalestSlice(sample())).toBe(4)
    // slice 0 read today except one Player the chain stopped returning, last read 300 days ago
    const stuck = sample()
    stuck[0] = { ...stuck[0], traits_read_at: "2026-02-09T00:00:00Z" }
    expect(Math.floor(stuck[0].nft_id / 500) % 7).toBe(0)
    expect(stalestSlice(stuck)).toBe(4)
    expect(stalestSlice(sample([1, 2, null, 4, 12, 5, 6]))).toBe(2)
    expect(() => stalestSlice(sample().filter((r) => Math.floor(r.nft_id / 500) % 7 !== 3))).toThrow("0 Players read for slice 3")
  })

  it("read times unavailable: the calendar's slice is still refreshed, and the run fails saying so", async () => {
    const db = fakeDb({ slice: [1], ages: "fail" })
    const r = await runMflCatalogWalk(db, { runScript: async (code) => (code.includes("totalSupply") ? "1" : {}) }, {}, NOW)
    expect(db.lists[0]).toEqual(["get_mfl_catalog_slice", { p_slice: sliceForDay(NOW), p_slices: MFL_CATALOG_SLICES }])
    expect(r.ok).toBe(false)
    expect(r.counts.slice_pick_error).toBe("slice ages: statement timeout")
    expect(r.counts.ids_asked).toBe(1)
  })

  it("a failed list read fails the run, and an empty catalog is a failure — never a quiet 'nothing to do'", async () => {
    const chain = { runScript: async () => "1" }
    const noSlice = await runMflCatalogWalk(fakeDb({ slice: null }), chain, {}, NOW)
    expect(noSlice).toMatchObject({ ok: false })
    expect(noSlice.error).toContain("get_mfl_catalog_slice: statement timeout")
    const noHeld = await runMflCatalogWalk(fakeDb({ slice: [1], held: null }), chain, {}, NOW)
    expect(noHeld.error).toContain("get_mfl_uncataloged_held_ids: statement timeout")
    const empty = await runMflCatalogWalk(fakeDb({ slice: [], held: [] }), chain, {}, NOW)
    expect(empty.ok).toBe(false)
    expect(empty.error).toContain("no known Player ids to refresh")
  })

  it("the daily walk rebuilds the rating histogram; a failed or empty rebuild fails the run with its own field; a backfill range never rebuilds it", async () => {
    const chain = { runScript: async (code: string) => (code.includes("totalSupply") ? "421335" : {}) }
    const good = await runMflCatalogWalk(fakeDb({ slice: [1] }), chain, {}, NOW)
    expect(good.ok).toBe(true)
    expect(good.counts.histogram_players).toBe(421_335)
    const failed = await runMflCatalogWalk(fakeDb({ slice: [1], histogram: "fail" }), chain, {}, NOW)
    expect(failed.ok).toBe(false)
    expect(failed.counts.histogram_error).toBe("statement timeout")
    expect(failed.counts.histogram_players).toBeUndefined()
    expect((await runMflCatalogWalk(fakeDb({ slice: [1], histogram: "empty" }), chain, {}, NOW)).error).toContain("counted no Players")
    // age multipliers: same rule — refreshed daily, its own error field, zero sales to learn from is a failure
    expect(good.counts.age_multiplier_sales).toBe(687)
    const noMult = await runMflCatalogWalk(fakeDb({ slice: [1], multipliers: "fail" }), chain, {}, NOW)
    expect(noMult.ok).toBe(false)
    expect(noMult.counts.age_multiplier_error).toBe("statement timeout")
    expect(noMult.counts.histogram_players).toBe(421_335) // one refresh failing does not blank the other's count
    expect((await runMflCatalogWalk(fakeDb({ slice: [1], multipliers: "empty" }), chain, {}, NOW)).error).toContain("no sale with a known age")
    // the browser's narrow table: refreshed daily; a failure, or fewer facets than Players, fails the run
    expect(good.counts.facets).toBe(421_335)
    expect((await runMflCatalogWalk(fakeDb({ slice: [1], facets: "fail" }), chain, {}, NOW)).counts.facets_error).toBe("statement timeout")
    const shortFacets = await runMflCatalogWalk(fakeDb({ slice: [1], facets: "short" }), chain, {}, NOW)
    expect(shortFacets.ok).toBe(false)
    expect(shortFacets.error).toContain("facets 421000 of 421335 Players")
    const db = fakeDb()
    await runMflCatalogWalk(db, chain, { from: 1, to: 10 }, NOW)
    expect(db.lists.map((l) => l[0])).not.toContain("mfl_refresh_player_facets")
    expect(db.lists.map((l) => l[0])).not.toContain("mfl_refresh_rating_counts")
    expect(db.lists.map((l) => l[0])).not.toContain("mfl_refresh_age_multipliers")
  })

  it("a range walks EVERY id in it (no id is assumed empty); a bad or oversized range is refused", async () => {
    const asked: number[] = []
    const r = await runMflCatalogWalk(fakeDb(), { runScript: async (code, args) => { if (code.includes("totalSupply")) return "1"; asked.push(...(args as Array<{ value: Array<{ value: string }> }>)[0].value.map((v) => Number(v.value))); return {} } }, { from: 465_001, to: 466_000 }, NOW)
    expect(asked).toHaveLength(1000)
    expect(Math.min(...asked)).toBe(465_001)
    expect(r.ok).toBe(true) // an empty range is a clean answer in a backfill
    expect((await runMflCatalogWalk(fakeDb(), { runScript: async () => ({}) }, { from: 5, to: 1 }, NOW)).ok).toBe(false)
    expect((await runMflCatalogWalk(fakeDb(), { runScript: async () => ({}) }, { from: 1, to: MFL_BACKFILL_MAX_IDS + 1 }, NOW)).error).toContain("at most")
  })
})
