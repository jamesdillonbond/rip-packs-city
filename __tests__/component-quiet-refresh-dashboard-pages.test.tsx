// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"
import PackHistoryClient from "@/app/dashboard/packs/PackHistoryClient"
import TransactionHistoryClient from "@/app/dashboard/history/TransactionHistoryClient"
import { QUIET_REFRESH_MS } from "@/lib/hooks/use-quiet-refresh"

// 2026-12-21 (Trevor: sold packs only appeared after a reload). /dashboard/packs and /dashboard/history
// re-read what they show every two minutes (lib/hooks/use-quiet-refresh.ts). The binder's Packs section is
// covered in component-WalletPacksView.test.tsx, including the hidden-tab arm.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/dashboard/packs",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}))
vi.mock("next/link", () => ({
  default: ({ children, href }: { children?: React.ReactNode; href?: string }) => <a href={href}>{children}</a>,
}))

const json = (status: number, body: unknown) =>
  ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) }) as unknown as Response

const tx = (title: string) => ({
  kind: "pack_sell", occurred_at: "2026-12-21T20:00:00Z", collection_id: "c1", collection_slug: "nba_top_shot",
  collection_name: "NBA Top Shot", title, subtitle: null, thumbnail_url: null, amount_usd: 47, currency: "USD",
  counterparty: "0xother", method: "marketplace", moments_pulled: null, serial_number: null, nft_id: null,
  pack_nft_id: title, dist_id: "1",
})
const pack = (id: string, name: string) => ({
  pack_nft_id: id, dist_id: "1", pack_name: name, pack_image: null, collection_id: "c1", collection_slug: "nba_top_shot",
  collection_name: "NBA Top Shot", status: "sold", has_buy: false, has_rip: false, has_sell: true, buy_price: null,
  buy_currency: null, sell_price: 47, sell_currency: "USD", pull_value_usd: null, realized_pl_usd: null,
  latest_event_at: "2026-12-21T20:00:00Z", sold_at: "2026-12-21T20:00:00Z",
})

const PAGES = [
  {
    name: "/dashboard/history", Page: TransactionHistoryClient, route: "transaction-history",
    first: { wallet: "0xmine", kind_filter: "all", limit: 50, offset: 0, total_count: 1, events: [tx("Old Sale")] },
    second: { wallet: "0xmine", kind_filter: "all", limit: 50, offset: 0, total_count: 2, events: [tx("New Sale"), tx("Old Sale")] },
  },
  {
    name: "/dashboard/packs", Page: PackHistoryClient, route: "pack-history",
    first: { packs: [pack("1", "Old Sale")], total_count: 1 },
    second: { packs: [pack("2", "New Sale"), pack("1", "Old Sale")], total_count: 2 },
  },
]

beforeEach(() => {
  window.history.replaceState(null, "", "/")
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setInterval", "clearInterval", "Date"] })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe.each(PAGES)("$name refreshes quietly", ({ Page, route, first, second }) => {
  async function mount(reread: () => Response) {
    let reads = 0
    let probes = 0
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const url = String(input)
      if (url.includes("saved-wallets")) return json(200, { wallets: [{ wallet_addr: "0xmine", verified_at: "2026-01-01T00:00:00Z" }] })
      if (url.includes("probe=1")) return json(200, { stamp: String(++probes) })
      if (url.includes(route)) return ++reads === 1 ? json(200, first) : reread()
      return json(503, {})
    }))
    render(<Page />)
    await waitFor(() => expect(document.body.textContent).toMatch(/Old Sale/))
    const before = reads
    await act(async () => { vi.advanceTimersByTime(QUIET_REFRESH_MS) })
    await waitFor(() => expect(reads).toBe(before + 1))
  }

  it("shows a new sale without a reload", async () => {
    await mount(() => json(200, second))
    await waitFor(() => expect(document.body.textContent).toMatch(/New Sale/))
  })

  it("a failed first read offers Try again, and that reads again", async () => {
    let reads = 0
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const url = String(input)
      if (url.includes("saved-wallets")) return json(200, { wallets: [{ wallet_addr: "0xmine", verified_at: "2026-01-01T00:00:00Z" }] })
      if (url.includes("probe=1")) return json(200, { stamp: "1" })
      if (url.includes(route)) return ++reads === 1 ? json(503, { error: "read timed out" }) : json(200, first)
      return json(503, {})
    }))
    render(<Page />)
    await waitFor(() => expect(document.body.textContent).toMatch(/read timed out/))
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(document.body.textContent).toMatch(/Old Sale/))
    expect(document.body.textContent).not.toMatch(/read timed out/)
  })

  it("keeps the list, and shows no error, when the re-read fails", async () => {
    await mount(() => json(503, { error: "read timed out" }))
    expect(document.body.textContent).toMatch(/Old Sale/)
    expect(document.body.textContent).not.toMatch(/read timed out|Loading history/)
  })
})
