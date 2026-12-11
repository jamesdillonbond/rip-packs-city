// The Candy market board is read from a stored copy ONLY while its refresh stamp
// is fresh (2026-12-11, migration 20261211152643).
//
// The stored copy answers whether or not its refresh is still running, so the
// property pinned here is the fallback: every way of not knowing the copy is
// fresh — no stamp, an unreadable stamp, a malformed one, an old one, one from
// the future, a read that throws — answers the LIVE view, which is what the
// route read before the copy existed. A stale board is never served.
import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/api/bounded-read", () => ({
  boundedRead: async (p: PromiseLike<unknown>) => p,
}))

import {
  CANDY_LIVE_SOURCE,
  CANDY_STORED_BOARD_MAX_AGE_MS,
  CANDY_STORED_BOARD_STAMP,
  CANDY_STORED_SOURCE,
  candyMarketBoardSource,
  candyStoredBoardFresh,
} from "@/lib/candy/stored-market-board"

const NOW = Date.parse("2026-12-11T15:30:00.000Z")
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString()

function dbAnswering(result: unknown, seen: string[] = []) {
  return {
    from(table: string) {
      seen.push(table)
      return { select: () => ({ limit: () => Promise.resolve(result) }) }
    },
  }
}

describe("candyStoredBoardFresh", () => {
  it("is true only inside the window", () => {
    expect(candyStoredBoardFresh(iso(0), NOW)).toBe(true)
    expect(candyStoredBoardFresh(iso(CANDY_STORED_BOARD_MAX_AGE_MS - 1000), NOW)).toBe(true)
    expect(candyStoredBoardFresh(iso(CANDY_STORED_BOARD_MAX_AGE_MS), NOW)).toBe(false)
    expect(candyStoredBoardFresh(iso(24 * 3600_000), NOW)).toBe(false)
  })
  // The refresh is hourly (:31). The limit must outlast one refresh interval, or
  // the stored copy is abandoned minutes before each refresh, and must not
  // outlast two, or a board that missed a refresh keeps answering.
  it("the limit sits between one and two hourly refreshes", () => {
    expect(CANDY_STORED_BOARD_MAX_AGE_MS).toBeGreaterThan(60 * 60_000)
    expect(CANDY_STORED_BOARD_MAX_AGE_MS).toBeLessThan(120 * 60_000)
  })
  it("a stamp from the future is not fresh (beyond a minute of clock skew)", () => {
    expect(candyStoredBoardFresh(iso(-30_000), NOW)).toBe(true)
    expect(candyStoredBoardFresh(iso(-5 * 60_000), NOW)).toBe(false)
  })
  it("anything that is not a parseable time is not fresh", () => {
    for (const v of [null, undefined, "", "soon", 0, NOW, {}, []]) expect(candyStoredBoardFresh(v, NOW)).toBe(false)
  })
})

describe("candyMarketBoardSource", () => {
  it("a fresh stamp answers the stored copy, and reads the stamp relation to learn it", async () => {
    const seen: string[] = []
    const src = await candyMarketBoardSource(dbAnswering({ data: [{ refreshed_at: iso(60_000) }], error: null }, seen), NOW)
    expect(src).toEqual(CANDY_STORED_SOURCE)
    expect(src.table).toBe("mv_candy_market_board")
    expect(src.propertyRpc).toBe("candy_market_board_stored_for_property")
    // the "# Listed" count comes from the copy refreshed in the same transaction
    expect(src.listedCountTable).toBe("mv_candy_listing_floor")
    expect(seen).toEqual([CANDY_STORED_BOARD_STAMP])
  })
  it.each([
    ["an old stamp", { data: [{ refreshed_at: iso(2 * 3600_000) }], error: null }],
    ["no stamp row", { data: [], error: null }],
    ["a null body", { data: null, error: null }],
    ["a failed stamp read", { data: null, error: { message: "canceling statement due to statement timeout" } }],
    ["a failed read that still carries a fresh row", { data: [{ refreshed_at: iso(0) }], error: { message: "x" } }],
    ["a malformed stamp", { data: [{ refreshed_at: "yesterday" }], error: null }],
  ])("%s answers the live view", async (_name, result) => {
    const src = await candyMarketBoardSource(dbAnswering(result), NOW)
    expect(src).toEqual(CANDY_LIVE_SOURCE)
    expect(src.table).toBe("candy_market_board")
    expect(src.propertyRpc).toBe("candy_market_board_for_property")
    expect(src.listedCountTable).toBe("candy_listing_floor")
  })
  it("a stamp read that throws answers the live view", async () => {
    const db = { from() { throw new Error("boom") } }
    expect(await candyMarketBoardSource(db, NOW)).toEqual(CANDY_LIVE_SOURCE)
  })
})
