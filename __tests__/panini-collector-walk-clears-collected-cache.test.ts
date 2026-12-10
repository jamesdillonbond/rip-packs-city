// 2026-12-09: Panini's collection-details page keeps the cards it loaded in sessionStorage under
// `collected_data`, and while that key is present the NEXT collection-details page in the same
// tab does not send userCollectedNftsV2 at all. The collector walk removes that one key before
// every collection navigation (scripts/panini-collector-walk.mjs → forgetCollectedCache).
//
// These tests run the helper against a fake page whose evaluate() executes the callback over a
// fake sessionStorage, so they prove: the right key goes, nothing else is touched, and a tab
// that throws or never answers cannot stall or fail the walk.
import { afterEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { PANINI_COLLECTED_CACHE_KEY, forgetCollectedCache } from "../scripts/panini-collector-walk.mjs"

type Store = Map<string, string>

function fakePage(store: Store, opts: { throwInPage?: boolean; reject?: boolean; hang?: boolean } = {}) {
  return {
    evaluate: (fn: (key: string) => unknown, arg: string) => {
      if (opts.hang) return new Promise(() => {})
      if (opts.reject) return Promise.reject(new Error("Target page, context or browser has been closed"))
      const sessionStorage = {
        removeItem: (k: string) => {
          if (opts.throwInPage) throw new Error("SecurityError: access denied")
          store.delete(k)
        },
      }
      const g = globalThis as unknown as { window?: unknown }
      const prev = g.window
      g.window = { sessionStorage }
      try {
        return Promise.resolve(fn(arg))
      } finally {
        g.window = prev
      }
    },
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe("forgetCollectedCache", () => {
  it("removes exactly Panini's collected_data key and leaves every other key alone", async () => {
    expect(PANINI_COLLECTED_CACHE_KEY).toBe("collected_data")
    const store: Store = new Map([
      ["collected_data", '{"items":[{"year":2021}]}'],
      ["networkErrorCount", "0"],
      ["auth_token", "keep-me"],
    ])
    const ok = await forgetCollectedCache(fakePage(store))
    expect(ok).toBe(true)
    expect(store.has("collected_data")).toBe(false)
    expect([...store.keys()].sort()).toEqual(["auth_token", "networkErrorCount"])
  })

  it("is a no-op that still reports success when the key is absent (the first page after the profile)", async () => {
    const store: Store = new Map([["networkErrorCount", "0"]])
    expect(await forgetCollectedCache(fakePage(store))).toBe(true)
    expect([...store.keys()]).toEqual(["networkErrorCount"])
  })

  it("never throws when storage access throws inside the page", async () => {
    const store: Store = new Map([["collected_data", "x"]])
    await expect(forgetCollectedCache(fakePage(store, { throwInPage: true }))).resolves.toBe(false)
  })

  it("never throws when the tab is gone", async () => {
    await expect(forgetCollectedCache(fakePage(new Map(), { reject: true }))).resolves.toBe(false)
  })

  it("gives up after 5 s on a tab that never answers, so the walk cannot hang on it", async () => {
    vi.useFakeTimers()
    const p = forgetCollectedCache(fakePage(new Map(), { hang: true }))
    await vi.advanceTimersByTimeAsync(5_000)
    await expect(p).resolves.toBe(false)
  })
})

describe("the walk clears the cache before EVERY collection navigation", () => {
  it("calls forgetCollectedCache immediately before the per-collection waiter and goto", () => {
    const src = readFileSync(join(__dirname, "..", "scripts", "panini-collector-walk.mjs"), "utf8")
    const gotos = [...src.matchAll(/await page\.goto\(collectionDetailsUrl\(/g)]
    expect(gotos.length).toBe(1)
    const before = src.slice(Math.max(0, gotos[0].index! - 400), gotos[0].index!)
    const clear = before.lastIndexOf("await forgetCollectedCache(page)")
    const waiter = before.lastIndexOf('nextAnswer("cards"')
    expect(clear).toBeGreaterThan(-1)
    expect(waiter).toBeGreaterThan(clear)
  })
})
