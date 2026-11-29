// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor, cleanup } from "@testing-library/react"

// 2026-11-28: the MFL / BALLERZ binder. Four states that must never blur: no wallet, a failed
// read ("couldn't read", never "holds nothing"), a wallet with none, and holdings — where an
// unpriced Player says "No comparable sales" and a missing comps read is not a $0 total.

let SEARCH = new URLSearchParams()
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/mfl/collection",
  useSearchParams: () => SEARCH,
  useParams: () => ({}),
}))

import ItemBinder from "@/components/item-collection/ItemBinder"

const W = "0x016d63f926372090"
const answer = (over: Record<string, unknown> = {}) => ({
  counts: { player: 2 }, capped: false, unread: 0,
  items: [
    { kind: "player", nft_id: "1", read: true, name: "Satoshi Miyoshi", image_url: null, overall: 81, positions: ["CB"], division: null },
    { kind: "player", nft_id: "2", read: true, name: "Rare Keeper", image_url: null, overall: 99, positions: ["GK"], division: null },
  ],
  priced: { value_usd: 29, priced: 1, players: 2 }, ladder_error: null,
  values: { "1": { p25_usd: 25, p75_usd: 35, sales: 4 }, "2": null },
  ...over,
})

function mockFetch(status: number, body: unknown) {
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(body), { status })) as typeof fetch
}

beforeEach(() => { SEARCH = new URLSearchParams() })
afterEach(() => cleanup())

describe("ItemBinder", () => {
  it("asks for a wallet when none is given, without fetching", () => {
    const f = vi.fn(); globalThis.fetch = f as unknown as typeof fetch
    render(<ItemBinder collection="mfl" label="MFL" />)
    expect(screen.getByText(/Enter a Flow wallet/)).toBeTruthy()
    expect(f).not.toHaveBeenCalled()
  })

  it("a failed read says it couldn't read — never that the wallet holds nothing", async () => {
    SEARCH = new URLSearchParams({ wallet: W })
    mockFetch(503, { error: "x" })
    render(<ItemBinder collection="mfl" label="MFL" />)
    await waitFor(() => expect(screen.getByText(/Couldn't read this wallet/)).toBeTruthy())
    expect(screen.queryByText(/holds no/)).toBeNull()
  })

  it("a wallet with none says so", async () => {
    SEARCH = new URLSearchParams({ wallet: W })
    mockFetch(200, answer({ counts: {}, items: [], priced: { value_usd: 0, priced: 0, players: 0 }, values: {} }))
    render(<ItemBinder collection="mfl" label="MFL" />)
    await waitFor(() => expect(screen.getByText(/holds no MFL Players, Clubs or Packs/)).toBeTruthy())
  })

  it("shows holdings, prices only Players with comparable sales, and states the priced count", async () => {
    SEARCH = new URLSearchParams({ wallet: W })
    mockFetch(200, answer())
    render(<ItemBinder collection="mfl" label="MFL" />)
    await waitFor(() => expect(screen.getByText("Satoshi Miyoshi")).toBeTruthy())
    expect(screen.getByText(/Squad estimate from comparable sales: \$29\.00 across 1 of 2 Players/)).toBeTruthy()
    expect(screen.getByText("Similar: $25.00–$35.00")).toBeTruthy()
    expect(screen.getByText("No comparable sales")).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/moment/i)
  })

  it("an unavailable comps read is not a $0 total", async () => {
    SEARCH = new URLSearchParams({ wallet: W })
    mockFetch(200, answer({ priced: null, ladder_error: "comparable sales unavailable", values: {} }))
    render(<ItemBinder collection="mfl" label="MFL" />)
    await waitFor(() => expect(screen.getByText(/values are unavailable right now/)).toBeTruthy())
    expect(document.body.textContent).not.toContain("$0")
  })

  it("a Club shows its division price; a failed club-price read says unavailable, not 'no comparable sales'", async () => {
    SEARCH = new URLSearchParams({ wallet: W })
    const clubs = { counts: { club: 2 }, capped: false, unread: 0, priced: { value_usd: 0, priced: 0, players: 0 }, ladder_error: null, values: {},
      items: [
        { kind: "club", nft_id: "7", read: true, name: "Moose FC", image_url: null, overall: null, positions: null, division: 9 },
        { kind: "club", nft_id: "8", read: true, name: "Small FC", image_url: null, overall: null, positions: null, division: 6 },
      ] }
    mockFetch(200, { ...clubs, club_values: { "7": { kind: "typical", median_usd: 35, sales: 56 }, "8": { kind: "range", p25_usd: 42.5, p75_usd: 53.5, sales: 11 } }, club_ladder_error: null })
    render(<ItemBinder collection="mfl" label="MFL" />)
    await screen.findByText("Typical: $35.00")
    expect(screen.getByText("Division sold: $42.50–$53.50")).toBeTruthy()
    cleanup()
    mockFetch(200, { ...clubs, club_values: {}, club_ladder_error: "club prices unavailable" })
    render(<ItemBinder collection="mfl" label="MFL" />)
    expect((await screen.findAllByText("Club prices unavailable")).length).toBe(2)
    expect(screen.queryByText("No comparable sales")).toBeNull()
  })
})
