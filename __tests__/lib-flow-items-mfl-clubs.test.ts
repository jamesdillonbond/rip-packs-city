import { beforeEach, describe, it, expect, vi } from "vitest"
const squad = vi.fn()
vi.mock("@/lib/flow-items/mfl-squad-value", () => ({ recordSquadValues: (...a: unknown[]) => squad(...a) }))
import { MFL_CLUB_BATCH, MFL_CLUB_DATA_SCRIPT, MFL_CLUB_LOOKAHEAD, clubIdsToAsk, clubRow, runMflClubWalk } from "@/lib/flow-items/mfl-clubs"

// 2026-12-24: every MFL Club read from the contract with no holder. Pinned: the walk asks for every id RPC knows
// or found in a wallet as well as its ranges; a failed batch fails the run and is never half-applied; a Club the
// contract counts and the walk did not find is reported; the Pack type refresh has its own failure flag.

const NOW = "2026-12-24T18:00:00Z"
beforeEach(() => { squad.mockReset().mockResolvedValue({ squads: 4414, players: 313_426, priced: 250_000, day: "2026-12-24" }) })
const club = (o: Record<string, unknown> = {}) => ({ name: "Meta Mercenaries", image: "https://h/u/clubs/7/logo.webp", traits: { city: "Munich", country: "GERMANY", division: "1" }, ...o })

function fakeDb(opts: { known?: number[]; held?: number[][]; failKnown?: boolean; failWrite?: boolean; shortWrite?: boolean; stats?: "fail" | 0 } = {}) {
  const writes: Array<Array<{ nft_id: number }>> = []
  return {
    writes,
    from(table: string) {
      let after: number | string = 0
      const b: Record<string, unknown> = {}
      for (const m of ["select", "eq", "order"]) b[m] = () => b
      b.gt = (col: string, v: number | string) => { if (col !== "clubs") after = v; return b }
      b.limit = (n: number) => Promise.resolve(table === "mfl_wallet_holdings"
        ? { data: (opts.held ?? []).map((club_ids, i) => ({ address: `0x${i + 1}`, club_ids })), error: null }
        : opts.failKnown ? { data: null, error: { message: "timeout" } } : { data: (opts.known ?? []).filter((id) => id > Number(after)).slice(0, n).map((nft_id) => ({ nft_id })), error: null })
      return b
    },
    rpc(fn: string, a: { p_rows: Array<{ nft_id: number }> }) {
      if (fn === "refresh_mfl_pack_type_stats") return Promise.resolve(opts.stats === "fail" ? { data: null, error: { message: "statement timeout" } } : { data: opts.stats ?? 70, error: null })
      if (opts.failWrite) return Promise.resolve({ data: null, error: { message: "Service temporarily unavailable." } })
      writes.push(a.p_rows)
      return Promise.resolve({ data: { offered: a.p_rows.length - (opts.shortWrite ? 1 : 0), inserted: a.p_rows.length, updated: 0, division_changes: 1 }, error: null })
    },
  }
}
const chainOf = (ids: number[], supply: unknown = ids.length, fail?: (batch: number[]) => boolean) => ({
  runScript: async (code: string, args: unknown[]) => {
    if (code.includes("totalSupply")) return supply
    const batch = (args[0] as { value: Array<{ value: string }> }).value.map((v) => Number(v.value))
    if (fail?.(batch)) throw new Error("flow 429")
    return Object.fromEntries(batch.filter((i) => ids.includes(i)).map((i) => [String(i), club()]))
  },
})

describe("the script, the row, the ids", () => {
  it("reads through the two public functions and never borrows from a holder", () => {
    expect(MFL_CLUB_DATA_SCRIPT).toContain("MFLClub.getClubData(id: id)")
    expect(MFL_CLUB_DATA_SCRIPT).not.toMatch(/getAccount|capabilities|borrow/)
  })
  it("a Club with no name, art or division keeps the gap; an answer with no traits is not a Club", () => {
    expect(clubRow(7, club())).toEqual({ nft_id: 7, name: "Meta Mercenaries", image_url: "https://h/u/clubs/7/logo.webp", traits: { city: "Munich", country: "GERMANY", division: "1" }, division: 1 })
    expect(clubRow(8, { traits: { city: "Rome" }, name: " ", image: null })).toEqual({ nft_id: 8, name: null, image_url: null, traits: { city: "Rome" }, division: null })
    for (const badOne of [null, "x", [], {}, { traits: {} }, { traits: [] }]) expect(clubRow(7, badOne)).toBeNull()
    expect(clubRow(0, club())).toBeNull()
  })
  it("every known and held id is asked for, the ranges move past the highest known Club, and no id twice", () => {
    const ids = clubIdsToAsk([5, 11_900, 158_920], [400_000, 5])
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of [1, 5, 11_900 + MFL_CLUB_LOOKAHEAD, 150_001, 158_920 + MFL_CLUB_LOOKAHEAD, 400_000]) expect(ids).toContain(id)
    expect(ids).not.toContain(11_900 + MFL_CLUB_LOOKAHEAD + 1)
    expect(clubIdsToAsk([], []).length).toBeGreaterThan(20_000)
  })
})

