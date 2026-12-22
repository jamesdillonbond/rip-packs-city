// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, screen, cleanup, fireEvent } from "@testing-library/react"
import SealedPublicBoard, { revealCurrentChip, sortSealedRows } from "@/components/sealed/SealedPublicBoard"
import type { SealedPublicRow } from "@/lib/sealed/public-board-shape"

// The public sealed board body. A failed read says so (never "no products"); an empty game says
// so in words; unknown MSRP / change render "—"; game tabs are links on /sealed, buttons in the admin preview.

afterEach(cleanup)
const row = (o: Partial<SealedPublicRow> = {}): SealedPublicRow => ({
  product_id: "a", game: "pokemon", set: "ME03", name: "Box", product_type: "booster_box", image_url: null, tcgplayer_url: null,
  msrp_usd: null, market_usd: 100, priced_on: "2026-12-20", spread_pct: null, change_7d_pct: null, change_30d_pct: null, released_on: null, preorder: false, ...o,
})

describe("SealedPublicBoard", () => {
  it("Below MSRP lists only released products under their MSRP, furthest below first", () => {
    const rows = [
      row({ product_id: "up", name: "Up", msrp_usd: 100, spread_pct: 40 }),
      row({ product_id: "d1", name: "DownLittle", msrp_usd: 100, spread_pct: -5 }),
      row({ product_id: "d2", name: "DownLots", msrp_usd: 100, spread_pct: -25 }),
      row({ product_id: "pre", name: "Pre", msrp_usd: 100, preorder: true, released_on: "2027-03-05" }),
      row({ product_id: "none", name: "NoMsrp" }),
    ]
    render(<SealedPublicBoard board={{ ok: true, game: "magic", rows, pricedOn: "2026-12-21" }} basePath="/sealed" initialSort="below" />)
    const names = Array.from(screen.getByTestId("sealed-rows").querySelectorAll("li")).map((li) => li.textContent ?? "")
    expect(names.map((t) => t.match(/DownLots|DownLittle|Up|Pre|NoMsrp/)?.[0])).toEqual(["DownLots", "DownLittle"])
    expect(screen.getAllByRole("link").find((a) => a.textContent === "Lorcana")?.getAttribute("href")).toBe("/sealed?game=lorcana&sort=below")
  })
  it("server mode: view and type are links that re-read the board, and a partial view says how many it holds", () => {
    const rows = [row({ product_id: "a", name: "A", product_type: "etb" }), row({ product_id: "b", name: "B", product_type: "etb" })]
    render(<SealedPublicBoard board={{ ok: true, game: "pokemon", rows, pricedOn: "2026-12-21", view: "market", type: "etb", total: 412, types: [{ type: "booster_box", n: 3 }, { type: "etb", n: 412 }] }} basePath="/sealed" />)
    const links = screen.getAllByRole("link")
    expect(links.find((a) => a.textContent === "Below MSRP")?.getAttribute("href")).toBe("/sealed?game=pokemon&sort=below&type=etb")
    expect(links.find((a) => a.textContent === "Booster box")?.getAttribute("href")).toBe("/sealed?game=pokemon&sort=market&type=booster_box")
    expect(links.find((a) => a.textContent === "All")?.getAttribute("href")).toBe("/sealed?game=pokemon&sort=market")
    expect(links.find((a) => a.textContent === "Most valuable")?.getAttribute("aria-current")).toBe("page")
    expect(screen.queryByRole("tab")).toBeNull()
    expect(screen.getByTestId("sealed-partial").textContent).toMatch(/holds 412 products; the first 2/)
  })
  it("server mode: a search keeps the term in every link, offers Clear, and an empty search says what it searched", () => {
    render(<SealedPublicBoard board={{ ok: true, game: "pokemon", rows: [], pricedOn: null, view: "market", type: "etb", total: 0, types: [{ type: "etb", n: 4 }], query: "zzz" }} basePath="/sealed" />)
    const links = screen.getAllByRole("link")
    expect(links.find((a) => a.textContent === "Below MSRP")?.getAttribute("href")).toBe("/sealed?game=pokemon&sort=below&type=etb&q=zzz")
    expect(links.find((a) => a.textContent === "Clear")?.getAttribute("href")).toBe("/sealed?game=pokemon&sort=market&type=etb")
    expect(screen.getByTestId("sealed-none-in-view").textContent).toMatch(/No Pokémon product matching “zzz” \(elite trainer box\)/)
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("zzz")
    expect(screen.queryByTestId("sealed-empty")).toBeNull()
  })
  it("server mode: an empty view keeps its controls and says what is empty", () => {
    render(<SealedPublicBoard board={{ ok: true, game: "one_piece", rows: [], pricedOn: null, view: "below", type: null, total: 0, types: [{ type: "booster_box", n: 3 }] }} basePath="/sealed" />)
    expect(screen.queryByTestId("sealed-empty")).toBeNull()
    expect(screen.getByTestId("sealed-none-in-view").textContent).toMatch(/No released One Piece/)
    expect(screen.getAllByRole("link").some((a) => a.textContent === "Above MSRP")).toBe(true)
  })
  it("Below MSRP with nothing below says so in words, not a blank list", () => {
    render(<SealedPublicBoard board={{ ok: true, game: "magic", rows: [row({ msrp_usd: 100, spread_pct: 12 })], pricedOn: "2026-12-21" }} basePath="/sealed" initialSort="below" />)
    expect(screen.getByTestId("sealed-none-in-view").textContent).toMatch(/No released Magic/)
  })
  it("a store-standard MSRP is labelled on its row", () => {
    render(<SealedPublicBoard board={{ ok: true, game: "pokemon", rows: [row({ msrp_usd: 59.99, spread_pct: 400, msrp_standard: true })], pricedOn: "2026-12-21" }} basePath="/sealed" />)
    expect(screen.getByTestId("sealed-rows").textContent).toMatch(/MSRP \$59\.99 \(store standard\)/)
  })
  it("a pre-order says so instead of a vs-MSRP figure", () => {
    render(<SealedPublicBoard board={{ ok: true, game: "one_piece", rows: [row({ msrp_usd: 119.76, preorder: true, released_on: "2027-03-05" })], pricedOn: "2026-12-21" }} basePath="/sealed" />)
    expect(document.body.textContent).toMatch(/pre-order · out 2027-03-05/)
    expect(document.body.textContent).not.toMatch(/vs MSRP/)
  })
  it("a failed read says so", () => {
    render(<SealedPublicBoard board={{ ok: false, game: "pokemon" }} basePath="/sealed" />)
    expect(screen.getByTestId("sealed-unavailable")).toBeTruthy()
    expect(screen.queryByTestId("sealed-empty")).toBeNull()
  })
  it("an empty game says so in words", () => {
    render(<SealedPublicBoard board={{ ok: true, game: "lorcana", rows: [], pricedOn: null }} basePath="/sealed" />)
    expect(screen.getByTestId("sealed-empty").textContent).toMatch(/No Lorcana product priced/)
  })
  it("renders unknowns as — and links the game tabs", () => {
    render(<SealedPublicBoard board={{ ok: true, game: "pokemon", rows: [row()], pricedOn: "2026-12-20" }} basePath="/sealed" />)
    const list = screen.getByTestId("sealed-rows")
    expect(list.textContent).toContain("MSRP — · 7d — · 30d —")
    expect(list.textContent).toContain("no MSRP on file")
    expect(list.textContent).not.toContain("$0.00")
    expect(screen.getByText("One Piece").closest("a")!.getAttribute("href")).toBe("/sealed?game=one_piece")
    expect(screen.getByText(/latest 2026-12-20/)).toBeTruthy()
  })
  it("filters by product type", () => {
    render(<SealedPublicBoard board={{ ok: true, game: "pokemon", rows: [row(), row({ product_id: "b", name: "ETB One", product_type: "etb" })], pricedOn: null }} basePath="/sealed" />)
    fireEvent.click(screen.getByRole("button", { name: "Elite Trainer Box" }))
    expect(screen.getByTestId("sealed-rows").textContent).toContain("ETB One")
    expect(screen.getByTestId("sealed-rows").textContent).not.toContain("Booster box")
  })
})

