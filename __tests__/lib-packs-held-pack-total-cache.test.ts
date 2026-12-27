import { describe, it, expect, vi, afterEach } from "vitest"

// next/server's after(): recorded here, and made to throw on demand (outside a request it throws).
const nextServer = vi.hoisted(() => ({ kept: [] as Array<() => unknown>, throws: false }))
vi.mock("next/server", () => ({
  after: (fn: () => unknown) => {
    if (nextServer.throws) throw new Error("`after` was called outside a request scope")
    nextServer.kept.push(fn)
  },
}))

import { CACHE_FRESH_MS, CACHE_HEAVY_FRESH_MS, CACHE_STALE_OK_MS, HEAVY_WALLET_PACKS, STALE_ANSWER_WAIT_MS, failedLiveReadNote, isHeavyWallet, pickHeldValue, readHeldPackTotal, slowLiveReadNote } from "@/lib/packs/held-pack-total"

// wallet_pack_value_cache (2026-11-22, inbox 2026-11-22T0440Z): the biggest pack wallets take ~19 s
// and hit the function's 20 s ceiling. Pins: a fresh cache row is served without a live read; a
// stale row is refreshed live and the success is written back; a failed live read falls back to a
// row up to 24 h old; older than that, or no row, the wallet is a failed read — never $0.

const NOW = Date.parse("2026-11-22T17:00:00Z")
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const V = (usd: number) => ({ count: 2, listed_count: 2, floor_ask_usd: usd, capped_ask_count: 2, capped_ask_usd: usd, unreferenced_ask_count: 0 })

function fakeSb(cacheRows: unknown[], live: Record<string, unknown>) {
  const upserts: unknown[] = []
  const rpcs: string[] = []
  const sb = {
    from: () => ({
      select: () => ({ in: () => Promise.resolve({ data: cacheRows, error: null }) }),
      upsert: (row: unknown) => { upserts.push(row); return Promise.resolve({ error: null }) },
    }),
    rpc: (_f: string, a: { p_wallet: string }) => {
      rpcs.push(a.p_wallet)
      const r = live[a.p_wallet]
      return Promise.resolve(r === undefined ? { data: null, error: { message: "57014" } } : { data: r, error: null })
    },
  }
  return { sb, upserts, rpcs }
}

describe("pickHeldValue", () => {
  const row = (age: number) => ({ wallet_addr: "w", value: V(10), computed_at: ago(age) })
  it("serves a fresh row without a live read, never a stale one", () => {
    expect(pickHeldValue(row(CACHE_FRESH_MS - 1000), "skipped", NOW)).toEqual(V(10))
    expect(pickHeldValue(row(CACHE_FRESH_MS + 1000), "skipped", NOW)).toBeNull()
    expect(pickHeldValue(undefined, "skipped", NOW)).toBeNull()
  })
  it("prefers a live answer; on a failed live read falls back up to 24 h, then gives up", () => {
    expect(pickHeldValue(row(CACHE_FRESH_MS + 1000), V(12), NOW)).toEqual(V(12))
    expect(pickHeldValue(row(CACHE_STALE_OK_MS - 1000), null, NOW)).toEqual(V(10))
    expect(pickHeldValue(row(CACHE_STALE_OK_MS + 1000), null, NOW)).toBeNull()
  })
})

