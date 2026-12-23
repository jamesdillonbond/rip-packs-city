// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"
import CardScanner from "@/components/physical/CardScanner"

// 2026-12-22 card scanner, typed path (the camera and OCR paths end in the same find()). Three states, never two:
// a failed lookup says it failed, a clean read with no match says what it read, and matches render to tap — with
// saving to a profile visibly not available yet.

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
  it("shows the matches with prices and an exact-set badge, and says saving is not available yet", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ ok: true, cards: [card(), card({ single_id: "b", name: "Sewaddle", set_match: false })] }), { status: 200 }))
    vi.stubGlobal("fetch", f)
    render(<CardScanner />)
    fireEvent.click(screen.getByRole("button", { name: "Pokémon" }))
    typeAndFind("BLK EN 001/086")
    await waitFor(() => expect(screen.getByTestId("scan-cards")).toBeTruthy())
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe("/api/physical/scan-match?q=BLK%20EN%20001%2F086&game=pokemon")
    expect(screen.getByTestId("scan-cards").textContent).toContain("Exact set match")
    expect(screen.getByTestId("scan-cards").textContent).toContain("$0.11")
    expect(screen.getByText("2 cards carry that number — tap yours.")).toBeTruthy()
    expect((screen.getByRole("button", { name: "Add to my profile" }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId("scan-claim-soon")).toBeTruthy()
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
})
