// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest"

// app/(collections)/[collection]/overview/page.tsx (review E2, 2026-10-13):
// the page reads the stats ONCE on the server and hands the result to the
// client as `initialStats`. Three outcomes, pinned: ok → the payload is the
// seed; not_found / unavailable → the seed is NULL (never a stand-in, never
// the error body), so the client renders what it renders today.

const read = vi.fn()
vi.mock("@/lib/collection-stats/read", () => ({
  readCollectionStatsForPage: (...a: unknown[]) => read(...a),
}))
const seen: unknown[] = []
vi.mock("@/app/(collections)/[collection]/overview/CollectionOverviewClient", () => ({
  default: (props: { initialStats?: unknown; collection: string }) => {
    seen.push(props.initialStats)
    return null
  },
}))
vi.mock("@/components/entity/MarketCapTile", () => ({ CollectionMarketCapTile: () => null }))

import OverviewPage from "@/app/(collections)/[collection]/overview/page"

async function renderPage(collection = "nba-top-shot") {
  const el = await OverviewPage({ params: Promise.resolve({ collection }) })
  // The page returns the client element; its props are the contract.
  return (el as { props: { initialStats?: unknown } }).props.initialStats
}

describe("overview page seeds the client from the shared reader", () => {
  it("passes the payload through on ok, handing the lib the URL slug (the lib owns the client and the slug vocabulary)", async () => {
    read.mockResolvedValueOnce({ ok: true, stats: { edition_count: 5, fmv_age_minutes: 3 } })
    expect(await renderPage("nba-top-shot")).toEqual({ edition_count: 5, fmv_age_minutes: 3 })
    expect(read).toHaveBeenLastCalledWith("nba-top-shot")
  })
  it("seeds NULL when the read is unavailable — never the error, never a zero", async () => {
    read.mockResolvedValueOnce({ ok: false, kind: "unavailable", error: new Error("timeout") })
    expect(await renderPage()).toBeNull()
  })
  // 2026-12-26: the failed seed is logged WITH its cause. The line used to say only "stats seed unavailable".
  it("a failed seed leaves one line that carries the code and the message", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      read.mockResolvedValueOnce({ ok: false, kind: "unavailable", error: { code: "57014", message: "canceling statement due to statement timeout" } })
      expect(await renderPage()).toBeNull()
      expect(spy.mock.calls.map((c) => String(c[0]))).toEqual([
        "[overview/page/stats-seed] read failed (57014): canceling statement due to statement timeout",
      ])
    } finally {
      spy.mockRestore()
    }
  })
  it("a seed that answered, and a slug the RPC does not know, leave no line", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      read.mockResolvedValueOnce({ ok: true, stats: { edition_count: 5 } })
      await renderPage()
      read.mockResolvedValueOnce({ ok: false, kind: "not_found", body: { error: "unknown collection" } })
      await renderPage("nope")
      expect(spy.mock.calls).toEqual([])
    } finally {
      spy.mockRestore()
    }
  })
  it("seeds NULL when the slug is unknown to the RPC", async () => {
    read.mockResolvedValueOnce({ ok: false, kind: "not_found", body: { error: "unknown collection" } })
    expect(await renderPage("nope")).toBeNull()
  })
})
