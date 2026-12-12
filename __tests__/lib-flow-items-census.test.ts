// BALLERZ holder census (2026-12-06, lib/flow-items/census.ts). Pinned:
//   * a wallet batch that FAILED to scan is unknown — it retires nothing and fails the run;
//   * a Baller is retired from a wallet only when that wallet was READ and no longer lists it;
//   * Gaia NFTs of other sets are never stored as Ballerz;
//   * `ok` is derived from what was written, and a failed write is never a logged success.
import { describe, expect, it, vi } from "vitest"
import { applyGaiaDeposits, departedBallerz, GAIA_DEPOSIT_EVENT, latestDeposits, readCandidates, readGaiaNfts, runBallerzCensus, scanGaiaDeposits, scanGaiaHolders, SCAN_BATCH, type CensusChain } from "@/lib/flow-items/census"
import { BALLERZ_COLLECTION_ID } from "@/lib/flow-items/registry"

const addr = (i: number) => `0x${i.toString(16).padStart(16, "0")}`
const NOW = "2026-12-06T12:00:00.000Z"

function chainWith(holdings: Record<string, string[]>, opts: { failScanBatch?: number; failRead?: boolean; nfts?: Record<string, { set: number; tpl: number } | "missing"> } = {}): CensusChain {
  let scanCall = 0
  return {
    runScript: vi.fn(async (_code: string, args: unknown[]) => {
      const k = scanCall++
      if (opts.failScanBatch === k) throw new Error("script: HTTP 429")
      const batch = ((args[0] as { value: Array<{ value: string }> }).value).map((a) => a.value)
      const out: Record<string, string[]> = {}
      for (const a of batch) if (holdings[a]?.length) out[a] = holdings[a]
      return out
    }),
    readFromHolders: vi.fn(async (items: Array<{ holder: string; id: string }>) => {
      if (opts.failRead) throw new Error("holder read: HTTP 500")
      return items.map((it) => {
        const n = opts.nfts?.[it.id]
        if (n === "missing") return { id: it.id, found: false }
        const { set, tpl } = n ?? { set: 2, tpl: Number(it.id) + 1000 }
        return { id: it.id, found: true, name: `Baller #${it.id}`, img: "ipfs://cid/1.png", traits: { team: "Portland Bats", setID: String(set) }, extra: { setID: String(set), templateID: String(tpl) } }
      })
    }),
  }
}

describe("scanGaiaHolders", () => {
  it("batches by 1,000, keeps only holders, and marks every address of a read batch as scanned", async () => {
    const addrs = Array.from({ length: SCAN_BATCH + 5 }, (_, i) => addr(i + 1))
    const chain = chainWith({ [addr(1)]: ["10", "11"], [addr(SCAN_BATCH + 2)]: ["12"] })
    const r = await scanGaiaHolders(addrs, chain, 2)
    expect(chain.runScript).toHaveBeenCalledTimes(2)
    expect([...r.holdings.entries()].sort()).toEqual([[addr(1), ["10", "11"]], [addr(SCAN_BATCH + 2), ["12"]]].sort())
    expect(r.scanned.size).toBe(SCAN_BATCH + 5)
    expect(r.failedBatches).toBe(0)
  })

  it("a failed batch is counted and its addresses are NOT scanned (unknown, not empty)", async () => {
    const addrs = Array.from({ length: SCAN_BATCH + 5 }, (_, i) => addr(i + 1))
    const r = await scanGaiaHolders(addrs, chainWith({ [addr(1)]: ["10"] }, { failScanBatch: 0 }), 1)
    expect(r.failedBatches).toBe(1)
    expect(r.firstError).toContain("429")
    expect(r.scanned.has(addr(1))).toBe(false)
    expect(r.scanned.has(addr(SCAN_BATCH + 1))).toBe(true)
    expect(r.holdings.size).toBe(0)
  })
})

