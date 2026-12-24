import { describe, it, expect } from "vitest"
import { MFL_HOLDINGS_SCRIPT, MFL_SYSTEM_ADDRESSES, MFL_SCAN_SPLIT_BUDGET, holdingRows, parseCounts, runMflSquadCensus, scanMflHoldings, writeChunks, type MflScan } from "@/lib/flow-items/mfl-census"

// 2026-12-06: the MFL squad census. Pinned: a wallet is written only when ITS batch was read; a
// wallet that left is zeroed only then; a failed batch changes nothing and fails the run; ok is
// derived from rows that LANDED; the script reads ids and counts and never borrows an NFT. Since 12-24 it keeps
// WHICH Clubs a wallet holds, so a Club that never traded has an owner.

const A = "0xa03b3b2459971e5b", B = "0x134afb685dcb97f8", C = "0x1111111111111111", D = "0x2222222222222222"
const NOW = "2026-12-06T20:00:00Z"

function fakeDb(opts: { candidates: string[]; known: Array<{ address: string; players: number; clubs: number; packs: number }>; failWrite?: boolean; shortWrite?: boolean; failStats?: boolean }) {
  const writes: unknown[][] = []
  const db = {
    writes,
    from(table: string) {
      const b: Record<string, unknown> = {}
      for (const m of ["select", "gt", "order"]) b[m] = () => b
      b.limit = () => Promise.resolve(table === "flow_wallet_candidates"
        ? { data: opts.candidates.map((address) => ({ address, source: "t", gaia_nft_count: 0 })), error: null }
        : { data: opts.known, error: null })
      return b
    },
    rpc(fn: string, args: { p_rows: Array<Record<string, unknown>>; p_checked_at: string }) {
      if (fn === "mfl_refresh_squad_stats") return Promise.resolve(opts.failStats ? { data: null, error: { message: "statement timeout" } } : { data: { squads_rated: 2, pool_players: 5, pool_unread: 1 }, error: null })
      const rows = args.p_rows.map((r) => ({ ...r, checked_at: args.p_checked_at }))
      writes.push(rows)
      return Promise.resolve(opts.failWrite ? { data: null, error: { message: "Service temporarily unavailable." } } : { data: opts.shortWrite ? rows.length - 1 : rows.length, error: null })
    },
  }
  return db
}

describe("parseCounts / the script", () => {
  it("[[packs], Player ids, Club ids] as numbers or Cadence strings, ids sorted, counts = how many ids; any other shape is null", () => {
    expect(parseCounts([["27"], ["9", "4"], ["12", "3", "7"]])).toEqual({ players: 2, clubs: 3, packs: 27, playerIds: [4, 9], clubIds: [3, 7, 12] })
    expect(parseCounts([[3], [], []])).toEqual({ players: 0, clubs: 0, packs: 3, playerIds: [], clubIds: [] })
    for (const bad of [null, [1, 2, 3], [["a"], [], []], [[-1], [], []], [[1.5], [], []], "1,2,3", [[0, 0], [5]], [[0, 0], [5], []], [[0], ["x"], []], [[0], [], [null]], [[0], []], [2, 0, 0, 5]]) expect(parseCounts(bad)).toBeNull()
  })

  it("reads Player and Club ids with getIDs(), counts Packs with getLength(), and borrows no NFT", () => {
    expect(MFL_HOLDINGS_SCRIPT.match(/getLength\(\)/g)).toHaveLength(1)
    expect(MFL_HOLDINGS_SCRIPT.match(/getIDs\(\)/g)).toHaveLength(2)
    expect(MFL_HOLDINGS_SCRIPT).not.toMatch(/borrowNFT|borrowViewResolver/)
    expect(MFL_HOLDINGS_SCRIPT).toContain("0x8ebcbfd516b1da27")
  })
})

