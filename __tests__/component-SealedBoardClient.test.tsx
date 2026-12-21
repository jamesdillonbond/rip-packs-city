// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import { render, screen, waitFor, cleanup } from "@testing-library/react"
import SealedBoardClient, { gameEmptyCopy } from "@/app/admin/sealed/SealedBoardClient"
import { ADMIN_TOKEN_KEY } from "@/lib/admin/use-admin-resource"

vi.mock("@/lib/admin-token", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin-token")>()),
  toAdminSession: async (t: string) => t,
  upgradeStoredAdminToken: async () => {},
}))

// /admin/sealed — the sealed spread board. The property that matters: an empty table only
// says "nothing here" for a game whose ingest pass is DONE; a game still being ingested, or
// one whose category never matched, says that instead. And an unknown MSRP is "—", never $0.

const base = {
  game: "pokemon",
  category_name: "Pokemon",
  resolved: true,
  enabled: true,
  snapshot_date: "2026-12-14",
  status: "done",
  group_cursor: 40,
  groups_total: 40,
  last_error: null,
  updated_at: null,
}

describe("gameEmptyCopy", () => {
  it("does not CONCLUDE emptiness for a game still being ingested", () => {
    const c = gameEmptyCopy({ ...base, status: "running", group_cursor: 12 })
    expect(c).toMatch(/not finished/)
    expect(c).toContain("12/40")
    expect(c).not.toMatch(/No priced/)
  })
  it("names an unmatched category rather than calling it empty", () => {
    expect(gameEmptyCopy({ ...base, resolved: false })).toMatch(/has not matched/)
  })
  it("surfaces an errored pass", () => {
    expect(gameEmptyCopy({ ...base, status: "error", last_error: "GET … → 503" })).toContain("503")
  })
  it("no state at all is not 'empty' either", () => {
    expect(gameEmptyCopy(undefined)).toMatch(/No ingest state/)
  })
  it("only a DONE pass reads as genuinely empty", () => {
    expect(gameEmptyCopy(base)).toMatch(/No priced sealed products/)
  })
})

beforeEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})
afterEach(() => cleanup())

function stub(payload: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_i: unknown, _init?: RequestInit) =>
      ({ ok: true, status: 200, text: async () => "", json: async () => payload }) as unknown as Response),
  )
}

describe("SealedBoardClient", () => {
  it("shows the token gate and fetches nothing without a token", () => {
    const f = vi.fn()
    vi.stubGlobal("fetch", f)
    render(<SealedBoardClient />)
    expect(screen.getByPlaceholderText(/RPC_ADMIN_TOKEN/)).toBeTruthy()
    expect(f).not.toHaveBeenCalled()
  })

  it("renders an unknown MSRP and net as — (never $0)", async () => {
    localStorage.setItem(ADMIN_TOKEN_KEY, "t")
    stub({
      generated_at: new Date().toISOString(),
      game: "pokemon",
      games: [base],
      rows: [{
        product_id: "p1", game: "pokemon", group_name: "ME03", name: "Flowing Fists Booster Box", product_type: "booster_box",
        is_store_exclusive: false, tcgplayer_url: null, msrp_usd: null, market_usd: "240.00", priced_on: "2026-12-14",
        spread_pct: null, net_per_unit_usd: null, change_7d_pct: null, change_30d_pct: null,
      }],
    })
    render(<SealedBoardClient />)
    await waitFor(() => expect(screen.getByText("Flowing Fists Booster Box")).toBeTruthy())
    const row = screen.getByText("Flowing Fists Booster Box").closest("tr")!
    expect(row.textContent).toContain("$240.00")
    expect(row.textContent).not.toContain("$0.00")
    expect(row.textContent).toContain("—")
  })

  it("an empty table for a game mid-ingest says so", async () => {
    localStorage.setItem(ADMIN_TOKEN_KEY, "t")
    stub({ generated_at: new Date().toISOString(), game: "pokemon", games: [{ ...base, status: "running", group_cursor: 3 }], rows: [] })
    render(<SealedBoardClient />)
    await waitFor(() => expect(screen.getByText(/not finished/)).toBeTruthy())
    expect(screen.queryByText(/No priced sealed products/)).toBeNull()
  })
})

describe("SealedBoardClient · public preview (2026-12-20)", () => {
  it("renders the public board from the same rows: public types and $5+ only, no net, spread only with an MSRP", async () => {
    localStorage.setItem(ADMIN_TOKEN_KEY, "t")
    const row = (o: Record<string, unknown>) => ({
      product_id: "p", game: "pokemon", group_name: "ME03", name: "x", product_type: "booster_box", is_store_exclusive: false,
      tcgplayer_url: null, msrp_usd: null, market_usd: "240.00", priced_on: "2026-12-14", spread_pct: null,
      net_per_unit_usd: "12.00", change_7d_pct: null, change_30d_pct: null, ...o,
    })
    stub({
      generated_at: new Date().toISOString(), game: "pokemon", games: [base],
      launch: { byGame: { pokemon: { core: 70, verified: 37, share: 37 / 70, meetsBar: false } }, launched: ["one_piece"] },
      rows: [
        row({ product_id: "a", name: "Seeded Box", msrp_usd: "160.00", spread_pct: "50.0", msrp_verified: true }),
        row({ product_id: "d", name: "Assumed ETB", product_type: "etb", msrp_usd: "49.99", spread_pct: "40.0", msrp_verified: false }),
        row({ product_id: "b", name: "Cheap Pack", product_type: "booster_pack", market_usd: "4.00" }),
        row({ product_id: "c", name: "A Deck", product_type: "deck" }),
      ],
    })
    render(<SealedBoardClient />)
    await waitFor(() => expect(screen.getByText("Seeded Box")).toBeTruthy())
    screen.getByTestId("sealed-public-preview-toggle").click()
    await waitFor(() => expect(screen.getByTestId("sealed-public-preview")).toBeTruthy())
    const preview = screen.getByTestId("sealed-public-preview")
    expect(preview.textContent).toContain("Seeded Box")
    expect(preview.textContent).toContain("+50.0% vs MSRP")
    expect(preview.textContent).not.toContain("Cheap Pack")
    expect(preview.textContent).not.toContain("A Deck")
    expect(preview.textContent).not.toMatch(/net/i)
    // an unverified MSRP is not printed publicly
    expect(preview.textContent).toContain("Assumed ETB")
    expect(preview.textContent).not.toContain("+40.0% vs MSRP")
    // the launch bar comes from the route (catalogue coverage), not from these preview rows
    expect(screen.getByTestId("sealed-launch-bar").textContent).toMatch(/verified MSRP on 37 of 70 boxes, ETBs and bundles from the last 24 months \(53%\) — needs 75%\. Not met: this game stays off \/sealed\./)
  })
})
