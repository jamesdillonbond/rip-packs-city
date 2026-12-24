// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react"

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

import ItemBinder, { arrangeHeld, teamProgress } from "@/components/item-collection/ItemBinder"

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

  it("squad rank (12-06): shown as 'of the N RPC has found' when the route states one; absent otherwise — never a made-up rank", async () => {
    SEARCH = new URLSearchParams({ wallet: W })
    mockFetch(200, answer({ squad_rank: { rank: 2848, of: 4343, counted_at: "2026-12-06T20:49:10Z" } }))
    const first = render(<ItemBinder collection="mfl" label="MFL" />)
    await waitFor(() => expect(screen.getByText(/this is squad #2,848 of the 4,343 RPC has found/)).toBeTruthy())
    expect(document.querySelector('a[href="/mfl/overview#squads"]')).toBeTruthy()
    first.unmount()
    mockFetch(200, answer({ squad_rank: null }))
    render(<ItemBinder collection="mfl" label="MFL" />)
    await waitFor(() => expect(screen.getByText("Satoshi Miyoshi")).toBeTruthy())
    expect(document.querySelector("[data-squad-rank]")).toBeNull()
    expect(document.body.textContent).not.toMatch(/squad #/)
  })

  it("squad value by day: shown for a squad, a failed read says so, and an answer without it shows nothing", async () => {
    SEARCH = new URLSearchParams({ wallet: W })
    mockFetch(200, answer({ squad_value: { days: [{ day: "2026-12-24", value_usd: 512.4, players: 2, priced: 1 }], since: "2026-12-24" } }))
    const a = render(<ItemBinder collection="mfl" label="MFL" />)
    await waitFor(() => expect(screen.getByText("$512.40")).toBeTruthy())
    a.unmount()
    mockFetch(200, answer({ squad_value: { days: null, since: "2026-12-24" } }))
    const b = render(<ItemBinder collection="mfl" label="MFL" />)
    await waitFor(() => expect(screen.getByText(/Couldn't load this squad's value history/)).toBeTruthy())
    b.unmount()
    mockFetch(200, answer({}))
    render(<ItemBinder collection="mfl" label="MFL" />)
    await waitFor(() => expect(screen.getByText("Satoshi Miyoshi")).toBeTruthy())
    expect(document.querySelector("[data-squad-value]")).toBeNull()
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

  // 2026-12-06: a held Baller showed only "Baller #6336 / Baller".
  it("BALLERZ: cards show team and ratings and link to the Baller page by template; a looked-up wallet is not 'Your'", async () => {
    SEARCH = new URLSearchParams({ wallet: "0xf9a553d3cf85a4f4" })
    routed({ me: { user: null }, holdings: {
      counts: { baller: 2 }, capped: false, unread: 0, priced: null, ladder_error: null, values: {},
      items: [
        { kind: "baller", nft_id: "5402", read: true, name: "Baller #3383", image_url: null, overall: null, positions: null, division: null, template_id: 3411, traits: { team: "Portland Bats", shooting: "90", playmaking: "80", defense: "70", dunks: "60" } },
        { kind: "baller", nft_id: "5403", read: false, name: null, image_url: null, overall: null, positions: null, division: null, template_id: null, traits: null },
      ],
    } })
    render(<ItemBinder collection="ballerz" label="Ballerz" />)
    await waitFor(() => expect(screen.getByText("Portland Bats")).toBeTruthy())
    expect(screen.getByText("75.0 OVR · SHT 90 · PLY 80 · DEF 70 · DNK 60")).toBeTruthy()
    expect(screen.getByText("Ballerz in this wallet")).toBeTruthy()
    expect(screen.queryByText(/Your Ballerz/i)).toBeNull()
    expect(screen.getByText(/1 Ballerz across 1 team; best overall 75.0, average 75.0/)).toBeTruthy()
    const hrefs = [...document.querySelectorAll("a")].map((a) => a.getAttribute("href"))
    expect(hrefs).toContain("/ballerz/item/baller/t3411")
    // The unread one keeps its NFT-id link (its template is not known) and says so.
    expect(hrefs).toContain("/ballerz/item/baller/5403")
    expect(screen.getByText("Details not read")).toBeTruthy()
  })

  // 2026-12-06: "complete a team" — how close the wallet is to every Baller of a team.
  it("BALLERZ: shows the closest team, and no team progress at all when team sizes could not be read", async () => {
    SEARCH = new URLSearchParams({ wallet: "0xf9a553d3cf85a4f4" })
    const b = (id: string, team: string) => ({ kind: "baller", nft_id: id, read: true, name: `Baller #${id}`, image_url: null, overall: null, positions: null, division: null, template_id: Number(id), traits: { team, shooting: "90", playmaking: "80", defense: "70", dunks: "60" } })
    const holdings = { counts: { baller: 3 }, capped: false, unread: 0, priced: null, ladder_error: null, values: {}, items: [b("1", "Oregon Wagons"), b("2", "Oregon Wagons"), b("3", "Portland Bats")] }
    routed({ me: { user: null }, holdings: { ...holdings, team_sizes: { "Oregon Wagons": 9, "Portland Bats": 222, "Seattle Scream": 242 } } })
    render(<ItemBinder collection="ballerz" label="Ballerz" />)
    await waitFor(() => expect(screen.getByText(/Closest to a full team: Oregon Wagons, 2 of 9\. Teams held: 2 of 3\./)).toBeTruthy())
    cleanup()
    routed({ me: { user: null }, holdings: { ...holdings, team_sizes: null } })
    render(<ItemBinder collection="ballerz" label="Ballerz" />)
    await waitFor(() => expect(screen.getAllByText("Oregon Wagons").length).toBeGreaterThan(0))
    expect(screen.queryByText(/Closest to a full team/)).toBeNull()
    expect(document.querySelector("[data-ballerz-team-progress]")).toBeNull()
  })
})

describe("teamProgress", () => {
  it("orders by share held, then count; skips a team of unknown size; never exceeds the team size", () => {
    expect(teamProgress(["A", "A", "B", "B", "B", "C", null, "Z"], { A: 4, B: 100, C: 1 })).toEqual([
      { team: "C", held: 1, size: 1 },
      { team: "A", held: 2, size: 4 },
      { team: "B", held: 3, size: 100 },
    ])
    expect(teamProgress(["A", "A", "A"], { A: 2 })).toEqual([{ team: "A", held: 2, size: 2 }])
    expect(teamProgress(["A"], null)).toEqual([])
    expect(teamProgress(["A"], undefined)).toEqual([])
  })
})

describe("finding and sorting an MFL binder (2026-12-24)", () => {
  const it_ = (nft_id: string, o: Record<string, unknown> = {}) => ({ kind: "player" as const, nft_id, read: true, name: `P${nft_id}`, image_url: null, overall: 50, positions: ["CB"], division: null, ...o })
  const names = (x: Array<{ name: string | null }>) => x.map((i) => i.name)
  const items = [it_("1", { name: "Émile", overall: 60 }), it_("2", { name: "Bruno", overall: null, positions: ["ST"] }), it_("3", { name: "Ana", overall: 88 })]
  const value = (i: { nft_id: string }) => (i.nft_id === "1" ? 5 : null)

  it("an item without the sorted value goes last, never as zero; the held order is left alone", () => {
    expect(names(arrangeHeld(items, "", "held", value))).toEqual(["Émile", "Bruno", "Ana"])
    expect(names(arrangeHeld(items, "", "rating", value))).toEqual(["Ana", "Émile", "Bruno"])
    expect(names(arrangeHeld(items, "", "value", value))).toEqual(["Émile", "Ana", "Bruno"])
    expect(names(arrangeHeld(items, "", "name", value))).toEqual(["Ana", "Bruno", "Émile"])
    expect(names(arrangeHeld([it_("8", { division: 9 }), it_("9", { division: 2 }), it_("7")], "", "division", value))).toEqual(["P9", "P8", "P7"])
  })
  it("finds by name without accents, by position and by id", () => {
    expect(names(arrangeHeld(items, "emi", "held", value))).toEqual(["Émile"])
    expect(names(arrangeHeld(items, " st ", "held", value))).toEqual(["Bruno"])
    expect(names(arrangeHeld(items, "3", "held", value))).toEqual(["Ana"])
  })
  it("controls appear on a big binder only; a search with no match says so; a long binder folds behind Show all", async () => {
    SEARCH = new URLSearchParams({ wallet: W })
    mockFetch(200, answer())
    const small = render(<ItemBinder collection="mfl" label="MFL" />)
    await waitFor(() => expect(screen.getByText("Satoshi Miyoshi")).toBeTruthy())
    expect(screen.queryByLabelText("Sort this binder")).toBeNull()
    small.unmount()
    mockFetch(200, answer({ counts: { player: 70 }, items: Array.from({ length: 70 }, (_, i) => it_(String(i + 1), { overall: i })), values: {} }))
    render(<ItemBinder collection="mfl" label="MFL" />)
    await waitFor(() => expect(screen.getByLabelText("Sort this binder")).toBeTruthy())
    expect(screen.queryByText("P70")).toBeNull()
    expect(screen.getByText(/Show all 70 items/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Sort this binder"), { target: { value: "rating" } })
    expect(screen.getByText("P70")).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Find in this binder"), { target: { value: "zzz" } })
    expect(screen.getByText(/Nothing in this binder matches/)).toBeTruthy()
  })
})
