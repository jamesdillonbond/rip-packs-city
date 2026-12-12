import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { renderToStaticMarkup } from "react-dom/server"

// 2026-12-11 evening: Panini New Collectors — /insights/panini-new-collectors and its JSON twin. The honesty
// properties pinned here: a failed read is never "no new collectors", an unbuilt table says so, a month whose
// sales are still arriving is marked and shown as a floor (never read as a decline), a repeat rate whose
// window has not closed is a dash (never 0 %), and buyers are never named.

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => {
    const { prefetch, ...attrs } = rest as Record<string, unknown>
    return <a href={href} {...(attrs as object)}>{children}</a>
  },
}))

import {
  fetchPaniniNewCollectors,
  parsePaniniNewCollectors,
  paniniMonthLabel,
  EMPTY_PANINI_NEW_COLLECTORS,
  PANINI_NEW_COLLECTORS_METHOD,
} from "@/lib/insights/panini-new-collectors"
import PaniniNewCollectorsClient from "@/app/insights/panini-new-collectors/PaniniNewCollectorsClient"
import { getInsightsBoard } from "@/lib/insights/board-registry"

const PAYLOAD = {
  months: [
    { m: "2026-11-01", complete: false, new_buyers: 51, active_buyers: 716, market_usd: 436939, new_usd: 10328, median_first_buy: 4, repeat_30d_pct: null, repeat_60d_pct: null, repeat_90d_pct: null, median_spend_90d: null },
    { m: "2026-06-01", complete: true, new_buyers: 361, active_buyers: 1632, market_usd: 3663268, new_usd: 40000, median_first_buy: 9, repeat_30d_pct: 44.3, repeat_60d_pct: 48.0, repeat_90d_pct: 51.2, median_spend_90d: 85 },
    { m: "2026-10-01", complete: true, new_buyers: 92, active_buyers: 1005, market_usd: 947166, new_usd: 12764, median_first_buy: 3, repeat_30d_pct: null, repeat_60d_pct: null, repeat_90d_pct: null, median_spend_90d: null },
    { m: "garbage", complete: true, new_buyers: 1 },
  ],
  gateway_window: { from_month: "2026-08-01", to_month: "2026-10-01", new_buyers: 342 },
  gateway_products: [{ name: "2026 Panini NFT Prizm World Cup Soccer", slug: "2026-panini-nft-prizm-world-cup-soccer", sport: "Soccer", buyers: 132 }, { name: "", buyers: 3 }],
  gateway_players: [{ name: "Luka Doncic", buyers: 6 }],
  spend_mix: { lt5: 198, b5_25: 88, b25_100: 29, b100_500: 17, b500plus: 10, total: 342 },
  buyers_on_record: 10539,
  first_sale_on_record: "2021-06-18T13:31:00+00:00",
  complete_through_month: "2026-10-01",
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

describe("panini new collectors — parsing", () => {
  const p = parsePaniniNewCollectors(PAYLOAD, "2026-12-12T14:37:00Z")
  it("orders months newest first and drops a row with no valid month", () => {
    expect(p.months.map((m) => m.month)).toEqual(["2026-11-01", "2026-10-01", "2026-06-01"])
  })
  it("derives returning = active − new and keeps an unknown repeat rate null, never 0", () => {
    const oct = p.months.find((m) => m.month === "2026-10-01")!
    expect(oct.returning_buyers).toBe(1005 - 92)
    expect(oct.repeat_30d_pct).toBeNull()
    expect(oct.median_spend_90d).toBeNull()
  })
  it("drops a gateway product with no name", () => {
    expect(p.gatewayProducts).toHaveLength(1)
  })
  it("labels months without a zone shift", () => {
    expect(paniniMonthLabel("2026-06-01")).toBe("Jun 2026")
  })
})

describe("panini new collectors — read", () => {
  it("THROWS on a failed read (the page turns it into 'couldn't load', never an empty board)", async () => {
    await expect(fetchPaniniNewCollectors(fakeDb({ error: { message: "boom" } }))).rejects.toThrow("boom")
  })
  it("no row yet = the unbuilt payload (computedAt null)", async () => {
    const r = await fetchPaniniNewCollectors(fakeDb({ data: null }))
    expect(r.computedAt).toBeNull()
    expect(r.months).toEqual([])
  })
  it("parses the row", async () => {
    const r = await fetchPaniniNewCollectors(fakeDb({ data: { payload: PAYLOAD, computed_at: "2026-12-12T14:37:00Z" } }))
    expect(r.buyersOnRecord).toBe(10539)
    expect(r.months[0].complete).toBe(false)
  })
})

describe("PaniniNewCollectorsClient", () => {
  const data = parsePaniniNewCollectors(PAYLOAD, "2026-12-12T14:37:00Z")
  const html = renderToStaticMarkup(<PaniniNewCollectorsClient data={data} failed={false} />)

  it("marks a month whose sales are still arriving and shows its count as a floor", () => {
    expect(html).toContain("still arriving")
    expect(html).toContain("51+")
  })
  it("leads with the newest COMPLETE month, not the still-arriving one", () => {
    expect(html).toMatch(/New collectors · Oct 2026/)
    expect(html).not.toMatch(/New collectors · Nov 2026/)
    expect(html).toContain("peak 361 in Jun 2026")
  })
  it("an unclosed repeat window renders a dash, never 0.0%", () => {
    expect(html).not.toContain("0.0%")
    expect(html).toContain("44.3%")
  })
  it("links gateway products and players to their Panini pages", () => {
    expect(html).toContain('href="/panini-blockchain/product/2026-panini-nft-prizm-world-cup-soccer"')
    expect(html).toContain('href="/panini-blockchain/player/luka-doncic"')
  })
  it("a failed read says so and never claims there are no new collectors", () => {
    const f = renderToStaticMarkup(<PaniniNewCollectorsClient data={EMPTY_PANINI_NEW_COLLECTORS} failed={true} />)
    expect(f).toContain("Couldn’t load the board")
    expect(f).not.toContain("No Panini purchases are on record yet")
    expect(f).not.toContain("being built for the first time")
  })
  it("a board never built says so", () => {
    const u = renderToStaticMarkup(<PaniniNewCollectorsClient data={EMPTY_PANINI_NEW_COLLECTORS} failed={false} />)
    expect(u).toContain("being built for the first time")
  })
  it("the method note says pack rips are not counted and the newest months are floors", () => {
    expect(PANINI_NEW_COLLECTORS_METHOD).toMatch(/Pack rips/)
    expect(PANINI_NEW_COLLECTORS_METHOD).toMatch(/floors/)
    expect(PANINI_NEW_COLLECTORS_METHOD).toMatch(/never named/)
  })
})

describe("panini new collectors — wiring", () => {
  it("is a registered public board", () => {
    expect(getInsightsBoard("panini-new-collectors")?.publicApi).toBe(true)
  })
  it("the refresh migration revokes anon EXECUTE; the schedule runs as cron_heavy in one statement", () => {
    const fn = readFileSync("supabase/migrations/20261212022007_audit_20261211_panini_new_collectors.sql", "utf8")
    expect(fn).toMatch(/revoke execute on function public\.refresh_panini_new_collectors\(\) from public, anon, authenticated/)
    expect(fn).toMatch(/revoke all on public\.panini_new_collectors_board from anon, authenticated/)
    const sched = readFileSync("supabase/migrations/20261212022046_audit_20261211_panini_new_collectors_schedule.sql", "utf8")
    expect(sched).toMatch(/SET LOCAL ROLE cron_heavy;/)
    expect(sched).toMatch(/\$\$SELECT public\.refresh_panini_new_collectors\(\)\$\$/)
    // 2026-12-11 evening: the job now calls a logged wrapper (pipeline_runs + a cadence watch); the body is unchanged.
    const logged = readFileSync("supabase/migrations/20261212034404_audit_20261211_panini_boards_logged_runs.sql", "utf8")
    expect(logged).toMatch(/cron\.schedule\('rpc-panini-new-collectors', '37 14 \* \* \*', \$c\$SELECT public\.run_panini_new_collectors_logged\(\)\$c\$\)/)
    expect(logged).toMatch(/revoke execute on function public\.run_panini_new_collectors_logged\(\) from public, anon, authenticated/)
    expect(logged).toMatch(/exception when query_canceled or others then/)
  })
})
