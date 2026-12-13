import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { renderToStaticMarkup } from "react-dom/server"

// 2026-12-13: Panini Top of Market — /insights/panini-top-of-market and its JSON twin. The honesty properties
// pinned here: a failed read is never "no cards", an unbuilt table says so, a card with no confirmed ask shows
// a dash (never $0), a row that cannot be ranked is dropped (never ranked at $0), no confidence tier and no
// account name is rendered, and the method states the sales floor.

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => {
    const { prefetch, ...attrs } = rest as Record<string, unknown>
    return <a href={href} {...(attrs as object)}>{children}</a>
  },
}))

import {
  fetchPaniniTopOfMarket,
  parsePaniniTopOfMarket,
  paniniSaleMonth,
  EMPTY_PANINI_TOP_OF_MARKET,
  PANINI_TOP_OF_MARKET_METHOD,
} from "@/lib/insights/panini-top-of-market"
import PaniniTopOfMarketClient from "@/app/insights/panini-top-of-market/PaniniTopOfMarketClient"
import { getInsightsBoard } from "@/lib/insights/board-registry"

const PAYLOAD = {
  cards: [
    // Deliberately out of order and mis-ranked: the parser ranks by price itself.
    { rank: 9, external_id: "packcard-2_b", player: "Lionel Messi", set: "Base Prizms Gold", fmv_usd: 39000, sales: 3, last_sale_usd: 57500, median3_usd: 39000, last_sale_at: "2026-07-08T10:00:00+00:00", mint_cap: 10, product: "2026 Panini NFT Prizm World Cup Soccer", product_slug: "2026-panini-nft-prizm-world-cup-soccer", sport: "Soccer", low_ask_usd: 49000, listed: 1, ask_confirmed_at: "2026-12-10T00:00:00Z", confidence: "STALE", buyer: "whale_one" },
    { rank: 1, external_id: "packcard-1_a", player: "LeBron James", set: "Base Prizms Gold", fmv_usd: 50000, sales: 12, last_sale_usd: 50001, last_sale_at: "2026-07-24T01:05:01+00:00", mint_cap: 10, product: "2024-25 Panini NFT Prizm Basketball", product_slug: "2024-25-panini-nft-prizm-basketball", sport: "Basketball", low_ask_usd: null, listed: null, ask_confirmed_at: null },
    { rank: 3, external_id: "packcard-3_c", player: "LeBron James", set: "Kaboom Gold - Vertical", fmv_usd: 11500, sales: 3, last_sale_usd: 16250, last_sale_at: "2025-08-31T22:36:01+00:00", mint_cap: 10, product: null, product_slug: null, sport: null, low_ask_usd: 0, listed: 0, ask_confirmed_at: null },
    { external_id: "packcard-4_no_price", player: "Nobody", fmv_usd: null, sales: 5 },
    { external_id: "", player: "No Key", fmv_usd: 99999, sales: 5 },
    { external_id: "packcard-5_no_sales", player: "No Sales Count", fmv_usd: 88888 },
  ],
  candidates: 576,
  with_sales: 228,
  backed: 167,
  over_10k: 8,
  pending_over_10k: 4,
  floor_usd: 1000,
  min_sales: 3,
}

function fakeDb(result: { data?: unknown; error?: { message: string } | null }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q: any = {
    select: () => q,
    eq: () => q,
    maybeSingle: () => Promise.resolve({ data: result.data ?? null, error: result.error ?? null }),
  }
  return { from: () => q }
}

describe("panini top of market — parsing", () => {
  const p = parsePaniniTopOfMarket(PAYLOAD, "2026-12-13T19:45:00Z")
  it("ranks by price, highest first, whatever rank the payload carried", () => {
    expect(p.cards.map((c) => [c.rank, c.externalId])).toEqual([[1, "packcard-1_a"], [2, "packcard-2_b"], [3, "packcard-3_c"]])
  })
  it("drops a row with no key, no price or no sales count instead of ranking it", () => {
    expect(p.cards).toHaveLength(3)
    expect(p.cards.some((c) => c.fmvUsd === 99999 || c.fmvUsd === 88888)).toBe(false)
  })
  it("a missing or zero ask is null, never $0", () => {
    expect(p.cards[0].lowAskUsd).toBeNull()
    expect(p.cards[2].lowAskUsd).toBeNull()
    expect(p.cards[1].lowAskUsd).toBe(49000)
  })
  it("carries the counts and keeps an absent one null", () => {
    expect([p.candidates, p.withSales, p.backed, p.over10k, p.pendingOver10k, p.minSales]).toEqual([576, 228, 167, 8, 4, 3])
    expect(p.cards[1].median3Usd).toBe(39000)
    expect(p.cards[0].median3Usd).toBeNull()
    expect(parsePaniniTopOfMarket({ cards: [] }, null).over10k).toBeNull()
  })
  it("labels a sale by month only", () => {
    expect(paniniSaleMonth("2026-07-24T01:05:01+00:00")).toBe("Jul 2026")
    expect(paniniSaleMonth(null)).toBeNull()
  })
})

