// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, screen, fireEvent } from "@testing-library/react"

import ShowMoreBox from "@/components/ui/ShowMoreBox"
import ShowMoreItems from "@/components/ui/ShowMoreItems"
import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { Section } from "@/components/entity/_shared"

// 2026-11-28 (Trevor, on a phone): long sections, card lists and board tables
// buried what was under them. Pins the three collapse shapes.

function phone(on: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: on && q.includes("max-width"), media: q, addEventListener() {}, removeEventListener() {} }))
}

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn() })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe("ShowMoreBox", () => {
  it("clips content taller than its max, and Show all / Collapse toggle it", () => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(5000)
    render(<ShowMoreBox mobileMax={1000}><p>long</p></ShowMoreBox>)
    const box = screen.getByTestId("show-more-box")
    expect(box.getAttribute("data-clipped")).toBe("true")
    fireEvent.click(screen.getByTestId("show-more-box-toggle"))
    expect(box.getAttribute("data-clipped")).toBe("false")
    fireEvent.click(screen.getByTestId("show-more-box-toggle"))
    expect(box.getAttribute("data-clipped")).toBe("true")
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
  })

  it("opens when focus lands in the clipped part (keyboard readers)", () => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(5000)
    render(<ShowMoreBox mobileMax={1000}><a href="#x">deep link</a></ShowMoreBox>)
    fireEvent.focus(screen.getByText("deep link"))
    expect(screen.getByTestId("show-more-box").getAttribute("data-clipped")).toBe("false")
  })

  it("NO-CHANGE CONTROL — content that fits is not clipped and has no button", () => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(400)
    render(<ShowMoreBox mobileMax={1000}><p>short</p></ShowMoreBox>)
    expect(screen.getByTestId("show-more-box").getAttribute("data-clipped")).toBe("false")
    expect(screen.queryByTestId("show-more-box-toggle")).toBeNull()
  })

  it("the shared entity Section uses it, and collapse={false} opts out", () => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(5000)
    const { rerender } = render(<Section title="Roster"><p>x</p></Section>)
    expect(screen.getByTestId("show-more-box")).toBeTruthy()
    rerender(<Section title="Roster" collapse={false}><p>x</p></Section>)
    expect(screen.queryByTestId("show-more-box")).toBeNull()
  })
})

const items = (n: number) => Array.from({ length: n }, (_, i) => <div key={i} data-item>{i}</div>)
const count = () => document.querySelectorAll("[data-item]").length

describe("ShowMoreItems", () => {
  it("keeps the list's class and shows the first items with Show all N <noun>", () => {
    render(<ShowMoreItems className="rpc-x-list" initial={5} noun="cards">{items(30)}</ShowMoreItems>)
    expect(screen.getByTestId("show-more-items").className).toBe("rpc-x-list")
    expect(count()).toBe(5)
    expect(screen.getByTestId("show-more-items-toggle").textContent).toContain("Show all 30 cards")
    fireEvent.click(screen.getByTestId("show-more-items-toggle"))
    expect(count()).toBe(30)
  })

  it("mobileOnly caps on a phone and shows everything on a desktop", () => {
    phone(true)
    const { unmount } = render(<ShowMoreItems initial={5} mobileOnly>{items(30)}</ShowMoreItems>)
    expect(count()).toBe(5)
    unmount()
    phone(false)
    render(<ShowMoreItems initial={5} mobileOnly>{items(30)}</ShowMoreItems>)
    expect(count()).toBe(30)
    expect(screen.queryByTestId("show-more-items-toggle")).toBeNull()
  })
})

describe("ShowMoreRows mobileOnly", () => {
  const table = (n: number) => (
    <table>
      <thead><tr><th>a</th><th colSpan={2}>b</th></tr></thead>
      <ShowMoreRows initial={10} mobileOnly>{Array.from({ length: n }, (_, i) => <tr key={i} data-row><td>{i}</td></tr>)}</ShowMoreRows>
    </table>
  )
  it("caps on a phone and reads its colSpan from the header row", () => {
    phone(true)
    const { container } = render(table(50))
    expect(container.querySelectorAll("tr[data-row]").length).toBe(10)
    expect(screen.getByTestId("show-more-rows").closest("td")!.getAttribute("colspan")).toBe("3")
  })
  it("NO-CHANGE CONTROL — a desktop keeps every row", () => {
    phone(false)
    const { container } = render(table(50))
    expect(container.querySelectorAll("tr[data-row]").length).toBe(50)
    expect(screen.queryByTestId("show-more-rows")).toBeNull()
  })
})
