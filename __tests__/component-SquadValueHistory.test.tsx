import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import SquadValueHistory, { dayText, linePoints } from "@/components/item-collection/SquadValueHistory"

const d = (day: string, value_usd: number, o: Record<string, number> = {}) => ({ day, value_usd, players: 100, priced: 90, ...o })
const html = (days: Parameters<typeof SquadValueHistory>[0]["days"]) => renderToStaticMarkup(<SquadValueHistory days={days} since="2026-12-24" />)

describe("Squad value by day", () => {
  it("failed, nothing recorded, and one day are three different answers, none with a line", () => {
    expect(html(null)).toContain("Couldn&#x27;t load this squad&#x27;s value history")
    expect(html([])).toContain("Nothing recorded for this wallet yet")
    const one = html([d("2026-12-24", 512.4)])
    expect(one).toContain("$512.40"); expect(one).toContain("90 of 100 Players priced")
    for (const out of [html(null), html([]), one]) expect(out).not.toContain("<svg")
    expect(one).not.toContain("since Dec 23")
  })
  it("says what changed and that the squad changed size", () => {
    const out = html([d("2026-12-24", 500), d("2026-12-25", 480.5, { players: 98 })])
    expect(out).toContain("Down $19.50 since Dec 24, with 2 fewer Players.")
    expect(out).toContain('aria-label="Squad value from Dec 24 to Dec 25: $500.00 to $480.50"')
    expect(html([d("2026-12-24", 500), d("2026-12-25", 500)])).toContain("No change since Dec 24.")
  })
  it("a day with no priced Player is not $0 and is not drawn", () => {
    const out = html([d("2026-12-24", 0, { priced: 0 })])
    expect(out).toContain("Not priced"); expect(out).not.toContain("$0.00")
    expect(linePoints([d("2026-12-24", 0, { priced: 0 }), d("2026-12-25", 5)])).toEqual([])
  })
  it("the line is spaced by date, and a small move is not drawn as a cliff", () => {
    const p = linePoints([d("2026-12-28", 501), d("2026-12-24", 500), d("2026-12-25", 500)])
    expect(p.map((x) => x.x)).toEqual([0, 25, 100])
    expect(p[0].y - p[2].y).toBeLessThan(1)
    const big = linePoints([d("2026-12-24", 100), d("2026-12-25", 200)])
    expect([big[0].y, big[1].y]).toEqual([38, 2])
    for (const x of linePoints([d("2026-12-24", 7), d("2026-12-25", 7)])) expect(x.y).toBeCloseTo(20)
  })
  it("names the year only when it differs", () => {
    expect([dayText("2026-12-24", "2027"), dayText("2027-01-02", "2027")]).toEqual(["Dec 24, 2026", "Jan 2"])
  })
})
