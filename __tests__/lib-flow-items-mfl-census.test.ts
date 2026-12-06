import { describe, it, expect } from "vitest"
import { MFL_HOLDINGS_SCRIPT, MFL_SYSTEM_ADDRESSES, holdingRows, parseCounts, runMflSquadCensus, scanMflHoldings, type MflScan } from "@/lib/flow-items/mfl-census"

// 2026-12-06: the MFL squad census. Pinned: a wallet is written only when ITS batch was read; a
// wallet that left is zeroed only then; a failed batch changes nothing and fails the run; ok is
// derived from rows that LANDED; the script counts with getLength() and never borrows an NFT.

const A = "0xa03b3b2459971e5b", B = "0x134afb685dcb97f8", C = "0x1111111111111111", D = "0x2222222222222222"
const NOW = "2026-12-06T20:00:00Z"

function fakeDb(opts: { candidates: string[]; known: Array<{ address: string; players: number; clubs: number; packs: number }>; failWrite?: boolean; shortWrite?: boolean }) {
  const writes: unknown[][] = []
  const db = {
    writes,
    from(table: string) {
      const b: Record<string, unknown> = {}
      for (const m of ["select", "gt", "order"]) b[m] = () => b
      b.limit = () => Promise.resolve(table === "flow_wallet_candidates"
        ? { data: opts.candidates.map((address) => ({ address, source: "t", gaia_nft_count: 0 })), error: null }
        : { data: opts.known, error: null })
      b.upsert = (rows: unknown[]) => {
        writes.push(rows)
        return { select: () => Promise.resolve(opts.failWrite ? { data: null, error: { message: "Service temporarily unavailable." } } : { data: opts.shortWrite ? rows.slice(1) : rows, error: null }) }
      }
      return b
    },
  }
  return db
}

describe("parseCounts / the script", () => {
  it("three non-negative whole numbers, as numbers or Cadence Int strings; anything else is null", () => {
    expect(parseCounts(["588", "17", "27"])).toEqual({ players: 588, clubs: 17, packs: 27 })
    expect(parseCounts([0, 0, 3])).toEqual({ players: 0, clubs: 0, packs: 3 })
    for (const bad of [null, [1, 2], ["a", 1, 2], [-1, 0, 0], [1.5, 0, 0], "1,2,3"]) expect(parseCounts(bad)).toBeNull()
  })

  it("counts with getLength() on the three public collections and reads no NFT", () => {
    expect(MFL_HOLDINGS_SCRIPT.match(/getLength\(\)/g)).toHaveLength(3)
    expect(MFL_HOLDINGS_SCRIPT).not.toMatch(/borrowNFT|borrowViewResolver|getIDs/)
    expect(MFL_HOLDINGS_SCRIPT).toContain("0x8ebcbfd516b1da27")
  })
})

describe("scanMflHoldings / holdingRows", () => {
  it("a failed batch marks none of its wallets scanned; an unreadable value fails its whole batch", async () => {
    const addrs = Array.from({ length: 2000 }, (_, i) => "0x" + (i + 1).toString(16).padStart(16, "0"))
    let call = 0
    const scan = await scanMflHoldings(addrs, { runScript: async () => { call++; if (call === 1) throw new Error("429"); return { [addrs[1500].toUpperCase().replace("0X", "0x")]: ["5", "1", "0"] } } }, 1)
    expect(scan.failedBatches).toBe(1)
    expect(scan.firstError).toBe("429")
    expect(scan.scanned.size).toBe(1000)
    expect(scan.scanned.has(addrs[0])).toBe(false)
    expect(scan.holdings.get(addrs[1500])).toEqual({ players: 5, clubs: 1, packs: 0 })
    const bad = await scanMflHoldings([A, B], { runScript: async () => ({ [A]: ["5", "1", "0"], [B]: ["x"] }) })
    expect(bad.failedBatches).toBe(1)
    expect(bad.holdings.size).toBe(0)
    expect(bad.scanned.size).toBe(0)
  })

  it("a wallet that left is zeroed ONLY when its batch was read this run", () => {
    const scan: MflScan = { holdings: new Map([[A, { players: 588, clubs: 17, packs: 27 }]]), scanned: new Set([A, B]), failedBatches: 1, firstError: "x" }
    const rows = holdingRows(scan, [A, B, C], NOW)
    expect(rows).toEqual([
      { address: A, players: 588, clubs: 17, packs: 27, checked_at: NOW },
      { address: B, players: 0, clubs: 0, packs: 0, checked_at: NOW }, // scanned, empty now → left
    ]) // C was in a failed batch: untouched
  })
})

describe("runMflSquadCensus", () => {
  const chain = { runScript: async () => ({ [A]: ["588", "17", "27"], [D]: ["0", "0", "4"] }) }

  it("writes holders and zeroes a wallet that left; reports counts; ok", async () => {
    const db = fakeDb({ candidates: [A, B, D], known: [{ address: B, players: 3, clubs: 0, packs: 0 }, { address: C, players: 0, clubs: 0, packs: 0 }] })
    const r = await runMflSquadCensus(db, chain, NOW)
    expect(r).toMatchObject({ ok: true, error: null })
    expect(r.counts).toMatchObject({ candidates: 3, wallets_scanned: 5, holders: 2, players: 588, clubs: 17, packs: 31, rows_offered: 3, rows_written: 3, wallets_emptied: 1, known_holders_before: 1 })
    expect(db.writes[0]).toContainEqual({ address: B, players: 0, clubs: 0, packs: 0, checked_at: NOW })
  })

  it("MFL's own accounts are scanned even when the wallet list does not know them", async () => {
    const asked: string[] = []
    const db = fakeDb({ candidates: [A], known: [] })
    const r = await runMflSquadCensus(db, { runScript: async (_code: string, args: unknown) => { asked.push(JSON.stringify(args)); return { [MFL_SYSTEM_ADDRESSES[0]]: ["91669", "0", "0"] } } }, NOW)
    expect(asked.join(" ")).toContain(MFL_SYSTEM_ADDRESSES[0])
    expect(asked.join(" ")).toContain(MFL_SYSTEM_ADDRESSES[1])
    expect(r.ok).toBe(true)
    expect(db.writes[0]).toContainEqual({ address: MFL_SYSTEM_ADDRESSES[0], players: 91669, clubs: 0, packs: 0, checked_at: NOW })
  })

  it("a failed scan batch fails the run and zeroes nobody", async () => {
    const db = fakeDb({ candidates: [A, B], known: [{ address: B, players: 3, clubs: 0, packs: 0 }] })
    const r = await runMflSquadCensus(db, { runScript: async () => { throw new Error("flow 429") } }, NOW)
    expect(r.ok).toBe(false)
    expect(r.error).toContain("1 wallet batch(es) failed to scan (flow 429)")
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
