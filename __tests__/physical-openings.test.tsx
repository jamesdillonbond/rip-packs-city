// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"
import { NextRequest } from "next/server"
import { asOpening, openingResult, openingTotals, resultText, type Opening } from "@/lib/physical/openings"
import LogOpening, { pullRows } from "@/components/physical/LogOpening"
import PhysicalOpenings from "@/components/physical/PhysicalOpenings"

// Packs a collector opened (2026-12-24). An unknown price is never $0 and never a loss; a save that did not answer is
// never "saved" or "not saved", and trying it again sends the same id; a failed read is never an empty list.

const rpc = vi.fn()
const rows = { value: { data: [] as unknown, error: null as unknown } }
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: (...a: unknown[]) => rpc(...a),
    from: () => {
      const q: Record<string, unknown> = {}
      for (const op of ["select", "eq", "order", "limit", "delete"]) q[op] = () => q
      q.then = (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => Promise.resolve(rows.value).then(ok, no)
      return q
    },
  },
}))
const ME = "15548e5c-6241-4d15-9e49-1eaed584f2a2"
vi.mock("@/lib/auth/supabase-server", () => ({ requireUser: async () => ({ id: ME }) }))
beforeEach(() => { process.env.PHYSICAL_SCAN = "users"; process.env.PHYSICAL_SCAN_USERS = ME; rpc.mockReset(); rows.value = { data: [], error: null } })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete process.env.PHYSICAL_SCAN; delete process.env.PHYSICAL_SCAN_USERS })

const ID = "30000000-0000-4000-8000-000000000001"
const S1 = "10000000-0000-4000-8000-000000000001"
const op = (o: Partial<Opening> = {}): Opening => ({ id: ID, group_id: 9, set_name: "Set", packs: 2, pack_usd: 4, pulls: [{ single_id: S1, name: "Pikachu", card_number: "1/3", printing: "Normal", quantity: 1, market_usd: 10 }], pulls_usd: 10, pulls_count: 1, pulls_unpriced: 0, added_to_collection: true, opened_at: "2026-12-24T18:00:00Z", ...o })

describe("the arithmetic", () => {
  it("compares only when both sides are known", () => {
    expect(openingResult(op())).toEqual({ cost: 8, pulled: 10, diff: 2 })
    expect(openingResult(op({ pack_usd: null })).diff).toBeNull()
    expect(openingResult(op({ pulls_usd: null, pulls_count: 3 }))).toEqual({ cost: 8, pulled: null, diff: null })
    expect(openingResult(op({ pulls_usd: null, pulls_count: 0 })).diff).toBe(-8)
  })
  it("says it in words, and never calls an unknown a loss", () => {
    expect(resultText(op())).toBe("$10.00 pulled · $8.00 of packs · $2.00 ahead")
    expect(resultText(op({ pulls_usd: 3 }))).toContain("$5.00 behind")
    expect(resultText(op({ pulls_usd: 8 }))).toContain("even")
    for (const o of [op({ pack_usd: null }), op({ pulls_usd: null, pulls_count: 3 })]) expect(resultText(o)).not.toMatch(/behind|ahead|\$0/)
  })
  it("totals cover what can be compared and count the rest", () => {
    expect(openingTotals([op(), op({ pack_usd: null, packs: 5 })])).toEqual({ packs: 7, compared: 2, cost: 8, pulled: 10, left_out: 5 })
  })
  it("reads the database's numbers, and refuses what is not an opening", () => {
    expect(asOpening({ ...op(), pack_usd: "4.00", pulls_usd: "10.00" })).toMatchObject({ pack_usd: 4, pulls_usd: 10 })
    for (const bad of [null, {}, { ...op(), pulls: "x" }, { ...op(), packs: 0 }]) expect(asOpening(bad)).toBeNull()
  })
})

const route = () => import("@/app/api/physical/openings/route")
const send = async (method: "POST" | "DELETE", b: unknown) => (await route())[method](new NextRequest("https://x.test/a", { method, body: JSON.stringify(b) }))
const get = async (qs = "") => (await route()).GET(new NextRequest(`https://x.test/a${qs}`))
const good = { id: ID, groupId: 9, packs: 2, pulls: [{ single_id: S1, printing: "Normal", quantity: 1 }], addToCollection: true }

