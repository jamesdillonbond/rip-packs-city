// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react"
import MyPhysicalCards from "@/components/physical/MyPhysicalCards"

// 2026-12-22 /cards. Three states, never two: a failed read says it failed and never "No physical cards yet"; an
// unknown price is a dash, never $0; an unconfirmed slab is never called verified; a save or removal that did not
// land never reads as done.

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

type Reply = { status?: number; body: unknown } | "offline"
const raw = (o: Record<string, unknown> = {}) => ({
  id: "r1", kind: "raw", quantity: 1, added_via: "scan", created_at: "2026-12-22T00:00:00Z", slab: null, market_usd: 2.5, priced_on: "2026-12-22",
  card: { game: "pokemon", name: "Snivy", set_name: "SV: Black Bolt", card_number: "001/086", rarity: "Common", image_url: "https://img.test/a.jpg", tcgplayer_url: null }, ...o,
})
const slab = (o: Record<string, unknown> = {}) => ({
  id: "s1", kind: "graded", quantity: 1, added_via: "cert", created_at: "2026-12-22T00:00:00Z", card: null, market_usd: null, priced_on: null,
  slab: { grader: "psa", cert_number: "84704893", grade: "GEM MT 10", verified: true, subject: "DAMIAN LILLARD", year: "2012", set_name: "PANINI PRIZM", card_number: "245" }, ...o,
})
const listOf = (claims: unknown[], o: Record<string, unknown> = {}): Reply => ({ body: { claims, complete: true, total: claims.length, prices_unavailable: false, ...o } })

/** Replies per method, in order; the last one repeats. */
function serve(replies: { GET: Reply[]; POST?: Reply[]; DELETE?: Reply[]; PATCH?: Reply[] }) {
  const f = vi.fn(async (_url: string, init?: RequestInit) => {
    const q = replies[(init?.method ?? "GET") as "GET" | "POST" | "DELETE" | "PATCH"]!
    const r = q.length > 1 ? q.shift()! : q[0]
    if (r === "offline") throw new TypeError("Failed to fetch")
    return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body), { status: r.status ?? 200 })
  })
  vi.stubGlobal("fetch", f)
  return f
}
const gets = (f: ReturnType<typeof serve>) => f.mock.calls.filter((c) => !c[1]?.method).length
const addCert = (n: string) => {
  fireEvent.change(screen.getByLabelText("Cert number"), { target: { value: n } })
  fireEvent.submit(screen.getByLabelText("Cert number").closest("form")!)
}

