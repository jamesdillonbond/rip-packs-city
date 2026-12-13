// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import { render, cleanup, waitFor, fireEvent } from "@testing-library/react"
import FirstRunTour from "@/components/onboarding/FirstRunTour"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

// FirstRunTour is a modal-style onboarding popover. It adopts the shared
// useModalA11y hook, so it now has real dialog semantics: role=dialog, focus
// moved INTO the dialog on open, Tab trapped, Escape to dismiss, focus restored
// on close. These pin that contract (the focus-in test bites against the old
// version, which had no focus management).

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 200 })))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("FirstRunTour", () => {
  it("renders a labelled dialog when enabled", () => {
    const { container } = render(<FirstRunTour enabled onDismiss={vi.fn()} />)
    const dialog = container.querySelector('[role="dialog"]')
    expect(dialog).toBeTruthy()
    expect(dialog!.getAttribute("aria-modal")).toBe("true")
  })

  it("renders nothing when disabled", () => {
    const { container } = render(<FirstRunTour enabled={false} onDismiss={vi.fn()} />)
    expect(container.querySelector('[role="dialog"]')).toBeNull()
  })

  it("moves focus into the dialog on open (was unmanaged before the hook)", async () => {
    const { container } = render(<FirstRunTour enabled onDismiss={vi.fn()} />)
    const dialog = container.querySelector('[role="dialog"]') as HTMLElement
    await waitFor(() => {
      expect(dialog.contains(document.activeElement)).toBe(true)
    })
  })

  it("dismisses on Escape (via the shared modal-a11y hook)", () => {
    const onDismiss = vi.fn()
    render(<FirstRunTour enabled onDismiss={onDismiss} />)
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  // 2026-09-29: a new collector typed the tour's "rippackscity.com/profile/<you>/trophy-case"
  // in literally and landed on /profile/%3Cyou%3E/trophy-case. Tour copy states no URL
  // template a reader could copy — pinned on the source, since only the current step renders.
  it("tour copy carries no placeholder URL a reader could type in", () => {
    const src = readFileSync(resolve(__dirname, "../components/onboarding/FirstRunTour.tsx"), "utf8")
    const bodies = [...src.matchAll(/^\s*body:\s*"([^"]*)"/gm)].map((m) => m[1])
    expect(bodies.length).toBeGreaterThanOrEqual(5)
    for (const b of bodies) {
      expect(b, b).not.toMatch(/rippackscity\.com\/profile\//)
      expect(b, b).not.toMatch(/<[a-z-]+>/i)
    }
  })
})

// 2026-12-12: the anchor nudge re-measures on the NEXT animation frame. No test waited a
// frame, so whether that callback ran before cleanup depended on CI timing and flipped the
// component coverage gate (90.85 %) on commits that never touched the tour. Wait one out.
describe("FirstRunTour — anchor re-measure", () => {
  it("re-measures on the next frame after announcing the step's anchor", async () => {
    const heard: string[] = []
    const onStep = (e: Event) => heard.push(String((e as CustomEvent).detail?.anchor ?? ""))
    window.addEventListener("rpc:tour-step", onStep)
    const raf = vi.spyOn(window, "requestAnimationFrame")
    const { container, getByText } = render(<FirstRunTour enabled onDismiss={vi.fn()} />)
    // step 1 is the welcome (no anchor); step 2 points at the portfolio tiles
    fireEvent.click(getByText("Show me around"))
    await new Promise<void>((r) => requestAnimationFrame(() => r()))
    await new Promise<void>((r) => requestAnimationFrame(() => r()))
    window.removeEventListener("rpc:tour-step", onStep)
    expect(heard).toContain("portfolio-stats")
    expect(container.querySelector('[role="dialog"]')).toBeTruthy()
    expect(raf).toHaveBeenCalled()
    raf.mockRestore()
  })
})
