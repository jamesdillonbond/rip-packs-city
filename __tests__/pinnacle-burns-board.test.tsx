// @vitest-environment jsdom
// The Disney Pinnacle burn board (2026-12-24): the shape, the page, the JSON twin and the concierge reader. The rule
// under test is honesty while behind: a lane still reading history gives a floor and no 24-hour figure, never 0.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"

const h = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: h.rpc }, supabase: { rpc: h.rpc } }))

import { CAUGHT_UP_BLOCKS, shapeBurns } from "@/lib/insights/pinnacle-burns"
import { readPinnacleBurnsForConcierge } from "@/lib/concierge/pinnacle-burns"
import { GET } from "@/app/api/public/insights/pinnacle-burns/route"
import PinnacleBurnsPage from "@/app/insights/pinnacle-burns/page"

const RAW = {
  read_to_height: 175_430_000, chain_height: 175_430_782, read_at: "2026-12-24T16:34:00Z",
  first_burn_at: "2026-12-10T19:00:00Z", last_burn_at: "2026-12-24T16:30:00Z",
  burned: 27_770, burned_24h: 7_724, editions: 1_467, wallets: 111, priced: 27_000, fmv_usd: 41_000.5,
  issuer_burned_all_time: 50_727, issuer_counted_at: "2026-12-24T12:18:00Z",
  days: [{ day: "2026-12-17", burned: 900 }, { day: "2026-12-23", burned: 6_000 }],
  finishes: [{ finish: "Standard", burned: 20_000 }, { finish: "Golden", burned: 500 }],
  sets: [{ set_name: "Pixar Vol.1", burned: 400 }],
  rows: [
    { render_id: "OE-1", name: "Woody", set_name: "Pixar Vol.1", variant: "Standard", edition_type: "Open Edition", is_chaser: false, burned: 250, burned_24h: 20, minted: 1000, fmv_usd: "1.50", floor_ask_usd: 1 },
    { render_id: "OE-2", name: "Buzz", set_name: "Pixar Vol.1", variant: "Standard", edition_type: "Open Edition", is_chaser: false, burned: 1, burned_24h: 0, minted: 9000, fmv_usd: null, floor_ask_usd: null },
    { render_id: "OE-3", name: "Rex", set_name: null, variant: null, edition_type: null, burned: 3, minted: null },
  ],
}
const BEHIND = { ...RAW, read_to_height: 174_000_000, burned: 46, burned_24h: 0, last_burn_at: "2026-12-10T20:00:00Z" }
const ok = (data: unknown) => h.rpc.mockResolvedValue({ data, error: null })
const fail = () => h.rpc.mockResolvedValue({ data: null, error: { message: "boom" } })
const get = (q = "") => GET(new Request(`http://t/api/public/insights/pinnacle-burns${q}`) as never)

beforeEach(() => {
  h.rpc.mockReset()
})
afterEach(() => cleanup())

describe("shapeBurns", () => {
  it("is current within the allowed trail, and computes the share of the mint", () => {
    const d = shapeBurns(RAW)
    expect(d).toMatchObject({ caught_up: true, burned: 27_770, burned_24h: 7_724, read_at: RAW.read_at, issuer_burned_all_time: 50_727 })
    expect(d.rows.map((r) => r.pct_burned)).toEqual([25, 0, null])
    expect(d.rows[0].fmv_usd).toBe(1.5)
  })
  it("one block past the trail is behind: no 24-hour count and no read time", () => {
    const edge = shapeBurns({ ...RAW, read_to_height: RAW.chain_height - CAUGHT_UP_BLOCKS })
    expect(edge.caught_up).toBe(true)
    const d = shapeBurns({ ...RAW, read_to_height: RAW.chain_height - CAUGHT_UP_BLOCKS - 1 })
    expect(d).toMatchObject({ caught_up: false, burned_24h: null, read_at: null })
    expect(d.rows[0].burned_24h).toBeNull()
  })
  it("an unknown height is behind, never current", () => {
    expect(shapeBurns({ ...RAW, chain_height: null }).caught_up).toBe(false)
    expect(shapeBurns({ ...RAW, read_to_height: undefined }).caught_up).toBe(false)
  })
  it("throws on a body that is not the board", () => {
    expect(() => shapeBurns(null)).toThrow()
    expect(() => shapeBurns({ rows: [], days: [] })).toThrow()
  })
})