describe("readHeldPackTotal with the cache", () => {
  it("fresh row: no live read; stale row: live read + write-back; failed live: stale fallback; nothing: failed", async () => {
    const { sb, upserts, rpcs } = fakeSb([
      { wallet_addr: "0xfresh", value: V(100), computed_at: ago(5 * 60 * 1000) },
      { wallet_addr: "0xstale", value: V(50), computed_at: ago(2 * 3600 * 1000) },
      { wallet_addr: "0xwhale", value: V(20000), computed_at: ago(3 * 3600 * 1000) },
      { wallet_addr: "0xjunk", value: null, computed_at: "not a date" },
    ], { "0xstale": V(60) })
    const t = await readHeldPackTotal(sb, ["0xfresh", "0xstale", "0xwhale", "0xnone", "0xjunk"], "test", NOW)
    expect(rpcs.sort()).toEqual(["0xjunk", "0xnone", "0xstale", "0xwhale"])
    expect(upserts).toEqual([{ wallet_addr: "0xstale", value: V(60), computed_at: new Date(NOW).toISOString() }])
    expect(t).toEqual({ held: 6, listed: 6, lowAskUsd: 20160, unpriced: 0, walletsFailed: 2, byWallet: { "0xnone": null, "0xjunk": null } })
  })
  it("a failed cache read is an empty cache, not an error", async () => {
    const sb = {
      from: () => ({ select: () => ({ in: () => Promise.reject(new Error("cache down")) }), upsert: () => Promise.reject(new Error("x")) }),
      rpc: () => Promise.resolve({ data: V(5), error: null }),
    }
    expect(await readHeldPackTotal(sb, ["0xa"], "test", NOW)).toEqual({ held: 2, listed: 2, lowAskUsd: 5, unpriced: 0, walletsFailed: 0, byWallet: {} })
  })
})

// 2026-12-07: a heavy wallet's live read cannot finish under the 20 s ceiling (44 timeouts in 24 h,
// each followed by the stale fallback anyway). Its row is fresh for 90 min; a light wallet keeps 30.
describe("heavy wallets (2026-12-07)", () => {
  const H = (usd: number) => ({ ...V(usd), count: HEAVY_WALLET_PACKS })
  const row = (v: ReturnType<typeof V>, age: number) => ({ wallet_addr: "w", value: v, computed_at: ago(age) })
  it("isHeavyWallet reads the cached row's own pack count", () => {
    expect(isHeavyWallet(row(H(1), 0))).toBe(true)
    expect(isHeavyWallet(row({ ...V(1), count: HEAVY_WALLET_PACKS - 1 }, 0))).toBe(false)
    expect(isHeavyWallet(undefined)).toBe(false)
    expect(isHeavyWallet({ wallet_addr: "w", value: { count: "lots" } as never, computed_at: ago(0) })).toBe(false)
  })
  it("a heavy row is fresh up to 90 min; a light row of the same age is not", () => {
    expect(CACHE_HEAVY_FRESH_MS).toBeGreaterThan(CACHE_FRESH_MS)
    expect(pickHeldValue(row(H(10), 60 * 60 * 1000), "skipped", NOW)).toEqual(H(10))
    expect(pickHeldValue(row(H(10), CACHE_HEAVY_FRESH_MS + 1000), "skipped", NOW)).toBeNull()
    expect(pickHeldValue(row(V(10), 60 * 60 * 1000), "skipped", NOW)).toBeNull()
  })
  it("readHeldPackTotal: no live read for a heavy wallet within 90 min; a live read past it and for a light one", async () => {
    const { sb, rpcs } = fakeSb([
      { wallet_addr: "0xwhale", value: H(500), computed_at: ago(60 * 60 * 1000) },
      { wallet_addr: "0xoldwhale", value: H(400), computed_at: ago(CACHE_HEAVY_FRESH_MS + 60 * 1000) },
      { wallet_addr: "0xlight", value: V(5), computed_at: ago(60 * 60 * 1000) },
    ], {})
    const t = await readHeldPackTotal(sb, ["0xwhale", "0xoldwhale", "0xlight"], "test", NOW)
    expect(rpcs.sort()).toEqual(["0xlight", "0xoldwhale"])
    // the failed live reads still fall back to their rows (< 24 h): nothing is $0, nothing failed
    expect(t.walletsFailed).toBe(0)
    expect(t.lowAskUsd).toBe(905)
  })
})

describe("readHeldPackTotal per-collection split (2026-11-25)", () => {
  it("keys each wallet's split by address; a failed wallet is null, a pre-split answer is absent", async () => {
    const split = { ...V(30), by_collection: { "ts-uuid": { packs: 2, capped_ask_n: 2, capped_ask_usd: 30 } } }
    const { sb } = fakeSb([
      { wallet_addr: "0xold", value: V(5), computed_at: new Date(NOW - 60 * 1000).toISOString() },
    ], { "0xnew": split })
    const t = await readHeldPackTotal(sb, ["0xnew", "0xold", "0xdead"], "test", NOW)
    expect(t.byWallet).toEqual({ "0xnew": { "ts-uuid": { packs: 2, listed: 2, usd: 30 } }, "0xdead": null })
  })
})

