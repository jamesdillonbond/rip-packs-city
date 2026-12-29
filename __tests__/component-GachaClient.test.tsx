// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup } from "@testing-library/react"

// /insights/gacha client — the on-chain Courtyard pull-returns board (2026-12-14).
// Pins the REQUIRED lines a–d verbatim (docs/strategy/features/gacha-and-vaulted-cards.md, Trevor 12-14) on every
// state (data, empty, failed), the "Report an error" link to the existing /help contact section, no images/logos, no
// wallet addresses or transaction hashes, no ranking/"best" words, no confidence words; the headline is the latest
// COMPLETE week; a failed read says it failed and shows no figure; an empty read says nothing is loaded, not "0 %".

import GachaClient from "@/app/insights/gacha/GachaClient"
import { buildGachaBoard, type GachaWeeklyRow } from "@/lib/insights/gacha-onchain-board"

const LINES = [
  "Rip Packs City is not affiliated with, endorsed by or sponsored by Courtyard.",
  "These are past results from public records. They are not odds, not a prediction for any pull, and not financial or gambling advice.",
  "If buying packs stops being fun, call 1-800-GAMBLER.",
  "Public blockchain records, queried with Dune",
]

const row = (over: Partial<GachaWeeklyRow> = {}): GachaWeeklyRow => ({
  platform: "courtyard",
  path: "pack_contract",
  week_start: "2026-11-30",
  price_usd: 25,
  days: 7,
  last_pull_date: "2026-12-06",
  cards_pulled: 90338,
  usdc_paid: 1102676,
  cards_sold_back_7d: 86616,
  usdc_back_7d: 830677,
  computed_at: "2026-12-14T20:00:00Z",
  ...over,
})

const board = buildGachaBoard([
  row(),
  row({ price_usd: 2, cards_pulled: 1000, usdc_paid: 2000, cards_sold_back_7d: 900, usdc_back_7d: 1400 }),
  row({ price_usd: 71.1, cards_pulled: 2, usdc_paid: 142.2, cards_sold_back_7d: 2, usdc_back_7d: 100 }),
  row({ path: "relayer", price_usd: 0, cards_pulled: 15607, usdc_paid: null, cards_sold_back_7d: null, usdc_back_7d: null }),
  row({ week_start: "2026-12-07", days: 2, last_pull_date: "2026-12-08", usdc_back_7d: 1102676 }),
])
const EMPTY = buildGachaBoard([])

afterEach(cleanup)

function text(el: HTMLElement) {
  return (el.textContent ?? "").replace(/\s+/g, " ")
}

describe("GachaClient — required lines", () => {
  for (const [name, props] of [
    ["data", { board }],
    ["empty", { board: EMPTY }],
    ["failed", { board: EMPTY, failed: true }],
  ] as const) {
    it(`renders lines a–d verbatim and the error-report link (${name})`, () => {
      const { container, getByRole } = render(<GachaClient {...props} />)
      const t = text(container)
      for (const l of LINES) expect(t).toContain(l)
      expect(t).toMatch(/18 and over/)
      const link = getByRole("link", { name: "Report an error" })
      expect(link.getAttribute("href")).toBe("/help#contact-h")
      expect(container.querySelectorAll("img, svg, picture")).toHaveLength(0)
    })
  }
})

describe("GachaClient — figures", () => {
  it("headlines the latest COMPLETE week's return, not the partial week", () => {
    const { container } = render(<GachaClient board={board} />)
    const t = text(container)
    // (830,677 + 1,400) / (1,102,676 + 2,000) = 75.3 %
    expect(t).toContain("Paid back within 7 days, Nov 30 – Dec 6")
    expect(t).toContain("75.3%")
    expect(t).toContain("2 of 7 days loaded")
    // says where the records stop, so a paused refresh cannot read as a current board
    expect(t).toContain("Loaded through Dec 8.")
    expect(t).toContain("15,607")
  })
  it("groups small price points into one 'Other prices' row", () => {
    const { container } = render(<GachaClient board={board} />)
    const t = text(container)
    expect(t).toContain("Other prices")
    expect(t).toContain("1 price point under 100 Cards each")
  })
  it("shows no wallet address, transaction hash, ranking or confidence words", () => {
    const { container } = render(<GachaClient board={board} />)
    const t = text(container)
    expect(t).not.toMatch(/0x[0-9a-f]{6,}/i)
    expect(t).not.toMatch(/\b(best|top pack|worst|rank(ed|ing)?|HIGH|MEDIUM|LOW|confidence)\b/)
    expect(t).not.toMatch(/\bmoments?\b/i)
  })
  it("says a failed read failed, with no figure and no data time", () => {
    const { container } = render(<GachaClient board={EMPTY} failed />)
    const t = text(container)
    expect(t).toMatch(/Couldn.t load the records just now/)
    expect(t).not.toMatch(/\d+\.\d%/)
    expect(t).toContain("Updated —")
    expect(t).not.toMatch(/No closed week/)
  })
  it("an empty read says nothing is loaded — never 0 %", () => {
    const { container } = render(<GachaClient board={EMPTY} />)
    const t = text(container)
    expect(t).toContain("No closed week of public records is loaded yet.")
    expect(t).not.toMatch(/0\.0%/)
  })
})
