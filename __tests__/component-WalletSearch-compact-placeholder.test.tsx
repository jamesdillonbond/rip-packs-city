// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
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
    // Measured on production at 390px: the narrowest placement (account-value)
    // has 160px of text room at 16px mono, 8.62px a character. 18 is the ceiling.
    expect(COMPACT_WALLET_PLACEHOLDER.length).toBeLessThanOrEqual(18)
    expect(COMPACT_WALLET_PLACEHOLDER.length).toBeLessThan(DEFAULT_WALLET_PLACEHOLDER.length)
  })

  it("a caller's own placeholder is never swapped for the generic compact line", () => {
    viewport(true)
    render(<WalletSearch surface="t" placeholder="Solana wallet address…" />)
    expect(shown()).toBe("Solana wallet address…")
  })

  it("a caller's own compact line is used on a phone and ignored on desktop", () => {
    viewport(true)
    render(<WalletSearch surface="t" placeholder="Top Shot username or 0x wallet…" compactPlaceholder="Flow wallet (0x…)" />)
    expect(shown()).toBe("Flow wallet (0x…)")
    cleanup()
    viewport(false)
    render(<WalletSearch surface="t" placeholder="Top Shot username or 0x wallet…" compactPlaceholder="Flow wallet (0x…)" />)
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

describe("the header search offers a one-word placeholder on a phone", () => {
  it("narrow: Search; wide: the full line; the accessible name is the same", async () => {
    const { default: GlobalSearch } = await import("@/components/search/GlobalSearch")
    viewport(true)
    render(<GlobalSearch />)
    const narrowBox = screen.getByRole("combobox")
    expect(narrowBox.getAttribute("placeholder")).toBe("Search")
    expect(narrowBox.getAttribute("aria-label")).toBe("Search the catalog")
    cleanup()
    viewport(false)
    render(<GlobalSearch />)
    expect(screen.getByRole("combobox").getAttribute("placeholder")).toBe("Search players, sets, teams…")
  })
})

// Every compact line a caller passes, read from the source: a compact
// placeholder that is itself too long for a phone is the defect it exists to
// fix (the first pass shipped "Username or 0x wallet", 21 characters, which was
// cut off on three of five placements at 390px).
describe("a compact placeholder is short enough to be one", () => {
  const FILES = [
    "components/WalletSearchBand.tsx",
    "components/insights/AccountValueSearch.tsx",
    "components/insights/InsightsWalletSearch.tsx",
    "app/share/[wallet]/page.tsx",
  ]
  it("each is 18 characters or fewer", () => {
    const found: string[] = []
    for (const rel of FILES) {
      const src = readFileSync(join(__dirname, "..", rel), "utf8")
      for (const m of src.matchAll(/\b(?:compactPlaceholder=|compact:\s*)"([^"]+)"/g)) found.push(m[1])
    }
    // The walk must be seeing them: 8 on 2026-12-06.
    expect(found.length).toBeGreaterThanOrEqual(6)
    expect(found.filter((s) => s.length > 18)).toEqual([])
  })
})

// 2026-12-06: the "Deal alerts" email field's placeholder was a fixed
// rgba(255,255,255,0.5) — 1.04:1 on the light canvas, i.e. invisible. axe does
// not test placeholder text, so nothing saw it. A ::placeholder colour is a
// theme token, never a literal.
describe("placeholder colours are theme tokens", () => {
  function walk(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
      const p = join(dir, entry)
      if (statSync(p).isDirectory()) walk(p, out)
      else if (/\.(tsx|css)$/.test(entry)) out.push(p)
    }
    return out
  }
  const literalPlaceholderColours = (src: string): string[] =>
    [...src.matchAll(/::placeholder\s*\{([^}]*)\}/g)]
      .map((m) => m[1])
      .filter((body) => /(?:^|[;\s])color\s*:\s*(?![\s]|var\()/.test(body))

  it("no ::placeholder rule in app/ or components/ sets a literal colour", () => {
    const root = join(__dirname, "..")
    const files = [...walk(join(root, "app")), ...walk(join(root, "components"))]
    let rules = 0
    const bad: string[] = []
    for (const abs of files) {
      const src = stripComments(readFileSync(abs, "utf8"))
      rules += [...src.matchAll(/::placeholder\s*\{/g)].length
      if (literalPlaceholderColours(src).length) bad.push(abs.slice(root.length + 1))
    }
    expect(rules, "::placeholder rules inspected").toBeGreaterThanOrEqual(3)
    expect(bad).toEqual([])
  })
  it("the matcher catches a planted literal and passes a token", () => {
    expect(literalPlaceholderColours(".a::placeholder { color: rgba(255,255,255,0.5); }").length).toBe(1)
    expect(literalPlaceholderColours(".a::placeholder{color:#fff}").length).toBe(1)
    expect(literalPlaceholderColours(".a::placeholder { color: var(--rpc-text-muted); }").length).toBe(0)
    expect(literalPlaceholderColours(".a::placeholder { opacity: 1; background-color: red; }").length).toBe(0)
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

// 2026-12-06 (later): a 320 + 390 re-measure found two fields the first sweep
// never opened — every collection's binder search ("Enter NBA Top Shot username
// or wallet address", 389 px of text in 308 at 390) and the value page's "Try
// another…" box (347 in 233). Both now pick a compact line on a phone.
describe("the binder search and the value page's retry box have a phone line", () => {
  const read = (rel: string) => stripComments(readFileSync(join(__dirname, "..", rel), "utf8"))
  it("the binder search swaps to compactSearchPlaceholder on a narrow viewport, each 18 characters or fewer", () => {
    const src = read("app/(collections)/[collection]/collection/CollectionTabClient.tsx")
    expect(src).toMatch(/placeholder=\{shownSearchPlaceholder\}/)
    expect(src).toMatch(/shownSearchPlaceholder\s*=\s*narrowViewport\s*\?\s*compactSearchPlaceholder\s*:\s*searchPlaceholder/)
    const block = src.slice(src.indexOf("compactSearchPlaceholder ="), src.indexOf("shownSearchPlaceholder ="))
    const lines = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]).filter((s) => s !== "solana")
    expect(lines.length).toBe(3)
    expect(lines.filter((s) => s.length > 18)).toEqual([])
  })
  it("the value page's retry box has a short phone line", () => {
    const src = read("app/share/[wallet]/ShareEmptyState.tsx")
    const m = src.match(/placeholder=\{narrowViewport \? "([^"]+)" : "([^"]+)"\}/)
    expect(m).not.toBeNull()
    expect(m![1].length).toBeLessThanOrEqual(18)
  })
  it("at 360px and below the ANALYZE button gives the input back 20px (home hero at 320)", () => {
    const src = readFileSync(join(__dirname, "..", "components/WalletSearch.tsx"), "utf8")
    expect(src).toMatch(/@media \(max-width:360px\)\{\.rpc-wallet-search \.rpc-wallet-search-go\{padding-left:12px !important;padding-right:12px !important;\}\}/)
  })
})

describe("the squeeze board's player field has a phone line", () => {
  it("narrow: a line of 13 characters or fewer (128 px of room at 390)", () => {
    const src = stripComments(readFileSync(join(__dirname, "..", "app/insights/squeeze/SqueezeBoardClient.tsx"), "utf8"))
    const m = src.match(/placeholder=\{narrowViewport \? "([^"]+)" :/)
    expect(m).not.toBeNull()
    expect(m![1].length).toBeLessThanOrEqual(13)
  })
})

describe("the value page's retry box fits at 320", () => {
  it("on a phone the input and GO button give up side padding, and GO sits on the fill red", () => {
    const src = stripComments(readFileSync(join(__dirname, "..", "app/share/[wallet]/ShareEmptyState.tsx"), "utf8"))
    expect(src).toMatch(/padding: narrowViewport \? "0 12px" : "0 16px"/)
    expect(src).toMatch(/padding: narrowViewport \? "0 14px" : "0 20px"/)
    expect(src).toMatch(/background: "var\(--rpc-red-fill, #D93529\)"/)
  })
})
