// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"
import PackHistoryClient from "@/app/dashboard/packs/PackHistoryClient"
import TransactionHistoryClient from "@/app/dashboard/history/TransactionHistoryClient"
import { QUIET_REFRESH_MS, QUIET_STALE_RETRY_MS } from "@/lib/hooks/use-quiet-refresh"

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

// Not waitFor: its own timeout is a faked timer, so advancing the clock inside it ends it.
async function tickUntil(ms: number, done: () => boolean) {
  for (let i = 0; i < 10 && !done(); i++) await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  expect(done()).toBe(true)
}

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
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] })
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
    // A tick that lands while the page is still settling its own load is skipped by design, so keep ticking.
    const before = reads
    await tickUntil(QUIET_REFRESH_MS, () => reads > before)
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

  it("replaces an older copy with the live list soon, though the wallet has not changed", async () => {
    let reads = 0
    const copy = { ...first, cache: { computed_at: "2026-12-21T04:00:00Z", age_seconds: 600, stale: true } }
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const url = String(input)
      if (url.includes("saved-wallets")) return json(200, { wallets: [{ wallet_addr: "0xmine", verified_at: "2026-01-01T00:00:00Z" }] })
      if (url.includes("probe=1")) return json(200, { stamp: "1" })
      if (url.includes(route)) return ++reads === 1 ? json(200, copy) : json(200, second)
      return json(503, {})
    }))
    render(<Page />)
    await waitFor(() => expect(document.body.textContent).toMatch(/Old Sale/))
    if (route !== "pack-history") return // only pack history serves copies
    expect(document.body.textContent).toMatch(/Showing your list from/)
    await tickUntil(QUIET_STALE_RETRY_MS, () => /New Sale/.test(document.body.textContent ?? ""))
    expect(document.body.textContent).not.toMatch(/Showing your list from/)
  })

  it("keeps the list, and shows no error, when the re-read fails", async () => {
    await mount(() => json(503, { error: "read timed out" }))
    expect(document.body.textContent).toMatch(/Old Sale/)
    expect(document.body.textContent).not.toMatch(/read timed out|Loading history/)
  })
})

const SUMMARY = {
  wallet: "0xmine",
  totals: {
    packs_purchased: 12, packs_ripped: 7, packs_sold: 3, primary_drops: 5, ripped_value_known_count: 7,
    secondary_buys: 7, primary_spent_usd: 90, primary_spend_unknown_count: 0,
    spent_usd: 120, sold_proceeds_usd: 40, ripped_value_usd: 55, net_pl_usd: -25,
    first_event_at: "2026-12-01T00:00:00Z", last_event_at: "2026-12-21T00:00:00Z",
  },
  by_currency: { USD: { spent: 120, proceeds: 40, purchases: 12, sales: 3 } },
  by_collection: [],
}

// 2026-12-22: the summary boxes failed on a cold read and stayed failed until a reload, above a list that had loaded.
describe("/dashboard/packs summary recovers by itself", () => {
  async function mountSummary(answer: (n: number) => Response) {
    let reads = 0
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const url = String(input)
      if (url.includes("saved-wallets")) return json(200, { wallets: [{ wallet_addr: "0xmine", verified_at: "2026-01-01T00:00:00Z" }] })
      if (url.includes("probe=1")) return json(200, { stamp: "1" })
      if (url.includes("pack-summary")) return answer(++reads)
      if (url.includes("pack-history")) return json(200, { packs: [pack("1", "Old Sale")], total_count: 1 })
      return json(200, {})
    }))
    render(<PackHistoryClient />)
    await tickUntil(50, () => screen.queryByText(/too slow just now/) !== null)
    return () => reads
  }
  const slow = () => json(503, { error: "too slow just now" })
  const good = () => json(200, SUMMARY)

  it("reads again after a failure, and the error goes away when that read works", async () => {
    const reads = await mountSummary((n) => (n === 1 ? slow() : good()))
    expect(reads()).toBe(1)
    await tickUntil(5_000, () => reads() === 2 && screen.queryByText(/too slow just now/) === null)
  })

  it("a saved copy is labelled, then replaced by the live totals", async () => {
    let reads = 0
    const copy = { ...SUMMARY, cache: { computed_at: "2026-12-21T04:00:00Z", age_seconds: 600, stale: true } }
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const url = String(input)
      if (url.includes("saved-wallets")) return json(200, { wallets: [{ wallet_addr: "0xmine", verified_at: "2026-01-01T00:00:00Z" }] })
      if (url.includes("probe=1")) return json(200, { stamp: "1" })
      if (url.includes("pack-summary")) return ++reads === 1 ? json(200, copy) : good()
      if (url.includes("pack-history")) return json(200, { packs: [pack("1", "Old Sale")], total_count: 1 })
      return json(200, {})
    }))
    render(<PackHistoryClient />)
    await tickUntil(50, () => screen.queryByText(/Showing your totals from/) !== null)
    expect(reads).toBe(1)
    await tickUntil(5_000, () => reads === 2 && screen.queryByText(/Showing your totals from/) === null)
    for (let i = 0; i < 8; i++) await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    expect(reads).toBe(2)
  })

  it("stops after three retries, leaving the error on screen", async () => {
    const reads = await mountSummary(slow)
    for (let i = 0; i < 20; i++) await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    expect(reads()).toBe(4)
    expect(screen.queryByText(/too slow just now/)).not.toBeNull()
  })
})