describe("Moved this week view (server mode)", () => {
  it("shows each row's weekly move where the other views show vs MSRP, and an empty view says nothing moved", () => {
    render(<SealedPublicBoard board={{ ok: true, game: "pokemon", rows: [row({ msrp_usd: 100, spread_pct: 12, change_7d_pct: -17.7 })], pricedOn: "2026-12-21", view: "change7", type: null, total: 1, types: [] }} basePath="/sealed" />)
    expect(screen.getByTestId("sealed-rows").textContent).toContain("−17.7% this week")
    expect(screen.getByTestId("sealed-rows").textContent).not.toContain("vs MSRP")
  })
  it("empty", () => {
    render(<SealedPublicBoard board={{ ok: true, game: "lorcana", rows: [], pricedOn: null, view: "change7", type: null, total: 0, types: [] }} basePath="/sealed" />)
    expect(screen.getByTestId("sealed-none-in-view").textContent).toContain("moved 5% or more this week")
  })
})

describe("sortSealedRows", () => {
  it("puts MSRP-seeded rows first by spread, the rest by price; 30-day sort puts unknowns last", () => {
    const rows = [row({ product_id: "x", market_usd: 500 }), row({ product_id: "y", spread_pct: 20, msrp_usd: 100 }), row({ product_id: "z", spread_pct: 60, msrp_usd: 50 })]
    expect(sortSealedRows(rows, "spread").map((r) => r.product_id)).toEqual(["z", "y", "x"])
    expect(sortSealedRows(rows, "market").map((r) => r.product_id)).toEqual(["x", "y", "z"])
    expect(sortSealedRows([row({ product_id: "u" }), row({ product_id: "v", change_30d_pct: 5 })], "change30").map((r) => r.product_id)).toEqual(["v", "u"])
  })
  it("Moved this week (2026-12-21): biggest move first in either direction; under 5% or unknown is left out", () => {
    const rows = [row({ product_id: "a", change_7d_pct: 12 }), row({ product_id: "b", change_7d_pct: -30 }), row({ product_id: "c", change_7d_pct: 4.9 }), row({ product_id: "d" })]
    expect(sortSealedRows(rows, "change7").map((r) => r.product_id)).toEqual(["b", "a"])
  })
})

describe("revealCurrentChip (2026-12-21)", () => {
  const nav = (navBox: { left: number; right: number }, chipBox: { left: number; right: number }) => {
    const el = document.createElement("nav")
    const a = document.createElement("a")
    a.setAttribute("aria-current", "page")
    el.appendChild(a)
    el.getBoundingClientRect = () => ({ ...navBox }) as DOMRect
    a.getBoundingClientRect = () => ({ ...chipBox }) as DOMRect
    el.scrollLeft = 0
    return el
  }
  it("scrolls a chip cut off on the right fully into view, and leaves a visible one alone", () => {
    const cut = nav({ left: 0, right: 320 }, { left: 280, right: 420 })
    revealCurrentChip(cut)
    expect(cut.scrollLeft).toBe(112)
    const ok = nav({ left: 0, right: 320 }, { left: 10, right: 100 })
    revealCurrentChip(ok)
    expect(ok.scrollLeft).toBe(0)
  })
})

