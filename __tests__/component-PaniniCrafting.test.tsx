// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, cleanup, fireEvent, screen, waitFor, act } from "@testing-library/react"

/** The Crafting half of the Panini Challenges page. Held: unread, old, none and failed are four messages; no value is
 *  shown without a rate and a priced pack; burning is called permanent; buying to burn is judged against the ask. */

vi.mock("next/link", () => ({ default: ({ children, href }: { children?: React.ReactNode; href?: string }) => <a href={href}>{children}</a> }))
import type React from "react"
import PaniniCrafting from "@/components/panini/PaniniCrafting"
import PaniniGameOn from "@/components/panini/PaniniGameOn"
import type { PaniniCraftCard, PaniniCraftingRead } from "@/lib/panini/crafting"

const card = (id: string, fmv: number | null, owned: number | null = null): PaniniCraftCard => ({ external_id: id, player_name: `Player ${id}`, set_name: "Base", parallel: "Base", mint_cap: 749, thumbnail_url: null, product_name: "X", fmv_usd: fmv, low_ask_usd: 3, room: 40, owned })
const read = (over: Partial<PaniniCraftingRead> = {}): PaniniCraftingRead => ({
  read_at: "2026-12-25T02:00:00Z", username: null, source: null, username_seen: null, points_per_card: 10,
  packs: [{ pack_id: "755", name: "2022 Panini NFT Prizm FIFA World Cup Soccer Packs", price_points: 100, remaining: 4861, last_sale_usd: 13, low_ask_usd: 13 }],
  events: [
    { cid: 4225, name: "2021 Panini Blockchain NBA Packs Entertainment", rarity: "Common", remaining: 118370, ends_at: "2027-01-31T19:22:44Z", cards_known: 284, low_ask_usd: 2, cards: [card("a", 1), card("b", 4)] },
    { cid: 4308, name: "2021 Panini Blockchain UFC Packs Entertainment", rarity: "Common", remaining: 21022, ends_at: "2027-01-31T19:22:44Z", cards_known: 0, low_ask_usd: null, cards: [] },
  ], mine: null, ...over,
})
let answer: () => Response
beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => answer())) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.localStorage.clear(); window.location.hash = "" })
const show = (initial: PaniniCraftingRead | null, stale = false) => render(<PaniniCrafting collection="panini-blockchain" initial={initial} stale={stale} />)

describe("Panini Crafting", () => {
  it("says what a burned card returns, who that suits, and that it is permanent", () => {
    show(read())
    const worth = screen.getByTestId("panini-crafting-worth").textContent!
    expect(worth).toContain("about $1.30")
    expect(worth).toContain("10 cards buy a 2022 Prizm FIFA World Cup Soccer pack, which last sold for $13.00, before any selling fee")
    expect(worth).toContain("asks $2.00, so you would pay more than you get back")
    expect(document.body.textContent).toContain("gone for good")
    expect(screen.getByTestId("panini-craft-event-4225").textContent).toContain("burn pays more")
    expect(screen.getByTestId("panini-craft-event-4308").textContent).toMatch(/doesn.t have this product.s card list/)
  })
  it("without a measured rate or a priced pack there is no value and no verdict", () => {
    for (const r of [read({ points_per_card: null }), read({ packs: [] })]) {
      show(r)
      expect(screen.getByTestId("panini-crafting-worth").textContent).toContain("can’t say what a burned card is worth")
      expect(document.body.textContent).not.toContain("burn pays more")
      cleanup()
    }
  })
  it("failed, never read, old and none are four different messages", () => {
    show(null); expect(document.body.textContent).toMatch(/Couldn.t load/); cleanup()
    show(read({ read_at: null, events: [] })); expect(screen.getByTestId("panini-crafting-unread")).toBeTruthy(); expect(screen.queryByTestId("panini-crafting-none")).toBeNull(); cleanup()
    show(read({ events: [] }), true); expect(screen.getByTestId("panini-crafting-stale")).toBeTruthy(); expect(screen.queryByTestId("panini-crafting-none")).toBeNull(); cleanup()
    show(read({ events: [] })); expect(screen.getByTestId("panini-crafting-none")).toBeTruthy()
  })
  it("a username shows the cards that can burn and which return more burned; a failed check says so", async () => {
    answer = () => new Response("{}", { status: 503, headers: { "content-type": "application/json" } })
    show(read())
    fireEvent.change(screen.getByLabelText(/can burn/), { target: { value: "Bob" } })
    fireEvent.click(screen.getByRole("button", { name: "Check" }))
    await waitFor(() => expect(screen.getByTestId("panini-crafting-status").textContent).toMatch(/couldn.t be checked/))
    expect(screen.queryByTestId("panini-crafting-mine")).toBeNull()
    answer = () => new Response(JSON.stringify(read({ username: "bob", source: "seen", username_seen: true, mine: { copies: 3, cards: [card("a", 1, 2), card("b", 4, 1)] } })), { status: 200, headers: { "content-type": "application/json" } })
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(screen.getByTestId("panini-crafting-mine").textContent).toContain("3 of your cards can still burn"))
    expect(screen.getByTestId("panini-crafting-mine").textContent).toContain("That is 30 points. 1 of the cards below returns more burned than sold.")
  })
})

describe("Challenges and Crafting share a page", () => {
  it("opens on Challenges and follows the address", () => {
    render(<PaniniGameOn challenges={<p>CH</p>} crafting={<p>CR</p>} />)
    expect(screen.getByText("CH")).toBeTruthy()
    act(() => { window.location.hash = "#crafting"; window.dispatchEvent(new Event("hashchange")) })
    expect(screen.getByText("CR")).toBeTruthy()
    expect(screen.queryByText("CH")).toBeNull()
    expect(screen.getByRole("link", { name: "Crafting" }).getAttribute("aria-current")).toBe("page")
  })
})