// 2026-12-26: 18 statement timeouts in 23 hours on /api/public/wallet-packs and the logged line could
// not say which wallet, or whether the visitor still got a number. One context line per failed live read.
describe("a failed live read says which wallet and what was answered", () => {
  afterEach(() => { vi.restoreAllMocks() })
  const row = (addr: string, count: number, ageMs: number) => ({ wallet_addr: addr, value: { ...V(10), count }, computed_at: ago(ageMs) })

  it("the note names the wallet, the cached row's pack count and age, and the outcome", () => {
    expect(failedLiveReadNote("0xabc", row("0xabc", 512, 47 * 60_000), true, NOW))
      .toBe("live pack value read failed for 0xabc: cached row 512 packs, 47 min old; answered from the cached row")
    expect(failedLiveReadNote("0xabc", row("0xabc", 1864, 2207 * 60_000), false, NOW))
      .toBe("live pack value read failed for 0xabc: cached row 1864 packs, 2207 min old; answered nothing (wallet counted as not read)")
    expect(failedLiveReadNote("0xabc", undefined, false, NOW))
      .toBe("live pack value read failed for 0xabc: no cached row; answered nothing (wallet counted as not read)")
    // a cached row whose value carries no count is said so, never printed as NaN or 0 packs
    expect(failedLiveReadNote("0xabc", { wallet_addr: "0xabc", value: {} as never, computed_at: ago(60_000) }, true, NOW))
      .toBe("live pack value read failed for 0xabc: cached row with no pack count, 1 min old; answered from the cached row")
  })

  it("readHeldPackTotal logs one warn line per failed live read, and none for a fresh row or a live success", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const { sb } = fakeSb([
      row("0xfresh", 3, 5 * 60_000),
      row("0xstale", 4, 2 * 3600_000),
      row("0xcovered", 600, 3 * 3600_000),
      row("0xtooold", 700, CACHE_STALE_OK_MS + 60_000),
    ], { "0xstale": V(60) })
    const t = await readHeldPackTotal(sb, ["0xfresh", "0xstale", "0xcovered", "0xtooold", "0xnone"], "api/x", NOW)
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("live pack value read failed")).sort()
    expect(lines).toEqual([
      "[api/x] live pack value read failed for 0xcovered: cached row 600 packs, 180 min old; answered from the cached row",
      "[api/x] live pack value read failed for 0xnone: no cached row; answered nothing (wallet counted as not read)",
      `[api/x] live pack value read failed for 0xtooold: cached row 700 packs, ${Math.round((CACHE_STALE_OK_MS + 60_000) / 60_000)} min old; answered nothing (wallet counted as not read)`,
    ])
    // the outcome in the line matches the answer: two wallets not read, one covered by its row
    expect(t.walletsFailed).toBe(2)
    expect(t.byWallet?.["0xtooold"]).toBeNull()
    expect(t.byWallet?.["0xnone"]).toBeNull()
    // the context line is a warning: it must not add to the error count the wrapper's own line makes
    expect(error.mock.calls.map((c) => String(c[0])).some((l) => l.includes("live pack value read failed for"))).toBe(false)
  })
})

