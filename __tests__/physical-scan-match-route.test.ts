import { describe, it, expect, vi, afterEach } from "vitest"
import { NextRequest } from "next/server"

// /api/physical/scan-match (2026-12-22): off unless PHYSICAL_SCAN=1; text with no card number is 400 with copy;
// a capped caller is 429; a failed match read is an error status (never an empty ok list); a set-code hit stops the
// search before number-only candidates bury it under other sets.

const rpc = vi.fn()
const bump = vi.fn()
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: (...a: unknown[]) => rpc(...a) } }))
vi.mock("@/lib/abuse/anon-rate", () => ({ anonIpKey: () => "1.2.3.4", bumpAnonRates: (...a: unknown[]) => bump(...a) }))

afterEach(() => { delete process.env.PHYSICAL_SCAN; rpc.mockReset(); bump.mockReset() })
const get = async (qs: string) => (await import("@/app/api/physical/scan-match/route")).GET(new NextRequest(`https://www.rippackscity.com/api/physical/scan-match${qs}`))
const row = (o: Record<string, unknown>) => ({ single_id: "x", game: "pokemon", set_name: "S", set_code: "SSP", name: "N", card_number: "122/191", market_usd: "1.5", set_match: false, ...o })

describe("scan-match route", () => {
  it("404 when off", async () => {
    expect((await get("?q=SSP%20EN%20122/191")).status).toBe(404)
    expect(rpc).not.toHaveBeenCalled()
  })
  it("no card number → 400 with copy, before any rate or DB spend", async () => {
    process.env.PHYSICAL_SCAN = "1"
    const r = await get("?q=hello")
    expect(r.status).toBe(400)
    expect((await r.json()).error).toMatch(/card number/)
    expect(bump).not.toHaveBeenCalled()
  })
  it("capped → 429; counter down → 503", async () => {
    process.env.PHYSICAL_SCAN = "1"
    bump.mockResolvedValueOnce({ allowed: false, failed: false })
    expect((await get("?q=122/191")).status).toBe(429)
    bump.mockResolvedValueOnce({ allowed: false, failed: true })
    expect((await get("?q=122/191")).status).toBe(503)
  })
  it("a failed match read is an error status, not an empty list", async () => {
    process.env.PHYSICAL_SCAN = "1"
    bump.mockResolvedValue({ allowed: true })
    rpc.mockResolvedValue({ data: null, error: { message: "canceling statement due to statement timeout", code: "57014" } })
    const r = await get("?q=SSP%20EN%20122/191")
    expect(r.status).toBeGreaterThanOrEqual(500)
    expect((await r.json()).cards).toBeUndefined()
  })
  it("a set-code hit stops before number-only candidates; prices are numbers", async () => {
    process.env.PHYSICAL_SCAN = "1"
    bump.mockResolvedValue({ allowed: true })
    rpc.mockResolvedValueOnce({ data: [row({ single_id: "a", set_match: true })], error: null })
    const r = await get("?q=SSP%20EN%20122/191&game=pokemon")
    const body = await r.json()
    expect(r.status).toBe(200)
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc.mock.calls[0][1]).toEqual({ p_game: "pokemon", p_set_code: "SSP", p_number: "122/191", p_limit: 12 })
    expect(body.cards[0]).toMatchObject({ single_id: "a", market_usd: 1.5, set_match: true })
  })
  it("no exact match → one retry with the total's look-alikes, flagged fuzzy", async () => {
    process.env.PHYSICAL_SCAN = "1"
    bump.mockResolvedValue({ allowed: true })
    rpc.mockImplementation(async (fn: string) => (fn === "match_tcg_card_any" ? { data: [row({ single_id: "t", card_number: "156/182" })], error: null } : { data: [], error: null }))
    const body = await (await get("?q=156/152")).json()
    const anyCall = rpc.mock.calls.find((c) => c[0] === "match_tcg_card_any")!
    expect(anyCall[1].p_numbers).toContain("156/182")
    expect(body.cards[0]).toMatchObject({ single_id: "t", fuzzy: true, matched: { number: "156/152" } })
  })
  it("a failed retry read is an error status too", async () => {
    process.env.PHYSICAL_SCAN = "1"
    bump.mockResolvedValue({ allowed: true })
    rpc.mockImplementation(async (fn: string) => (fn === "match_tcg_card_any" ? { data: null, error: { message: "boom" } } : { data: [], error: null }))
    expect((await get("?q=156/152")).status).toBeGreaterThanOrEqual(500)
  })
  it("a clean read with no match is ok with an empty list and the parsed line echoed", async () => {
    process.env.PHYSICAL_SCAN = "1"
    bump.mockResolvedValue({ allowed: true })
    rpc.mockResolvedValue({ data: [], error: null })
    const body = await (await get("?q=4/102")).json()
    expect(body).toMatchObject({ ok: true, cards: [] })
    expect(body.parsed[0]).toMatchObject({ number: "4/102" })
  })
})

describe("/cards/scan page", () => {
  it("is 404 unless PHYSICAL_SCAN=1", async () => {
    vi.doMock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND") } }))
    const mod = await import("@/app/cards/scan/page")
    expect(() => mod.default()).toThrow("NEXT_NOT_FOUND")
    process.env.PHYSICAL_SCAN = "1"
    expect(mod.default()).toBeTruthy()
  })
})
