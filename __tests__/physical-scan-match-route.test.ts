import { describe, it, expect, vi, afterEach } from "vitest"
import { NextRequest } from "next/server"

// /api/physical/scan-match (2026-12-22): off unless PHYSICAL_SCAN=1; text with no card number is 400 with copy;
// a capped caller is 429; a failed match read is an error status (never an empty ok list); a set-code hit stops the
// search before number-only candidates bury it under other sets.

const rpc = vi.fn()
const bump = vi.fn()
/** The printings read after a match (2026-12-24): .from().select().in().limit(). */
const printings = vi.fn(async (): Promise<{ data: unknown; error: unknown }> => ({ data: [], error: null }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: (...a: unknown[]) => rpc(...a), from: () => ({ select: () => ({ in: () => ({ limit: () => printings() }) }) }) } }))
vi.mock("@/lib/abuse/anon-rate", () => ({ anonIpKey: () => "1.2.3.4", bumpAnonRates: (...a: unknown[]) => bump(...a) }))
const me = { id: "15548e5c-6241-4d15-9e49-1eaed584f2a2" as string | null }
vi.mock("@/lib/auth/supabase-server", () => ({ getCurrentUser: async () => (me.id ? { id: me.id } : null) }))

afterEach(() => { delete process.env.PHYSICAL_SCAN; delete process.env.PHYSICAL_SCAN_USERS; me.id = "15548e5c-6241-4d15-9e49-1eaed584f2a2"; rpc.mockReset(); bump.mockReset() })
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
  it("carries each card's printings; a failed printings read leaves them unknown and the match stands", async () => {
    process.env.PHYSICAL_SCAN = "1"
    bump.mockResolvedValue({ allowed: true })
    rpc.mockResolvedValue({ data: [row({ single_id: "a", set_match: true })], error: null })
    printings.mockResolvedValueOnce({ data: [{ single_id: "a", sub_type: "Reverse Holofoil" }, { single_id: "a", sub_type: "Normal" }], error: null })
    expect((await (await get("?q=SSP%20EN%20122/191")).json()).cards[0].printings).toEqual(["Normal", "Reverse Holofoil"])
    printings.mockResolvedValueOnce({ data: null, error: { message: "boom" } })
    const r = await get("?q=SSP%20EN%20122/191")
    expect(r.status).toBe(200)
    expect((await r.json()).cards[0]).toMatchObject({ single_id: "a", printings: null })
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

describe("per-account preview (PHYSICAL_SCAN=users, 2026-12-22)", () => {
  it("the route is 404 for an account not on the list and for no account; open for a listed one", async () => {
    process.env.PHYSICAL_SCAN = "users"
    process.env.PHYSICAL_SCAN_USERS = "15548e5c-6241-4d15-9e49-1eaed584f2a2"
    bump.mockResolvedValue({ allowed: true })
    rpc.mockResolvedValue({ data: [], error: null })
    expect((await get("?q=1/86")).status).toBe(200)
    me.id = "33a80b32-393f-4c14-87eb-b89017e65c5e"
    expect((await get("?q=1/86")).status).toBe(404)
    me.id = null
    expect((await get("?q=1/86")).status).toBe(404)
  })
})

describe("/cards/scan page", () => {
  it("is 404 when off, and in users mode for anyone not listed", async () => {
    vi.doMock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND") } }))
    const mod = await import("@/app/cards/scan/page")
    await expect(mod.default()).rejects.toThrow("NEXT_NOT_FOUND")
    process.env.PHYSICAL_SCAN = "1"
    await expect(mod.default()).resolves.toBeTruthy()
    process.env.PHYSICAL_SCAN = "users"
    process.env.PHYSICAL_SCAN_USERS = "someone-else"
    await expect(mod.default()).rejects.toThrow("NEXT_NOT_FOUND")
    process.env.PHYSICAL_SCAN_USERS = " 15548E5C-6241-4D15-9E49-1EAED584F2A2 ,x"
    await expect(mod.default()).resolves.toBeTruthy()
  })
})

describe("/cards page (my physical cards)", () => {
  it("follows the same switch: 404 off and for unlisted accounts, renders for a listed one", async () => {
    vi.doMock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND") } }))
    const mod = await import("@/app/cards/page")
    await expect(mod.default()).rejects.toThrow("NEXT_NOT_FOUND")
    process.env.PHYSICAL_SCAN = "users"
    process.env.PHYSICAL_SCAN_USERS = "someone-else"
    await expect(mod.default()).rejects.toThrow("NEXT_NOT_FOUND")
    process.env.PHYSICAL_SCAN_USERS = "15548e5c-6241-4d15-9e49-1eaed584f2a2"
    await expect(mod.default()).resolves.toBeTruthy()
  })
})

describe("/cards/import and /cards/set/<id> pages (2026-12-24)", () => {
  it("follow the same switch, and a set id that is not a number is 404", async () => {
    vi.doMock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND") } }))
    const imp = (await import("@/app/cards/import/page")).default
    const set = (await import("@/app/cards/set/[groupId]/page")).default
    const open = (groupId: string) => set({ params: Promise.resolve({ groupId }) })
    for (const users of [null, "someone-else"]) {
      if (users) { process.env.PHYSICAL_SCAN = "users"; process.env.PHYSICAL_SCAN_USERS = users }
      await expect(imp()).rejects.toThrow("NEXT_NOT_FOUND")
      await expect(open("24073")).rejects.toThrow("NEXT_NOT_FOUND")
    }
    process.env.PHYSICAL_SCAN_USERS = "15548e5c-6241-4d15-9e49-1eaed584f2a2"
    await expect(imp()).resolves.toBeTruthy()
    await expect(open("24073")).resolves.toBeTruthy()
    await expect(open("24073x")).rejects.toThrow("NEXT_NOT_FOUND")
  })
})
