// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, cleanup, waitFor } from "@testing-library/react"
import MarketplaceUnavailablePill from "@/components/marketplace-status/MarketplaceUnavailablePill"
import FlowtyDormancyChip from "@/components/marketplace-status/FlowtyDormancyChip"
import MarketplaceStatusBanner from "@/components/marketplace-status/MarketplaceStatusBanner"
import type { MarketplaceStatus } from "@/lib/marketplace-status"
import { STATUS_MAX_AGE_MS } from "@/components/marketplace-status/useMarketplaceStatus"

// Covers the marketplace-status component subtree — the per-collection banner /
// dormancy chip / unavailable-buy-CTA pill that tell a collector why a buy button
// is greyed out or a venue looks thin. The pill is pure props; the chip + banner
// read the shared useMarketplaceStatus hook (module-cached fetch), so each case
// uses a DISTINCT slug to avoid the memoryCache bleeding across tests.

let fetchMock: ReturnType<typeof vi.fn>
const okJson = (b: unknown) =>
  Promise.resolve({ ok: true, json: () => Promise.resolve(b) } as Response)

function status(over: Partial<MarketplaceStatus>): MarketplaceStatus {
  return {
    collectionId: "c",
    slug: over.slug ?? "s",
    status: "healthy",
    buyCtasEnabled: true,
    primaryVenue: null,
    primaryContract: null,
    secondaryVenue: null,
    secondaryStatus: null,
    packSecondaryVenue: null,
    lastVerifiedAt: null,
    notes: null,
    ...over,
  }
}

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("MarketplaceUnavailablePill", () => {
  it("renders the default label and a fallback tooltip when no notes", () => {
    const { getByRole } = render(<MarketplaceUnavailablePill />)
    const el = getByRole("button")
    expect(el.textContent).toBe("MARKETPLACE UNAVAILABLE")
    expect(el.getAttribute("aria-disabled")).toBe("true")
    expect(el.getAttribute("title")).toMatch(/unavailable/i)
  })

  it("uses the notes as the tooltip (trimmed) and a custom label", () => {
    const { getByRole } = render(
      <MarketplaceUnavailablePill notes="  UFC migrated to Aptos  " label="SUNSET" />,
    )
    const el = getByRole("button")
    expect(el.textContent).toBe("SUNSET")
    expect(el.getAttribute("title")).toBe("UFC migrated to Aptos")
  })
})

