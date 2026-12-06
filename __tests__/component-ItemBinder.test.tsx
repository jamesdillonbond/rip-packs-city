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
  function routed(routes: { me?: unknown; saved?: unknown; savedStatus?: number; holdings?: unknown }) {
    const f = vi.fn(async (url: string) => {
      if (url.startsWith("/api/profile/me")) return new Response(JSON.stringify(routes.me ?? { user: null }), { status: 200 })
      if (url.startsWith("/api/profile/saved-wallets")) return new Response(JSON.stringify(routes.saved ?? { wallets: [] }), { status: routes.savedStatus ?? 200 })
      return new Response(JSON.stringify(routes.holdings ?? answer()), { status: 200 })
    })
    globalThis.fetch = f as unknown as typeof fetch
    return f
  }
  const holdingsCalls = (f: ReturnType<typeof vi.fn>) => f.mock.calls.filter((c) => String(c[0]).startsWith("/api/flow-items/holdings"))

  it("signed out with no wallet given: asks for one, without reading holdings", async () => {
    const f = routed({ me: { user: null } })
    render(<ItemBinder collection="mfl" label="MFL" />)
    await waitFor(() => expect(screen.getByText(/Enter a Flow wallet/)).toBeTruthy())
    expect(holdingsCalls(f)).toHaveLength(0)
  })

  // 2026-11-29 (Trevor, signed in: "it is asking me for a wallet address"): the saved Dapper wallet
  // is saved under Top Shot, not MFL — the binder must open it anyway, with no address box.
  it("signed in: opens the saved Dapper wallet from another collection, no address box", async () => {
    const f = routed({
      me: { user: { id: "u1" } },
      saved: { wallets: [{ wallet_addr: "0x016D63F926372090", collection_id: "95f28a17-224a-4025-96ad-adf8a4c63bfd" }] },
    })
    render(<ItemBinder collection="mfl" label="MFL" />)
    await waitFor(() => expect(screen.getByText("Satoshi Miyoshi")).toBeTruthy())
    expect(String(holdingsCalls(f)[0][0])).toContain(`wallet=${W}`)
    expect(screen.queryByText(/Enter a Flow wallet/)).toBeNull()
    expect(screen.getByText("Your MFL")).toBeTruthy()
    expect(screen.queryByPlaceholderText(/Flow wallet address/)).toBeNull()
  })

  it("signed in: never shows the address box while the saved wallet is still being looked up", () => {
    globalThis.fetch = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch
    render(<ItemBinder collection="mfl" label="MFL" />)
    expect(screen.queryByPlaceholderText(/Flow wallet address/)).toBeNull()
  })

  it("a non-Flow saved wallet (Solana) is not used; the address box shows", async () => {
    routed({ me: { user: { id: "u1" } }, saved: { wallets: [{ wallet_addr: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU", collection_id: "x" }] } })
    render(<ItemBinder collection="mfl" label="MFL" />)
    await waitFor(() => expect(screen.getByText(/Enter a Flow wallet/)).toBeTruthy())
  })

  it("a friend's ?wallet= keeps the address box for a signed-in reader", async () => {
    SEARCH = new URLSearchParams({ wallet: "0x1111111111111111" })
    routed({ me: { user: { id: "u1" } }, saved: { wallets: [{ wallet_addr: W, collection_id: "x" }] } })
    render(<ItemBinder collection="mfl" label="MFL" />)
    await waitFor(() => expect(screen.getByText("Satoshi Miyoshi")).toBeTruthy())
    expect(screen.getByPlaceholderText(/Flow wallet address/)).toBeTruthy()
    // 2026-12-06: a looked-up wallet is not "Your MFL".
    expect(screen.getByText("MFL in this wallet")).toBeTruthy()
    expect(screen.queryByText("Your MFL")).toBeNull()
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
