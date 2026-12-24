// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"
import PhysicalProfileChoice from "@/components/physical/PhysicalProfileChoice"
import PublicPhysicalCards from "@/components/physical/PublicPhysicalCards"
import { cardDay } from "@/lib/physical/profile-section"

// 2026-12-24. The choice marked is always the SAVED one; prices appear only when the collector chose prices; a raw card
// is self-reported and a slab is "PSA-verified card and grade", never owned; hidden and failed look the same to a visitor.

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
type R = { status?: number; body: unknown } | "offline"
function serve(...rs: R[]) {
  const f = vi.fn(async (_u: string, _i?: RequestInit) => {
    const r = rs.length > 1 ? rs.shift()! : rs[0]
    if (r === "offline") throw new TypeError("Failed to fetch")
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 })
  })
  vi.stubGlobal("fetch", f)
  return f
}
const radio = (name: string) => screen.getByRole("radio", { name }) as HTMLInputElement

describe("PhysicalProfileChoice", () => {
  it("marks the saved choice, saves a new one and links to the profile only once something is shown", async () => {
    const f = serve({ body: { visibility: "off", username: "trev" } }, { body: { visibility: "cards" } })
    render(<PhysicalProfileChoice />)
    await screen.findByRole("radiogroup")
    expect(radio("Private").checked).toBe(true)
    expect(screen.queryByRole("link")).toBeNull()
    fireEvent.click(radio("Show my cards"))
    await waitFor(() => expect(radio("Show my cards").checked).toBe(true))
    expect(JSON.parse(String(f.mock.calls[1][1]!.body))).toEqual({ visibility: "cards" })
    expect(screen.getByRole("link").getAttribute("href")).toBe("/profile/trev#physical-cards")
  })
  it("a save that fails re-reads the saved choice and never says Saved", async () => {
    for (const lost of ["offline", { status: 500, body: {} }, { body: {} }] as R[]) {
      serve({ body: { visibility: "value", username: "trev" } }, lost, { body: { visibility: "value", username: "trev" } })
      render(<PhysicalProfileChoice />)
      await screen.findByRole("radiogroup")
      fireEvent.click(radio("Private"))
      expect((await screen.findByTestId("profile-choice-message")).textContent).not.toMatch(/^Saved/)
      await waitFor(() => expect(radio("Show my cards and prices").checked).toBe(true))
      cleanup()
    }
  })
  it("a failed read shows no choice at all, and can be retried; no username asks for one", async () => {
    serve({ status: 500, body: {} }, { body: { visibility: "cards", username: null } })
    render(<PhysicalProfileChoice />)
    await screen.findByTestId("profile-choice-error")
    expect(screen.queryByRole("radio")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByRole("radiogroup")
    expect(screen.getByRole("link").getAttribute("href")).toBe("/profile/edit")
  })
})

const card = (i: number, o: Record<string, unknown> = {}) => ({ name: `Card ${i}`, set_name: "Set", card_number: `${i}/99`, image_url: null, printing: "Normal", quantity: 1, market_usd: 5, ...o })
const section = (o: Record<string, unknown> = {}) => ({ shown: true, show_value: true, copies: 3, cards: 2, sets: 1, slabs: 0, value_usd: 10, unpriced_copies: 1, top_cards: [card(1, { quantity: 2 }), card(2, { market_usd: null })], top_slabs: [], ...o })

describe("PublicPhysicalCards", () => {
  it("prices on: the total, the unpriced count, a missing price in words and never $0", async () => {
    serve({ body: section() })
    render(<PublicPhysicalCards username="trev" />)
    const t = (await screen.findByTestId("public-physical-cards")).textContent!
    expect(t).toContain("3 cards from 1 set · $10.00 at TCGplayer market, 1 card with no price")
    expect(t).toContain("$5.00 ×2")
    expect(t).toContain("No price")
    expect(t).not.toContain("$0")
    expect(t).toContain("Self-reported by the collector.")
    expect(t).toContain("aren't part of Portfolio FMV")
  })
  it("prices off: no dollar figure anywhere", async () => {
    serve({ body: section({ show_value: false, value_usd: null, unpriced_copies: null, top_cards: [card(1, { market_usd: null })] }) })
    render(<PublicPhysicalCards username="trev" />)
    const t = (await screen.findByTestId("public-physical-cards")).textContent!
    expect(t).not.toMatch(/\$|price/i)
  })
  it("a slab is PSA-verified card and grade; six cards show before the rest", async () => {
    serve({ body: section({ cards: 20, slabs: 1, top_cards: Array.from({ length: 12 }, (_, i) => card(i)), top_slabs: [{ grader: "psa", grade: "GEM MT 10", subject: "LILLARD", year: "2012", set_name: "PRIZM", card_number: "245" }] }) })
    render(<PublicPhysicalCards username="trev" />)
    expect((await screen.findByTestId("public-slabs")).textContent).toContain("PSA-verified card and grade")
    expect(screen.getByTestId("public-raw").children).toHaveLength(6)
    fireEvent.click(screen.getByRole("button", { name: "Show 6 more" }))
    expect(screen.getByTestId("public-raw").children).toHaveLength(12)
    expect(screen.getByTestId("public-physical-cards").textContent).toContain("And 8 more cards.")
  })
  it.each<[string, R]>([["hidden", { body: { shown: false } }], ["failed", { status: 500, body: {} }], ["offline", "offline"], ["misshapen", { body: { shown: true } }], ["empty", { body: section({ cards: 0, copies: 0, slabs: 0, top_cards: [] }) }]])("renders nothing: %s", async (_n, r) => {
    const f = serve(r)
    const { container } = render(<PublicPhysicalCards username="trev" />)
    await waitFor(() => expect(f).toHaveBeenCalled())
    await new Promise((ok) => setTimeout(ok, 0))
    expect(container.innerHTML).toBe("")
  })
})

it("cardDay reads a calendar day as written and refuses anything else", () => {
  expect(cardDay("2026-12-23")).toBe("Dec 23, 2026")
  expect(cardDay("2026-01-01T00:00:00Z")).toBe("Jan 1, 2026")
  for (const bad of [null, undefined, "", "soon", "2026-13-01"]) expect(cardDay(bad)).toBeNull()
})
