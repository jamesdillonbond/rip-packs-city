// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, screen, fireEvent } from "@testing-library/react"

vi.mock("next/image", () => ({ default: () => null }))
vi.mock("@/lib/ipfs-media", () => ({ proxyIpfsUrl: (u: string) => u, proxyIpfsImageUrl: (u: string) => u, thumbWidthFor: () => 640 }))

import EditionsGridPaginated, { COLLAPSED_COUNT, type EditionTile } from "@/components/entity/EditionsGridPaginated"

// 2026-11-28: a long edition grid (a pack's What's Inside on a phone) buried the
// sections under it. It now starts collapsed to COLLAPSED_COUNT tiles, offers
// "Show all", and "Collapse" puts the reader back at the grid's top.

const tile = (slug: string, over: Partial<EditionTile> = {}): EditionTile => ({
  route_slug: slug, player_name: "Player " + slug, name: "Moment " + slug, tier: "Common",
  series_label: "Series 4", circulation_count: 1000, thumbnail_url: null, fmv_usd: 10, ...over,
})
const rows = (n: number) => Array.from({ length: n }, (_, i) => tile(`s${i}`))
const tileCount = (c: HTMLElement) => c.querySelectorAll("[data-testid='edition-grid'] > a").length

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })))
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe("EditionsGridPaginated collapse", () => {
  it("shows only the first tiles of a long grid, and Load more waits until it is expanded", () => {
    const { container } = render(<EditionsGridPaginated collectionUrlSlug="nba-top-shot" fetchUrl="/api/x" initial={rows(24)} pageSize={24} />)
    expect(tileCount(container)).toBe(COLLAPSED_COUNT)
    expect(screen.getByTestId("edition-grid-show-all").textContent).toContain("Show all 24+")
    expect(screen.queryByRole("button", { name: /Load 24 more/ })).toBeNull()
  })

  it("Show all reveals every loaded tile and the pager; Collapse shrinks it and scrolls back up", () => {
    const { container } = render(<EditionsGridPaginated collectionUrlSlug="nba-top-shot" fetchUrl="/api/x" initial={rows(24)} pageSize={24} />)
    fireEvent.click(screen.getByTestId("edition-grid-show-all"))
    expect(tileCount(container)).toBe(24)
    expect(screen.getByRole("button", { name: /Load 24 more/ })).toBeTruthy()
    fireEvent.click(screen.getByTestId("edition-grid-collapse"))
    expect(tileCount(container)).toBe(COLLAPSED_COUNT)
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
  })

  it("a complete list has no '+' on its count", () => {
    render(<EditionsGridPaginated collectionUrlSlug="nba-top-shot" fetchUrl="/api/x" initial={rows(12)} pageSize={24} />)
    expect(screen.getByTestId("edition-grid-show-all").textContent).toContain("Show all 12")
    expect(screen.getByTestId("edition-grid-show-all").textContent).not.toContain("+")
  })

  it("NO-CHANGE CONTROL — a short grid renders whole with no collapse controls", () => {
    const { container } = render(<EditionsGridPaginated collectionUrlSlug="nba-top-shot" fetchUrl="/api/x" initial={rows(COLLAPSED_COUNT)} pageSize={COLLAPSED_COUNT} />)
    expect(tileCount(container)).toBe(COLLAPSED_COUNT)
    expect(screen.queryByTestId("edition-grid-show-all")).toBeNull()
    expect(screen.queryByTestId("edition-grid-collapse")).toBeNull()
    expect(screen.getByRole("button", { name: new RegExp(`Load ${COLLAPSED_COUNT} more`) })).toBeTruthy()
  })
})