describe("MyPhysicalCards — the list", () => {
  it("a long list shows twelve cards until asked, and still totals all of them", async () => {
    serve({ GET: [listOf(Array.from({ length: 30 }, (_, i) => raw({ id: `r${i}` })))] })
    render(<MyPhysicalCards />)
    expect((await screen.findByTestId("cards-raw")).children).toHaveLength(12)
    expect(screen.getByText(/\$75\.00 at TCGplayer market for all cards/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Show all 30" }))
    expect(screen.getByTestId("cards-raw").children).toHaveLength(30)
  })

  it("says it is loading, then that a clean empty read is empty", async () => {
    serve({ GET: [listOf([])] })
    render(<MyPhysicalCards />)
    expect(screen.getByTestId("cards-loading")).toBeTruthy()
    await screen.findByTestId("cards-empty")
    expect(screen.queryByTestId("cards-loading")).toBeNull()
    expect(screen.queryByTestId("cards-error")).toBeNull()
  })

  it.each<[string, Reply, string]>([
    ["the route's own copy", { status: 503, body: { error: "Cards are unavailable right now." } }, "Cards are unavailable right now."],
    ["a failure with no copy", { status: 500, body: {} }, "Couldn't load your cards. Try again."],
    ["a failure that is not JSON", { status: 502, body: "<html>" }, "Couldn't load your cards. Try again."],
    ["a 200 with no claims list", { body: {} }, "Couldn't load your cards — check your connection and try again."],
    ["no connection", "offline", "Couldn't load your cards — check your connection and try again."],
  ])("a failed read never says there are no cards: %s", async (_name, reply, copy) => {
    serve({ GET: [reply] })
    render(<MyPhysicalCards />)
    expect((await screen.findByTestId("cards-error")).textContent).toBe(copy)
    expect(screen.queryByTestId("cards-empty")).toBeNull()
  })

  it("totals only the priced cards, counts copies, and shows a dash (never $0) for an unknown price", async () => {
    serve({ GET: [listOf([raw({ quantity: 3 }), raw({ id: "r2", market_usd: null, card: null })])] })
    render(<MyPhysicalCards />)
    const list = await screen.findByTestId("cards-raw")
    expect(screen.getByText("In my collection · 4")).toBeTruthy()
    expect(document.body.textContent).toContain("$7.50 at TCGplayer market for 1 of 2 cards")
    // Copies show in the − n + counter (2026-12-22 ~9:40 PM PT), no longer as "Snivy ×3" in the name.
    expect(within(list.children[0] as HTMLElement).getByTestId("raw-qty").textContent).toBe("3")
    expect(list.children[1].textContent).toContain("—No market price")
    expect(list.textContent).not.toContain("$0")
  })

  it("words the total for one card, for all cards and for none priced", async () => {
    serve({ GET: [listOf([raw()])] })
    render(<MyPhysicalCards />)
    await screen.findByTestId("cards-raw")
    expect(document.body.textContent).toContain("$2.50 at TCGplayer market for this card —")
    cleanup()
    serve({ GET: [listOf([raw(), raw({ id: "r2" })])] })
    render(<MyPhysicalCards />)
    await screen.findByTestId("cards-raw")
    expect(document.body.textContent).toContain("$5.00 at TCGplayer market for all cards —")
    cleanup()
    serve({ GET: [listOf([raw({ market_usd: null })])] })
    render(<MyPhysicalCards />)
    await screen.findByText("No TCGplayer market price for these cards yet.")
  })

  it("a failed price read says prices could not be loaded, not that the cards have none", async () => {
    serve({ GET: [listOf([raw({ market_usd: null })], { prices_unavailable: true })] })
    render(<MyPhysicalCards />)
    expect((await screen.findByTestId("cards-raw")).textContent).toContain("Price unavailable")
    expect(screen.getByText("Prices couldn't be loaded just now.")).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/no (tcgplayer )?market price/i)
  })

  it("calls a slab verified only when PSA confirmed it, and never says it is owned", async () => {
    const unconfirmed = slab({ id: "s2", slab: { grader: "psa", cert_number: null, grade: "9", verified: false, subject: null, year: null, set_name: null, card_number: null } })
    serve({ GET: [listOf([slab(), unconfirmed])] })
    render(<MyPhysicalCards />)
    const [ok, no] = Array.from((await screen.findByTestId("cards-slabs")).children)
    expect(ok.textContent).toContain("2012 DAMIAN LILLARD")
    expect(ok.textContent).toContain("PSA-verified card and grade")
    expect(ok.querySelector("a")!.getAttribute("href")).toBe("https://www.psacard.com/cert/84704893")
    expect(no.textContent).toContain("not verified")
    expect(no.textContent).not.toContain("PSA-verified")
    expect(no.querySelector("a")).toBeNull()
    expect(document.body.textContent).not.toMatch(/\bowned\b/i)
  })

  // Re-pinned 2026-12-24 (was "Showing your newest 1 of 250"): the page now reads every page, and says when it could not.
  it("reads the rest of a long collection by itself, each page from where the list ends", async () => {
    const page = (from: number, n: number, complete: boolean) => listOf(Array.from({ length: n }, (_, i) => raw({ id: `r${from + i}` })), { complete, total: 25 })
    const f = serve({ GET: [page(0, 10, false), page(10, 10, false), page(20, 5, true)] })
    render(<MyPhysicalCards />)
    await screen.findByText("In my collection · 25")
    expect(f.mock.calls.map((c) => c[0])).toEqual(["/api/physical/claims", "/api/physical/claims?offset=10", "/api/physical/claims?offset=20"])
    expect(screen.queryByTestId("cards-rest-failed")).toBeNull()
    expect(document.body.textContent).not.toContain("loaded so far")
  })

  it.each<[string, Reply]>([["failed", { status: 500, body: {} }], ["answered with nothing new", listOf([raw()], { complete: true, total: 250 })]])("when the rest %s it says what is here, never that this is all, and can be asked again", async (_n, second) => {
    const f = serve({ GET: [listOf([raw()], { complete: false, total: 250 }), second, listOf([raw({ id: "r2" })], { complete: true, total: 2 })] })
    render(<MyPhysicalCards />)
    expect((await screen.findByTestId("cards-rest-failed")).textContent).toContain("Your newest 1 of 250 loaded. The rest didn't.")
    expect(document.body.textContent).toContain("loaded so far")
    fireEvent.click(screen.getByRole("button", { name: "Load the rest" }))
    await screen.findByText("In my collection · 2")
    expect(screen.queryByTestId("cards-rest-failed")).toBeNull()
    expect(gets(f)).toBe(3)
  })
})

describe("MyPhysicalCards — finding a card in a long list (2026-12-24)", () => {
  const card = (name: string, set_name: string, card_number: string, game = "pokemon") => ({ game, name, set_name, card_number, rarity: "Common", image_url: null, tcgplayer_url: null })
  const many = [
    raw({ id: "a", market_usd: 9, quantity: 3, card: card("Flabébé", "Paldea Evolved", "10/193") }),
    raw({ id: "b", market_usd: null, card: card("Zoro", "Romance Dawn", "OP01-025", "one_piece") }),
    ...Array.from({ length: 14 }, (_, i) => raw({ id: `x${i}`, market_usd: 1, card: card(`Card ${i}`, "Black Bolt", `${i + 1}/086`) })),
  ]
  const names = () => Array.from(screen.getByTestId("cards-raw").children).map((c) => c.querySelector("img")?.alt || c.children[1].textContent)

  it("a short list has no tools; a long one can be searched, without another read", async () => {
    serve({ GET: [listOf([raw()])] })
    render(<MyPhysicalCards />)
    await screen.findByTestId("cards-raw")
    expect(screen.queryByLabelText("Search your cards")).toBeNull()
    cleanup()
    const f = serve({ GET: [listOf(many)] })
    render(<MyPhysicalCards />)
    fireEvent.change(await screen.findByLabelText("Search your cards"), { target: { value: "flabebe paldea" } })
    expect(names()).toEqual(["Flabébé"])
    expect(screen.getByTestId("cards-found").textContent).toBe("1 card found · $27.00 at TCGplayer market")
    fireEvent.change(screen.getByLabelText("Search your cards"), { target: { value: "charizard" } })
    expect(screen.getByTestId("cards-none-match").textContent).toBe("None of your cards match.")
    expect(gets(f)).toBe(1)
  })

  it("sorts by price with unpriced cards last, and narrows to one game", async () => {
    serve({ GET: [listOf(many)] })
    render(<MyPhysicalCards />)
    fireEvent.change(await screen.findByLabelText("Sort your cards"), { target: { value: "high" } })
    expect(names()[0]).toBe("Flabébé")
    fireEvent.change(screen.getByLabelText("Game"), { target: { value: "one_piece" } })
    expect(names()).toEqual(["Zoro"])
    expect(screen.getByTestId("cards-found").textContent).toBe("1 card found")
  })

  it("extras count the copies past the first and copy as text", async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal("navigator", { clipboard: { writeText } })
    serve({ GET: [listOf(many)] })
    render(<MyPhysicalCards />)
    fireEvent.click(await screen.findByRole("button", { name: "Extras · 1" }))
    expect(screen.getByTestId("cards-found").textContent).toBe("2 extra copies of 1 card · $18.00 at TCGplayer market")
    fireEvent.click(screen.getByRole("button", { name: "Copy my extras" }))
    await screen.findByRole("button", { name: "Copied" })
    expect(writeText).toHaveBeenCalledWith("My extras\n2x Flabébé 10/193 Paldea Evolved")
  })

  it("nothing matching in half a list is not nothing matching", async () => {
    serve({ GET: [listOf(many, { complete: false, total: 900 }), { status: 500, body: {} }] })
    render(<MyPhysicalCards />)
    await screen.findByTestId("cards-rest-failed")
    fireEvent.change(screen.getByLabelText("Search your cards"), { target: { value: "charizard" } })
    expect(screen.getByTestId("cards-none-match").textContent).toBe("None of the cards loaded so far match, and the rest didn't load.")
  })
})

