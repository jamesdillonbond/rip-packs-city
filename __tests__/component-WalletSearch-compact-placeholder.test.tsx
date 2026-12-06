// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { render, cleanup, screen } from "@testing-library/react"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

// 2026-12-06 four-way sweep (phone 390 + desktop 1280, dark + light). The one
// class of defect it found on phones: a placeholder longer than its field. The
// home hero read "Top Shot username, 0x w" — cut mid-word on the first input a
// new visitor is asked to use. Two halves: a phone gets a SHORTER placeholder
// where the caller offers one, and every other field ends in an ellipsis.

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))
vi.mock("@/lib/track-funnel", () => ({ trackFunnelEvent: vi.fn() }))

import WalletSearch, { DEFAULT_WALLET_PLACEHOLDER, COMPACT_WALLET_PLACEHOLDER } from "@/components/WalletSearch"
import { NARROW_VIEWPORT_QUERY } from "@/lib/hooks/use-narrow-viewport"

function viewport(narrow: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((q: string) => ({
      matches: q === NARROW_VIEWPORT_QUERY ? narrow : false,
      media: q,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
}
const shown = () => screen.getByRole("textbox").getAttribute("placeholder")

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("WalletSearch placeholder fits the width it is shown at", () => {
  it("desktop keeps the full default line", () => {
    viewport(false)
    render(<WalletSearch surface="t" />)
    expect(shown()).toBe(DEFAULT_WALLET_PLACEHOLDER)
  })

  it("a phone gets the compact default, and it is short enough to fit a 390px hero", () => {
    viewport(true)
    render(<WalletSearch surface="t" />)
    expect(shown()).toBe(COMPACT_WALLET_PLACEHOLDER)
    // ~207px of text room at 390px and ~9px a character: 22 is the ceiling.
    expect(COMPACT_WALLET_PLACEHOLDER.length).toBeLessThanOrEqual(22)
    expect(COMPACT_WALLET_PLACEHOLDER.length).toBeLessThan(DEFAULT_WALLET_PLACEHOLDER.length)
  })

  it("a caller's own placeholder is never swapped for the generic compact line", () => {
    viewport(true)
    render(<WalletSearch surface="t" placeholder="Solana wallet address…" />)
    expect(shown()).toBe("Solana wallet address…")
  })

  it("a caller's own compact line is used on a phone and ignored on desktop", () => {
    viewport(true)
    render(<WalletSearch surface="t" placeholder="Top Shot username or 0x wallet…" compactPlaceholder="Username or 0x wallet" />)
    expect(shown()).toBe("Username or 0x wallet")
    cleanup()
    viewport(false)
    render(<WalletSearch surface="t" placeholder="Top Shot username or 0x wallet…" compactPlaceholder="Username or 0x wallet" />)
    expect(shown()).toBe("Top Shot username or 0x wallet…")
  })

  it("the accessible name does not change with width", () => {
    viewport(true)
    render(<WalletSearch surface="t" ariaLabel="Search Top Shot username, Flow wallet, or moment ID" />)
    expect(screen.getByRole("textbox").getAttribute("aria-label")).toBe("Search Top Shot username, Flow wallet, or moment ID")
  })

  it("without matchMedia (an old browser, a test runner) it shows the full line rather than throwing", () => {
    vi.stubGlobal("matchMedia", undefined)
    render(<WalletSearch surface="t" />)
    expect(shown()).toBe(DEFAULT_WALLET_PLACEHOLDER)
  })
})

describe("every other field ends a too-long placeholder in an ellipsis", () => {
  const css = stripComments(readFileSync(join(__dirname, "..", "app", "globals.css"), "utf8"))
  it("globals.css carries the rule, outside any media query", () => {
    const at = css.search(/input:placeholder-shown,\s*textarea:placeholder-shown\s*\{\s*text-overflow:\s*ellipsis;\s*\}/)
    expect(at).toBeGreaterThan(-1)
    // Outside every @media block: braces before the rule must balance.
    const before = css.slice(0, at)
    expect((before.match(/\{/g) ?? []).length).toBe((before.match(/\}/g) ?? []).length)
  })
})
