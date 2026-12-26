// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"
import CardScanner from "@/components/physical/CardScanner"

// 2026-12-22 card scanner, typed path (the camera and OCR paths end in the same find()). Three states, never two:
// a failed lookup says it failed, a clean read with no match says what it read, and matches render to tap; a picked
// card saves as a raw claim, and a save that did not land never reads as "Added".

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const card = (o: Record<string, unknown> = {}) => ({
  single_id: "a", game: "pokemon", set_name: "SV: Black Bolt", set_code: "BLK", name: "Snivy", card_number: "001/086",
  rarity: "Common", image_url: null, tcgplayer_url: null, market_usd: 0.11, priced_on: "2026-12-22", set_match: true, ...o,
})
const typeAndFind = (text: string) => {
  fireEvent.change(screen.getByLabelText("Card line"), { target: { value: text } })
  fireEvent.click(screen.getByRole("button", { name: "Find" }))
}

describe("CardScanner", () => {
  it("shows the matches with prices and an exact-set badge; Add waits for a pick, then saves it as a raw claim", async () => {
    const f = vi.fn(async (url: string) =>
      String(url).startsWith("/api/physical/claims")
        ? new Response(JSON.stringify({ id: "c1", quantity: 2 }), { status: 201 })
        : new Response(JSON.stringify({ ok: true, cards: [card(), card({ single_id: "b", name: "Sewaddle", set_match: false })] }), { status: 200 }),
    )
    vi.stubGlobal("fetch", f)
    render(<CardScanner />)
    fireEvent.click(screen.getByRole("button", { name: "Pokémon" }))
    typeAndFind("BLK EN 001/086")
    await waitFor(() => expect(screen.getByTestId("scan-cards")).toBeTruthy())
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe("/api/physical/scan-match?q=BLK%20EN%20001%2F086&game=pokemon")
    expect(screen.getByTestId("scan-cards").textContent).toContain("Exact set match")
    expect(screen.getByTestId("scan-cards").textContent).toContain("$0.11")
    expect(screen.getByText("2 cards carry that number — tap yours.")).toBeTruthy()
    const add = screen.getByTestId("scan-claim") as HTMLButtonElement
    expect(add.disabled).toBe(true)
    fireEvent.click(screen.getByText("Sewaddle"))
    expect(add.disabled).toBe(false)
    fireEvent.click(add)
    await waitFor(() => expect(screen.getByTestId("scan-claim-done").textContent).toContain("you now have 2"))
    const post = f.mock.calls.find((c) => String((c as unknown[])[0]) === "/api/physical/claims") as unknown as [string, RequestInit]
    expect(JSON.parse(String(post[1].body))).toEqual({ kind: "raw", singleId: "b", via: "typed" })
  })
  it("typed words with no card number search by name; a cut answer asks for another word (2026-12-24)", async () => {
    let extra: Record<string, unknown> = { more: true, too_many: false }
    const f = vi.fn(async (_url: string) => new Response(JSON.stringify({ ok: true, ...extra, cards: [card({ set_match: undefined }), card({ single_id: "b", name: "Servine", set_match: undefined })] }), { status: 200 }))
    vi.stubGlobal("fetch", f)
    render(<CardScanner />)
    typeAndFind("snivy black bolt")
    await waitFor(() => expect(screen.getByTestId("scan-cards")).toBeTruthy())
    expect(String(f.mock.calls[0][0])).toBe("/api/physical/search?q=snivy%20black%20bolt")
    expect(document.body.textContent).toContain("The top 2 matches")
    extra = { more: true, too_many: true }
    typeAndFind("snivy")
    await waitFor(() => expect(document.body.textContent).toContain("That matches a lot of cards."))
  })
  it("asks which printing only when the card comes more than one way, and sends the answer", async () => {
    const f = vi.fn(async (url: string, _init?: RequestInit) =>
      String(url).startsWith("/api/physical/claims")
        ? new Response(JSON.stringify({ id: "c1", quantity: 1 }), { status: 201 })
        : new Response(JSON.stringify({ ok: true, cards: [card({ printings: ["Normal", "Reverse Holofoil"] }), card({ single_id: "b", name: "Servine", printings: ["Holofoil"] }), card({ single_id: "c", name: "Serperior", printings: null })] }), { status: 200 }),
    )
    vi.stubGlobal("fetch", f)
    render(<CardScanner />)
    typeAndFind("snivy")
    await waitFor(() => expect(screen.getByTestId("scan-cards")).toBeTruthy())
    for (const one of ["Servine", "Serperior"]) {
      fireEvent.click(screen.getByText(one))
      expect(screen.queryByTestId("scan-printings")).toBeNull()
    }
    // 2026-12-26: "Not sure" used to be chosen from the start, so 49 real cards were saved without being asked.
    const add = screen.getByTestId("scan-claim") as HTMLButtonElement
    expect(add.disabled).toBe(false)
    fireEvent.click(screen.getByText("Snivy"))
    expect(add.disabled).toBe(true)
    expect(screen.getByRole("button", { name: "Not sure" }).getAttribute("aria-pressed")).toBe("false")
    expect(document.body.textContent).toContain("Say which printing first.")
    fireEvent.click(add)
    expect(f.mock.calls.some((c) => String(c[0]) === "/api/physical/claims")).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: "Not sure" }))
    expect(add.disabled).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: "Reverse Holofoil" }))
    fireEvent.click(add)
    await screen.findByTestId("scan-claim-done")
    expect(JSON.parse(String(f.mock.calls.find((c) => String(c[0]) === "/api/physical/claims")![1]!.body))).toEqual({ kind: "raw", singleId: "a", via: "typed", printing: "Reverse Holofoil" })
  })
  it("a name with no match says so in words about a name, not a number", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, cards: [], more: false }), { status: 200 })))
    render(<CardScanner />)
    typeAndFind("zzzz")
    expect((await screen.findByTestId("scan-none")).textContent).toContain("No card in our catalogue matches")
  })
  it("a failed or unreadable save is an error, never 'Added'", async () => {
    let claimRes = () => new Response(JSON.stringify({ error: "That card isn't in our catalogue. Scan or type it again." }), { status: 400 })
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).startsWith("/api/physical/claims") ? claimRes() : new Response(JSON.stringify({ ok: true, cards: [card()] }), { status: 200 }))))
    render(<CardScanner />)
    typeAndFind("BLK EN 001/086")
    await waitFor(() => expect(screen.getByTestId("scan-cards")).toBeTruthy())
    fireEvent.click(screen.getByText("Snivy"))
    fireEvent.click(screen.getByTestId("scan-claim"))
    await waitFor(() => expect(screen.getByTestId("scan-claim-error").textContent).toContain("isn't in our catalogue"))
    claimRes = () => new Response(JSON.stringify({ ok: true }), { status: 201 })
    fireEvent.click(screen.getByTestId("scan-claim"))
    await waitFor(() => expect(screen.getByTestId("scan-claim-error").textContent).toContain("Couldn't add it"))
    expect(screen.queryByTestId("scan-claim-done")).toBeNull()
  })
  it("a look-alike match says what it read and asks for a picture check", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, cards: [card({ set_match: false, fuzzy: true, matched: { number: "156/152" } })] }), { status: 200 })))
    render(<CardScanner />)
    typeAndFind("156/152")
    await waitFor(() => expect(screen.getByTestId("scan-fuzzy").textContent).toContain("“156/152”"))
    expect(screen.getByTestId("scan-fuzzy").textContent).toContain("check the picture")
  })
  it("a clean read with no match says what it read — not an error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, cards: [] }), { status: 200 })))
    render(<CardScanner />)
    typeAndFind("4/102")
    await waitFor(() => expect(screen.getByTestId("scan-none").textContent).toContain("“4/102”"))
    expect(screen.queryByTestId("scan-error")).toBeNull()
  })
  it("a failed lookup shows the route's message, never 'no match'", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Too many lookups. Try again in a little while." }), { status: 429 })))
    render(<CardScanner />)
    typeAndFind("SSP EN 122/191")
    await waitFor(() => expect(screen.getByTestId("scan-error").textContent).toContain("Too many lookups"))
    expect(screen.queryByTestId("scan-none")).toBeNull()
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline") }))
    typeAndFind("SSP EN 122/191")
    await waitFor(() => expect(screen.getByTestId("scan-error").textContent).toContain("check your connection"))
  })
  it("slab mode: a typed cert is checked with PSA and says what PSA confirmed; a refusal shows the route's copy", async () => {
    let res = () => new Response(JSON.stringify({ id: "g1", quantity: 1, slab: { grade: "GEM MT 10", subject: "PIKACHU" } }), { status: 201 })
    const f = vi.fn(async () => res())
    vi.stubGlobal("fetch", f)
    render(<CardScanner />)
    fireEvent.click(screen.getByRole("button", { name: "PSA slab" }))
    expect(screen.queryByLabelText("Card line")).toBeNull()
    fireEvent.change(screen.getByLabelText("Cert number"), { target: { value: "84704893" } })
    fireEvent.click(screen.getByRole("button", { name: "Check with PSA" }))
    await waitFor(() => expect(screen.getByTestId("slab-done").textContent).toContain("PSA confirms PIKACHU, GEM MT 10"))
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("/api/physical/claims")
    expect(JSON.parse(String(init.body))).toEqual({ kind: "graded", grader: "psa", certNumber: "84704893" })
    res = () => new Response(JSON.stringify({ error: "That slab is already on another collector's profile." }), { status: 409 })
    fireEvent.click(screen.getByRole("button", { name: "Check with PSA" }))
    await waitFor(() => expect(screen.getByTestId("slab-error").textContent).toContain("another collector"))
    expect(screen.queryByTestId("slab-done")).toBeNull()
  })
  it("slab mode: a 2xx without PSA's grade is never shown as added", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 201 })))
    render(<CardScanner />)
    fireEvent.click(screen.getByRole("button", { name: "PSA slab" }))
    fireEvent.change(screen.getByLabelText("Cert number"), { target: { value: "84704893" } })
    fireEvent.click(screen.getByRole("button", { name: "Check with PSA" }))
    await waitFor(() => expect(screen.getByTestId("slab-error").textContent).toContain("Couldn't add that slab"))
  })
})