describe("readGaiaNfts", () => {
  it("stores Ballerz (sets 1-3) with template and holder; other Gaia sets are counted, not stored", async () => {
    const holdings = new Map([[addr(1), ["10", "11", "12"]]])
    const r = await readGaiaNfts(holdings, chainWith({}, { nfts: { "10": { set: 2, tpl: 3383 }, "11": { set: 5, tpl: 40000 }, "12": "missing" } }), NOW)
    expect(r.ballerz).toEqual([{
      collection_id: BALLERZ_COLLECTION_ID, kind: "baller", nft_id: 10, name: "Baller #10",
      image_url: "https://ipfs.filebase.io/ipfs/cid/1.png", traits: { team: "Portland Bats", setID: "2" }, template_id: 3383,
      holder_address: addr(1), holder_checked_at: NOW, traits_read_at: NOW, updated_at: NOW,
    }])
    expect(r.otherSets).toBe(1)
    expect(r.unread).toBe(1)
  })

  // 2026-12-11: Sneakerz (set 7) are kept as kind "sneaker"; other sets are still only counted.
  it("keeps Sneakerz (set 7) as kind sneaker, apart from the Ballerz", async () => {
    const holdings = new Map([[addr(1), ["10", "13"]]])
    const r = await readGaiaNfts(holdings, chainWith({}, { nfts: { "10": { set: 2, tpl: 3383 }, "13": { set: 7, tpl: 30709 } } }), NOW)
    expect(r.ballerz.map((b) => b.nft_id)).toEqual([10])
    expect(r.sneakers).toEqual([expect.objectContaining({ kind: "sneaker", nft_id: 13, template_id: 30709, holder_address: addr(1) })])
    expect(r.otherSets).toBe(0)
  })

  it("a failed read batch leaves its NFTs unread and is counted", async () => {
    const r = await readGaiaNfts(new Map([[addr(1), ["10", "11"]]]), chainWith({}, { failRead: true }), NOW)
    expect(r.ballerz).toEqual([])
    expect(r.unread).toBe(2)
    expect(r.failedBatches).toBe(1)
  })
})

describe("departedBallerz — retire only what a READ wallet stopped listing", () => {
  const scan = { holdings: new Map([[addr(1), ["10"]], [addr(3), ["30"]]]), scanned: new Set([addr(1), addr(2), addr(3)]), failedBatches: 0, firstError: null }
  it("retires a Baller its read wallet no longer lists", () => {
    expect(departedBallerz([{ nft_id: 10, holder_address: addr(1) }, { nft_id: 11, holder_address: addr(1) }, { nft_id: 20, holder_address: addr(2) }], scan)).toEqual([11, 20])
  })
  it("keeps a Baller whose wallet was NOT read this run", () => {
    expect(departedBallerz([{ nft_id: 99, holder_address: addr(9) }], scan)).toEqual([])
  })
  it("does not retire a Baller that moved to another scanned wallet (the upsert moves it)", () => {
    expect(departedBallerz([{ nft_id: 30, holder_address: addr(2) }], scan)).toEqual([])
  })
  it("ignores a Baller already without a holder, and compares addresses case-insensitively", () => {
    expect(departedBallerz([{ nft_id: 5, holder_address: null }, { nft_id: 6, holder_address: addr(2).toUpperCase().replace("0X", "0x") }], scan)).toEqual([6])
  })
})

// A tiny in-memory stand-in for the supabase client, recording writes.
function fakeDb(opts: { candidates: Array<{ address: string; source: string; gaia_nft_count: number | null }>; known: Array<{ nft_id: number; holder_address: string | null; kind?: "baller" | "sneaker" }>; failWrite?: string; shortWrite?: boolean; failCandidates?: boolean }) {
  const writes: Array<{ table: string; op: string; rows: unknown; ids?: unknown; kind?: string | null }> = []
  const db = {
    writes,
    rpc: vi.fn(async () => ({ data: 3, error: null })),
    from(table: string) {
      const q: Record<string, unknown> = {}
      let op = "select"
      let rows: unknown = null
      let after: string | number = table === "flow_items" ? -1 : ""
      let inIds: unknown = null
      let kind: string | null = null
      const self = () => q
      q.select = () => self()
      q.eq = (c: string, v: unknown) => { if (c === "kind") kind = String(v); return self() }
      q.order = () => self()
      q.limit = () => self()
      q.gt = (_c: string, v: string | number) => { after = v; return self() }
      q.in = (_c: string, ids: unknown) => { inIds = ids; return self() }
      q.upsert = (r: unknown) => { op = "upsert"; rows = r; return self() }
      q.update = (r: unknown) => { op = "update"; rows = r; return self() }
      q.then = (res: (v: unknown) => unknown) => {
        if (op === "select") {
          if (table === "flow_wallet_candidates") {
            if (opts.failCandidates) return Promise.resolve({ data: null, error: { message: "candidates down" } }).then(res)
            return Promise.resolve({ data: opts.candidates.filter((c) => c.address > (after as string)).slice(0, 1000), error: null }).then(res)
          }
          // A known row with no kind is a Baller (the pre-Sneakerz fixtures).
          return Promise.resolve({ data: opts.known.filter((k) => (k.kind ?? "baller") === (kind ?? "baller") && k.nft_id > (after as number)).slice(0, 1000), error: null }).then(res)
        }
        if (opts.failWrite === `${table}:${op}`) return Promise.resolve({ data: null, error: { message: "write refused" } }).then(res)
        writes.push({ table, op, rows, ids: inIds, kind })
        const n = op === "update" ? (inIds as unknown[]) : (rows as unknown[])
        return Promise.resolve({ data: opts.shortWrite ? n.slice(1) : n, error: null }).then(res)
      }
      return q
    },
  }
  return db
}

