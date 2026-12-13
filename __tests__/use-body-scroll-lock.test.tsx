// @vitest-environment jsdom
// 12-12: the trophy picker let a fast flick chain to the page behind it on a phone
// ("it latched on to the background scroll instead of the popup"). The lock must
// hold while open and give the page back EXACTLY what it had when released.
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup } from "@testing-library/react"
import { lockBodyScroll, useBodyScrollLock } from "@/lib/hooks/useBodyScrollLock"

function Probe({ on }: { on: boolean }) {
  useBodyScrollLock(on)
  return null
}

afterEach(() => {
  cleanup()
  document.documentElement.removeAttribute("style")
  document.body.removeAttribute("style")
})

describe("useBodyScrollLock", () => {
  it("locks the page while mounted and restores it on unmount", () => {
    const { unmount } = render(<Probe on />)
    expect(document.body.style.overflow).toBe("hidden")
    expect(document.documentElement.style.overflow).toBe("hidden")
    expect(document.body.style.getPropertyValue("overscroll-behavior")).toBe("none")
    unmount()
    expect(document.body.style.overflow).toBe("")
    expect(document.documentElement.style.overflow).toBe("")
    expect(document.body.style.getPropertyValue("overscroll-behavior")).toBe("")
  })

  it("puts back a page's own overflow, not a blank", () => {
    document.body.style.overflow = "scroll"
    const release = lockBodyScroll()
    expect(document.body.style.overflow).toBe("hidden")
    release()
    expect(document.body.style.overflow).toBe("scroll")
  })

  it("two modals: only the last release unlocks; a double release is harmless", () => {
    const a = lockBodyScroll()
    const b = lockBodyScroll()
    a()
    a()
    expect(document.body.style.overflow).toBe("hidden")
    b()
    expect(document.body.style.overflow).toBe("")
  })

  it("does nothing while inactive", () => {
    render(<Probe on={false} />)
    expect(document.body.style.overflow).toBe("")
  })
})
