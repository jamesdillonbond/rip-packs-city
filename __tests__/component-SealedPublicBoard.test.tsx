// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, screen, cleanup, fireEvent } from "@testing-library/react"
import SealedPublicBoard, { sortSealedRows } from "@/components/sealed/SealedPublicBoard"
import type { SealedPublicRow } from "@/lib/sealed/public-board-shape"

// The public sealed board body. A failed read says so (never "no products"); an empty game says
// so in words; unknown MSRP / change render "—"; game tabs are links on /sealed, buttons in the admin preview.

afterEach(cleanup)
const row = (o: Partial<SealedPublicRow> = {}): SealedPublicRow => ({
  product_id: "a", game: "pokemon", set: "ME03", name: "Box", product_type: "booster_box", image_url: null, tcgplayer_url: null,
  msrp_usd: null, market_usd: 100, priced_on: "2026-12-20", spread_pct: null, change_7d_pct: null, change_30d_pct: null, released_on: null, preorder: false, ...o,
})

describe("SealedPublicBoard", () => {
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

describe("sortSealedRows", () => {
  it("puts MSRP-seeded rows first by spread, the rest by price; 30-day sort puts unknowns last", () => {
    const rows = [row({ product_id: "x", market_usd: 500 }), row({ product_id: "y", spread_pct: 20, msrp_usd: 100 }), row({ product_id: "z", spread_pct: 60, msrp_usd: 50 })]
    expect(sortSealedRows(rows, "spread").map((r) => r.product_id)).toEqual(["z", "y", "x"])
    expect(sortSealedRows(rows, "market").map((r) => r.product_id)).toEqual(["x", "y", "z"])
    expect(sortSealedRows([row({ product_id: "u" }), row({ product_id: "v", change_30d_pct: 5 })], "change30").map((r) => r.product_id)).toEqual(["v", "u"])
  })
})
