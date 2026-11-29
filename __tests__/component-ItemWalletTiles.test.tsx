// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, waitFor, cleanup } from "@testing-library/react"

// 2026-11-28: MFL / BALLERZ tiles on a saved Flow wallet's dashboard card. Pins: a tile only
// after a SUCCESSFUL read that found something (a failed read and an empty wallet both show
// nothing — never a "0"); the MFL figure is a "Squad est." and never called FMV; Ballerz are
// never priced; the summary read is used, not the full item list.

import ItemWalletTiles from "@/components/item-collection/ItemWalletTiles"

const W = "0x6b0fc26d750b656a"
const urls: string[] = []
function mockFetch(byCollection: Record<string, { status: number; body: unknown }>) {
  urls.length = 0
  globalThis.fetch = vi.fn(async (u: string) => {
    urls.push(String(u))
    const c = new URL(String(u), "https://t").searchParams.get("collection") ?? ""
    const r = byCollection[c] ?? { status: 200, body: { counts: {}, capped: false, priced: null } }
    return new Response(JSON.stringify(r.body), { status: r.status })
  }) as unknown as typeof fetch
}

afterEach(() => cleanup())

describe("ItemWalletTiles", () => {
  it("shows the MFL squad estimate (never 'FMV') and a Ballerz count with no price", async () => {
    mockFetch({
      mfl: { status: 200, body: { counts: { player: 1306, club: 32, pack: 26 }, capped: false, priced: { value_usd: 9983.4, priced: 1306, players: 1306 } } },
      ballerz: { status: 200, body: { counts: { baller: 28 }, capped: false, priced: null } },
    })
    render(<ItemWalletTiles wallet={W} />)
    const mfl = await screen.findByTestId("item-wallet-tile-mfl")
    expect(mfl.textContent).toContain("1,306")
    expect(mfl.textContent).toContain("Squad est.")
    expect(mfl.textContent).toContain("$9,983")
    expect(mfl.textContent).toContain("32 Clubs · 26 Packs")
    expect(mfl.textContent).not.toMatch(/FMV/)
    expect(mfl.getAttribute("href")).toBe(`/mfl/collection?wallet=${W}`)
    const b = await screen.findByTestId("item-wallet-tile-ballerz")
    expect(b.textContent).toContain("28")
    expect(b.textContent).not.toMatch(/\$/)
    expect(urls.every((u) => u.includes("summary=1"))).toBe(true)
  })

  it("a wallet holding none, and a FAILED read, both render NO tile — never a 0", async () => {
    mockFetch({
      mfl: { status: 200, body: { counts: {}, capped: false, priced: { value_usd: 0, priced: 0, players: 0 } } },
      ballerz: { status: 502, body: { error: "Couldn't read" } },
    })
    const { container } = render(<ItemWalletTiles wallet={W} />)
    await waitFor(() => expect(urls).toHaveLength(2))
    await new Promise((r) => setTimeout(r, 20))
    expect(container.textContent).toBe("")
  })

  it("an MFL wallet whose comps could not be read shows the count and a dash, not $0", async () => {
    mockFetch({ mfl: { status: 200, body: { counts: { player: 3 }, capped: true, priced: null } } })
    render(<ItemWalletTiles wallet={W} />)
    const mfl = await screen.findByTestId("item-wallet-tile-mfl")
    expect(mfl.textContent).toContain("3+")
    expect(mfl.textContent).toContain("—")
    expect(mfl.textContent).not.toContain("$0")
  })
})
