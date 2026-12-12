// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup } from "@testing-library/react"

// 2026-12-11: the All Day "Supply today" panel on /insights/allday-scarcity, over the daily supply ledger.
// Pins the three states and the rule that a ONE-DAY ledger never prints "0 burned since …".
import { AllDaySupplyPanelBody } from "@/components/insights/AllDaySupplyPanel"
import { shapeAllDaySupply } from "@/lib/insights/allday-supply"

afterEach(cleanup)

const row = (tier: string, over: Record<string, unknown> = {}) => ({
  tier, day: "2026-12-11", editions: 5599, minted: 9397518, burned: 1516146, locked: 518547, in_packs: 2115638,
  collector_held: 5765734, read_at: "2026-12-11T12:37:03Z", base_day: "2026-12-11", base_burned: 1516146,
  base_in_packs: 2115638, base_collector_held: 5765734, ...over,
})

describe("All Day supply panel", () => {
  it("a failed read says so and shows no numbers", () => {
    const t = render(<AllDaySupplyPanelBody supply="failed" />).container.textContent ?? ""
    expect(t).toContain("couldn't load the supply figures")
    expect(t).not.toMatch(/\d{1,3},\d{3}/)
  })

  it("an empty ledger says there is no day yet", () => {
    expect(shapeAllDaySupply([])).toBeNull()
    const t = render(<AllDaySupplyPanelBody supply={null} />).container.textContent ?? ""
    expect(t).toContain("no day yet")
  })

  it("a one-day ledger states where the record starts, never '0 burned since'", () => {
    const s = shapeAllDaySupply([row("ALL"), row("COMMON", { minted: 7841379 })])!
    expect(s.hasHistory).toBe(false)
    const t = render(<AllDaySupplyPanelBody supply={s} />).container.textContent ?? ""
    expect(t).toContain("daily supply record starts Dec 11, 2026")
    expect(t).not.toMatch(/0 burned/)
    expect(t).toContain("2,115,638 Moments still sealed in packs")
    expect(t).toContain("16.1%")
    expect(t).toContain("May 13, 2026")
  })

  it("with an earlier day, reports burns and unsealed Moments since it", () => {
    const s = shapeAllDaySupply([row("ALL", { day: "2026-12-25", burned: 1516346, in_packs: 2115138, base_day: "2026-12-11" })])!
    expect(s.hasHistory).toBe(true)
    const t = render(<AllDaySupplyPanelBody supply={s} />).container.textContent ?? ""
    expect(t).toContain("Since Dec 11, 2026: 200 burned, 500 unsealed from packs.")
  })

  it("a row set without the collection total is a failed read, not an empty one", () => {
    expect(() => shapeAllDaySupply([row("COMMON")])).toThrow(/collection-total/)
    expect(() => shapeAllDaySupply(null)).toThrow()
  })
})
