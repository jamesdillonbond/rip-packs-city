// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, cleanup, waitFor, fireEvent, within } from "@testing-library/react"

import PaniniSetProgress from "@/components/collection/PaniniSetProgress"

function row(over: Record<string, unknown> = {}) {
  return {
    setName: "Base Prizms Gold", editionsSeen: 312, playersSeen: 312, minMintCap: 10, maxMintCap: 10, stillInPacks: 331,
    owned: 0, missing: 312, missingAsked: 300, missingUnasked: 12, costUsd: 412000, maxMissingAskUsd: 100000, ownerLastSeenAt: null,
    ...over,
  }
}

function payload(over: Record<string, unknown> = {}) {
  return {
    username: null, userSeen: null, userLastSeenAt: null,
    sets: [row()],
    coverage: { total_editions: 5101, pct_trustworthy: 35, listing_gated_editions: null, listing_gated_families: null, families: 62, edition_age_p50_h: 30, edition_age_p90_h: 47, pct_editions_stale_45d: 0 },
    coverage_error: false,
    ...over,
  }
}

const calls: string[] = []
function mockFetch(status: number, json: unknown) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    calls.push(url)
    return { ok: status >= 200 && status < 300, status, json: async () => json }
  }))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  calls.length = 0
})

async function mount(): Promise<HTMLElement> {
  const { container } = render(<PaniniSetProgress />)
  await waitFor(() => expect(container.querySelector('[aria-busy="true"]')).toBeNull())
  return container
}