describe("the route", () => {
  it("refuses a bad request before the database sees it", async () => {
    for (const b of [{ ...good, id: "x" }, { ...good, packs: 0 }, { ...good, packs: 361 }, { ...good, packs: 1.5 }, { ...good, groupId: "9" }, { ...good, pulls: Array(401).fill(good.pulls[0]) }, { ...good, pulls: [good.pulls[0], { single_id: S1, quantity: 0 }] }])
      expect((await send("POST", b)).status).toBe(400)
    expect((await get("?groupId=9;drop")).status).toBe(400)
    expect(rpc).not.toHaveBeenCalled()
  })
  it("saves for the caller; only a refusal says nothing was saved", async () => {
    rpc.mockResolvedValueOnce({ data: op(), error: null })
    expect((await (await send("POST", { ...good, user_id: "other" })).json()).opening.id).toBe(ID)
    expect(rpc.mock.calls[0]).toEqual(["log_physical_opening", { p_id: ID, p_user_id: ME, p_group_id: 9, p_packs: 2, p_pulls: good.pulls, p_add: true }])
    for (const [reply, status, said] of [
      [{ data: null, error: { message: "a pull is not a card of this set", code: "22023" } }, 400, true],
      [{ data: null, error: { message: "row cap", code: "P0001" } }, 409, true],
      [{ data: null, error: { message: "boom", code: "XX000" } }, 500, false],
      [{ data: null, error: null }, 500, false],
    ] as const) {
      rpc.mockResolvedValueOnce(reply)
      const r = await send("POST", good)
      expect(status === 500 ? r.status >= 500 : r.status === status).toBe(true)
      expect(/nothing was saved/.test((await r.json()).error)).toBe(said)
    }
  })
  it("no recent pack price is null; a failed or odd price read is an error", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null })
    expect(await (await get("?groupId=9")).json()).toEqual({ pack: null })
    for (const bad of [{ data: null, error: { message: "boom", code: "XX000" } }, { data: { name: "P", market_usd: 0 }, error: null }]) {
      rpc.mockResolvedValueOnce(bad)
      expect((await get("?groupId=9")).status).toBeGreaterThanOrEqual(500)
    }
  })
  it("a failed or unreadable list is an error, and removing what isn't yours is a 404", async () => {
    rows.value = { data: null, error: { message: "boom", code: "XX000" } }
    expect((await get()).status).toBeGreaterThanOrEqual(500)
    rows.value = { data: [op(), { id: 5 }], error: null }
    expect((await get()).status).toBeGreaterThanOrEqual(500)
    rows.value = { data: [], error: null }
    expect((await send("DELETE", { id: ID })).status).toBe(404)
  })
})

const cardOf = (i: number, usd: number | null) => ({ single_id: `10000000-0000-4000-8000-00000000000${i}`, name: `Card ${i}`, card_number: `${i}/3`, rarity: "Rare", image_url: null, base_no: i, owned: [], printings: [{ printing: "Normal", market_usd: usd, priced_on: null }] })
type R = { status?: number; body: unknown } | "offline"
function serve(by: { set?: R; pack?: R; post?: R[]; list?: R[]; del?: R }) {
  const f = vi.fn(async (u: string, i?: RequestInit) => {
    const r = i?.method === "POST" ? by.post!.shift()! : i?.method === "DELETE" ? by.del! : u.includes("/sets/") ? by.set! : u.includes("groupId") ? by.pack! : by.list!.length > 1 ? by.list!.shift()! : by.list![0]
    if (r === "offline") throw new TypeError("Failed to fetch")
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 })
  })
  vi.stubGlobal("fetch", f)
  return f
}
const set: R = { body: { set: { set_name: "Set", cards: [cardOf(1, 2), cardOf(2, 10), cardOf(3, null)] } } }
const pack: R = { body: { pack: { name: "Set Booster Pack", market_usd: 4 } } }

