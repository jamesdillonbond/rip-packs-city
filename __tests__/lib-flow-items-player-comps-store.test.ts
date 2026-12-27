import { beforeEach, describe, expect, it, vi } from "vitest"

// The stored hourly copy of the MFL price ladders (2026-12-26, lib/flow-items/player-comps-store.ts).
// Two promises are held here:
//   * the reader takes a stored row only when it is a COMPLETE ladder. Anything else is "no stored copy",
//     never an empty ladder (an empty ladder prices every Player as "no comparable sales");
//   * the warm builder stores only a read in which every ladder answered, the age ladder included.

const snap = vi.hoisted(() => ({ value: null as unknown, hang: false, throws: false, keys: [] as string[] }))
vi.mock("@/lib/insights/board-cache", () => ({
  readBoardSnapshot: (key: string) => {
    snap.keys.push(key)
    if (snap.throws) return Promise.reject(new Error("boom"))
    if (snap.hang) return new Promise(() => {})
    return Promise.resolve(snap.value)
  },
}))
const live = vi.hoisted(() => ({ fn: vi.fn() }))
vi.mock("@/lib/flow-items/read", () => ({ readPlayerCompsLiveDetailed: live.fn }))

import {
  PLAYER_COMPS_BOARD_KEY,
  PLAYER_COMPS_STALE_CEILING_MS,
  PLAYER_COMPS_STORED_DAYS,
  PLAYER_COMPS_STORE_TIMEOUT_MS,
  parseStoredPlayerComps,
  readStoredPlayerComps,
} from "@/lib/flow-items/player-comps-store"
import { fetchMflPlayerCompsDefault } from "@/lib/flow-items/player-comps-default"

const row = { overall: 70, position_group: "MID", sales: 9, median_usd: 4, p25_usd: 3, p75_usd: 5, last_sale_at: "t", mean_usd: 4, p10_usd: 2, p90_usd: 6 }
const ageRow = { overall: 70, age_band: 2, sales: 6, median_usd: 9, p25_usd: 8, p75_usd: 11, last_sale_at: "t", mean_usd: 9, p10_usd: 7, p90_usd: 12 }
const comps = () => ({ all: [row], fresh: [row], nonFresh: [row], freshByAge: [ageRow] })
const payload = (o: Record<string, unknown> = {}) => ({ comps: comps(), days: 30, fetchedAt: "2026-12-26T22:00:00.000Z", ...o })

beforeEach(() => {
  snap.value = null
  snap.hang = false
  snap.throws = false
  snap.keys.length = 0
  live.fn.mockReset()
})

describe("parseStoredPlayerComps: a complete ladder or nothing", () => {
  it("takes a complete stored ladder as it is", () => {
    expect(parseStoredPlayerComps(payload())).toEqual(comps())
  })

  it("an age ladder with no rows is still a complete read (few fresh pulls is a market state)", () => {
    expect(parseStoredPlayerComps(payload({ comps: { ...comps(), freshByAge: [] } }))).toMatchObject({ freshByAge: [] })
  })

  it.each([
    ["nothing", null],
    ["a string", "x"],
    ["another window", payload({ days: 7 })],
    ["no read time", payload({ fetchedAt: null })],
    ["an unreadable read time", payload({ fetchedAt: "soon" })],
    ["no ladders", payload({ comps: null })],
    ["a missing main ladder", payload({ comps: { ...comps(), all: undefined } })],
    ["a missing fresh ladder", payload({ comps: { ...comps(), fresh: undefined } })],
    ["a missing non-fresh ladder", payload({ comps: { ...comps(), nonFresh: undefined } })],
    ["a missing age ladder", payload({ comps: { ...comps(), freshByAge: undefined } })],
    ["an EMPTY main ladder", payload({ comps: { ...comps(), all: [] } })],
    ["a row that is not an object", payload({ comps: { ...comps(), all: [row, 5] } })],
    ["a row without a rating", payload({ comps: { ...comps(), fresh: [{ ...row, overall: undefined }] } })],
    ["a row with a text price", payload({ comps: { ...comps(), nonFresh: [{ ...row, median_usd: "4" }] } })],
    ["a row whose sales are not a number", payload({ comps: { ...comps(), all: [{ ...row, sales: null }] } })],
    ["an age row without its age band", payload({ comps: { ...comps(), freshByAge: [{ ...ageRow, age_band: undefined }] } })],
    ["a rating row without its position field", payload({ comps: { ...comps(), all: [{ overall: 70, sales: 9, median_usd: 4 }] } })],
  ])("%s is no stored copy", (_name, value) => {
    expect(parseStoredPlayerComps(value)).toBeNull()
  })

  it("a null position group is a real row (the ladder has rows for all positions together)", () => {
    expect(parseStoredPlayerComps(payload({ comps: { ...comps(), all: [{ ...row, position_group: null }] } }))).not.toBeNull()
  })
})

