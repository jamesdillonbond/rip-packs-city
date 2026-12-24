// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, cleanup, fireEvent, screen, waitFor } from "@testing-library/react"

/**
 * `?product=<slug>` on the Panini Sniper and Packs tabs (2026-12-24). Held: only that product's rows are shown; a
 * filter that could not be applied says the list is NOT filtered (never the whole list under the product's name);
 * a remembered league does not narrow it further; clearing it brings the whole list back.
 */

vi.mock("next/link", () => ({ default: ({ children, href }: { children?: React.ReactNode; href?: string }) => <a href={href}>{children}</a> }))
vi.mock("@/components/insights/DegradedDataNotice", () => ({ default: () => null }))

import type React from "react"
import PaniniSniper, { type PaniniSniperData, type PaniniSniperDeal } from "@/components/collection/PaniniSniper"
import { buildCatalogue } from "@/lib/panini/catalogue"
import { resetCatalogueCache } from "@/lib/panini/catalogue-client"
import { PANINI_SCOPE_STORAGE_KEY } from "@/lib/panini/scope"

const cat = buildCatalogue(
  [{ name: "2026 Panini NFT Prizm World Cup", slug: "2026-prizm-world-cup", editions: 10, sets: 2, fmv_total_usd: 1, listed_editions: 1, sales_30d: 0, product_set_ids: [2332] }],
  null,
)
const deal = (sku: string, player_name: string): PaniniSniperDeal => ({
  sku, player_name, parallel: "Base", tier: "RARE", serial_number: 5, mint_cap: 49, ask_usd: 400, last_sale_usd: null, fmv_usd: 650,
  discount_pct: 38, est_profit_usd: 250, special_flag: null, ask_confirmed_at: "2026-12-24T15:00:00Z", recent_sales_median_usd: 600,
  recent_sales_n: 3, deal_basis: "fmv_and_recent_sales",
})
const data: PaniniSniperData = {
  deals: [deal("packcard-2332_1_1_1__5_49", "Lionel Messi"), deal("packcard-9_1_1_1__5_49", "LeBron James")],
  dealsError: false, dealsCapped: false, coverage: null, computedAt: "2026-12-24T16:00:00Z",
}
let catalogueStatus = 200
const players = () => [...document.querySelectorAll("tbody tr")].map((r) => (/Messi|LeBron/.exec(r.textContent ?? "") ?? [""])[0])

beforeEach(() => {
  resetCatalogueCache()
  catalogueStatus = 200
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    if (String(u).startsWith("/api/panini-catalogue")) return new Response(JSON.stringify(catalogueStatus === 200 ? cat : { error: "x" }), { status: catalogueStatus, headers: { "content-type": "application/json" } })
    return new Response(JSON.stringify({ error: "x" }), { status: 503, headers: { "content-type": "application/json" } })
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
  window.history.replaceState(null, "", "/")
})

describe("one Panini product on a tab", () => {
  it("shows only its rows, names it, ignores a remembered league, and clears back to everything", async () => {
    window.localStorage.setItem(PANINI_SCOPE_STORAGE_KEY, "nba")
    window.history.replaceState(null, "", "/panini-blockchain/sniper?product=2026-prizm-world-cup")
    render(<PaniniSniper data={data} degraded={null} />)
    await waitFor(() => expect(players()).toEqual(["Messi"]))
    expect(screen.getByTestId("panini-product-strip").textContent).toContain("2026 Panini NFT Prizm World Cup")
    expect(document.body.textContent).toContain("Showing 1 of 2")
    fireEvent.click(screen.getByRole("button", { name: "Show every product" }))
    await waitFor(() => expect(players()).toHaveLength(2))
    expect(window.location.search).toBe("")
    expect(screen.queryByTestId("panini-product-strip")).toBeNull()
  })

  it("a failed list or an unknown product says the rows are not filtered, and never names the product as applied", async () => {
    catalogueStatus = 503
    window.history.replaceState(null, "", "/panini-blockchain/sniper?product=2026-prizm-world-cup")
    render(<PaniniSniper data={data} degraded={null} />)
    await waitFor(() => expect(screen.getByTestId("panini-product-strip").textContent).toContain("not filtered"))
    expect(players()).toHaveLength(2)
    expect(document.body.textContent).not.toContain("Showing one product")
    cleanup()
    catalogueStatus = 200
    window.history.replaceState(null, "", "/panini-blockchain/sniper?product=made-up")
    render(<PaniniSniper data={data} degraded={null} />)
    await waitFor(() => expect(screen.getByTestId("panini-product-strip").textContent).toContain("not filtered"))
    expect(players()).toHaveLength(2)
  })

  it("no-change control: without ?product= there is no strip and no catalogue read", () => {
    render(<PaniniSniper data={data} degraded={null} />)
    expect(players()).toHaveLength(2)
    expect(screen.queryByTestId("panini-product-strip")).toBeNull()
    expect(vi.mocked(fetch).mock.calls.some((c) => String(c[0]).startsWith("/api/panini-catalogue"))).toBe(false)
  })
})