describe("runBallerzCensus", () => {
  const candidates = [1, 2, 3].map((i) => ({ address: addr(i), source: "sales", gaia_nft_count: i === 2 ? 4 : null }))

  it("writes the Ballerz found, retires the departed, stamps holding wallets, and reports ok", async () => {
    const db = fakeDb({ candidates, known: [{ nft_id: 10, holder_address: addr(1) }, { nft_id: 77, holder_address: addr(2) }] })
    const r = await runBallerzCensus(db, chainWith({ [addr(1)]: ["10", "11"] }), NOW)
    expect(r).toMatchObject({ ok: true, error: null })
    expect(r.counts).toMatchObject({ candidates: 3, candidates_added: 3, known_before: 2, wallets_scanned: 3, gaia_holders: 1, gaia_nfts: 2, ballerz_read: 2, ballerz_written: 2, holders_retired: 1, scan_batches_failed: 0 })
    const up = db.writes.find((w) => w.table === "flow_items" && w.op === "upsert")!
    expect((up.rows as Array<{ nft_id: number }>).map((x) => x.nft_id)).toEqual([10, 11])
    const retire = db.writes.find((w) => w.table === "flow_items" && w.op === "update")!
    expect(retire.ids).toEqual([77])
    expect(retire.rows).toMatchObject({ holder_address: null, holder_checked_at: NOW })
    // Wallet 1 holds now; wallet 2 held at the last census and holds none now; wallet 3 never did (no write).
    const stamp = db.writes.find((w) => w.table === "flow_wallet_candidates")!
    expect(stamp.rows).toEqual([
      { address: addr(1), source: "sales", gaia_scanned_at: NOW, gaia_nft_count: 2 },
      { address: addr(2), source: "sales", gaia_scanned_at: NOW, gaia_nft_count: 0 },
    ])
  })

  it("writes Sneakerz and retires a departed Sneaker on its own kind, never a Baller of the same id", async () => {
    const db = fakeDb({ candidates, known: [{ nft_id: 10, holder_address: addr(1) }, { nft_id: 88, holder_address: addr(2), kind: "sneaker" }] })
    const r = await runBallerzCensus(db, chainWith({ [addr(1)]: ["10", "13"] }, { nfts: { "10": { set: 2, tpl: 3383 }, "13": { set: 7, tpl: 30709 } } }), NOW)
    expect(r).toMatchObject({ ok: true, error: null })
    expect(r.counts).toMatchObject({ ballerz_read: 1, ballerz_written: 1, sneakers_read: 1, sneakers_written: 1, sneakers_known_before: 1, holders_retired: 0, sneaker_holders_retired: 1 })
    const ups = db.writes.filter((w) => w.table === "flow_items" && w.op === "upsert")
    expect(ups.flatMap((u) => (u.rows as Array<{ kind: string; nft_id: number }>).map((x) => `${x.kind}:${x.nft_id}`))).toEqual(["baller:10", "sneaker:13"])
    const retire = db.writes.filter((w) => w.table === "flow_items" && w.op === "update")
    expect(retire).toHaveLength(1)
    expect(retire[0]).toMatchObject({ ids: [88], kind: "sneaker" })
  })

  it("a wallet batch that failed to scan fails the run and retires nothing from it", async () => {
    const db = fakeDb({ candidates, known: [{ nft_id: 77, holder_address: addr(2) }] })
    const r = await runBallerzCensus(db, chainWith({}, { failScanBatch: 0 }), NOW)
    expect(r.ok).toBe(false)
    expect(r.error).toContain("failed to scan")
    expect(r.counts.holders_retired).toBe(0)
    expect(db.writes.some((w) => w.op === "update")).toBe(false)
  })

  it("a failed write is ok:false with the error, never a logged success", async () => {
    const db = fakeDb({ candidates, known: [], failWrite: "flow_items:upsert" })
    const r = await runBallerzCensus(db, chainWith({ [addr(1)]: ["10"] }), NOW)
    expect(r).toMatchObject({ ok: false, error: "flow_items write: write refused" })
  })

  it("a write that lands fewer rows than offered fails the run", async () => {
    const db = fakeDb({ candidates, known: [], shortWrite: true })
    const r = await runBallerzCensus(db, chainWith({ [addr(1)]: ["10", "11"] }), NOW)
    expect(r.ok).toBe(false)
    expect(r.error).toContain("flow_items wrote 1 of 2")
  })

  it("a failed candidate page fails the run — a partial wallet list is not a census", async () => {
    const db = fakeDb({ candidates, known: [], failCandidates: true })
    const r = await runBallerzCensus(db, chainWith({}), NOW)
    expect(r).toMatchObject({ ok: false, error: "candidates read: candidates down" })
    await expect(readCandidates(db)).rejects.toThrow("candidates down")
  })
})

