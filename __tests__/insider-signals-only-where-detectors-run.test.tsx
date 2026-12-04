// @vitest-environment jsdom
//
// 2026-12-04 ~2:10 AM PT. The LaLiga Golazos and Disney Pinnacle overviews drew "Insider Signals ·
// Anomalies in the last 24h · No active insider signals — check back later" (rendered DOM, prod).
// No detector reads either collection: the hourly cron runs nba_top_shot, nfl_all_day and
// ufc_strike, and every one of the 6,768 rows in topshot_insider_alerts is Top Shot or All Day.
// The overview decided "any open Flow market"; the cron had its own list. Pinned here: there is
// ONE list (lib/insider/detector-collections.ts), the cron runs exactly it, and the panel is drawn
// only for a collection on it.
import React from "react"
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, waitFor, cleanup } from "@testing-library/react"
import { readFileSync } from "node:fs"
import { join } from "node:path"

vi.mock("@/components/InsiderSignalsPanel", () => ({
  default: () => <div data-testid="insider-signals" />,
}))
vi.mock("@/components/marketplace-status", () => ({ MarketplaceStatusBanner: () => null }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

import OverviewPage from "@/app/(collections)/[collection]/overview/CollectionOverviewClient"
import { COLLECTIONS, toDbSlug } from "@/lib/collections"
import { INSIDER_DETECTOR_DB_SLUGS, insiderDetectorDbSlug } from "@/lib/insider/detector-collections"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

const jsonResponse = (body: unknown) =>
  Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) } as Response)
const STATS = { edition_count: 500, fmv_pct: 90, volume_24h: 100, fmv_age_minutes: 12, top_sales: [], sniper_deals: [] }

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function overviewDrawsPanel(collection: string): Promise<boolean> {
  vi.stubGlobal("fetch", vi.fn(() => jsonResponse(STATS)) as unknown as typeof fetch)
  render(<OverviewPage collection={collection} />)
  // Wait for the stats to land so the page is past its loading frame before the panel is looked for.
  await waitFor(() => expect((globalThis.fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBeGreaterThan(0))
  await new Promise((r) => setTimeout(r, 0))
  const drawn = screen.queryByTestId("insider-signals") !== null
  cleanup()
  return drawn
}

describe("insiderDetectorDbSlug", () => {
  it("resolves a watched collection named either way, and nothing else", () => {
    expect(insiderDetectorDbSlug("nba-top-shot")).toBe("nba_top_shot")
    expect(insiderDetectorDbSlug("nba_top_shot")).toBe("nba_top_shot")
    expect(insiderDetectorDbSlug("ufc")).toBe("ufc_strike")
    for (const c of ["laliga-golazos", "laliga_golazos", "disney-pinnacle", "candy-mlb", "panini-blockchain", "mfl", "ballerz", "bogus", "", "constructor", "__proto__"]) {
      expect(insiderDetectorDbSlug(c), c).toBeNull()
    }
  })

  it("every watched slug is a real collection's DB slug (a typo would hide a panel silently)", () => {
    const known = new Set(COLLECTIONS.map((c) => toDbSlug(c.id)).filter(Boolean))
    expect(INSIDER_DETECTOR_DB_SLUGS.length).toBeGreaterThan(0)
    for (const s of INSIDER_DETECTOR_DB_SLUGS) expect(known.has(s), s).toBe(true)
  })
})

describe("the detector cron runs exactly the shared list", () => {
  it("takes its collections from lib/insider/detector-collections, with no list of its own", () => {
    const src = stripComments(readFileSync(join(process.cwd(), "app/api/cron/run-insider-detectors/route.ts"), "utf8"))
    expect(src).toMatch(/const COLLECTIONS = INSIDER_DETECTOR_DB_SLUGS\b/)
    expect(src).not.toMatch(/["'](nba_top_shot|nfl_all_day|ufc_strike|laliga_golazos|disney_pinnacle)["']/)
  })
})

describe("the overview draws Insider Signals only where a detector reads the collection", () => {
  it("no panel on Golazos or Pinnacle — nothing computes signals for them", async () => {
    expect(await overviewDrawsPanel("laliga-golazos")).toBe(false)
    expect(await overviewDrawsPanel("disney-pinnacle")).toBe(false)
  })

  it("no-change control: Top Shot and All Day keep the panel", async () => {
    expect(await overviewDrawsPanel("nba-top-shot")).toBe(true)
    expect(await overviewDrawsPanel("nfl-all-day")).toBe(true)
  })

  it("the panel never appears for a collection off the list, across the whole registry", async () => {
    let checked = 0
    for (const c of COLLECTIONS) {
      if (insiderDetectorDbSlug(c.id) !== null) continue
      expect(await overviewDrawsPanel(c.id), c.id).toBe(false)
      checked++
    }
    expect(checked).toBeGreaterThanOrEqual(5)
  })
})
