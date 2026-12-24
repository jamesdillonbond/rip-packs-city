// @vitest-environment jsdom
// UFC Strike's Aptos Activity (2026-12-24): lib/ufc-aptos-activity.ts, /api/ufc/activity and the overview panel.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { parseUfcAptosActivity, ufcAptosActivitySummary, ufcAptosEventLabel } from "@/lib/ufc-aptos-activity"
import UfcAptosActivityPanel, { FIRST_EVENTS, agoLabel } from "@/components/ufc/UfcAptosActivity"

const db = { data: null as unknown, error: null as unknown }
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: () => Promise.resolve({ data: db.data, error: db.error }) } }))

const NOW = "2026-12-24T18:00:00.000Z"
const ev = (over: Record<string, unknown> = {}) => ({
  kind: "sale", at: "2026-12-24T17:30:00Z", moments: 1, serial: 18, price_usd: 86.48, estimated: false, from_store: false,
  edition_key: "MACKENZIE-DERN-147", player: "Mackenzie Dern", set_name: "Dern vs Ribas 2", ...over,
})
const raw = (over: Record<string, unknown> = {}) => ({
  as_of: "2026-12-24T17:56:00Z", current: true, events: [ev()], sales_30d: 12, volume_30d_usd: 263.22, buyers_30d: 2, migrated_7d: 1204, ...over,
})
const parsed = (r: unknown) => { const p = parseUfcAptosActivity(r); if (!p.ok) throw new Error("not ok"); return p.activity }

describe("parseUfcAptosActivity", () => {
  it("rejects a malformed answer and drops rows it cannot price or date", () => {
    expect(parseUfcAptosActivity(null).ok).toBe(false)
    expect(parseUfcAptosActivity({ sales_30d: 1 }).ok).toBe(false)
    expect(parsed(raw({ events: [ev(), ev({ price_usd: 0 }), ev({ at: "x" }), ev({ kind: "burn" })] })).events).toHaveLength(1)
  })

  it("a feed that is behind has no migration count (unknown, not 0)", () => {
    expect(parsed(raw({ current: false, migrated_7d: 0 })).migrated7d).toBeNull()
  })

  it("the summary names how many buyers the sales came from", () => {
    expect(ufcAptosActivitySummary(parsed(raw()))).toBe(
      "12 single Moment sales in 30 days for $263.22, from 2 buyers. 1,204 Moments moved from Flow to Aptos in the last 7 days.",
    )
    expect(ufcAptosActivitySummary(parsed(raw({ sales_30d: 0, migrated_7d: 0 })))).toBeNull()
  })

  it("labels a bundle by its size, never by one fighter", () => {
    expect(ufcAptosEventLabel(parsed(raw({ events: [ev({ kind: "bundle_sale", moments: 22, player: null, serial: null })] })).events[0])).toEqual({ tag: "Sold", title: "Bundle of 22 Moments" })
  })

  it("ages are measured against the route's clock", () => {
    expect(agoLabel("2026-12-24T17:30:00Z", NOW)).toBe("30m ago")
    expect(agoLabel("2026-12-24T19:30:00Z", NOW)).toBeNull()
  })
})

describe("GET /api/ufc/activity", () => {
  beforeEach(() => { db.data = null; db.error = null })
  it("returns the read; a failed or malformed one is a 5xx, never an empty list", async () => {
    const { GET } = await import("@/app/api/ufc/activity/route")
    db.data = raw()
    const ok = await GET()
    expect(ok.status).toBe(200)
    expect((await ok.json()).activity.events).toHaveLength(1)
    db.data = { nope: true }
    expect((await GET()).status).toBeGreaterThanOrEqual(500)
    db.error = { message: "timeout" }
    const bad = await GET()
    expect(bad.status).toBeGreaterThanOrEqual(500)
    expect(await bad.json()).not.toHaveProperty("activity")
  })
})

describe("UfcAptosActivityPanel", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })
  const serve = (activity: unknown, okRes = true) =>
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: okRes, status: okRes ? 200 : 503, json: async () => ({ activity, served_at: NOW }) }))

  it("shows the first rows, folds the rest, and links a Moment to its edition", async () => {
    serve(raw({ events: Array.from({ length: FIRST_EVENTS + 3 }, (_, i) => ev({ serial: i + 1 })) }))
    render(<UfcAptosActivityPanel accent="#fff" />)
    await waitFor(() => expect(screen.getAllByTestId("ufc-aptos-event")).toHaveLength(FIRST_EVENTS))
    expect(screen.getByRole("link", { name: "Mackenzie Dern #1" }).getAttribute("href")).toContain("/ufc/edition/")
    fireEvent.click(screen.getByRole("button", { name: `Show all ${FIRST_EVENTS + 3}` }))
    expect(screen.getAllByTestId("ufc-aptos-event")).toHaveLength(FIRST_EVENTS + 3)
  })

  it("marks a converted price and says when the feed last caught up if it is behind", async () => {
    serve(raw({ current: false, events: [ev({ kind: "listing", estimated: true, price_usd: 0.33, from_store: true })] }))
    render(<UfcAptosActivityPanel accent="#fff" />)
    const panel = await screen.findByTestId("ufc-aptos-activity")
    expect(panel.textContent).toContain("≈$0.33")
    expect(panel.textContent).toContain("by the UFC Strike store")
    expect(panel.textContent).toContain("last caught up 4m ago")
  })

  it("a failed read says so; no events renders nothing", async () => {
    serve(null, false)
    const { unmount } = render(<UfcAptosActivityPanel accent="#fff" />)
    await screen.findByTestId("ufc-aptos-activity-unavailable")
    expect(screen.queryByTestId("ufc-aptos-activity")).toBeNull()
    unmount()
    serve(raw({ events: [] }))
    const { container } = render(<UfcAptosActivityPanel accent="#fff" />)
    await new Promise((r) => setTimeout(r, 20))
    expect(container.innerHTML).toBe("")
  })
})
