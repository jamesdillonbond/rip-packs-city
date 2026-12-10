// 2026-12-09: player-stats-sync lost 2 of 8 stat chunks on both the NFL and NBA legs to a single
// "fetch failed" on the POST to our own route. The chunk write is an idempotent upsert, so the
// runner now retries it — but ONLY on a network error raised before any HTTP answer.
import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { isNetworkError, retryOnNetworkError } from "../scripts/lib/espn-player-stats.mjs"

const fetchFailed = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } })
const noSleep = async () => {}

describe("isNetworkError", () => {
  it("is true for undici's fetch failed TypeError", () => {
    expect(isNetworkError(fetchFailed())).toBe(true)
  })
  it("is false for an HTTP failure the route answered", () => {
    expect(isNetworkError(new Error("route POST: HTTP 500 upsert: boom"))).toBe(false)
  })
  it("is false for our own deadline (AbortSignal.timeout) and for an abort", () => {
    const t = new Error("The operation was aborted due to timeout")
    t.name = "TimeoutError"
    const a = new Error("aborted")
    a.name = "AbortError"
    expect(isNetworkError(t)).toBe(false)
    expect(isNetworkError(a)).toBe(false)
  })
  it("is false for an unrelated TypeError (a code bug must not be retried)", () => {
    expect(isNetworkError(new TypeError("Cannot read properties of undefined (reading 'upserted')"))).toBe(false)
    expect(isNetworkError("fetch failed")).toBe(false)
  })
})

describe("retryOnNetworkError", () => {
  it("returns the first success after network failures", async () => {
    let n = 0
    const r = await retryOnNetworkError(
      async () => {
        n++
        if (n < 3) throw fetchFailed()
        return { upserted: 40 }
      },
      { sleep: noSleep },
    )
    expect(r).toEqual({ upserted: 40 })
    expect(n).toBe(3)
  })

  it("does NOT retry an HTTP error: one call, the error surfaces", async () => {
    let n = 0
    await expect(
      retryOnNetworkError(
        async () => {
          n++
          throw new Error("route POST: HTTP 500")
        },
        { sleep: noSleep },
      ),
    ).rejects.toThrow("HTTP 500")
    expect(n).toBe(1)
  })

  it("gives up after the attempt limit and surfaces the network error (so the chunk still counts as not landed)", async () => {
    let n = 0
    await expect(
      retryOnNetworkError(
        async () => {
          n++
          throw fetchFailed()
        },
        { attempts: 3, sleep: noSleep },
      ),
    ).rejects.toThrow("fetch failed")
    expect(n).toBe(3)
  })

  it("backs off linearly between attempts", async () => {
    const waits: number[] = []
    await retryOnNetworkError(
      async (i: number) => {
        if (i < 3) throw fetchFailed()
        return 1
      },
      { delayMs: 100, sleep: async (ms: number) => void waits.push(ms) },
    )
    expect(waits).toEqual([100, 200])
  })
})

describe("the runner retries only the idempotent chunk upsert", () => {
  const src = readFileSync(join(__dirname, "..", "scripts", "sync-player-stats.mjs"), "utf8")
  it("wraps the rows/touched chunk POST", () => {
    expect(src).toMatch(/retryOnNetworkError\(\(\) => routePost\(\{ league, rows, touched \}\)\)/)
  })
  it("never wraps the final run POST (not idempotent: it writes the terminal pipeline_runs row)", () => {
    expect(src).not.toMatch(/retryOnNetworkError\([^)]*final/)
    expect((src.match(/retryOnNetworkError\(/g) ?? []).length).toBe(1)
  })
})
