// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"
import PhysicalSets from "@/components/physical/PhysicalSets"
import PhysicalSetChecklist from "@/components/physical/PhysicalSetChecklist"
import { announceClaimsChanged } from "@/lib/physical/claims-changed"

// 2026-12-24. A failed read says it failed and never "no sets" or "nothing missing"; a card with no price is counted,
// never $0; a save that did not land never moves the count.

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
const setRow = (o: Record<string, unknown> = {}) => ({ game: "pokemon", group_id: 24073, set_name: "SV09: Journey Together", released_on: "2025-03-28", base_total: 159, base_owned: 12, cards_total: 190, cards_owned: 14, printings_total: 330, printings_owned: 14, unsaid: 0, copies: 16, unpriced_copies: 1, value_usd: 42.5, ...o })
const card = (id: string, base_no: number | null, usd: number | null, owned: unknown[] = []) => ({ single_id: id, name: id, card_number: base_no ? `${base_no}/3` : "9/3", rarity: "Common", image_url: null, base_no, printings: [{ printing: "Normal", market_usd: usd, priced_on: "2026-12-23" }, { printing: "Reverse Holofoil", market_usd: null, priced_on: null }], owned })

describe("PhysicalSets", () => {
  it("shows progress, the total and what has no price; reads again after a card changes", async () => {
    const f = vi.fn(async () => json({ sets: [setRow(), setRow({ group_id: 2, set_name: "OP08", base_total: null, base_owned: null, cards_owned: 3, cards_total: 150, copies: 3, unpriced_copies: 0, value_usd: 1 })] }))
    vi.stubGlobal("fetch", f)
    render(<PhysicalSets />)
    expect((await screen.findByTestId("sets-total")).textContent).toBe("19 cards · $43.50 at TCGplayer market, 1 without a price.")
    const list = screen.getByTestId("sets-list").textContent
    expect(list).toContain("12 of 159 numbered · 14 of 190 with secrets")
    expect(list).toContain("3 of 150 cards")
    announceClaimsChanged()
    await waitFor(() => expect(f).toHaveBeenCalledTimes(2))
  })
  it("a failed read says so; no sets renders nothing; none priced is not $0", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "x" }, 500)))
    render(<PhysicalSets />)
    await screen.findByTestId("sets-error")
    cleanup()
    vi.stubGlobal("fetch", vi.fn(async () => json({ sets: [] })))
    const { container } = render(<PhysicalSets />)
    await waitFor(() => expect(container.textContent).toBe(""))
    cleanup()
    vi.stubGlobal("fetch", vi.fn(async () => json({ sets: [setRow({ copies: 2, unpriced_copies: 2, value_usd: null })] })))
    render(<PhysicalSets />)
    expect((await screen.findByTestId("sets-total")).textContent).toBe("2 cards, none with a TCGplayer market price yet.")
    expect(document.body.textContent).not.toContain("$0")
  })
  it("keeps a long list short until asked", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ sets: Array.from({ length: 9 }, (_, i) => setRow({ group_id: i })) })))
    render(<PhysicalSets />)
    expect((await screen.findByTestId("sets-list")).children).toHaveLength(6)
    fireEvent.click(screen.getByRole("button", { name: "Show all 9 sets" }))
    expect(screen.getByTestId("sets-list").children).toHaveLength(9)
  })
})

describe("PhysicalSetChecklist", () => {
  const body = (owned: unknown[] = []) => ({ set: { game: "pokemon", group_id: 9, set_name: "Test Set", released_on: "2025-03-28", cards: [card("One", 1, 0.5, [{ id: "o", printing: null, quantity: 1 }]), card("Two", 2, 1.25, owned), card("Three", 3, null), card("Secret", null, 20)] } })
  it("opens on what is missing from the numbered set, with its cost and what has no price", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(body())))
    render(<PhysicalSetChecklist groupId="9" />)
    expect((await screen.findByTestId("checklist-progress")).textContent).toContain("1 of 3")
    expect(screen.getByTestId("checklist-cost").textContent).toContain("2 missing · about $1.25 at TCGplayer market, not counting 1 with no price")
    expect(screen.getByTestId("checklist-rows").textContent).not.toContain("Secret")
    fireEvent.click(screen.getByRole("button", { name: "With secrets" }))
    expect(screen.getByTestId("checklist-rows").textContent).toContain("Secret")
    fireEvent.click(screen.getByRole("button", { name: "Every printing" }))
    expect(screen.getByTestId("checklist-unsaid").textContent).toContain("1 card you have doesn't say which printing")
  })
  it("Have it adds the card and re-reads; the printing is sent only when this view names one", async () => {
    let owned: unknown[] = []
    const f = vi.fn(async (_u: string, i?: RequestInit) => {
      if (i?.method === "POST") { owned = [{ id: "n", printing: null, quantity: 1 }]; return json({ id: "n", quantity: 1 }, 201) }
      return json(body(owned))
    })
    vi.stubGlobal("fetch", f)
    render(<PhysicalSetChecklist groupId="9" />)
    fireEvent.click(await screen.findByRole("button", { name: "I have Two" }))
    await waitFor(() => expect(screen.getByTestId("checklist-progress").textContent).toContain("2 of 3"))
    const posts = () => f.mock.calls.filter((c) => c[1]?.method === "POST").map((c) => JSON.parse(String(c[1]!.body)))
    expect(posts()[0]).toEqual({ kind: "raw", singleId: "Two", via: "checklist" })
    fireEvent.click(screen.getByRole("button", { name: "Every printing" }))
    fireEvent.click(screen.getByRole("button", { name: "I have Three, Reverse Holofoil" }))
    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(posts()[1]).toMatchObject({ singleId: "Three", printing: "Reverse Holofoil" })
  })
  it("a save that failed or came back unreadable says so and leaves the count alone", async () => {
    let reply = () => json({ error: "You can add up to 5000 physical cards." }, 409)
    vi.stubGlobal("fetch", vi.fn(async (_u: string, i?: RequestInit) => (i?.method === "POST" ? reply() : json(body()))))
    render(<PhysicalSetChecklist groupId="9" />)
    fireEvent.click(await screen.findByRole("button", { name: "I have Two" }))
    expect((await screen.findByTestId("checklist-save-error")).textContent).toContain("up to 5000")
    reply = () => json({ ok: true }, 201)
    fireEvent.click(screen.getByRole("button", { name: "I have Two" }))
    await waitFor(() => expect(screen.getByTestId("checklist-save-error").textContent).toContain("Couldn't add that card"))
    expect(screen.getByTestId("checklist-progress").textContent).toContain("1 of 3")
  })
  it("a set we lack, a failed read and no connection are three different answers, none of them 'nothing missing'", async () => {
    for (const [f, id] of [[async () => json({ error: "No such set." }, 404), "checklist-missing"], [async () => json({ error: "Couldn't load that set. Try again." }, 503), "checklist-error"], [async () => { throw new TypeError("x") }, "checklist-error"]] as const) {
      vi.stubGlobal("fetch", vi.fn(f))
      render(<PhysicalSetChecklist groupId="9" />)
      await screen.findByTestId(id)
      expect(document.body.textContent).not.toContain("Nothing missing")
      cleanup()
    }
  })
})
