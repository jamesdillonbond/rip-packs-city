import { describe, it, expect, vi, afterEach } from "vitest"
import { CACHE_FRESH_MS, CACHE_HEAVY_FRESH_MS, CACHE_STALE_OK_MS, HEAVY_WALLET_PACKS, failedLiveReadNote, isHeavyWallet, pickHeldValue, readHeldPackTotal } from "@/lib/packs/held-pack-total"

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