describe("MyPhysicalCards — adding a PSA slab", () => {
  it("a blank cert sends nothing", async () => {
    const f = serve({ GET: [listOf([])] })
    render(<MyPhysicalCards />)
    await screen.findByTestId("cards-empty")
    addCert("   ")
    expect(f).toHaveBeenCalledTimes(1)
  })

  it("adds a confirmed slab, clears the box and reads the list again", async () => {
    const f = serve({ GET: [listOf([]), listOf([slab()])], POST: [{ status: 201, body: { slab: { grade: "GEM MT 10", subject: "DAMIAN LILLARD" } } }] })
    render(<MyPhysicalCards />)
    await screen.findByTestId("cards-empty")
    addCert("84704893")
    expect((await screen.findByTestId("slab-done")).textContent).toBe("PSA confirms DAMIAN LILLARD, GEM MT 10. Added.")
    await screen.findByTestId("cards-slabs")
    expect((screen.getByLabelText("Cert number") as HTMLInputElement).value).toBe("")
    const post = f.mock.calls.find((c) => c[1]?.method === "POST")!
    expect(JSON.parse(String(post[1]!.body))).toEqual({ kind: "graded", grader: "psa", certNumber: "84704893" })
  })

  it("names no subject when PSA sent none", async () => {
    serve({ GET: [listOf([])], POST: [{ status: 201, body: { slab: { grade: "9" } } }] })
    render(<MyPhysicalCards />)
    addCert("1")
    expect((await screen.findByTestId("slab-done")).textContent).toBe("PSA confirms the card, 9. Added.")
  })

  it.each<[string, Reply, string]>([
    ["the route's own copy", { status: 404, body: { error: "PSA has no record of that cert." } }, "PSA has no record of that cert."],
    ["a 2xx without a grade", { status: 201, body: { slab: {} } }, "Couldn't add that slab — check your connection and try again."],
    ["no connection", "offline", "Couldn't add that slab — check your connection and try again."],
  ])("a slab that did not land never reads as added, and keeps the number typed: %s", async (_name, reply, copy) => {
    const f = serve({ GET: [listOf([])], POST: [reply] })
    render(<MyPhysicalCards />)
    await screen.findByTestId("cards-empty")
    addCert("123")
    expect((await screen.findByTestId("slab-error")).textContent).toBe(copy)
    expect(screen.queryByTestId("slab-done")).toBeNull()
    expect((screen.getByLabelText("Cert number") as HTMLInputElement).value).toBe("123")
    expect(gets(f)).toBe(1)
  })
})