describe("scanMflHoldings / holdingRows", () => {
  const asked = (args: unknown) => ((args as Array<{ value: Array<{ value: string }> }>)[0].value).map((v) => v.value)

  it("a failed batch is split until the wallet that fails is alone: it is not scanned, the wallets beside it are", async () => {
    const addrs = Array.from({ length: 2000 }, (_, i) => "0x" + (i + 1).toString(16).padStart(16, "0"))
    const heavy = addrs[3]
    let calls = 0
    const scan = await scanMflHoldings(addrs, { runScript: async (_c, args) => {
      calls++
      const a = asked(args)
      if (a.includes(heavy)) throw new Error("computation limit")
      return a.includes(addrs[1500]) ? { [addrs[1500].toUpperCase().replace("0X", "0x")]: [["0"], ["8", "7"], ["4"]] } : {}
    } }, 1)
    expect(scan.failedBatches).toBe(1)
    expect(scan.firstError).toBe("computation limit")
    expect(scan.scanned.size).toBe(1999)
    expect(scan.scanned.has(heavy)).toBe(false)
    expect(scan.holdings.get(addrs[1500])).toEqual({ players: 2, clubs: 1, packs: 0, playerIds: [7, 8], clubIds: [4] })
    expect(calls).toBeLessThanOrEqual(2 + MFL_SCAN_SPLIT_BUDGET)
  })

  it("the split budget is bounded: an outage fails batches, it does not multiply calls without end", async () => {
    const addrs = Array.from({ length: 5000 }, (_, i) => "0x" + (i + 1).toString(16).padStart(16, "0"))
    let calls = 0
    const scan = await scanMflHoldings(addrs, { runScript: async () => { calls++; throw new Error("503") } }, 2)
    expect(calls).toBeLessThanOrEqual(5 + MFL_SCAN_SPLIT_BUDGET)
    expect(scan.scanned.size).toBe(0)
    expect(scan.failedBatches).toBeGreaterThan(0)
  })

  it("solo addresses are read in a script of their own; an unreadable value fails only its own batch", async () => {
    const sizes: number[] = []
    const scan = await scanMflHoldings([A, B, C, D], { runScript: async (_c, args) => {
      const a = asked(args)
      sizes.push(a.length)
      return Object.fromEntries(a.filter((x) => x === A || x === B).map((x) => [x, x === B ? ["x"] : [["0"], ["8", "7"], ["4"]]]))
    } }, 1, [A])
    expect(sizes[0]).toBe(1) // A alone
    expect(scan.holdings.get(A)).toMatchObject({ players: 2 })
    expect(scan.scanned.has(B)).toBe(false)
    expect(scan.scanned.has(C)).toBe(true)
    expect(scan.scanned.has(D)).toBe(true)
    expect(scan.failedBatches).toBe(1)
  })

  it("a wallet that left is zeroed ONLY when its batch was read this run", () => {
    const scan: MflScan = { holdings: new Map([[A, { players: 2, clubs: 1, packs: 27, playerIds: [4, 9], clubIds: [6] }]]), scanned: new Set([A, B]), failedBatches: 1, firstError: "x" }
    const rows = holdingRows(scan, [A, B, C], NOW)
    expect(rows).toEqual([
      { address: A, players: 2, clubs: 1, packs: 27, player_ids: [4, 9], club_ids: [6], checked_at: NOW },
      { address: B, players: 0, clubs: 0, packs: 0, player_ids: [], club_ids: [], checked_at: NOW }, // scanned, empty now → left
    ]) // C was in a failed batch: untouched
  })
})