describe("/insights/pinnacle-burns", () => {
  it("renders the counts, the finishes and the pins", async () => {
    ok(RAW)
    render(await PinnacleBurnsPage())
    expect(screen.getByText("27,770")).toBeTruthy()
    expect(screen.getByText("7,724")).toBeTruthy()
    expect(screen.getByRole("link", { name: "Woody" }).getAttribute("href")).toBe("/pinnacle/moment/OE-1")
    expect(screen.getByText("25%")).toBeTruthy()
    expect(screen.getByText("<0.1%")).toBeTruthy()
    expect(screen.getByText(/50,727/)).toBeTruthy()
    expect(screen.queryByText(/Still reading the chain/)).toBeNull()
  })
  it("says so while the lane is behind, and never prints 0 for the last day", async () => {
    ok(BEHIND)
    render(await PinnacleBurnsPage())
    expect(screen.getByRole("status").textContent).toMatch(/Still reading the chain: burns up to .* these totals will rise/)
    const day = screen.getByText("Last 24 hours").closest("div")!
    expect(day.textContent).toContain("—")
    expect(day.textContent).not.toMatch(/hours0/)
    expect(screen.queryByText(/^Read to/)).toBeNull()
  })
  it("a failed read is the degraded notice, not an empty board", async () => {
    fail()
    const { container } = render(await PinnacleBurnsPage())
    expect(container.textContent).not.toMatch(/No burned pin has been read yet|Pins burned/)
  })
  it("an empty read says nothing has been read yet", async () => {
    ok({ ...RAW, burned: 0, rows: [], days: [], finishes: [] })
    render(await PinnacleBurnsPage())
    expect(screen.getByText("No burned pin has been read yet.")).toBeTruthy()
    cleanup()
    ok({ ...BEHIND, burned: 0, last_burn_at: null, rows: [], days: [], finishes: [] })
    render(await PinnacleBurnsPage())
    expect(screen.getByText(/^Still reading the chain/)).toBeTruthy()
  })
})

describe("GET /api/public/insights/pinnacle-burns", () => {
  it("passes the limit on, and returns no wallet address", async () => {
    ok(RAW)
    const res = await get("?limit=5")
    expect(res.status).toBe(200)
    expect(h.rpc).toHaveBeenCalledWith("get_pinnacle_burn_board", { p_limit: 5 })
    const body = await res.json()
    expect(body).toMatchObject({ burned: 27_770, caught_up: true, wallets: 111 })
    expect(JSON.stringify(body)).not.toMatch(/0x[0-9a-f]{16}/)
  })
  it.each(["?limit=0", "?limit=301", "?limit=ten", "?limit=-1"])("rejects %s", async (q) => {
    expect((await get(q)).status).toBe(400)
    expect(h.rpc).not.toHaveBeenCalled()
  })
  it("a failed read is not a 200", async () => {
    fail()
    expect((await get()).status).toBeGreaterThanOrEqual(500)
  })
})

describe("concierge pinnacle_burns", () => {
  const db = { rpc: h.rpc }
  it("answers with the counts and the issuer's own total", async () => {
    ok(RAW)
    const a = JSON.parse(await readPinnacleBurnsForConcierge(db, "https://x"))
    expect(a).toMatchObject({ status: "ok", complete: true, burned: 27_770, burned_last_24h: 7_724, disney_pinnacle_all_time_count: 50_727, burned_pins_without_a_price: 770 })
    expect(a.most_burned[0]).toMatchObject({ pin: "Woody", pct_of_mint_burned: 25 })
  })
  it("marks a partial read, with no 24-hour figure", async () => {
    ok(BEHIND)
    const a = JSON.parse(await readPinnacleBurnsForConcierge(db, "https://x", { limit: 99 }))
    expect(a).toMatchObject({ complete: false, burned_last_24h: null })
    expect(h.rpc).toHaveBeenCalledWith("get_pinnacle_burn_board", { p_limit: 25 })
  })
  it("a failed read is an error, never zero", async () => {
    fail()
    const a = JSON.parse(await readPinnacleBurnsForConcierge(db, "https://x"))
    expect(a.status).toBe("error")
    expect(a.burned).toBeUndefined()
  })
})