describe("MyPhysicalCards — removing", () => {
  it("asks once more, then removes the tapped card by its id without reading the list again", async () => {
    const f = serve({ GET: [listOf([raw(), slab()]), listOf([slab()])], DELETE: [{ body: { ok: true } }] })
    render(<MyPhysicalCards />)
    const list = await screen.findByTestId("cards-raw")
    fireEvent.click(within(list).getByRole("button", { name: "Remove" }))
    expect(f.mock.calls.some((c) => c[1]?.method === "DELETE")).toBe(false)
    fireEvent.click(within(list).getByRole("button", { name: "Yes, remove" }))
    await waitFor(() => expect(screen.queryByTestId("cards-raw")).toBeNull())
    const del = f.mock.calls.find((c) => c[1]?.method === "DELETE")!
    expect(JSON.parse(String(del[1]!.body))).toEqual({ id: "r1" })
    expect(screen.getByTestId("cards-slabs")).toBeTruthy()
    expect(gets(f)).toBe(1)
  })
  it("removing several copies says how many", async () => {
    serve({ GET: [listOf([raw({ quantity: 4 })])] })
    render(<MyPhysicalCards />)
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }))
    screen.getByRole("button", { name: "Yes, remove all 4" })
  })

  it.each<[string, Reply, string]>([
    ["refused", { status: 500, body: {} }, "Couldn't remove that card."],
    ["no connection", "offline", "Couldn't remove that card — check your connection."],
  ])("a removal that failed says so and keeps the card: %s", async (_name, reply, copy) => {
    const f = serve({ GET: [listOf([slab()])], DELETE: [reply] })
    render(<MyPhysicalCards />)
    const list = await screen.findByTestId("cards-slabs")
    fireEvent.click(within(list).getByRole("button", { name: "Remove" }))
    fireEvent.click(within(list).getByRole("button", { name: "Yes, remove" }))
    expect((await screen.findByTestId("remove-error")).textContent).toBe(copy)
    expect(screen.getByTestId("cards-slabs")).toBeTruthy()
    expect(gets(f)).toBe(1)
  })
})

