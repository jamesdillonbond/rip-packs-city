// 2026-12-28: "rip a pack, then come to RPC to see what it's worth a minute later". The live check behind the panel:
// what it asks, when it sends a walk, and that a check that did not happen is never reported as "nothing new".
import { describe, it, expect, beforeEach } from "vitest"
import { existsSync } from "node:fs"
import { ARRIVALS_COLLECTIONS, LARGE_WALLET, checkBinder, proveArrivals, readArrivals } from "@/lib/wallet/arrivals"
import { TRADE_WALK_PATH } from "@/lib/chains/flow/saved-wallet-trade-walks"
import { ARRIVALS_SLUGS } from "@/components/collection/NewArrivals"

const ORIGIN = "https://www.rippackscity.com"
const W = "0x10c3e0e964452821"
const TS = ARRIVALS_COLLECTIONS["nba-top-shot"]
const ALLDAY = ARRIVALS_COLLECTIONS["nfl-all-day"]

type Walk = { last_clean_walk_at: string; observed_count: number } | null
/** A database whose clean-walk stamp is whatever `walks` says next (the last one repeats). */
function database(o: { walks?: Walk[]; walkError?: boolean; check?: unknown; checkError?: boolean }) {
  const rpcs: Array<{ name: string; args: Record<string, unknown> }> = []
  let reads = 0
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => {
      if (o.walkError) return { data: null, error: { message: "down" } }
      const w = o.walks ?? [null]
      return { data: w[Math.min(reads++, w.length - 1)], error: null }
    },
  }
  return {
    rpcs,
    from: () => chain,
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args })
      return o.checkError ? { data: null, error: { message: "timeout" } } : { data: o.check ?? { cached: 2, missing_count: 0, gone_count: 0, missing: [] }, error: null }
    },
  }
}
const walks = (status = 202) => {
  const sent: Array<{ url: string; body: unknown }> = []
  const fetchImpl = (async (url: string, init: RequestInit) => (sent.push({ url, body: JSON.parse(String(init.body)) }), { ok: status < 400, status })) as unknown as typeof fetch
  return { sent, fetchImpl }
}
/** a clock that only moves when the check sleeps */
const clock = (t0 = Date.parse("2026-12-29T06:00:00Z")) => {
  let t = t0
  return { now: () => t, sleep: async (ms: number) => void (t += ms) }
}
const at = (iso: string, n = 2): Walk => ({ last_clean_walk_at: iso, observed_count: n })
const OLD = at("2026-12-28T20:00:00Z")
const FRESH = at("2026-12-29T06:00:03Z", 3)
const differs = { cached: 2, missing_count: 1, gone_count: 0, missing: ["3"] }

beforeEach(() => {
  process.env.INGEST_SECRET_TOKEN = "tok"
})

