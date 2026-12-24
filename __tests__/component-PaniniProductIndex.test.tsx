// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, cleanup } from "@testing-library/react"

/**
 * Panini products index (2026-10-25). Absence of the false claims: a failed read never renders as "no products";
 * an empty (ok) list says it refreshes; products group by sport, biggest sport first, and each links its page.
 */

vi.mock("next/link", () => ({ default: ({ children, href }: any) => <a href={href}>{children}</a> }))

import PaniniProductIndex, { type PaniniProductIndexRow } from "@/components/entity/PaniniProductIndex"

afterEach(cleanup)

const row = (over: Partial<PaniniProductIndexRow>): PaniniProductIndexRow => ({
  name: "P", slug: "p", sport: "Soccer", editions: 1, sets: 1, fmv_total_usd: 10, listed_editions: 1, sales_30d: 0, ...over,
})

describe("PaniniProductIndex", () => {
  it("a failed read says couldn't load — never an empty list", () => {
    const c = render(<PaniniProductIndex collection="panini-blockchain" collectionLabel="Panini" rows={null} />).container
    expect(c.querySelector('[data-testid="panini-product-index-failed"]')).not.toBeNull()
    expect(c.querySelector('[data-testid="panini-product-index-empty"]')).toBeNull()
  })
  it("an ok empty read says the list refreshes", () => {
    const c = render(<PaniniProductIndex collection="panini-blockchain" collectionLabel="Panini" rows={[]} />).container
    expect(c.querySelector('[data-testid="panini-product-index-empty"]')).not.toBeNull()
  })
  it("groups by sport (largest first), sorts within, and links each product page", () => {
    const rows = [
      row({ name: "Small soccer", slug: "s1", sport: "Soccer", editions: 5 }),
      row({ name: "Big hoops", slug: "b1", sport: "Basketball", editions: 900 }),
      row({ name: "Big soccer", slug: "s2", sport: "Soccer", editions: 50 }),
      row({ name: "No sport", slug: "x", sport: null, editions: 2 }),
    ]
    const c = render(<PaniniProductIndex collection="panini-blockchain" collectionLabel="Panini" rows={rows} />).container
    const h2 = [...c.querySelectorAll("h2")].map((h) => h.textContent)
    expect(h2).toEqual(["Basketball", "Soccer", "Other"])
    const soccer = [...c.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === "Soccer")!
    // 2026-12-24: card-art tiles in place of the table; same order.
    expect([...soccer.querySelectorAll('a[href*="/product/"]')].map((a) => a.getAttribute("href"))).toEqual(["/panini-blockchain/product/s2", "/panini-blockchain/product/s1"])
    expect(c.querySelector('a[href="/panini-blockchain/product/b1"]')).not.toBeNull()
    expect(c.textContent).not.toMatch(/\b(HIGH|MEDIUM|LOW|ASK_ONLY)\b/)
  })
  it("heads the WNBA group 'WNBA', never Panini's 'Womens Basketball' (2026-10-26)", () => {
    const c = render(<PaniniProductIndex collection="panini-blockchain" collectionLabel="Panini" rows={[row({ name: "Prizm WNBA", slug: "w", sport: "Womens Basketball", editions: 3 })]} />).container
    expect(c.textContent).toContain("WNBA")
    expect(c.textContent).not.toMatch(/womens basketball/i)
  })
})

describe("PaniniProductIndex — Newest products (2026-12-11)", () => {
  const rows = [row({ name: "WC", slug: "wc" })]
  it("lists the newest products with their first sale in PT, linking each page", () => {
    const c = render(<PaniniProductIndex collection="panini-blockchain" collectionLabel="Panini" rows={rows}
      newest={[{ slug: "2026-mangaverse", name: "2026 Mangaverse", sport: "Football", first_sale_at: "2026-12-10T15:31:01Z" }]} />).container
    const s = c.querySelector('[data-testid="panini-newest-products"]')!
    expect(s.textContent).toContain("first sale Dec 10, 2026")
    expect(s.querySelector("a")?.getAttribute("href")).toContain("2026-mangaverse")
  })
  it("a failed read says so — never 'no new products'", () => {
    const s = render(<PaniniProductIndex collection="panini-blockchain" collectionLabel="Panini" rows={rows} newest={null} />).container
      .querySelector('[data-testid="panini-newest-products"]')!
    expect(s.textContent).toContain("couldn't be loaded")
    expect(s.textContent).not.toContain("last four months")
  })
  it("no card when the caller did not read it, or the product list itself failed", () => {
    expect(render(<PaniniProductIndex collection="panini-blockchain" collectionLabel="Panini" rows={rows} />).container
      .querySelector('[data-testid="panini-newest-products"]')).toBeNull()
    expect(render(<PaniniProductIndex collection="panini-blockchain" collectionLabel="Panini" rows={null} newest={[]} />).container
      .querySelector('[data-testid="panini-newest-products"]')).toBeNull()
  })
})
