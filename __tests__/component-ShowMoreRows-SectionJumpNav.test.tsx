// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, screen, fireEvent, act } from "@testing-library/react"

let mockPath = "/nba-top-shot/team/a"
vi.mock("next/navigation", () => ({ usePathname: () => mockPath }))

import ShowMoreRows, { SHOW_MORE_ROWS_DEFAULT } from "@/components/ui/ShowMoreRows"
import SectionJumpNav, { MIN_SECTIONS } from "@/components/ui/SectionJumpNav"
import { Section, sectionId } from "@/components/entity/_shared"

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

describe("SectionJumpNav", () => {
  // jsdom has no layout, so offsetHeight is 0 everywhere; give tagged sections height.
  beforeEach(() => {
    mockPath = "/nba-top-shot/team/a"
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.dataset.empty ? 0 : 100
    })
  })
  const links = () => Array.from(screen.getByTestId("section-jump-nav").querySelectorAll("a")).map((a) => [a.getAttribute("href"), a.textContent])

  it("links every tagged section on the page, in page order, skipping empty and duplicate ones", () => {
    render(<>
      <SectionJumpNav />
      <section id="odds" data-jump-section="Odds" />
      <section id="gone" data-jump-section="Gone" data-empty="1" />
      <section id="whats-inside" data-jump-section="What's Inside" />
      <section id="odds" data-jump-section="Odds again" />
      <section id="sales" data-jump-section="Sales" />
    </>)
    expect(links()).toEqual([["#odds", "Odds"], ["#whats-inside", "What's Inside"], ["#sales", "Sales"]])
  })

  it(`renders nothing with fewer than ${MIN_SECTIONS} sections, then picks up ones that stream in`, async () => {
    vi.useFakeTimers()
    const { container } = render(<><SectionJumpNav /><section id="a" data-jump-section="A" /><section id="b" data-jump-section="B" /></>)
    expect(screen.queryByTestId("section-jump-nav")).toBeNull()
    const late = document.createElement("section")
    late.id = "c"; late.dataset.jumpSection = "C"
    container.appendChild(late)
    await act(async () => { await Promise.resolve(); vi.advanceTimersByTime(200) })
    expect(screen.getByTestId("section-jump-nav").querySelectorAll("a").length).toBe(3)
  })

  it("the shared entity Section tags itself for the nav", () => {
    render(<><SectionJumpNav /><Section title="Roster"><p /></Section><Section title="Sets featuring Pittsburgh Steelers"><p /></Section><Section title="Top Editions" collapse={false}><p /></Section></>)
    expect(links()).toEqual([
      ["#sec-roster", "Roster"],
      ["#" + sectionId("Sets featuring Pittsburgh Steelers"), "Sets featuring Pittsburgh Steelers"],
      ["#sec-top-editions", "Top Editions"],
    ])
    expect(sectionId("Sets featuring Pittsburgh Steelers")).toBe("sec-sets-featuring-pittsburgh-steelers")
  })

  it("re-collects when the route changes (the layout outlives the page)", () => {
    const { rerender } = render(<><SectionJumpNav /><section id="a" data-jump-section="A" /><section id="b" data-jump-section="B" /><section id="c" data-jump-section="C" /></>)
    expect(links().length).toBe(3)
    mockPath = "/nba-top-shot/player/b"
    rerender(<><SectionJumpNav /><section id="x" data-jump-section="X" /><section id="y" data-jump-section="Y" /><section id="z" data-jump-section="Z" /><section id="w" data-jump-section="W" /></>)
    expect(links().map((l) => l[1])).toEqual(["X", "Y", "Z", "W"])
  })
})