describe("checkBinder", () => {
  it("the binder already lists what the chain lists: no walk is sent", async () => {
    const d = database({ walks: [OLD] })
    const { sent, fetchImpl } = walks()
    expect(await checkBinder(d, ORIGIN, W, TS, { readIds: async () => ["1", "2"], fetchImpl, ...clock() })).toEqual({ checked: "no_change", newCount: 0 })
    expect(d.rpcs).toEqual([{ name: "binder_check", args: { p_wallet: W, p_collection_id: TS.uuid, p_ids: ["1", "2"] } }])
    expect(sent).toEqual([])
  })

  it("something new: one ordinary walk of that collection, and `updated` only once its clean stamp moves", async () => {
    const { sent, fetchImpl } = walks()
    const r = await checkBinder(database({ walks: [OLD, OLD, OLD, FRESH], check: differs }), ORIGIN, W, TS, { readIds: async () => ["1", "2", "3"], fetchImpl, ...clock() })
    expect(r).toEqual({ checked: "updated", newCount: 1 })
    expect(sent).toEqual([{ url: `${ORIGIN}/api/wallet-backfill`, body: { wallet: W, skip_cached: true } }])
  })

  it("something sold: the binder is re-read too", async () => {
    const { sent, fetchImpl } = walks()
    const r = await checkBinder(database({ walks: [OLD, FRESH], check: { cached: 2, missing_count: 0, gone_count: 1, missing: [] } }), ORIGIN, W, TS, { readIds: async () => ["1"], fetchImpl, ...clock() })
    expect(r).toEqual({ checked: "updated", newCount: 0 })
    expect(sent.length).toBe(1)
  })

  it("a walk that does not finish in time is pending, not updated", async () => {
    const { fetchImpl } = walks()
    expect(await checkBinder(database({ walks: [OLD], check: differs }), ORIGIN, W, TS, { readIds: async () => ["1", "2", "3"], fetchImpl, waitMs: 5_000, ...clock() })).toEqual({ checked: "pending", newCount: 1 })
  })

  it("a refused walk is a failure", async () => {
    const { fetchImpl } = walks(503)
    expect(await checkBinder(database({ walks: [OLD], check: differs }), ORIGIN, W, TS, { readIds: async () => ["1"], fetchImpl, ...clock() })).toEqual({ checked: "failed", newCount: 1 })
  })

  it("a walk sent moments ago is waited for, not sent again", async () => {
    const { sent, fetchImpl } = walks()
    expect(await checkBinder(database({ walks: [OLD], check: differs }), ORIGIN, W, TS, { readIds: async () => ["1"], fetchImpl, allowWalk: async () => false, ...clock() })).toEqual({ checked: "pending", newCount: 1 })
    expect(sent).toEqual([])
  })

  it("every id is known but one is not identified yet: a walk reads what it is", async () => {
    const { sent, fetchImpl } = walks()
    expect((await checkBinder(database({ walks: [OLD, FRESH] }), ORIGIN, W, TS, { readIds: async () => ["1", "2"], fetchImpl, unread: async () => true, ...clock() })).checked).toBe("updated")
    expect(sent.length).toBe(1)
  })

  it("nothing it could not read is reported as nothing new", async () => {
    const { sent, fetchImpl } = walks()
    const ids = async () => ["1"]
    expect((await checkBinder(database({}), ORIGIN, W, TS, { readIds: async () => { throw new Error("Flow HTTP 500") }, fetchImpl })).checked).toBe("failed")
    expect((await checkBinder(database({ checkError: true }), ORIGIN, W, TS, { readIds: ids, fetchImpl })).checked).toBe("failed")
    expect((await checkBinder(database({ check: {} }), ORIGIN, W, TS, { readIds: ids, fetchImpl })).checked).toBe("failed")
    expect((await checkBinder(database({ walkError: true }), ORIGIN, W, TS, { readIds: ids, fetchImpl })).checked).toBe("failed")
    // an empty list looks the same as a bad read, unless the last clean walk found the wallet empty as well
    expect((await checkBinder(database({ walks: [OLD] }), ORIGIN, W, TS, { readIds: async () => [], fetchImpl })).checked).toBe("skipped")
    expect((await checkBinder(database({ walks: [at("2026-12-28T20:00:00Z", 0)] }), ORIGIN, W, TS, { readIds: async () => [], fetchImpl })).checked).toBe("no_change")
    expect(sent).toEqual([])
  })

  it("a very large wallet compares counts, never the full list; All Day always compares the list", async () => {
    const ids = Array.from({ length: LARGE_WALLET + 1 }, (_, i) => String(i))
    const same = at("2026-12-28T20:00:00Z", ids.length)
    const { sent, fetchImpl } = walks()
    const d = database({ walks: [same] })
    expect(await checkBinder(d, ORIGIN, W, TS, { readIds: async () => ids, fetchImpl })).toEqual({ checked: "no_change", newCount: null })
    expect(d.rpcs).toEqual([])
    expect((await checkBinder(database({ walks: [OLD, FRESH] }), ORIGIN, W, TS, { readIds: async () => ids, fetchImpl, ...clock() })).checked).toBe("updated")
    expect(sent.length).toBe(1)
    const a = database({ walks: [same] })
    await checkBinder(a, ORIGIN, W, ALLDAY, { readIds: async () => ids, fetchImpl })
    expect(a.rpcs.map((r) => r.name)).toEqual(["binder_check"])
  })
})

describe("the lists agree with each other", () => {
  it("every collection checked has a walk to send, a route that exists, and a panel", () => {
    expect([...ARRIVALS_SLUGS].sort()).toEqual(Object.keys(ARRIVALS_COLLECTIONS).sort())
    for (const c of Object.values(ARRIVALS_COLLECTIONS)) {
      expect(c.idsCadence).toMatch(/fun main\(\w+: Address\): \[UInt64\]/)
      expect(existsSync(`app${TRADE_WALK_PATH[c.dbSlug]}/route.ts`)).toBe(true)
    }
  })
})

describe("readArrivals / proveArrivals", () => {
  const item = { moment_id: "3", method: null }
  it("a failed read is null, never an empty list", async () => {
    expect(await readArrivals({ rpc: async () => ({ data: null, error: { message: "x" } }) }, W, TS.uuid)).toBeNull()
    expect(await readArrivals({ rpc: async () => ({ data: { count: 0 }, error: null }) }, W, TS.uuid)).toBeNull()
  })
  it("asks how only the unexplained ones arrived", async () => {
    const calls: unknown[] = []
    const db = { rpc: async (n: string, a: unknown) => (calls.push([n, a]), { data: { filled_ids: ["3"] }, error: null }) }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await proveArrivals(db, W, TS.uuid, { items: [item, { moment_id: "4", method: "pack_pull" }] } as any)).toBe(true)
    expect(calls).toEqual([["fill_acquisitions_for_moments", { p_wallet: W, p_collection_id: TS.uuid, p_nft_ids: ["3"] }]])
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await proveArrivals(db, W, TS.uuid, { items: [] } as any)).toBe(false)
  })
})