describe("readStoredPlayerComps", () => {
  it("reads its own row, with the row's age and staleness", async () => {
    snap.value = { payload: payload(), ageMs: 12 * 60_000, stale: false, refreshedAt: "x" }
    expect(await readStoredPlayerComps()).toEqual({ value: comps(), ageMs: 12 * 60_000, stale: false })
    expect(snap.keys).toEqual([PLAYER_COMPS_BOARD_KEY])
    expect(PLAYER_COMPS_BOARD_KEY).toBe("mfl-player-comps")
  })

  it("carries stale through: the caller decides what a stale copy may stand in for", async () => {
    snap.value = { payload: payload(), ageMs: 3 * 60 * 60_000, stale: true, refreshedAt: "x" }
    expect(await readStoredPlayerComps()).toMatchObject({ stale: true, ageMs: 3 * 60 * 60_000 })
  })

  it("no row, a malformed row and a throwing read are all 'no stored copy'", async () => {
    expect(await readStoredPlayerComps()).toBeNull()
    snap.value = { payload: payload({ comps: { ...comps(), all: [] } }), ageMs: 1, stale: false, refreshedAt: "x" }
    expect(await readStoredPlayerComps()).toBeNull()
    snap.throws = true
    expect(await readStoredPlayerComps()).toBeNull()
  })

  it("a stored read that hangs is given up after its bound, so the live read still gets its turn", async () => {
    vi.useFakeTimers()
    try {
      snap.hang = true
      let settled: unknown = "pending"
      const p = readStoredPlayerComps().then((v) => (settled = v))
      await vi.advanceTimersByTimeAsync(PLAYER_COMPS_STORE_TIMEOUT_MS - 1)
      expect(settled).toBe("pending")
      await vi.advanceTimersByTimeAsync(2)
      await p
      expect(settled).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("the bounds are the ones the comments state", () => {
    expect(PLAYER_COMPS_STORED_DAYS).toBe(30)
    expect(PLAYER_COMPS_STALE_CEILING_MS).toBe(6 * 60 * 60_000)
    expect(PLAYER_COMPS_STORE_TIMEOUT_MS).toBeLessThan(8_000)
  })
})

describe("fetchMflPlayerCompsDefault: only a complete database read is stored", () => {
  const readAt = Date.parse("2026-12-26T22:37:00.000Z")

  it("a complete read is stored with the time the database was asked, and what it stores reads back", async () => {
    live.fn.mockResolvedValue({ read: { ok: true, value: comps() }, complete: true, readAt })
    const r = await fetchMflPlayerCompsDefault()
    // The 30-day window; called with no wait of its own, it passes none on (2026-12-27: the job names one).
    expect(live.fn).toHaveBeenCalledWith(30, expect.any(Function), { timeoutMs: undefined })
    expect(r).toEqual({ payload: { comps: comps(), days: 30, fetchedAt: "2026-12-26T22:37:00.000Z" }, ok: true, rowCount: 4 })
    // Round trip: the writer's payload is exactly what the reader accepts.
    expect(parseStoredPlayerComps(JSON.parse(JSON.stringify(r.payload)))).toEqual(comps())
  })

  it("a read without the age ladder is NOT stored (it would price fresh pulls as old for an hour)", async () => {
    live.fn.mockResolvedValue({ read: { ok: true, value: { ...comps(), freshByAge: [] } }, complete: false, readAt })
    const r = await fetchMflPlayerCompsDefault()
    expect(r.ok).toBe(false)
    expect(r.payload).toEqual({ comps: null, days: 30, fetchedAt: null })
    expect(r.error).toContain("age ladder")
  })

  it("a failed read is not stored and carries its reason for the job's record", async () => {
    live.fn.mockResolvedValue({ read: { ok: false, error: "statement timeout" }, complete: false, readAt })
    expect(await fetchMflPlayerCompsDefault()).toEqual({ payload: { comps: null, days: 30, fetchedAt: null }, ok: false, rowCount: null, error: "statement timeout" })
  })

  it("an empty main ladder is not stored", async () => {
    live.fn.mockResolvedValue({ read: { ok: true, value: { ...comps(), all: [] } }, complete: true, readAt })
    const r = await fetchMflPlayerCompsDefault()
    expect(r.ok).toBe(false)
    expect(r.payload.comps).toBeNull()
  })

  it("a reader that throws is a failed warm, not a crash", async () => {
    live.fn.mockRejectedValue(new Error("boom"))
    expect(await fetchMflPlayerCompsDefault()).toMatchObject({ ok: false, error: "boom", rowCount: null })
  })
})
