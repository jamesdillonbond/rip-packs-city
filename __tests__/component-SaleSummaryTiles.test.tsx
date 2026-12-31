// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import SaleSummaryTiles from "@/components/dashboard/SaleSummaryTiles"
import type { SaleSummary } from "@/lib/wallet/sale-summary"

const base: SaleSummary = { days: 30, sales: 57, sold_usd: 412.1, priced: 41, paid_usd: 289.7, profit_usd: 122.4, costs_failed: false, capped: false }
const answers = (...list: Array<Partial<SaleSummary> | null>) => {
  const f = vi.fn()
  for (const a of list) f.mockResolvedValueOnce(a ? { ok: true, json: async () => ({ summary: { ...base, ...a } }) } : { ok: false, json: async () => ({ error: "x" }) })
  vi.stubGlobal("fetch", f)
  return f
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe("SaleSummaryTiles", () => {
  it("shows what was sold and the profit, and on how many sales", async () => {
    const f = answers({})
    const { container } = render(<SaleSummaryTiles wallet="0xa" version={0} />)
    await screen.findByText("Sold in 30 days")
    expect(container.textContent).toContain("$412.10")
    expect(container.textContent).toContain("Profit on 41 with a known cost+$122.40")
    expect(String(f.mock.calls[0][0])).toContain("wallet=0xa&summary=1")
  })
  it("a loss reads as a loss, and 'Profit' alone when every cost is known", async () => {
    answers({ priced: 57, profit_usd: -8.25 })
    const { container } = render(<SaleSummaryTiles wallet="0xa" version={0} />)
    await screen.findByText("Profit")
    expect(container.textContent).toContain("−$8.25")
  })
  it("says when it covers only the newest sales", async () => {
    answers({ capped: true, sales: 1000 })
    const { container } = render(<SaleSummaryTiles wallet="0xa" version={0} />)
    await screen.findByText("Newest 1,000 sales")
    expect(container.textContent).not.toContain("30 days")
  })
  it("costs that did not load: no profit figure, and a way to retry", async () => {
    answers({ costs_failed: true, priced: null, paid_usd: null, profit_usd: null }, {})
    const { container } = render(<SaleSummaryTiles wallet="0xa" version={0} />)
    await screen.findByText("Your profit didn't load.")
    expect(container.textContent).not.toContain("Profit on")
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(container.textContent).toContain("+$122.40"))
  })
  it("a failed read says so, never $0; no sales shows nothing", async () => {
    answers(null)
    const { container } = render(<SaleSummaryTiles wallet="0xa" version={0} />)
    await screen.findByText("Your 30-day sales total didn't load.")
    expect(container.textContent).not.toContain("$")
    cleanup()
    const f = answers({ sales: 0, sold_usd: 0 })
    const none = render(<SaleSummaryTiles wallet="0xa" version={0} />)
    await waitFor(() => expect(f).toHaveBeenCalled())
    expect(none.container.textContent).toBe("")
  })
  it("a new sale re-reads the total, and a failed re-read keeps the one shown", async () => {
    answers({}, null, { sales: 58, sold_usd: 500 })
    const { container, rerender } = render(<SaleSummaryTiles wallet="0xa" version={0} />)
    await screen.findByText("Sold in 30 days")
    rerender(<SaleSummaryTiles wallet="0xa" version={1} />)
    await waitFor(() => expect(container.textContent).toContain("$412.10"))
    rerender(<SaleSummaryTiles wallet="0xa" version={2} />)
    await waitFor(() => expect(container.textContent).toContain("$500.00"))
  })
})