// 2026-12-27: 22 live reads failed at the function's 20 s ceiling in 22 h on /api/public/wallet-packs
// and 14 of them were then answered from the cached row: the same number, 20 s late. With a cached
// row under 24 h old the visitor now waits STALE_ANSWER_WAIT_MS at most; the read goes on behind the
// response and still refreshes the cache when it finishes.
describe("a slow live read is answered from the cached row after a bounded wait (2026-12-27)", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); nextServer.kept.length = 0; nextServer.throws = false })
  const row = (addr: string, count: number, ageMs: number, usd = 10) => ({ wallet_addr: addr, value: { ...V(usd), count }, computed_at: ago(ageMs) })

  /** A database whose live read for each wallet settles only when the test says so. */
  function slowSb(cacheRows: unknown[]) {
    const upserts: Array<{ wallet_addr: string }> = []
    const settle = new Map<string, (r: { data: unknown; error: unknown }) => void>()
    const sb = {
      from: () => ({
        select: () => ({ in: () => Promise.resolve({ data: cacheRows, error: null }) }),
        upsert: (r: { wallet_addr: string }) => { upserts.push(r); return Promise.resolve({ error: null }) },
      }),
      rpc: (_f: string, a: { p_wallet: string }) => new Promise((resolve) => { settle.set(a.p_wallet, resolve) }),
    }
    return { sb, upserts, settle }
  }
  const warnLines = (warn: ReturnType<typeof vi.spyOn>) => warn.mock.calls.map((c: unknown[]) => String(c[0]))
  const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }

  it("the note names the wallet, the wait, the cached row's pack count and age", () => {
    expect(slowLiveReadNote("0xabc", row("0xabc", 912, 95 * 60_000), 5000, NOW))
      .toBe("live pack value read for 0xabc still running after 5000 ms: answered from the cached row (912 packs, 95 min old); the read goes on and refreshes the cache if it finishes")
    expect(slowLiveReadNote("0xabc", { wallet_addr: "0xabc", value: {} as never, computed_at: ago(60_000) }, 5000, NOW))
      .toContain("answered from the cached row (no pack count, 1 min old)")
  })

  it("the wait is five seconds: not answered at 4,999 ms, answered from the cached row at 5,000", async () => {
    vi.useFakeTimers()
    vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(STALE_ANSWER_WAIT_MS).toBe(5000)
    const { sb } = slowSb([row("0xslow", 912, 95 * 60_000, 77)])
    let answer: Awaited<ReturnType<typeof readHeldPackTotal>> | undefined
    void readHeldPackTotal(sb, ["0xslow"], "api/x", NOW).then((t) => { answer = t })
    await vi.advanceTimersByTimeAsync(4999)
    expect(answer).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(answer).toMatchObject({ held: 912, lowAskUsd: 77, walletsFailed: 0 })
  })

  it("the read goes on behind the response and a late success is written to the cache, with no failure line", async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const { sb, upserts, settle } = slowSb([row("0xslow", 912, 95 * 60_000, 77)])
    const t = readHeldPackTotal(sb, ["0xslow"], "api/x", NOW)
    await vi.advanceTimersByTimeAsync(STALE_ANSWER_WAIT_MS)
    expect((await t).lowAskUsd).toBe(77)
    expect(upserts).toEqual([])
    // kept alive past the response: one callback, and it returns the read itself
    expect(nextServer.kept).toHaveLength(1)
    const kept = nextServer.kept[0]()
    expect(kept).toBeInstanceOf(Promise)
    settle.get("0xslow")!({ data: { ...V(80), count: 915 }, error: null })
    await kept
    expect(upserts).toEqual([{ wallet_addr: "0xslow", value: { ...V(80), count: 915 }, computed_at: new Date(NOW).toISOString() }])
    expect(warnLines(warn)).toEqual([
      "[api/x] live pack value read for 0xslow still running after 5000 ms: answered from the cached row (912 packs, 95 min old); the read goes on and refreshes the cache if it finishes",
    ])
  })

  it("a late FAILURE is logged once as answered from the cached row, never as answered nothing, and writes no cache row", async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
    const { sb, upserts, settle } = slowSb([row("0xslow", 912, 95 * 60_000)])
    const t = readHeldPackTotal(sb, ["0xslow"], "api/x", NOW)
    await vi.advanceTimersByTimeAsync(STALE_ANSWER_WAIT_MS)
    expect((await t).walletsFailed).toBe(0)
    settle.get("0xslow")!({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } })
    await nextServer.kept[0]()
    expect(upserts).toEqual([])
    const failed = warnLines(warn).filter((l: string) => l.includes("live pack value read failed"))
    expect(failed).toEqual(["[api/x] live pack value read failed for 0xslow: cached row 912 packs, 95 min old; answered from the cached row"])
    expect(warnLines(warn).some((l: string) => l.includes("answered nothing"))).toBe(false)
  })

  it("with NO usable cached row the whole read is waited for: no early answer, no $0, no kept callback", async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const { sb, settle } = slowSb([row("0xtooold", 700, CACHE_STALE_OK_MS + 60_000)])
    let answer: Awaited<ReturnType<typeof readHeldPackTotal>> | undefined
    void readHeldPackTotal(sb, ["0xtooold", "0xnone"], "api/x", NOW).then((t) => { answer = t })
    await vi.advanceTimersByTimeAsync(STALE_ANSWER_WAIT_MS * 3)
    expect(answer).toBeUndefined()
    expect(nextServer.kept).toHaveLength(0)
    expect(warnLines(warn).filter((l: string) => l.includes("still running"))).toEqual([])
    settle.get("0xtooold")!({ data: { ...V(31), count: 701 }, error: null })
    settle.get("0xnone")!({ data: { ...V(4), count: 3 }, error: null })
    await vi.advanceTimersByTimeAsync(0)
    expect(answer).toMatchObject({ held: 704, lowAskUsd: 35, walletsFailed: 0 })
  })

  it("a live read that answers inside the wait is the answer: no cached row served, no line, no timer left", async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const { sb, upserts, settle } = slowSb([row("0xquick", 4, 2 * 3600_000, 50)])
    let answer: Awaited<ReturnType<typeof readHeldPackTotal>> | undefined
    void readHeldPackTotal(sb, ["0xquick"], "api/x", NOW).then((t) => { answer = t })
    await vi.advanceTimersByTimeAsync(STALE_ANSWER_WAIT_MS - 1)
    settle.get("0xquick")!({ data: { ...V(60), count: 5 }, error: null })
    await vi.advanceTimersByTimeAsync(0)
    expect(answer).toMatchObject({ held: 5, lowAskUsd: 60, walletsFailed: 0 })
    expect(upserts).toHaveLength(1)
    expect(nextServer.kept).toHaveLength(0)
    expect(warnLines(warn)).toEqual([])
    // the wait's own timer is cleared, so nothing holds the function open after the answer
    expect(vi.getTimerCount()).toBe(0)
  })

  it("one slow wallet does not hold back, or change, a quick one in the same request", async () => {
    vi.useFakeTimers()
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const { sb, settle } = slowSb([row("0xslow", 912, 95 * 60_000, 77), row("0xquick", 4, 2 * 3600_000, 50)])
    let answer: Awaited<ReturnType<typeof readHeldPackTotal>> | undefined
    void readHeldPackTotal(sb, ["0xslow", "0xquick"], "api/x", NOW).then((t) => { answer = t })
    await flush()
    settle.get("0xquick")!({ data: { ...V(60), count: 5 }, error: null })
    await vi.advanceTimersByTimeAsync(STALE_ANSWER_WAIT_MS)
    expect(answer).toMatchObject({ held: 917, lowAskUsd: 137, walletsFailed: 0 })
    expect(nextServer.kept).toHaveLength(1)
  })

  it("outside a request (after() throws) the cached row still answers and nothing rejects", async () => {
    vi.useFakeTimers()
    vi.spyOn(console, "warn").mockImplementation(() => {})
    nextServer.throws = true
    const { sb, upserts, settle } = slowSb([row("0xslow", 912, 95 * 60_000, 77)])
    const t = readHeldPackTotal(sb, ["0xslow"], "api/x", NOW)
    await vi.advanceTimersByTimeAsync(STALE_ANSWER_WAIT_MS)
    expect((await t).lowAskUsd).toBe(77)
    settle.get("0xslow")!({ data: { ...V(80), count: 915 }, error: null })
    await vi.advanceTimersByTimeAsync(0)
    expect(upserts).toHaveLength(1)
  })
})