describe("MyPhysicalCards — copy counts", () => {
  it("+ sends the new count; − is disabled at one", async () => {
    const f = serve({ GET: [listOf([raw()])], PATCH: [{ body: { id: "r1", quantity: 2 } }] })
    render(<MyPhysicalCards />)
    await waitFor(() => expect(screen.getByTestId("raw-qty").textContent).toBe("1"))
    expect((screen.getByRole("button", { name: "One fewer Snivy" }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "One more Snivy" }))
    await waitFor(() => expect(screen.getByTestId("raw-qty").textContent).toBe("2"))
    const patch = f.mock.calls.find((c) => c[1]?.method === "PATCH")!
    expect(JSON.parse(String(patch[1]!.body))).toEqual({ id: "r1", quantity: 2 })
  })
  it("a count change that failed says so and keeps the old count", async () => {
    serve({ GET: [listOf([raw({ quantity: 2 })])], PATCH: [{ status: 500, body: {} }] })
    render(<MyPhysicalCards />)
    await waitFor(() => expect(screen.getByTestId("raw-qty").textContent).toBe("2"))
    fireEvent.click(screen.getByRole("button", { name: "One fewer Snivy" }))
    expect((await screen.findByTestId("remove-error")).textContent).toBe("Couldn't change the count.")
    expect(screen.getByTestId("raw-qty").textContent).toBe("2")
  })
})

describe("MyPhysicalCards — printing (2026-12-24)", () => {
  it("asks only when the card comes more than one way; choosing one sends it and takes that printing's price", async () => {
    const f = serve({ GET: [listOf([raw({ printing: null, printings: ["Normal", "Reverse Holofoil"], prices: [{ printing: "Normal", usd: 2.5 }, { printing: "Reverse Holofoil", usd: 8 }] }), raw({ id: "r2", printing: "Holofoil", printings: ["Holofoil"] })])], PATCH: [{ body: { id: "r1", printing: "Reverse Holofoil" } }] })
    render(<MyPhysicalCards />)
    const pickers = await screen.findAllByLabelText("Printing of Snivy")
    expect(pickers).toHaveLength(1)
    expect(screen.getByText("Not said (lowest price shown)")).toBeTruthy()
    fireEvent.change(pickers[0], { target: { value: "Reverse Holofoil" } })
    await waitFor(() => expect(screen.queryByText("Not said (lowest price shown)")).toBeNull())
    expect(JSON.parse(String(f.mock.calls.find((c) => c[1]?.method === "PATCH")![1]!.body))).toEqual({ id: "r1", printing: "Reverse Holofoil" })
    expect(screen.getByTestId("cards-raw").textContent).toContain("$8.00")
  })
  it("a refused printing shows the route's words", async () => {
    serve({ GET: [listOf([raw({ printing: null, printings: ["Normal", "Reverse Holofoil"] })])], PATCH: [{ status: 409, body: { error: "You already have that printing listed. Raise its count and remove this one." } }] })
    render(<MyPhysicalCards />)
    fireEvent.change(await screen.findByLabelText("Printing of Snivy"), { target: { value: "Normal" } })
    expect((await screen.findByTestId("remove-error")).textContent).toContain("already have that printing")
  })
})