describe("PaniniSetProgress", () => {
  it("shows the cost split into priced + unpriced, the largest ask, and the coverage note", async () => {
    mockFetch(200, payload())
    const c = await mount()
    const text = c.textContent ?? ""
    expect(text).toContain("Base Prizms Gold")
    expect(text).toContain("$412,000")
    expect(text).toContain("for 300 + 12 unpriced")
    expect(text).toContain("$100,000")
    expect(text).toContain("Editions seen")
    expect(c.querySelector('[data-testid="panini-coverage-note"]')).not.toBeNull()
    // No username → no holder column.
    expect(text).not.toContain("Seen held")
  })

  it("shows players held and rank per set for a seen username (2026-12-11)", async () => {
    mockFetch(200, payload({
      username: "adlcards", userSeen: true, sets: [row({ owned: 290, missing: 22 }), row({ setName: "Tiny Set" })],
      ranks: [{ setName: "Base Prizms Gold", players: 300, ownedPlayers: 290, rank: 3, holders: 41 }], ranks_error: false,
    }))
    const c = await mount()
    const text = c.textContent ?? ""
    expect(text).toContain("Players · rank")
    expect(text).toContain("290 of 300 · #3 of 41")
    expect(text).not.toContain("Couldn’t load where this username ranks")
  })

  it("a failed rank read says so and never prints a rank", async () => {
    mockFetch(200, payload({ username: "adlcards", userSeen: true, sets: [row({ owned: 5, missing: 307 })], ranks: null, ranks_error: true }))
    const c = await mount()
    const text = c.textContent ?? ""
    expect(text).toContain("Couldn’t load where this username ranks")
    expect(text).not.toMatch(/#\d+ of \d+/)
  })

  it("shows sets completed / one player away with the missing player (2026-12-11 evening)", async () => {
    const sets = Array.from({ length: 7 }, (_, i) => ({
      productSetId: 1733, setName: `Set ${i}`, setSlug: `p1733-set-${i}`, productName: "2022 WC", players: 9, holders: 100 - i, completers: 3,
      missingPlayer: `Player ${i}`, missingEditionId: `packcard-1733_1_2_${i}`,
    }))
    mockFetch(200, payload({
      username: "adlcards", userSeen: true, sets: [row({ owned: 5, missing: 307 })], ranks: [], ranks_error: false,
      one_away: { completed: 17, oneAway: 10, setsHeld: 462, computedAt: null, sets }, one_away_error: false,
    }))
    const c = await mount()
    const card = c.querySelector('[data-testid="panini-one-away"]') as HTMLElement
    expect(card.textContent).toContain("17 sets completed")
    expect(card.textContent).toContain("10 one player away")
    expect(card.textContent).toContain("needs Player 0")
    // Long list collapses: 5 shown, then "Show all 7".
    expect(card.textContent).not.toContain("needs Player 6")
    fireEvent.click(within(card).getByText("Show all 7"))
    expect(card.textContent).toContain("needs Player 6")
    expect(card.querySelector('a[href="/panini-blockchain/set/p1733-set-0"]')).not.toBeNull()
    expect(card.querySelector('a[href^="https://nft.paniniamerica.net/marketplace-details/"]')).not.toBeNull()
  })

  it("a failed one-away read says so and never prints '0 sets completed'", async () => {
    mockFetch(200, payload({ username: "adlcards", userSeen: true, sets: [row({ owned: 5, missing: 307 })], one_away: null, one_away_error: true }))
    const c = await mount()
    const card = c.querySelector('[data-testid="panini-one-away"]') as HTMLElement
    expect(card.textContent).toContain("Couldn’t load")
    expect(card.textContent).not.toContain("0 sets completed")
  })

  it("no username, no rank column", async () => {
    mockFetch(200, payload())
    const c = await mount()
    expect(c.textContent ?? "").not.toContain("Players · rank")
  })

  it("a set with no confirmed ask is 'no confirmed asks', never $0", async () => {
    mockFetch(200, payload({ sets: [row({ missingAsked: 0, missingUnasked: 312, costUsd: null, maxMissingAskUsd: null })] }))
    const text = (await mount()).textContent ?? ""
    expect(text).toContain("no confirmed asks")
    expect(text).not.toContain("$0")
  })

  it("a username RPC never saw says so — not '0 of 312'", async () => {
    mockFetch(200, payload({ username: "nobody", userSeen: false }))
    const text = (await mount()).textContent ?? ""
    expect(text).toContain("RPC has not seen any card held by nobody")
    expect(text).not.toContain("0 of 312")
    expect(text).not.toContain("Seen held")
  })

  it("a seen username gets the holder column, dated", async () => {
    mockFetch(200, payload({ username: "adlcards", userSeen: true, userLastSeenAt: "2026-09-27T14:24:49Z", sets: [row({ owned: 310, missing: 2, missingAsked: 2, missingUnasked: 0, costUsd: 185000 })] }))
    const text = (await mount()).textContent ?? ""
    expect(text).toContain("Seen held")
    expect(text).toContain("310 of 312")
    expect(text).toContain("last seen Sep 27, 2026")
  })

  it("a failed read renders 'couldn't load', never an empty tracker", async () => {
    mockFetch(503, { error: "Set progress is unavailable right now." })
    const c = await mount()
    expect(c.querySelector('[role="alert"]')).not.toBeNull()
    expect(c.textContent).toContain("Couldn't load sets")
    expect(c.textContent).not.toContain("has not indexed any Panini sets")
  })

  it("a 400 names the username problem", async () => {
    window.history.pushState({}, "", "/panini-blockchain/sets?username=0xdeadbeefdeadbeef")
    mockFetch(400, { error: "That doesn't look like a Panini username (2–16 letters, numbers, . _ -)." })
    const c = await mount()
    expect(calls[0]).toContain("username=0xdeadbeefdeadbeef")
    expect(c.textContent).toContain("doesn't look like a Panini username")
    // The URL's username is written into the field.
    expect((c.querySelector("#panini-username") as HTMLInputElement).value).toBe("0xdeadbeefdeadbeef")
    window.history.pushState({}, "", "/")
  })

  it("submitting a username re-reads with it", async () => {
    mockFetch(200, payload())
    const c = await mount()
    const input = c.querySelector("#panini-username") as HTMLInputElement
    fireEvent.change(input, { target: { value: "@AdlCards" } })
    fireEvent.submit(c.querySelector("form")!)
    await waitFor(() => expect(calls.some((u) => u.includes("username=AdlCards"))).toBe(true))
  })

  const PRODUCTS = [
    { setId: 2332, name: "2026 Panini NFT Prizm World Cup Soccer", sport: "Soccer", sets: 62, editionsSeen: 5217, owned: 0, ownerLastSeenAt: null },
    { setId: 1940, name: "2023 Panini NFT Prizm Football", sport: "Football", sets: 90, editionsSeen: 1016, owned: 4, ownerLastSeenAt: null },
    { setId: 2161, name: null, sport: "Basketball", sets: 3, editionsSeen: 40, owned: 0, ownerLastSeenAt: null },
  ]

  it("the product picker groups products by sport and names an unnamed one honestly", async () => {
    mockFetch(200, payload({ products: PRODUCTS, product: PRODUCTS[0] }))
    const c = await mount()
    const sel = c.querySelector("#panini-product") as HTMLSelectElement
    expect(sel.value).toBe("2332")
    const groups = [...sel.querySelectorAll("optgroup")].map((g) => g.label)
    expect(groups).toEqual(["Soccer", "Football", "Basketball"])
    expect(sel.textContent).toContain("Panini product 2161 (name not yet known)")
  })

  it("picking a product re-reads that product", async () => {
    mockFetch(200, payload({ products: PRODUCTS, product: PRODUCTS[0] }))
    const c = await mount()
    fireEvent.change(c.querySelector("#panini-product")!, { target: { value: "1940" } })
    await waitFor(() => expect(calls.some((u) => u.includes("product=1940"))).toBe(true))
  })

  // 2026-10-22: the live list is 106 products across 6 sports — a phone's picker
  // wheel for that is a slog, so a long list gets the type-to-filter dropdown.
  it("a long product list is searchable, grouped by sport, and a pick re-reads that product", async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      setId: 3000 + i, name: `Panini Product ${i}`, sport: i < 6 ? "Soccer" : "Basketball", sets: 4, editionsSeen: 10, owned: 0, ownerLastSeenAt: null,
    }))
    mockFetch(200, payload({ products: many, product: many[0] }))
    const c = await mount()
    expect(c.querySelector("#panini-product")).toBeNull()
    const trigger = within(c).getByRole("button", { name: "Product" })
    expect(trigger.closest("label")).toBeNull()
    expect(trigger.textContent).toContain("Panini Product 0")
    fireEvent.click(trigger)
    const list = within(c).getByRole("listbox", { name: "Product" })
    expect(within(list).getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual(["Soccer", "Basketball"])
    fireEvent.change(within(c).getByRole("combobox", { name: "Filter Product options" }), { target: { value: "product 11" } })
    fireEvent.click(within(c).getByRole("option", { name: /Panini Product 11/ }))
    await waitFor(() => expect(calls.some((u) => u.includes("product=3011"))).toBe(true))
  })

  it("a tracked collector holding nothing in this product is told so — not '0 of 62' as if they collect it", async () => {
    mockFetch(200, payload({ username: "adlcards", userSeen: true, userLastSeenAt: "2026-09-27T14:24:49Z", products: PRODUCTS, product: PRODUCTS[0] }))
    const c = await mount()
    expect(c.querySelector('[data-testid="panini-user-status"]')!.textContent).toContain("none in this product")
  })
})
