// app/api/public/insights/pinnacle-spares/route.ts (2026-12-24) — the wallet is validated before any read, an answer is
// never shared by a cache, and a failed or unreadable answer is an outage, never "no spares".
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: h.rpc }, supabase: {} }))

import { GET } from "@/app/api/public/insights/pinnacle-spares/route"

const W = "0x0123456789abcdef"
const DATA = {
  wallet: W, wallet_indexed: true, pins_held: 3, pins_unnamed: 0, pins_allowed: 3, spares: 1, spare_designs: 1, spares_fmv_usd: 1,
  spares_unpriced: 0, spares_at_2_or_less: 1, cheapest: [{ render_id: "A" }], most_valuable: [{ render_id: "A" }],
}
const get = (q = "") => GET(new Request(`http://t/api/public/insights/pinnacle-spares${q}`) as never)

beforeEach(() => {
  h.rpc.mockReset()
  h.rpc.mockResolvedValue({ data: DATA, error: null })
})

describe("GET /api/public/insights/pinnacle-spares", () => {
  it("reads one wallet and never lets a cache share it", async () => {
    const res = await get(`?wallet=${W.toUpperCase().replace("0X", "0x")}`)
    expect(res.status).toBe(200)
    expect(h.rpc).toHaveBeenCalledWith("get_pinnacle_spares", { p_wallet: W, p_limit: 40 })
    expect(res.headers.get("Cache-Control")).toBe("private, no-store")
    expect(await res.json()).toMatchObject(DATA)
  })
  it.each(["", "?wallet=", "?wallet=trevor", "?wallet=0x123"])("rejects %j before reading anything", async (q) => {
    expect((await get(q)).status).toBe(400)
    expect(h.rpc).not.toHaveBeenCalled()
  })
  it("passes on what the wallet burned, and an unreadable part of it is null, never 0", async () => {
    const burned = { pins: 2, designs: 1, first_at: "x", last_at: "y", fmv_usd: 2, unpriced: 0, bought: 0, spent_usd: 0 }
    h.rpc.mockResolvedValue({ data: { ...DATA, burned }, error: null })
    expect((await (await get(`?wallet=${W}`)).json()).burned).toEqual(burned)
    h.rpc.mockResolvedValue({ data: { ...DATA, burned: { pins: 2 } }, error: null })
    expect((await (await get(`?wallet=${W}`)).json()).burned).toBeNull()
  })
  it("a failed read, no payload, or one missing a count is not a 200", async () => {
    for (const answer of [{ data: null, error: { message: "timeout" } }, { data: null, error: null }, { data: { ...DATA, spares: undefined }, error: null }]) {
      h.rpc.mockResolvedValue(answer)
      expect((await get(`?wallet=${W}`)).status).toBeGreaterThanOrEqual(500)
    }
  })
})
