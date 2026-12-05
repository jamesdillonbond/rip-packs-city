// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup } from "@testing-library/react"

// 2026-12-05: at 12:26 PM PT the board read "No underpriced headline serials right
// now" over listings last refreshed at 8:18 AM PT. Listings freshness was computed
// only from the board's own rows, so an EMPTY board — the one state that makes a
// claim about the market — had no age at all and could never show the stale
// caption. The page and the API now carry the listings table's newest
// `last_seen_at` separately, and the empty line's TIME claim follows it:
//   fresh   → "right now"
//   stale   → "in the last listings refresh, Nh ago"
//   unknown → no time claim at all

import UnderpricedSerialsBoardClient from "@/app/insights/underpriced-serials/UnderpricedSerialsBoardClient"

const NOW = Date.parse("2026-12-05T20:26:00.000Z") // 12:26 PM PT
const FETCHED = "2026-12-05T20:26:00.000Z"

function renderEmpty(listingsSeenAt: string | null | undefined): string {
  vi.spyOn(Date, "now").mockReturnValue(NOW)
  const { container } = render(
    <UnderpricedSerialsBoardClient
      initialRows={[]}
      initialFetchedAt={FETCHED}
      initialListingsSeenAt={listingsSeenAt}
    />,
  )
  return container.textContent ?? ""
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("Underpriced #1s — an empty board dates its claim from the listings themselves", () => {
  it("stale listings (4 h+): no 'right now'; the empty line and the caption give their age", () => {
    const text = renderEmpty("2026-12-05T16:18:06.000Z") // 8:18 AM PT, ~4.1 h before
    expect(text).not.toMatch(/right now among/i)
    expect(text).toMatch(/No underpriced headline serials in the last listings refresh, 4h ago/)
    expect(text).toMatch(/Listings last refreshed 4h ago/)
  })

  it("fresh listings: the empty line may say 'right now', and no stale caption shows", () => {
    const text = renderEmpty("2026-12-05T19:13:00.000Z") // ~1.2 h before
    expect(text).toMatch(/No underpriced headline serials right now among editions/)
    expect(text).not.toMatch(/Listings last refreshed/)
  })

  it("unknown freshness (read failed / absent): the empty line makes no time claim", () => {
    for (const v of [null, undefined]) {
      const text = renderEmpty(v)
      expect(text).toMatch(/No underpriced headline serials among editions/)
      expect(text).not.toMatch(/right now among/i)
      expect(text).not.toMatch(/last listings refresh/)
      cleanup()
    }
  })
})
