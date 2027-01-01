// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { forgetFirstRead, recallFirstRead, rememberFirstRead } from "@/lib/wallet-search/first-read-memory"

beforeEach(() => sessionStorage.clear())
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

describe("first-read memory", () => {
  it("recalls by collection and wallet, whatever the username's case, until forgotten", () => {
    rememberFirstRead("nfl-all-day", "Crypto_moon", 8945)
    expect(recallFirstRead("nfl-all-day", "crypto_moon")).toEqual({ total: 8945 })
    expect(recallFirstRead("nba-top-shot", "crypto_moon")).toBeNull()
    forgetFirstRead("nfl-all-day", "crypto_moon")
    expect(recallFirstRead("nfl-all-day", "crypto_moon")).toBeNull()
  })
  it("an unknown count stays unknown", () => {
    rememberFirstRead("nfl-all-day", "a", null)
    expect(recallFirstRead("nfl-all-day", "a")).toEqual({ total: null })
  })
  it("expires with the longest possible read, and ignores a broken entry", () => {
    vi.useFakeTimers()
    rememberFirstRead("nfl-all-day", "a", 5)
    vi.advanceTimersByTime(12 * 60_000)
    expect(recallFirstRead("nfl-all-day", "a")).toBeNull()
    for (const bad of ["{", "null", "{}"]) {
      sessionStorage.setItem("rpc_first_read:nfl-all-day:a", bad)
      expect(recallFirstRead("nfl-all-day", "a")).toBeNull()
    }
  })
  it("never throws when storage is blocked", () => {
    for (const m of ["getItem", "setItem", "removeItem"] as const) vi.spyOn(Storage.prototype, m).mockImplementation(() => { throw new Error("blocked") })
    expect(() => rememberFirstRead("c", "w", 1)).not.toThrow()
    expect(() => forgetFirstRead("c", "w")).not.toThrow()
    expect(recallFirstRead("c", "w")).toBeNull()
  })
})
