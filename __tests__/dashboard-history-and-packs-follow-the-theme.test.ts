/**
 * 2026-12-06: /dashboard/history was painted with fixed dark colours
 * (#080808 page, #fff text, #0d0d0d / #27272a panels, white-alpha text), so in
 * the light theme its filter tabs and rows were white-on-near-white. The packs
 * page's disabled pager text was rgba(255,255,255,0.3) — invisible in light.
 *
 * Both pages now take every surface, border and text colour from the theme
 * tokens. This pins the ABSENCE of the dark-only literals. `#fff` is still
 * allowed only as text on the red fill (`ACCENT_RED` / `RED_FILL` / `--rpc-red-fill`), which is
 * red in both themes.
 */
import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

const FILES = [
  "app/dashboard/history/TransactionHistoryClient.tsx",
  "app/dashboard/packs/PackHistoryClient.tsx",
]

const DARK_ONLY = [
  /rgba\(\s*255\s*,\s*255\s*,\s*255/i,
  /#080808\b/i,
  /["'`]#0d0d0d["'`]/i,
  /#16161a\b/i,
  /#1a1a1d\b/i,
  /#27272a\b/i,
]

describe("dashboard history + packs pages follow the theme", () => {
  for (const f of FILES) {
    const src: string = stripComments(readFileSync(join(process.cwd(), f), "utf8"))

    it(`${f} has no dark-only colour literal`, () => {
      const hits = DARK_ONLY.filter((re) => re.test(src)).map(String)
      expect(hits).toEqual([])
    })

    it(`${f} uses #fff only as text on the red fill`, () => {
      const lines = src.split("\n").filter((l) => /["']#fff["']/i.test(l))
      for (const l of lines) expect(l).toMatch(/ACCENT_RED|RED_FILL|rpc-red-fill|w\.wallet_addr === activeWallet|o\.key === filter/)
    })
  }

  it("a selected tab with white text sits on the fill red, not the brand red (4.36:1 on #E03A2F)", () => {
    for (const f of FILES) {
      const src: string = stripComments(readFileSync(join(process.cwd(), f), "utf8"))
      const bgs = src.split("\n").filter((l) => /background:\s*(w\.wallet_addr === activeWallet|o\.key === filter)\s*\?/.test(l))
      expect(bgs.length).toBeGreaterThan(0)
      for (const l of bgs) expect(l).toMatch(/RED_FILL|--rpc-red-fill/)
    }
  })

  it("history kind chips draw their text through accentText()", () => {
    const src: string = stripComments(readFileSync(join(process.cwd(), FILES[0]), "utf8"))
    expect(src).toMatch(/color:\s*accentText\(meta\.tint\)/)
    expect(src).not.toMatch(/color:\s*meta\.tint\b/)
  })
})
