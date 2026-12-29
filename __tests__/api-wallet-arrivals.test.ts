// GET /api/wallet/arrivals: signed-in only, bounded, and a check that did not run says "skipped".
import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextRequest, NextResponse } from "next/server"

const h = vi.hoisted(() => ({ user: true, allowed: true, buckets: [] as string[], check: vi.fn(), read: vi.fn(), prove: vi.fn() }))
vi.mock("@/lib/auth/supabase-server", () => ({
  requireUser: async () => { if (!h.user) throw NextResponse.json({ error: "auth" }, { status: 401 }); return { id: "u1" } },
}))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))
vi.mock("@/lib/abuse/anon-rate", () => ({
  bumpAnonRates: async (caps: Array<{ bucket: string }>) => { h.buckets.push(...caps.map((c) => c.bucket)); return { allowed: h.allowed } },
}))
vi.mock("@/lib/wallet/arrivals", async (orig) => ({
  ...(await orig<typeof import("@/lib/wallet/arrivals")>()),
  checkBinder: h.check, readArrivals: h.read, proveArrivals: h.prove,
}))
import { GET } from "@/app/api/wallet/arrivals/route"

const W = "0x10C3E0E964452821"
const get = (q: string) => GET(new NextRequest(`https://www.rippackscity.com/api/wallet/arrivals?${q}`))
const ONE = { count: 1, total_fmv_usd: 1, unpriced: 0, settling: 0, items: [{ moment_id: "3", method: null }] }

beforeEach(() => {
  h.user = true; h.allowed = true; h.buckets = []
  h.check.mockReset().mockResolvedValue({ checked: "no_change", newCount: 0 })
  h.read.mockReset().mockResolvedValue(ONE)
  h.prove.mockReset().mockResolvedValue(false)
})

describe("GET /api/wallet/arrivals", () => {
  it("signed out: 401 before any work", async () => {
    h.user = false
    expect((await get(`wallet=${W}&collection=nba-top-shot`)).status).toBe(401)
    expect(h.buckets).toEqual([])
    expect(h.read).not.toHaveBeenCalled()
  })
  it("refuses a username, a missing wallet and a collection with no live check", async () => {
    for (const q of ["wallet=rigged&collection=nba-top-shot", "collection=nba-top-shot", `wallet=${W}&collection=panini-blockchain`, `wallet=${W}&collection=constructor`])
      expect((await get(q)).status).toBe(400)
    expect(h.check).not.toHaveBeenCalled()
  })
  it("answers the check and the list, lower-casing the address", async () => {
    const res = await get(`wallet=${W}&collection=nba-top-shot`)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(await res.json()).toMatchObject({ ok: true, checked: "no_change", new_count: 0, count: 1 })
    expect(h.check.mock.calls[0][2]).toBe(W.toLowerCase())
    expect(h.prove).not.toHaveBeenCalled()
  })
  it("over the cap: the chain is not asked, and it says skipped", async () => {
    h.allowed = false
    expect(await (await get(`wallet=${W}&collection=nba-top-shot`)).json()).toMatchObject({ checked: "skipped", new_count: null, count: 1 })
    expect(h.check).not.toHaveBeenCalled()
  })
  it("after an update it names how the items arrived and reads again", async () => {
    h.check.mockResolvedValue({ checked: "updated", newCount: 1 })
    h.prove.mockResolvedValue(true)
    h.read.mockResolvedValueOnce(ONE).mockResolvedValueOnce({ ...ONE, items: [{ moment_id: "3", method: "pack_pull" }] })
    expect((await (await get(`wallet=${W}&collection=nba-top-shot`)).json()).items[0].method).toBe("pack_pull")
  })
  it("a failed list is an error, never an empty one", async () => {
    h.read.mockResolvedValue(null)
    const res = await get(`wallet=${W}&collection=nba-top-shot`)
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(await res.json()).not.toHaveProperty("count")
  })
})
