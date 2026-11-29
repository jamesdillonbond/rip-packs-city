// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, screen, fireEvent, act } from "@testing-library/react"

import ShowMoreRows, { SHOW_MORE_ROWS_DEFAULT } from "@/components/ui/ShowMoreRows"
import PackSectionNav from "@/components/packs/PackSectionNav"

// 2026-11-28: long pack-page tables collapse to their first rows, and a sticky
// jump-link row lists the sections actually on the page (Trevor, on a phone).

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn() })
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers() })

const table = (n: number) => (
  <section>
    <table>
      <ShowMoreRows colSpan={3}>
        {Array.from({ length: n }, (_, i) => <tr key={i} data-row><td>{i}</td></tr>)}
      </ShowMoreRows>
    </table>
  </section>
)
const rowCount = (c: HTMLElement) => c.querySelectorAll("tr[data-row]").length

describe("ShowMoreRows", () => {
  it("shows the first rows, Show all reveals the rest, Collapse shrinks and scrolls to the section", () => {
    const { container } = render(table(25))
    expect(rowCount(container)).toBe(SHOW_MORE_ROWS_DEFAULT)
    const btn = screen.getByTestId("show-more-rows")
    expect(btn.textContent).toContain("Show all 25")
    expect(btn.closest("td")!.getAttribute("colspan")).toBe("3")
    fireEvent.click(btn)
    expect(rowCount(container)).toBe(25)
    fireEvent.click(screen.getByTestId("show-more-rows"))
    expect(rowCount(container)).toBe(SHOW_MORE_ROWS_DEFAULT)
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
  })

  it("NO-CHANGE CONTROL — a short table renders whole with no toggle", () => {
    const { container } = render(table(SHOW_MORE_ROWS_DEFAULT))
    expect(rowCount(container)).toBe(SHOW_MORE_ROWS_DEFAULT)
    expect(screen.queryByTestId("show-more-rows")).toBeNull()
  })
})

describe("PackSectionNav", () => {
  // jsdom has no layout, so offsetHeight is 0 everywhere; give tagged sections height.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.dataset.empty ? 0 : 100
    })
  })

  it("links every tagged section on the page, in page order, and skips empty ones", () => {
    render(<>
      <PackSectionNav />
      <section id="odds" data-pack-section="Odds" />
      <section id="gone" data-pack-section="Gone" data-empty="1" />
      <section id="whats-inside" data-pack-section="What's Inside" />
    </>)
    const links = screen.getByTestId("pack-section-nav").querySelectorAll("a")
    expect(Array.from(links).map((a) => [a.getAttribute("href"), a.textContent])).toEqual([["#odds", "Odds"], ["#whats-inside", "What's Inside"]])
  })

  it("picks up a section that streams in after mount", async () => {
    vi.useFakeTimers()
    const { container } = render(<><PackSectionNav /><section id="odds" data-pack-section="Odds" /></>)
    expect(screen.queryByTestId("pack-section-nav")).toBeNull() // one section: nothing to jump between
    const late = document.createElement("section")
    late.id = "sales"; late.dataset.packSection = "Sales"
    container.appendChild(late)
    await act(async () => { await Promise.resolve(); vi.advanceTimersByTime(200) })
    expect(screen.getByTestId("pack-section-nav").querySelectorAll("a").length).toBe(2)
  })
})
