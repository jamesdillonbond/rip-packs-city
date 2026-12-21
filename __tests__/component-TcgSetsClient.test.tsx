// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import { render, screen, waitFor, cleanup } from "@testing-library/react"
import TcgSetsClient, { tcgUsd } from "@/app/admin/tcg-sets/TcgSetsClient"
import { ADMIN_TOKEN_KEY } from "@/lib/admin/use-admin-resource"

vi.mock("@/lib/admin-token", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin-token")>()),
  toAdminSession: async (t: string) => t,
  upgradeStoredAdminToken: async () => {},
}))

// /admin/tcg-sets (2026-12-20). Pack EV shows only with entered pull rates — otherwise "needs pull
// rates", never a number; an unknown price is "—"; no stored singles says when they arrive.

beforeEach(() => { localStorage.clear(); vi.restoreAllMocks() })
afterEach(() => cleanup())
function stub(payload: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, text: async () => "", json: async () => payload }) as unknown as Response))
}
const set = (o: Record<string, unknown> = {}) => ({
  group_id: 1, group_name: "SV: Prismatic Evolutions", released: "2025-01-17", cards: 180, priced: 175,
  top_single: "Umbreon ex", top_single_usd: "1200", pack_market_usd: "9.50", pack_name: "Booster Pack",
  rates_rarities: 0, pack_ev_usd: null, ev_to_price: null, rates_sources: null, ...o,
})

describe("TcgSetsClient", () => {
  it("token gate first, no fetch", () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f)
    render(<TcgSetsClient />)
    expect(screen.getByPlaceholderText(/RPC_ADMIN_TOKEN/)).toBeTruthy()
    expect(f).not.toHaveBeenCalled()
  })
  it("no pull rates reads 'needs pull rates', never an EV", async () => {
    localStorage.setItem(ADMIN_TOKEN_KEY, "t")
    stub({ generated_at: "x", sets: [set()], rarities: null })
    render(<TcgSetsClient />)
    await waitFor(() => expect(screen.getByTestId("tcg-sets")).toBeTruthy())
    expect(screen.getByTestId("tcg-sets").textContent).toContain("needs pull rates")
    expect(screen.getByTestId("tcg-sets").textContent).toContain("Umbreon ex · $1200.00")
  })
  it("shows a HIT EV with its multiple and the rarities it covers, and says what it leaves out", async () => {
    localStorage.setItem(ADMIN_TOKEN_KEY, "t")
    stub({ generated_at: "x", sets: [set({ rates_rarities: 5, pack_ev_usd: "6.20", ev_to_price: "0.65" })], rarities: null })
    render(<TcgSetsClient />)
    await waitFor(() => expect(screen.getByTestId("tcg-sets").textContent).toContain("$6.20 (0.65× pack) · 5 rarities"))
    expect(screen.getByText(/Commons, Uncommons, Rares and reverse holos are not in the number/)).toBeTruthy()
  })
  it("empty store says when singles arrive", async () => {
    localStorage.setItem(ADMIN_TOKEN_KEY, "t")
    stub({ generated_at: "x", sets: [], rarities: null })
    render(<TcgSetsClient />)
    await waitFor(() => expect(screen.getByTestId("tcg-sets-empty")).toBeTruthy())
  })
  it("tcgUsd: unknown is —", () => {
    expect(tcgUsd(null)).toBe("—")
    expect(tcgUsd("x")).toBe("—")
    expect(tcgUsd("3")).toBe("$3.00")
  })
})