describe("LogOpening", () => {
  it("lists the dearest first, an unpriced card last", () => {
    expect(pullRows([cardOf(1, 2), cardOf(2, 10), cardOf(3, null)]).map((r) => r.price)).toEqual([10, 2, null])
  })
  it("a lost connection never says saved or not saved, and trying again sends the same id", async () => {
    const f = serve({ set, pack, post: ["offline", { body: { opening: op() } }] })
    render(<LogOpening groupId="9" />)
    await waitFor(() => expect(screen.getByTestId("opening-pack-price").textContent).toBe("$4.00 at TCGplayer market"))
    fireEvent.click(screen.getByRole("button", { name: "One more pack" }))
    fireEvent.click(screen.getByRole("button", { name: "I pulled Card 2, Normal" }))
    fireEvent.click(screen.getByRole("button", { name: "I pulled Card 3, Normal" }))
    expect(screen.getByTestId("opening-total").textContent).toBe("$10.00 at TCGplayer market, not counting 1 with no price")
    fireEvent.click(screen.getByTestId("opening-save"))
    expect((await screen.findByTestId("opening-save-error")).textContent).toMatch(/can't tell if that saved/)
    fireEvent.click(screen.getByTestId("opening-save"))
    expect((await screen.findByTestId("opening-done")).textContent).toContain("$2.00 ahead")
    const sent = f.mock.calls.filter((c) => c[1]?.method === "POST").map((c) => JSON.parse(String(c[1]!.body)))
    expect(sent[0].id).toBe(sent[1].id)
    expect(sent[0]).toMatchObject({ groupId: 9, packs: 2, addToCollection: true })
    fireEvent.click(screen.getByRole("button", { name: "Log more packs" }))
    expect(screen.queryByTestId("opening-pulls")).toBeNull()
  })
  it("finds a card whatever its accents", async () => {
    serve({ set: { body: { set: { set_name: "Set", cards: [{ ...cardOf(1, 2), name: "Flabébé" }, cardOf(2, 10)] } } }, pack })
    render(<LogOpening groupId="9" />)
    fireEvent.change(await screen.findByLabelText("What did you pull?"), { target: { value: "flabebe NORMAL" } })
    expect(screen.getByTestId("opening-cards").children).toHaveLength(1)
  })
  it("a pack price that fails and one that does not exist read differently", async () => {
    serve({ set, pack: { status: 500, body: {} } })
    render(<LogOpening groupId="9" />)
    await waitFor(() => expect(screen.getByTestId("opening-pack-price").textContent).toMatch(/^Couldn't load/))
    cleanup()
    serve({ set, pack: { body: { pack: null } } })
    render(<LogOpening groupId="9" />)
    await waitFor(() => expect(screen.getByTestId("opening-pack-price").textContent).toBe("No recent price for this pack."))
  })
  it("an unknown set and a failed read are not the same page", async () => {
    serve({ set: { status: 404, body: {} }, pack })
    render(<LogOpening groupId="9" />)
    await screen.findByTestId("opening-missing")
    cleanup()
    serve({ set: { status: 500, body: {} }, pack })
    render(<LogOpening groupId="9" />)
    await screen.findByTestId("opening-error")
  })
})

describe("PhysicalOpenings", () => {
  const listed = (openings: unknown[], complete = true): R => ({ body: { openings, complete } })
  it("totals what can be compared, counts the rest, and shows three before the rest", async () => {
    serve({ list: [listed([op(), op({ id: "b", pack_usd: null }), op({ id: "c" }), op({ id: "d" })])] })
    render(<PhysicalOpenings />)
    expect((await screen.findByTestId("openings-total")).textContent).toBe("$30.00 pulled from $24.00 of packs · $6.00 ahead. 2 packs with no price left out. Prices from the day you logged them.")
    expect(screen.getAllByRole("listitem")).toHaveLength(3)
    fireEvent.click(screen.getByRole("button", { name: "Show all 4" }))
    expect(screen.getAllByRole("listitem")).toHaveLength(4)
  })
  it("a failed read says so; an empty one shows nothing", async () => {
    serve({ list: [{ status: 500, body: {} }] })
    const a = render(<PhysicalOpenings />)
    await screen.findByTestId("openings-error")
    a.unmount()
    const f = serve({ list: [listed([])] })
    const b = render(<PhysicalOpenings />)
    await waitFor(() => expect(f).toHaveBeenCalled())
    await waitFor(() => expect(b.container.innerHTML).toBe(""))
  })
  it("asks before removing, and re-reads the list after", async () => {
    const f = serve({ list: [listed([op()]), listed([])], del: { body: { removed: ID } } })
    render(<PhysicalOpenings />)
    fireEvent.click(await screen.findByRole("button", { name: "Remove 2 packs of Set" }))
    expect(f.mock.calls.some((c) => c[1]?.method === "DELETE")).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: "Remove for good" }))
    await waitFor(() => expect(screen.queryByTestId("openings")).toBeNull())
  })
})
