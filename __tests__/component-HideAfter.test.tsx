// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, screen, act } from "@testing-library/react"
import { renderToString } from "react-dom/server"

// 2026-12-18: components/ui/HideAfter.tsx — a block that was true when a CACHED page was built ("eligible in an
// auction that closes Monday noon") must not be served as true after that moment. Pins: shown before, gone after,
// gone at the moment itself without a reload, never hidden by a missing or unparsable time, and the server always
// renders the children (so hydration cannot mismatch).

import HideAfter from "@/components/ui/HideAfter"

const CLOSE = "2026-12-21T20:00:00Z"

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("HideAfter", () => {
  it("shows its children before the moment", () => {
    vi.setSystemTime(new Date("2026-12-21T19:59:00Z"))
    render(<HideAfter until={CLOSE}><span data-testid="x">open</span></HideAfter>)
    expect(screen.getByTestId("x").textContent).toBe("open")
  })

  it("renders nothing once the moment has passed — including exactly at it", () => {
    vi.setSystemTime(new Date("2026-12-21T20:00:00Z"))
    const { container } = render(<HideAfter until={CLOSE}><span data-testid="x">open</span></HideAfter>)
    expect(container.innerHTML).toBe("")
    cleanup()
    vi.setSystemTime(new Date("2027-01-05T00:00:00Z"))
    expect(render(<HideAfter until={CLOSE}><span>open</span></HideAfter>).container.innerHTML).toBe("")
  })

  it("takes the block down AT the moment on a page left open, with no reload", () => {
    vi.setSystemTime(new Date("2026-12-21T19:59:30Z"))
    const { container } = render(<HideAfter until={CLOSE}><span data-testid="x">open</span></HideAfter>)
    expect(screen.queryByTestId("x")).not.toBeNull()
    act(() => {
      vi.advanceTimersByTime(29_000)
    })
    expect(screen.queryByTestId("x")).not.toBeNull()
    act(() => {
      vi.advanceTimersByTime(1_500)
    })
    expect(container.innerHTML).toBe("")
  })

  it("a missing or unparsable time never hides anything", () => {
    vi.setSystemTime(new Date("2030-01-01T00:00:00Z"))
    for (const until of [null, undefined, "", "not-a-date"]) {
      const { container } = render(<HideAfter until={until}><span>kept</span></HideAfter>)
      expect(container.textContent).toBe("kept")
      cleanup()
    }
  })

  it("the server always renders the children, even past the moment, so hydration starts from the same HTML", () => {
    vi.setSystemTime(new Date("2027-01-05T00:00:00Z"))
    expect(renderToString(<HideAfter until={CLOSE}><span>open</span></HideAfter>)).toContain("open")
  })
})