describe("FlowtyDormancyChip", () => {
  it("renders the offline note only when healthy AND secondary is dormant", async () => {
    fetchMock.mockReturnValueOnce(
      okJson(status({ slug: "chip-a", status: "healthy", secondaryStatus: "dormant_since_may" })),
    )
    const { findByRole } = render(<FlowtyDormancyChip collectionSlug="chip-a" />)
    const note = await findByRole("note")
    expect(note.textContent).toMatch(/currently offline/i)
  })

  it("renders nothing when the collection is not healthy", async () => {
    fetchMock.mockReturnValueOnce(
      okJson(status({ slug: "chip-b", status: "shutdown", secondaryStatus: "dormant_x" })),
    )
    const { container } = render(<FlowtyDormancyChip collectionSlug="chip-b" />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(container.querySelector('[role="note"]')).toBeNull()
  })

  it("renders nothing when secondary is not dormant", async () => {
    fetchMock.mockReturnValueOnce(
      okJson(status({ slug: "chip-c", status: "healthy", secondaryStatus: "live" })),
    )
    const { container } = render(<FlowtyDormancyChip collectionSlug="chip-c" />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(container.querySelector('[role="note"]')).toBeNull()
  })
})

describe("MarketplaceStatusBanner", () => {
  it("renders shutdown copy for a shutdown collection", async () => {
    fetchMock.mockReturnValueOnce(
      okJson(status({ slug: "ufc", status: "shutdown", notes: "Migrated to Aptos" })),
    )
    const { findByRole } = render(<MarketplaceStatusBanner collectionSlug="ufc" />)
    const banner = await findByRole("status")
    expect(banner.textContent).toBeTruthy()
    expect(banner.getAttribute("aria-live")).toBe("polite")
  })

  it("renders nothing for a healthy collection", async () => {
    fetchMock.mockReturnValueOnce(okJson(status({ slug: "banner-healthy", status: "healthy" })))
    const { container } = render(<MarketplaceStatusBanner collectionSlug="banner-healthy" />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(container.querySelector('[role="status"]')).toBeNull()
  })

  it("renders nothing (no crash) when the status fetch fails", async () => {
    fetchMock.mockReturnValueOnce(
      Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) } as Response),
    )
    const { container } = render(<MarketplaceStatusBanner collectionSlug="banner-fail" />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(container.querySelector('[role="status"]')).toBeNull()
  })
})

// The browser's copy of a status has a life (2026-12-24). It used to be kept for
// the whole session: a tab opened before a marketplace went down kept saying
// "healthy" on every page until a reload. Each case uses its own slug, and moves
// the clock by stubbing Date.now, because the copy lives in a module-level Map.
describe("useMarketplaceStatus — the kept status has a life", () => {
  const down = (slug: string) => status({ slug, status: "degraded", notes: "Down for maintenance" })

  it("a status younger than its life is used without asking again", async () => {
    const t0 = 1_800_000_000_000
    const now = vi.spyOn(Date, "now").mockReturnValue(t0)
    fetchMock.mockReturnValueOnce(okJson(down("life-young")))
    const first = render(<MarketplaceStatusBanner collectionSlug="life-young" />)
    await first.findByRole("status")
    first.unmount()

    now.mockReturnValue(t0 + STATUS_MAX_AGE_MS - 1000)
    const second = render(<MarketplaceStatusBanner collectionSlug="life-young" />)
    expect(second.getByRole("status").textContent).toContain("Down for maintenance")
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("a status past its life is asked for again on the next mount, and the new answer replaces it", async () => {
    const t0 = 1_800_000_000_000
    const now = vi.spyOn(Date, "now").mockReturnValue(t0)
    // Healthy when the tab was opened: no banner.
    fetchMock.mockReturnValueOnce(okJson(status({ slug: "life-old", status: "healthy" })))
    const first = render(<MarketplaceStatusBanner collectionSlug="life-old" />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(first.container.querySelector('[role="status"]')).toBeNull()
    first.unmount()

    // Six minutes later the marketplace is down.
    now.mockReturnValue(t0 + STATUS_MAX_AGE_MS + 60_000)
    fetchMock.mockReturnValueOnce(okJson(down("life-old")))
    const second = render(<MarketplaceStatusBanner collectionSlug="life-old" />)
    const banner = await second.findByRole("status")
    expect(banner.textContent).toContain("Down for maintenance")
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("the previous status stays on screen while the new one is read, and stays if that read fails", async () => {
    const t0 = 1_800_000_000_000
    const now = vi.spyOn(Date, "now").mockReturnValue(t0)
    fetchMock.mockReturnValueOnce(okJson(down("life-fail")))
    const first = render(<MarketplaceStatusBanner collectionSlug="life-fail" />)
    await first.findByRole("status")
    first.unmount()

    now.mockReturnValue(t0 + STATUS_MAX_AGE_MS + 60_000)
    fetchMock.mockReturnValueOnce(
      Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve({}) } as Response),
    )
    const second = render(<MarketplaceStatusBanner collectionSlug="life-fail" />)
    // On screen at once, from the kept copy, before the request settles.
    expect(second.getByRole("status").textContent).toContain("Down for maintenance")
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(second.getByRole("status").textContent).toContain("Down for maintenance")

    // The failed read did not renew the copy: the next mount asks again.
    second.unmount()
    fetchMock.mockReturnValueOnce(okJson(status({ slug: "life-fail", status: "healthy" })))
    const third = render(<MarketplaceStatusBanner collectionSlug="life-fail" />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    await waitFor(() => expect(third.container.querySelector('[role="status"]')).toBeNull())
  })
})