describe("runMflSquadCensus", () => {
  const chain = { runScript: async () => ({ [A]: [["27"], ["30", "10", "20"], ["8", "6"]], [D]: [["4"], [], []] }) }

  it("writes holders and zeroes a wallet that left; reports counts; ok", async () => {
    const db = fakeDb({ candidates: [A, B, D], known: [{ address: B, players: 3, clubs: 0, packs: 0 }, { address: C, players: 0, clubs: 0, packs: 0 }] })
    const r = await runMflSquadCensus(db, chain, NOW)
    expect(r).toMatchObject({ ok: true, error: null })
    expect(r.counts).toMatchObject({ candidates: 3, wallets_scanned: 5, holders: 2, players: 3, clubs: 2, packs: 31, rows_offered: 3, rows_written: 3, wallets_emptied: 1, known_holders_before: 1 })
    expect(db.writes[0]).toContainEqual({ address: B, players: 0, clubs: 0, packs: 0, player_ids: [], club_ids: [], checked_at: NOW })
    expect(db.writes[0]).toContainEqual({ address: A, players: 3, clubs: 2, packs: 27, player_ids: [10, 20, 30], club_ids: [6, 8], checked_at: NOW })
  })

  it("writeChunks: at most 500 wallets or 25k ids a write; a huge wallet travels alone, never split or dropped", () => {
    const row = (address: string, n: number) => ({ address, players: n, clubs: 0, packs: 0, player_ids: Array.from({ length: n }, (_, i) => i), club_ids: [], checked_at: NOW })
    const chunks = writeChunks([row("a", 10), row("big", 91_000), row("b", 20_000), row("c", 6_000), ...Array.from({ length: 600 }, (_, i) => row(`w${i}`, 0))])
    expect(chunks[0].map((r) => r.address)).toEqual(["a"])
    expect(chunks[1].map((r) => r.address)).toEqual(["big"])
    expect(chunks[2].map((r) => r.address)).toEqual(["b"])
    expect(chunks[3][0].address).toBe("c")
    expect(chunks[3]).toHaveLength(500)
    expect(chunks.flat()).toHaveLength(604)
  })

  it("MFL's own accounts are scanned even when the wallet list does not know them", async () => {
    const asked: string[] = []
    const db = fakeDb({ candidates: [A], known: [] })
    const r = await runMflSquadCensus(db, { runScript: async (_code: string, args: unknown) => { asked.push(JSON.stringify(args)); return { [MFL_SYSTEM_ADDRESSES[0]]: [["0"], ["5", "6"], []] } } }, NOW)
    expect(asked.join(" ")).toContain(MFL_SYSTEM_ADDRESSES[0])
    expect(asked.join(" ")).toContain(MFL_SYSTEM_ADDRESSES[1])
    expect(r.ok).toBe(true)
    expect(db.writes[0]).toContainEqual({ address: MFL_SYSTEM_ADDRESSES[0], players: 2, clubs: 0, packs: 0, player_ids: [5, 6], club_ids: [], checked_at: NOW })
  })

  it("squad strength is refreshed after the writes; its failure fails the run with its own error field, and the holdings still landed", async () => {
    const good = await runMflSquadCensus(fakeDb({ candidates: [A, D], known: [] }), chain, NOW)
    expect(good.counts).toMatchObject({ squads_rated: 2, pool_players: 5, pool_unread: 1 })
    const db = fakeDb({ candidates: [A, D], known: [], failStats: true })
    const r = await runMflSquadCensus(db, chain, NOW)
    expect(r.ok).toBe(false)
    expect(r.error).toContain("squad stats refresh failed (statement timeout)")
    expect(r.counts.stats_error).toBe("statement timeout")
    expect(r.counts.squads_rated).toBeUndefined()
    expect(r.counts.rows_written).toBe(2)
  })

  it("a failed scan batch fails the run and zeroes nobody", async () => {
    const db = fakeDb({ candidates: [A, B], known: [{ address: B, players: 3, clubs: 0, packs: 0 }] })
    const r = await runMflSquadCensus(db, { runScript: async () => { throw new Error("flow 429") } }, NOW)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/\d+ wallet batch\(es\) failed to scan \(flow 429\)/)
    expect(db.writes).toHaveLength(0)
  })

  it("a failed or short write is not ok; no candidates is not ok", async () => {
    const failed = await runMflSquadCensus(fakeDb({ candidates: [A], known: [], failWrite: true }), chain, NOW)
    expect(failed).toMatchObject({ ok: false })
    expect(failed.error).toContain("mfl_wallet_holdings write")
    const short = await runMflSquadCensus(fakeDb({ candidates: [A, D], known: [], shortWrite: true }), chain, NOW)
    expect(short.ok).toBe(false)
    expect(short.error).toContain("wrote 1 of 2")
    const none = await runMflSquadCensus(fakeDb({ candidates: [], known: [] }), chain, NOW)
    expect(none.ok).toBe(false)
  })
})
