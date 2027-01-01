import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/chains/flow/flow", () => ({ default: { query: vi.fn() } }))
import { readWalletPins } from "@/lib/pinnacle/first-read"

const W = "0xa"
const later = () => Date.now() + 60_000
const ids = (n: number) => Array.from({ length: n }, (_, i) => String(1000 + i))

function chain(list: string[], opts: { maxWindow?: number; failTimes?: number } = {}) {
  const windows: number[][] = []
  let fails = opts.failTimes ?? 0
  return {
    windows,
    query: async (_w: string, start: number, count: number) => {
      if (fails > 0) { fails--; throw new Error("HTTP 503") }
      if (opts.maxWindow && count > opts.maxWindow) throw new Error("[Error Code: 1110] computation exceeds limit")
      windows.push([start, count])
      return [[String(list.length), "0", "0"], ...list.slice(start, start + count).map((i) => [i, "77", "0"])]
    },
  }
}
function db(opts: { error?: string } = {}) {
  const batches: string[][][] = []
  return {
    batches,
    rpc: async (name: string, a: any) => {
      expect(name).toBe("write_pinnacle_first_read")
      if (opts.error) return { data: null, error: { message: opts.error } }
      batches.push(a.p_pins)
      return { data: a.p_pins.length, error: null }
    },
  }
}

describe("readWalletPins", () => {
  it("reads every window and stores every pin once, at most 1,000 a write", async () => {
    const c = chain(ids(9_500)); const d = db()
    expect(await readWalletPins(d, W, later(), c.query)).toEqual({ onChain: 9_500, read: 9_500, written: 9_500, complete: true, error: null })
    expect(c.windows.map((w) => w[0])).toEqual([0, 4_000, 8_000])
    expect(Math.max(...d.batches.map((b) => b.length))).toBe(1_000)
    expect(new Set(d.batches.flat().map((p) => p[0])).size).toBe(9_500)
  })
  it("an empty wallet, or one with no Pinnacle collection, is complete with nothing written", async () => {
    const d = db()
    expect(await readWalletPins(d, W, later(), chain([]).query)).toMatchObject({ onChain: 0, written: 0, complete: true, error: null })
    expect(d.batches).toHaveLength(0)
  })
  it("halves the window on a computation limit and still reads everything", async () => {
    const c = chain(ids(3_000), { maxWindow: 1_000 })
    expect(await readWalletPins(db(), W, later(), c.query)).toMatchObject({ read: 3_000, complete: true })
    expect(c.windows.every((w) => w[1] === 1_000)).toBe(true)
  })
  it("retries one failed read, and reports two in a row", async () => {
    expect(await readWalletPins(db(), W, later(), chain(ids(5), { failTimes: 1 }).query)).toMatchObject({ read: 5, complete: true })
    expect(await readWalletPins(db(), W, later(), chain(ids(5), { failTimes: 2 }).query)).toMatchObject({ onChain: null, complete: false, error: "HTTP 503" })
  })
  it("a pin listed twice, after a sale shifts the list, is stored once", async () => {
    const d = db()
    const query = async (_w: string, start: number) => [["4001", "0", "0"], ["1", "77", "0"], [start ? "3" : "2", "77", "0"]]
    expect(await readWalletPins(d, W, later(), query)).toMatchObject({ read: 3, complete: true })
    expect(d.batches.flat().map((p) => p[0])).toEqual(["1", "2", "3"])
  })
  it("an unreadable answer is a failure, never an empty wallet", async () => {
    expect(await readWalletPins(db(), W, later(), async () => null)).toMatchObject({ onChain: null, complete: false, error: "chain read: unreadable answer" })
  })
  it("stops at its deadline, keeps what it stored, and says so", async () => {
    expect(await readWalletPins(db(), W, Date.now() - 1, chain(ids(5)).query)).toMatchObject({ complete: false, error: "stopped at its deadline" })
  })
  it("reports a failed write", async () => {
    expect(await readWalletPins(db({ error: "boom" }), W, later(), chain(ids(5)).query)).toMatchObject({ written: 0, complete: false, error: "write: boom" })
  })
})
