import { describe, it, expect, vi } from "vitest"
import { fetchDropsBoard, orderDrops, dropStatusLine, type DropsBoardItem } from "@/lib/insights/drops-board"

// The resale book's freshness is read through the real database client, which in a test has nowhere to go:
// each board build waited about 7 s for it (measured 2026-12-26). Nothing here is about that read, so it
// answers "not frozen" at once; its own tests are in pack-deals.test.ts.
vi.mock("@/lib/packs/pack-deals", async (orig) => ({
  ...(await orig<typeof import("@/lib/packs/pack-deals")>()),
  getPackBookFreshness: async () => ({ lastChangedAt: null, chainSalesSince: null, frozen: false }),
}))

const NOW = new Date("2026-11-08T23:00:00Z") // Sun 3 PM PT

const state = [
  { product: "nba", last_complete_pass_started_at: "2026-11-08T22:45:00Z", last_complete_at: "2026-11-08T22:50:00Z" },
  { product: "nfl", last_complete_pass_started_at: "2026-11-08T22:45:00Z", last_complete_at: "2026-11-08T22:49:00Z" },
]
const atlas = [
  { product: "nba", dist_id: "8916", title: "Rookie Debut Case", tier: "legendary", pack_type: "case", dist_type: "RSVP", slots: 12, retail_usd: "2500", start_time: "2026-11-05T20:00:00Z", end_time: "2026-11-11T20:00:00Z", image_url: null },
  { product: "nba", dist_id: "8918", title: "Rookie Debut Trade Ticket Pack", tier: null, pack_type: "pack", dist_type: null, slots: 3, retail_usd: null, start_time: "2026-11-11T20:30:00Z", end_time: null, image_url: null },
]
const panini = [{ pack_id: "1060", name: "2026 Panini NFT Prizm The Rolling Stones Packs", price_usd: 25, cards_per_pack: 5, start_at: "2026-11-06T16:00:00Z", end_at: null, in_stock: true, is_available: true, last_seen_at: "2026-11-08T22:05:00Z" }]

function fakeSb(tables: Record<string, { data?: unknown; error?: { message: string } | null }>) {
  return {
    async rpc() {
      return { data: { lane_as_of: "2026-11-08T22:56:00Z", sets: [] }, error: null }
    },
    from(table: string) {
      const res = tables[table] ?? { data: [], error: null }
      const b: Record<string, unknown> = {}
      for (const m of ["select", "eq", "gte", "lte", "like", "neq", "not", "order", "limit", "in"]) b[m] = () => b
      b.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: res.data ?? null, error: res.error ?? null }).then(ok)
      return b
    },
  }
}
const candyOk = (async () => new Response("<rss><channel><item><title>x</title><link>https://blog.candy.io/x/</link><pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate></item></channel></rss>", { status: 200 })) as unknown as typeof fetch

describe("fetchDropsBoard", () => {
  it("links only drops that already have an RPC pack page", async () => {
    const b = await fetchDropsBoard(
      fakeSb({ atlas_pack_market_state: { data: state }, atlas_pack_market: { data: atlas }, panini_pack_drops: { data: panini }, pack_distributions: { data: [{ dist_id: "8916" }] } }),
      NOW,
      candyOk,
      [],
    )
    const by = Object.fromEntries(b.drops.map((d) => [d.dist_id, d.page_live]))
    expect(by).toEqual({ "8916": true, "8918": false, "1060": false })
    expect(b.complete).toBe(true)
  })

  it("a hand-entered trade-in (no feed carries it) is on the board, linked to the trade-in finder", async () => {
    const tst = { id: "manual-t", collection: "nba_top_shot" as const, title: "Top Shot This: Test", kind: "trade_in" as const, detail: "trade in $10 of Test Moments per pack", retail_usd: null, start_time: new Date(NOW.getTime() - 3_600_000).toISOString(), end_time: new Date(NOW.getTime() + 86_400_000).toISOString(), detail_href: "/insights/trade-in", source: "test", verified_at: "2026-11-08" }
    const b = await fetchDropsBoard(
      fakeSb({ atlas_pack_market_state: { data: state }, atlas_pack_market: { data: atlas }, panini_pack_drops: { data: panini }, pack_distributions: { data: [{ dist_id: "8916" }] } }),
      NOW,
      candyOk,
      [tst],
    )
    const d = b.drops.find((x) => x.dist_id === "manual-t")
    expect(d?.status).toBe("open")
    expect(d?.page_live).toBe(true)
    expect(d?.detail_href).toBe("/insights/trade-in")
  })

  it("a failed pack-page read throws (the page shows its degraded notice), never an unlinked list", async () => {
    await expect(
      fetchDropsBoard(
        fakeSb({ atlas_pack_market_state: { data: state }, atlas_pack_market: { data: atlas }, panini_pack_drops: { data: panini }, pack_distributions: { error: { message: "timeout" } } }),
        NOW,
        candyOk,
        [],
      ),
    ).rejects.toThrow(/pack_distributions: timeout/)
  })
})

