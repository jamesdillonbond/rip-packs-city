// The edition page's 24h Change never publishes RPC's own price correction as a market move (2026-12-24).
import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { marketDayDelta } from "@/lib/entity/market-day-delta"

const today = new Date().toISOString().slice(0, 10)
const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
const moved = [{ day: yesterday, fmv_usd: 0.01 }, { day: today, fmv_usd: 3075 }]
const ed = { collectionSlug: "ufc_strike", externalId: "BELAL" }
const db = (data: unknown[] | null, error: unknown = null) => {
  const calls: unknown[][] = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const c: any = { select: () => c, eq: (...a: unknown[]) => (calls.push(a), c), gte: (...a: unknown[]) => (calls.push(a), c), limit: () => c, then: (f: any) => Promise.resolve({ data, error }).then(f) }
  return { calls, from: (t: string) => (calls.push([t]), c) }
}

describe("marketDayDelta", () => {
  it("a day RPC restated the price has no market change to show", async () => {
    const d = db([{ source: "audit" }])
    expect(await marketDayDelta(moved, ed, d)).toBeNull()
    expect(d.calls).toEqual([["fmv_restatements"], ["collection_slug", "ufc_strike"], ["ext_id", "BELAL"], ["restated_at", `${today}T00:00:00Z`]])
  })
  it("a real move is unchanged", async () => {
    expect(await marketDayDelta([{ day: yesterday, fmv_usd: 10 }, { day: today, fmv_usd: 11 }], ed, db([]))).toBeCloseTo(10)
  })
  it("reads nothing when there is no move, and withholds the figure when the check fails", async () => {
    const d = db([])
    expect(await marketDayDelta([{ day: yesterday, fmv_usd: 5 }, { day: today, fmv_usd: 5 }], ed, d)).toBe(0)
    expect(await marketDayDelta([], ed, d)).toBeNull()
    expect(d.calls).toEqual([])
    expect(await marketDayDelta(moved, ed, db(null, { message: "x" }))).toBeNull()
  })
  it("is what the edition page renders", () => {
    const src = readFileSync("app/(collections)/[collection]/edition/[slug]/page.tsx", "utf8")
    expect(src).toMatch(/const dayDelta = await marketDayDelta\(history\.rows, /)
    expect(src).not.toMatch(/fmvDayDelta\(/)
  })
})