describe("runMflClubWalk", () => {
  it("writes what the contract returned, finds a held Club outside the ranges, and reports the ones it could not find", async () => {
    const db = fakeDb({ known: [7], held: [[7], [300_001]] })
    const r = await runMflClubWalk(db, chainOf([7, 9, 300_001], 5), NOW)
    expect(r).toMatchObject({ ok: true, error: null })
    expect(db.writes.flat().map((x) => x.nft_id).sort((a, b) => a - b)).toEqual([7, 9, 300_001])
    expect(r.counts).toMatchObject({ clubs_known_before: 1, rows_offered: 3, rows_written: 3, batches_failed: 0, chain_supply: 5, supply_minus_found: 2, pack_types: 70 })
  })
  it("a failed read, a failed write and a short write each fail the run, and the other batches still land", async () => {
    const db = fakeDb()
    const r = await runMflClubWalk(db, chainOf([7, 900], 2, (b) => b.includes(900)), NOW)
    expect(r.ok).toBe(false)
    expect(r.error).toContain("1 batch(es) failed (flow 429)")
    expect(db.writes.flat().map((x) => x.nft_id)).toEqual([7])
    for (const o of [{ failWrite: true }, { shortWrite: true }]) {
      const w = await runMflClubWalk(fakeDb(o), chainOf([7]), NOW)
      expect(w.ok).toBe(false)
      expect(w.counts.rows_written).toBe(0)
    }
  })
  it("one unreadable Club fails its whole batch", async () => {
    const db = fakeDb()
    const r = await runMflClubWalk(db, { runScript: async (code: string) => (code.includes("totalSupply") ? "2" : { "7": club(), "8": { traits: {} } }) }, NOW)
    expect(r.ok).toBe(false)
    expect(r.error).toContain("unreadable Club 8")
    expect(db.writes).toHaveLength(0)
  })
  it("no Club at all, or an unreadable list of known ids, is a failure; an unread supply is a note, never 0", async () => {
    expect((await runMflClubWalk(fakeDb(), chainOf([]), NOW)).error).toContain("the contract returned no Club")
    const u = await runMflClubWalk(fakeDb({ failKnown: true }), chainOf([7]), NOW)
    expect(u.error).toContain("known Clubs read: timeout")
    const s = await runMflClubWalk(fakeDb(), chainOf([7], null), NOW)
    expect(s.ok).toBe(true)
    expect(s.counts.chain_supply).toBeUndefined()
    expect(s.counts.coverage_error).toBe("supply unreadable")
  })
  it("the Pack type refresh fails the run on its own flag, and still runs when the walk failed", async () => {
    for (const stats of ["fail", 0] as const) {
      const r = await runMflClubWalk(fakeDb({ stats }), chainOf([7]), NOW)
      expect(r.ok).toBe(false)
      expect(r.counts.rows_written).toBe(1)
      expect(r.counts.pack_types_error).toBeTruthy()
    }
    expect((await runMflClubWalk(fakeDb({ failKnown: true }), chainOf([7]), NOW)).counts.pack_types).toBe(70)
  })
  it("squad values are recorded after the walk, and a failure there fails the run on its own flag", async () => {
    const good = await runMflClubWalk(fakeDb(), chainOf([7]), NOW)
    expect(good.counts).toMatchObject({ squad_value_day: "2026-12-24", squads_valued: 4414, squad_players_priced: 250_000 })
    squad.mockRejectedValue(new Error("comparable sales: timeout"))
    const r = await runMflClubWalk(fakeDb(), chainOf([7]), NOW)
    expect(r.ok).toBe(false)
    expect(r.error).toBe("squad values not recorded (comparable sales: timeout)")
    expect(r.counts).toMatchObject({ rows_written: 1, pack_types: 70, squad_values_error: "comparable sales: timeout" })
    expect(r.counts.squads_valued).toBeUndefined()
  })
  it("pages a known list longer than one page", async () => {
    const known = Array.from({ length: 2300 }, (_, i) => i + 1)
    const r = await runMflClubWalk(fakeDb({ known }), chainOf([7]), NOW)
    expect(r.counts.clubs_known_before).toBe(2300)
    expect(Number(r.counts.ids_asked)).toBeGreaterThan(MFL_CLUB_BATCH)
  })
})