// 2026-12-26: the refresh job's longer wait for a drop's "opens as of" read reaches the read through here.
describe("fetchDropsBoard: the opens-as-of wait", () => {
  // 8916 has a pack page. Dapper's summary says 1,512 of 2,000 opened; RPC has seen 1,513 all-time, which
  // refutes it until the count is re-read up to the summary's own stamp (1,512). That re-read answers in 80 ms.
  function slowSb() {
    const base = fakeSb({
      atlas_pack_market_state: { data: state },
      atlas_pack_market: { data: atlas },
      panini_pack_drops: { data: panini },
      pack_distributions: { data: [{ dist_id: "8916" }] },
      topshot_atlas_dists: { data: [{ dist_id: "8916", summary_fetched_at: "2026-11-08T22:30:00Z", unopened_count: 488, total_pack_count: 2000, remaining_by_tier: { c: 1464 }, original_by_tier: { c: 6000 } }] },
      pack_table_rows: { data: [{ dist_id: "8916", observed_packs_opened: 1513 }] },
    })
    const asked: string[] = []
    return {
      asked,
      sb: {
        from: base.from,
        rpc: (name: string, args?: { p_dist_id?: string }) => {
          if (name !== "topshot_confirmed_opens_as_of") return base.rpc()
          asked.push(String(args?.p_dist_id))
          return new Promise((resolve) => setTimeout(() => resolve({ data: 1512, error: null }), 80))
        },
      },
    }
  }
  const supplyOf = (b: { drops: DropsBoardItem[] }) => b.drops.find((d) => d.dist_id === "8916")?.supply

  it("with no options the read gets a page's wait; with the job's wait the same slow answer is kept", async () => {
    vi.stubEnv("API_DB_READ_TIMEOUT_MS", "15")
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const short = slowSb()
      const page = await fetchDropsBoard(short.sb, NOW, candyOk, [])
      expect(short.asked).toEqual(["8916"])
      expect(supplyOf(page)).toBeUndefined()
      // the board says a figure was not loaded
      expect(page.ev_read_ok).toBe(false)

      const long = slowSb()
      const job = await fetchDropsBoard(long.sb, NOW, candyOk, [], undefined, { asOfTimeoutMs: 2_000 })
      expect(long.asked).toEqual(["8916"])
      expect(supplyOf(job)).toEqual({ minted: 2000, sealed: 488, as_of: "2026-11-08T22:30:00Z" })
    } finally {
      vi.unstubAllEnvs()
      vi.restoreAllMocks()
    }
  })
})

describe("orderDrops / dropStatusLine", () => {
  const base = { tier: null, pack_type: null, slots: null, detail_href: "/x", page_live: false } as const
  const d = (o: Partial<DropsBoardItem>): DropsBoardItem => ({ ...base, collection: "nba_top_shot", dist_id: "1", title: "t", kind: "sale", retail_usd: null, start_time: "2026-11-08T00:00:00Z", end_time: null, status: "open", ...o }) as DropsBoardItem

  it("priciest first among live drops; ended ones apart", () => {
    const { live, ended } = orderDrops([d({ dist_id: "a", retail_usd: 10 }), d({ dist_id: "b", retail_usd: 2500 }), d({ dist_id: "c", status: "ended", end_time: "2026-11-06T17:00:00Z" })])
    expect(live.map((x) => x.dist_id)).toEqual(["b", "a"])
    expect(ended.map((x) => x.dist_id)).toEqual(["c"])
  })

  it("speaks each app's words, in PT, and never says RSVP", () => {
    expect(dropStatusLine(d({ kind: "rsvp", end_time: "2026-11-11T20:00:00Z" }))).toBe("Pre-orders close Wed 12 PM PT")
    expect(dropStatusLine(d({ collection: "disney_pinnacle", kind: "rsvp", status: "ended" }))).toBe("Draw requests closed")
    // 11-22: an upcoming Pinnacle "RSVP" may be a draw or a capsule sale — "Opens" is true of both.
    expect(dropStatusLine(d({ collection: "disney_pinnacle", kind: "rsvp", status: "upcoming", start_time: "2026-11-10T17:00:00Z" }))).toBe("Opens Tue 9 AM PT")
    expect(dropStatusLine(d({ kind: "rsvp", status: "upcoming", start_time: "2026-11-11T20:00:00Z" }))).toBe("Pre-orders open Wed 12 PM PT")
    expect(dropStatusLine(d({ status: "upcoming", start_time: "2026-11-11T20:30:00Z" }))).toBe("Drops Wed 12:30 PM PT")
    expect(dropStatusLine(d({ kind: "open_edition" }))).toBe("Minting now")
    expect(dropStatusLine(d({}))).toBe("On sale now")
  })
})
