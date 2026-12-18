// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup } from "@testing-library/react"

import FieldRecap, { nightLabel } from "@/components/fast-break/FieldRecap"
import type { FieldNight } from "@/lib/fast-break/field-recap"

afterEach(cleanup)

// "How the field did" on the Fast Break page (2026-12-18). The panel's three states must stay
// three: a failed read says so, an empty answer renders nothing, and rows render the table.

const NIGHT: FieldNight = {
  gameDate: "2026-12-17",
  objective: "Combine for 16 3-Pointers Made",
  requirement: null,
  entries: 1829,
  cleared: 657,
  scored: 1828,
  clearedPct: 36,
  topUsed: null,
}

describe("nightLabel", () => {
  it("reads the night as a plain calendar date, whatever the server's zone", () => {
    expect(nightLabel("2026-12-17")).toBe("Thu, Dec 17")
    expect(nightLabel("2026-01-01")).toBe("Thu, Jan 1")
  })

  it("hands back what it was given when it is not a date", () => {
    expect(nightLabel("soon")).toBe("soon")
  })
})

describe("FieldRecap", () => {
  it("says it could not load when the read failed, and makes no claim about results", () => {
    const { getByTestId, queryByRole } = render(<FieldRecap ok={false} nights={[]} mode="classic" />)
    const el = getByTestId("fast-break-field-recap")
    expect(el.getAttribute("data-state")).toBe("unavailable")
    expect(el.textContent).toMatch(/Couldn.t load the finished nights/)
    expect(el.textContent).not.toMatch(/no (finished )?nights|0%|cleared/i)
    expect(queryByRole("table")).toBeNull()
  })

  it("renders nothing at all when the read worked and no night is finished", () => {
    const { container } = render(<FieldRecap ok nights={[]} mode="classic" />)
    expect(container.innerHTML).toBe("")
  })

  it("lists a finished night with its target, lineups and the share that cleared", () => {
    const { getByTestId, getAllByRole } = render(<FieldRecap ok nights={[NIGHT]} mode="classic" />)
    const el = getByTestId("fast-break-field-recap")
    expect(el.getAttribute("data-state")).toBe("ready")
    const text = (el.textContent ?? "").replace(/\s+/g, " ")
    expect(text).toContain("Finished Classic nights")
    expect(text).toContain("Thu, Dec 17")
    expect(text).toContain("Combine for 16 3-Pointers Made")
    expect(text).toContain("1,829")
    expect(text).toContain("36% (657 of 1,828)")
    // Top Shot asks tools that read its API to credit the source.
    expect(text).toContain("Data from NBA Top Shot")
    // Every header cell is scoped (table-headers-carry-scope).
    for (const th of getAllByRole("columnheader")) expect(th.getAttribute("scope")).toBe("col")
    for (const th of getAllByRole("rowheader")) expect(th.getAttribute("scope")).toBe("row")
  })

  it("names the mode it was asked for and shows a Pro night's fielding rule", () => {
    const { getByTestId } = render(
      <FieldRecap
        ok
        mode="pro"
        nights={[{ ...NIGHT, requirement: "Only Moments with the Rookie Year badge can be fielded." }]}
      />,
    )
    const text = getByTestId("fast-break-field-recap").textContent ?? ""
    expect(text).toContain("Finished Pro nights")
    expect(text).toContain("Only Moments with the Rookie Year badge can be fielded.")
  })

  it("shows a dash, never a percentage, for a night with no cleared count", () => {
    const { container } = render(
      <FieldRecap ok mode="classic" nights={[{ ...NIGHT, cleared: null, scored: null, clearedPct: null }]} />,
    )
    const row = container.querySelector('tr[data-night="2026-12-17"]')!
    expect(row.textContent).toContain("1,829")
    expect(row.textContent).toContain("—")
    expect(row.textContent).not.toMatch(/%/)
  })

  it("says so when a night's target could not be read, instead of leaving a blank cell", () => {
    const { container } = render(<FieldRecap ok mode="classic" nights={[{ ...NIGHT, objective: null }]} />)
    expect(container.querySelector('tr[data-night="2026-12-17"]')!.textContent).toContain("Target not read")
  })

  it("keeps the order it was given (newest first is the reader's job) and one row a night", () => {
    const { container } = render(
      <FieldRecap ok mode="classic" nights={[NIGHT, { ...NIGHT, gameDate: "2026-12-16", clearedPct: 84 }]} />,
    )
    expect(Array.from(container.querySelectorAll("tr[data-night]")).map((r) => r.getAttribute("data-night"))).toEqual([
      "2026-12-17",
      "2026-12-16",
    ])
  })

  it("names the three most-fielded players with the share of lineups that used each", () => {
    const { container, getByTestId } = render(
      <FieldRecap
        ok
        mode="classic"
        nights={[
          {
            ...NIGHT,
            topUsed: [
              { name: "Ten Player", pct: 84 },
              { name: "Twenty Player", pct: 79 },
              { name: "Forty Player", pct: 66 },
            ],
          },
        ]}
      />,
    )
    expect(container.querySelector("[data-most-fielded]")!.textContent).toBe(
      "Most fielded: Ten Player 84% · Twenty Player 79% · Forty Player 66%",
    )
    // the footnote says what the figure is
    expect((getByTestId("fast-break-field-recap").textContent ?? "").replace(/\s+/g, " ")).toContain(
      "the three players in the most lineups",
    )
  })

  it("shows no most-fielded line for a night without named players (never an empty label)", () => {
    for (const topUsed of [null, []]) {
      const { container } = render(<FieldRecap ok mode="classic" nights={[{ ...NIGHT, topUsed }]} />)
      expect(container.querySelector("[data-most-fielded]")).toBeNull()
      expect(container.textContent).not.toMatch(/Most fielded:/)
      cleanup()
    }
  })
})