// 2026-12-06: Gaia deposits on the 10-minute lane — a Baller's move between daily censuses, and wallets RPC had not seen.
describe("Gaia deposits", () => {
  const ev = (id: string, to: string | null) => ({
    type: GAIA_DEPOSIT_EVENT, transaction_id: "t", event_index: 0,
    payload: Buffer.from(JSON.stringify({ type: "Event", value: { id: GAIA_DEPOSIT_EVENT, fields: [
      { name: "id", value: { type: "UInt64", value: id } },
      { name: "to", value: { type: "Optional", value: to === null ? null : { type: "Address", value: to } } },
    ] } })).toString("base64"),
  })
  const block = (h: number, events: unknown[]) => ({ block_id: "b", block_height: String(h), block_timestamp: "2026-12-06T19:00:00Z", events })

  it("reads the Gaia Deposit event in 250-block windows; a deposit with no wallet is skipped", async () => {
    const fetchRange = vi.fn(async (_t: string, start: number, _end: number) => (start === 1001 ? [block(1100, [ev("5402", addr(1).toUpperCase().replace("0X", "0x")), ev("9", null)])] : []))
    const r = await scanGaiaDeposits(1001, 1500, fetchRange as never, 2)
    expect(GAIA_DEPOSIT_EVENT).toBe("A.8b148183c28ff88f.Gaia.Deposit")
    expect(fetchRange.mock.calls.map((c) => [c[0], c[1], c[2]])).toEqual([[GAIA_DEPOSIT_EVENT, 1001, 1250], [GAIA_DEPOSIT_EVENT, 1251, 1500]])
    expect(r).toMatchObject({ deposits: [{ id: "5402", to: addr(1), height: 1100 }], windows: 2, firstFailed: null })
  })

  it("a window that keeps failing is reported by its start, never read as 'no deposits'", async () => {
    const fetchRange = vi.fn(async (_t: string, start: number) => { if (start === 1251) throw new Error("HTTP 429"); return [] })
    const r = await scanGaiaDeposits(1001, 1500, fetchRange as never, 1)
    expect(r.firstFailed).toBe(1251)
    expect(r.firstError).toContain("429")
  }, 15_000)

  it("latestDeposits keeps the LAST wallet of an NFT that moved twice", () => {
    const m = latestDeposits([{ id: "1", to: addr(1), height: 10 }, { id: "1", to: addr(2), height: 12 }, { id: "2", to: addr(1), height: 11 }])
    expect([...m.entries()].sort()).toEqual([[addr(1), ["2"]], [addr(2), ["1"]]])
  })

  it("adds unseen wallets to the list and stores each deposited Baller under its new wallet; other Gaia sets are not stored", async () => {
    const db = fakeDb({ candidates: [], known: [] })
    const counts = await applyGaiaDeposits(db, chainWith({}, { nfts: { "5402": { set: 2, tpl: 3383 }, "77": { set: 6, tpl: 50000 } } }), [{ id: "5402", to: addr(1), height: 10 }, { id: "77", to: addr(1), height: 10 }], NOW)
    expect(counts).toMatchObject({ deposits: 2, wallets: 1, wallets_added: 1, ballerz_read: 1, ballerz_written: 1, other_gaia_sets: 1 })
    expect(db.writes.find((w) => w.table === "flow_wallet_candidates")!.rows).toEqual([{ address: addr(1), source: "gaia_deposit" }])
    expect((db.writes.find((w) => w.table === "flow_items")!.rows as Array<{ nft_id: number; holder_address: string; template_id: number }>)[0]).toMatchObject({ nft_id: 5402, holder_address: addr(1), template_id: 3383 })
  })

  it("no deposits writes nothing; a failed or short write throws so the lane holds its cursor", async () => {
    const quiet = fakeDb({ candidates: [], known: [] })
    expect(await applyGaiaDeposits(quiet, chainWith({}), [], NOW)).toMatchObject({ deposits: 0 })
    expect(quiet.writes).toEqual([])
    await expect(applyGaiaDeposits(fakeDb({ candidates: [], known: [], failWrite: "flow_items:upsert" }), chainWith({}), [{ id: "1", to: addr(1), height: 1 }], NOW)).rejects.toThrow("flow_items write")
    await expect(applyGaiaDeposits(fakeDb({ candidates: [], known: [], failWrite: "flow_wallet_candidates:upsert" }), chainWith({}), [{ id: "1", to: addr(1), height: 1 }], NOW)).rejects.toThrow("candidates add")
  })
})