describe("panini top of market — read", () => {
  it("THROWS on a failed read (the page turns it into 'couldn't load', never an empty board)", async () => {
    await expect(fetchPaniniTopOfMarket(fakeDb({ error: { message: "boom" } }))).rejects.toThrow("boom")
  })
  it("no row yet = the unbuilt payload (computedAt null)", async () => {
    const r = await fetchPaniniTopOfMarket(fakeDb({ data: null }))
    expect(r.computedAt).toBeNull()
    expect(r.cards).toEqual([])
  })
  it("parses the row", async () => {
    const r = await fetchPaniniTopOfMarket(fakeDb({ data: { payload: PAYLOAD, computed_at: "2026-12-13T19:45:00Z" } }))
    expect(r.cards[0].player).toBe("LeBron James")
    expect(r.computedAt).toBe("2026-12-13T19:45:00Z")
  })
})

describe("PaniniTopOfMarketClient", () => {
  const data = parsePaniniTopOfMarket(PAYLOAD, "2026-12-13T19:45:00Z")
  const html = renderToStaticMarkup(<PaniniTopOfMarketClient data={data} failed={false} />)

  it("renders the ranked cards with price, counted sales and last sale", () => {
    expect(html).toContain("$50,000")
    expect(html).toContain("$57,500")
    expect(html).toContain("Jul 2026")
    expect(html).toContain("167 cards at $1,000+ qualify")
  })
  it("links each card to its edition page and its product page", () => {
    expect(html).toContain('href="/panini-blockchain/edition/packcard-1_a"')
    expect(html).toContain('href="/panini-blockchain/product/2026-panini-nft-prizm-world-cup-soccer"')
    expect(html).toContain('href="/panini-blockchain/player/lebron-james"')
  })
  it("a card with no confirmed ask shows a dash, never $0", () => {
    expect(html).not.toContain("$0<")
    expect(html).toContain("confirmed no ask in the last 7 days")
  })
  it("says how many more cards qualify above $10,000 and are waiting on a re-read", () => {
    expect(html).toContain("4 more qualify")
  })
  it("renders no confidence tier and no account name", () => {
    // Case-sensitive on the enum spellings ("Highest price" is copy); the word itself in any case.
    expect(html).not.toMatch(/STALE|HIGH|MEDIUM|ASK_ONLY|SALES_ONLY|NO_DATA/)
    expect(html).not.toMatch(/confidence/i)
    expect(html).not.toContain("whale_one")
  })
  it("a failed read says so and never claims no card qualifies", () => {
    const f = renderToStaticMarkup(<PaniniTopOfMarketClient data={EMPTY_PANINI_TOP_OF_MARKET} failed={true} />)
    expect(f).toContain("Couldn’t load the board")
    expect(f).not.toContain("No Panini card has a published price")
    expect(f).not.toContain("being built for the first time")
  })
  it("a board never built says so, and does not claim no card qualifies", () => {
    const u = renderToStaticMarkup(<PaniniTopOfMarketClient data={EMPTY_PANINI_TOP_OF_MARKET} failed={false} />)
    expect(u).toContain("being built for the first time")
    expect(u).not.toContain("No Panini card has a published price")
  })
  it("a built board with no qualifying card says exactly that", () => {
    const e = renderToStaticMarkup(<PaniniTopOfMarketClient data={{ ...EMPTY_PANINI_TOP_OF_MARKET, computedAt: "2026-12-13T19:45:00Z", minSales: 3 }} failed={false} />)
    expect(e).toContain("No Panini card has a published price with 3 or more counted sales")
  })
  it("the method states the sales floor, the flagged-account rule and that accounts are never named", () => {
    expect(PANINI_TOP_OF_MARKET_METHOD).toMatch(/at least 3 counted sales/)
    expect(PANINI_TOP_OF_MARKET_METHOD).toMatch(/at or under the median of the last 3/)
    expect(PANINI_TOP_OF_MARKET_METHOD).toMatch(/back and forth/)
    expect(PANINI_TOP_OF_MARKET_METHOD).toMatch(/never named/)
  })
})

describe("panini top of market — wiring", () => {
  it("is a registered public board", () => {
    expect(getInsightsBoard("panini-top-of-market")?.publicApi).toBe(true)
  })
  it("the migration revokes anon on the table and both functions, and schedules the logged wrapper as cron_heavy", () => {
    const m = readFileSync("supabase/migrations/20261213192952_audit_20261213_panini_top_of_market.sql", "utf8")
    expect(m).toMatch(/revoke all on public\.panini_top_of_market_board from anon, authenticated/)
    expect(m).toMatch(/revoke execute on function public\.refresh_panini_top_of_market\(\) from public, anon, authenticated/)
    expect(m).toMatch(/revoke execute on function public\.run_panini_top_of_market_logged\(\) from public, anon, authenticated/)
    expect(m).toMatch(/set local role cron_heavy;/)
    expect(m).toMatch(/cron\.schedule\('rpc-panini-top-of-market', '45 \* \* \* \*', \$c\$SELECT public\.run_panini_top_of_market_logged\(\)\$c\$\)/)
    expect(m).toMatch(/exception when query_canceled or others then/)
    // The sales floor uses the price rule's own predicate: no flagged account on either side.
    expect(m).toMatch(/reciprocal_flag/)
    expect(m).toMatch(/sc\.sales >= c_min_sales/)
    // 20261213201639: a count of sales is not enough — the price must sit at or under the median of the last 3.
    const m2 = readFileSync("supabase/migrations/20261213201639_audit_20261213_panini_top_of_market_price_under_sales.sql", "utf8")
    expect(m2).toMatch(/where sc\.sales >= c_min_sales and sc\.fmv_usd <= sc\.median3/)
    expect(m2).toMatch(/order by q\.sold_at desc limit 3/)
    expect(m2).toMatch(/anon-exec: unchanged \(refresh_panini_top_of_market\)/)
  })
})
