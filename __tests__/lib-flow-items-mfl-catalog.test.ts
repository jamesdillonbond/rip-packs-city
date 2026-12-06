import { describe, it, expect } from "vitest"
import { MFL_CATALOG_SLICES, MFL_PLAYER_BATCH, MFL_PLAYER_DATA_SCRIPT, MFL_PLAYER_ID_RANGES, catalogRow, idsBetween, runMflCatalogWalk, sliceForDay, sliceIds, walkMflPlayers } from "@/lib/flow-items/mfl-catalog"

// 2026-12-06: the MFL Player catalog — every Player's traits read from the contract with no holder.
// Pinned: the seven daily slices cover the id space exactly once; a failed script or write batch
// changes nothing it did not land and fails the run; ok is derived from rows written; the coverage
// check never fabricates a 0; the script reads through the two public, holder-free functions.

const NOW = "2026-12-06T22:00:00Z"
const traits = (o: Record<string, unknown> = {}) => ({ name: "Thor Damm", overall: "52", positions: "CAM, LW", ageAtMint: "20", ...o })

function fakeDb(opts: { failWrite?: boolean; shortWrite?: boolean; count?: number | null } = {}) {
  const calls: Array<{ rows: Array<{ nft_id: number }>; now: string }> = []
  return {
    calls,
    rpc(_fn: string, a: { p_rows: Array<{ nft_id: number }>; p_now: string }) {
      calls.push({ rows: a.p_rows, now: a.p_now })
      if (opts.failWrite) return Promise.resolve({ data: null, error: { message: "Service temporarily unavailable." } })
      return Promise.resolve({ data: { offered: a.p_rows.length, written: opts.shortWrite ? a.p_rows.length - 1 : a.p_rows.length, inserted: 1, rating_changes: 2 }, error: null })
    },
    from() {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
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

describe("the id space", () => {
  it("idsBetween keeps only ids inside a known range", () => {
    expect(idsBetween(429_999, 700_002)).toEqual([429_999, 430_000, 700_001, 700_002])
    expect(idsBetween(500_000, 600_000)).toEqual([])
  })

  it("the seven slices cover every id exactly once", () => {
    const total = MFL_PLAYER_ID_RANGES.reduce((a, [lo, hi]) => a + (hi - lo + 1), 0)
    const seen = new Set<number>()
    let n = 0
    for (let s = 0; s < MFL_CATALOG_SLICES; s++) for (const id of sliceIds(s)) { seen.add(id); n++ }
    expect(n).toBe(total)
    expect(seen.size).toBe(total)
    expect(sliceIds(7)).toEqual(sliceIds(0))
    expect(sliceForDay("2026-12-07T05:00:00Z")).toBe((sliceForDay("2026-12-06T05:00:00Z") + 1) % MFL_CATALOG_SLICES)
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

  it("no from/to = today's slice; a bad or empty range is not ok", async () => {
    const asked: number[] = []
    const r = await runMflCatalogWalk(fakeDb(), { runScript: async (code, args) => { if (code.includes("totalSupply")) return "1"; asked.push((args as Array<{ value: unknown[] }>)[0].value.length); return {} } }, {}, NOW)
    expect(String(r.counts.mode)).toMatch(/^slice \d of 7$/)
    expect(asked.reduce((a, b) => a + b, 0)).toBe(sliceIds(sliceForDay(NOW)).length)
    expect((await runMflCatalogWalk(fakeDb(), { runScript: async () => ({}) }, { from: 5, to: 1 }, NOW)).ok).toBe(false)
    expect((await runMflCatalogWalk(fakeDb(), { runScript: async () => "1" }, { from: 500_000, to: 600_000 }, NOW)).error).toContain("no ids in range")
  })
})
