import { describe, it, expect, beforeEach, vi } from "vitest"

// Pins lib/packs/pack-deals.ts::getPackDeals — the Pack Sniper deal feed that
// joins live sealed-pack asks to the gated pack-EV rows, applies the honesty /
// high-variance gates, overlays recency, and orders the board. The two external
// seams (live listings + Supabase) are mocked so the pure join/gate/recency/sort
// logic is driven directly: matched vs unmatched, high-variance reason flags,
// includeHighVariance filtering, discount/value ratios, NEW / price-drop windows,
// and the recency-then-value ordering.

const state: {
  listings: any[]
  evRows: any[]
  evError: { message: string } | null
  askMap: Record<string, any> | null
  askError: { message: string } | null
  chainCount: number | null
  chainError: { message: string } | null
  chainReads: number
  latestAskRows: any[] | null
  latestAskError: { message: string } | null
  corrRows: any[] | null
  corrError: { message: string } | null
} = {
  latestAskRows: null, latestAskError: null, corrRows: null, corrError: null,
  listings: [], evRows: [], evError: null, askMap: null, askError: null,
  chainCount: null, chainError: null, chainReads: 0,
}

vi.mock("@/lib/packs/live-pack-listings", () => ({
  isSupportedPackCollection: (s: string) => s === "nba-top-shot" || s === "nfl-all-day",
  fetchLivePackListings: async () => ({ listings: state.listings }),
}))

vi.mock("@/lib/pack-urls", () => ({
  topshotPackUrl: () => "https://ts/pack",
  dapperMarketPackUrl: () => "https://dapper/pack",
  alldayPackUrl: () => "https://ad/pack",
}))

vi.mock("@/lib/supabase", () => {
  // Thenable query builder: every chained filter returns the builder; awaiting it
  // resolves to the ev result. rpc() resolves to the ask-state map.
  // from("pack_purchases") is the chain witness for book freshness → count.
  const makeBuilder = (table: string): any => {
    const builder: any = {}
    for (const m of ["select", "eq", "not", "gte", "gt", "lt", "limit", "order", "in"]) builder[m] = () => builder
    builder.then = (resolve: any) => {
      if (table === "pack_purchases") {
        state.chainReads += 1
        return resolve({ data: null, count: state.chainCount, error: state.chainError })
      }
      if (table === "pack_ask_state") {
        return resolve({ data: state.latestAskRows, error: state.latestAskError })
      }
      if (table === "v_allday_pack_detail_ev") {
        return resolve({ data: state.corrRows, error: state.corrError })
      }
      return resolve({ data: state.evRows, error: state.evError })
    }
    return builder
  }
  const client: any = {
    from: (table: string) => makeBuilder(table),
    rpc: async () => ({ data: state.askMap, error: state.askError }),
  }
  return { supabase: client, supabaseAdmin: client }
})

import { getPackDeals, getPackBookFreshness } from "@/lib/packs/pack-deals"

function listing(over: Partial<any> = {}): any {
  return {
    packListingId: "L1",
    distId: "100",
    title: "Test Pack",
    tier: "common",
    imageUrl: "img",
    momentsPerPack: 4,
    retailPrice: 9,
    lowestAsk: 10,
    startTime: "",
    listingCount: 1,
    packType: "standard",
    seriesLabel: "S4",
    ...over,
  }
}

function evRow(over: Partial<any> = {}): any {
  return {
    dist_id: "100",
    gross_ev: 20,
    fmv_coverage_pct: 95,
    ev_snapshotted_at: "2026-07-12T00:00:00Z",
    is_rare_single_pack: false,
    depletion_pct: 10,
    edition_count: 50,
    slots: 4,
    ...over,
  }
}

beforeEach(() => {
  state.latestAskRows = null
  state.latestAskError = null
  state.chainCount = null
  state.chainError = null
  state.chainReads = 0
  state.listings = []
  state.evRows = []
  state.evError = null
  state.askMap = null
  state.askError = null
  state.corrRows = null
  state.corrError = null
})

describe("getPackDeals — guards", () => {
  it("throws on an unsupported collection", async () => {
    await expect(getPackDeals("disney-pinnacle")).rejects.toThrow(/Unsupported collection/)
  })

  it("throws when the EV read errors", async () => {
    state.evError = { message: "db down" }
    await expect(getPackDeals("nba-top-shot")).rejects.toThrow(/pack_table_rows read failed: db down/)
  })
})

describe("getPackDeals — All Day ranks by the corrected EV (2026-11-14)", () => {
  it("an EV above the ask that rests on old sales is high variance and not counted as +EV (2026-12-30)", async () => {
    // Holo Icon Legendary - December: $490 EV, $350 ask, 98 % of it one January 2025 sale.
    state.listings = [listing({ distId: "4341", lowestAsk: 350 })]
    state.evRows = [evRow({ dist_id: "4341", gross_ev: 500 })]
    state.corrRows = [{ dist_id: "4341", corrected_gross_ev: 490.36, stale_value_share_pct: 97.7 }]
    const { deals, stats } = await getPackDeals("nfl-all-day")
    expect(deals[0].highVarianceReasons).toContain("old_sales")
    expect(stats.positiveEv).toBe(0)
    expect((await getPackDeals("nfl-all-day", { includeHighVariance: false })).deals).toHaveLength(0)
    // control: the same pack on recent sales is a plain +EV deal
    state.corrRows = [{ dist_id: "4341", corrected_gross_ev: 490.36, stale_value_share_pct: 3 }]
    const fresh = await getPackDeals("nfl-all-day", { includeHighVariance: false })
    expect(fresh.deals).toHaveLength(1)
    expect(fresh.stats.positiveEv).toBe(1)
  })

  it("replaces the flat-mean EV with the odds-corrected one before computing the ratio", async () => {
    // The $4-pack-at-$430 shape: the raw EV would read a 107x "deal".
    state.listings = [listing({ distId: "100", lowestAsk: 4 })]
    state.evRows = [evRow({ dist_id: "100", gross_ev: 430 })]
    state.corrRows = [{ dist_id: "100", corrected_gross_ev: 3 }]
    const { deals, stats } = await getPackDeals("nfl-all-day")
    expect(deals[0].liveValueRatio).toBeCloseTo(0.75, 5)
    expect(stats.positiveEv).toBe(0)
  })

  it("a failed correction read fails the board — never the inflated fallback", async () => {
    state.listings = [listing({ distId: "100", lowestAsk: 4 })]
    state.evRows = [evRow({ dist_id: "100", gross_ev: 430 })]
    state.corrError = { message: "timeout" }
    await expect(getPackDeals("nfl-all-day")).rejects.toThrow(/v_allday_pack_detail_ev read failed/)
  })

  it("a withheld drop is not ranked at all, by the raw figure or any other (2026-12-30)", async () => {
    state.listings = [listing({ distId: "100", lowestAsk: 10 }), listing({ distId: "101", lowestAsk: 10 })]
    state.evRows = [evRow({ dist_id: "100", gross_ev: 25.41 }), evRow({ dist_id: "101", gross_ev: 5 })]
    state.corrRows = [{ dist_id: "100", corrected_gross_ev: null, ev_method: "withheld" }]
    const { deals } = await getPackDeals("nfl-all-day")
    expect(deals.map((d) => String(d.distId))).toEqual(["101"])
  })

  it("keeps the canonical EV where the view has no corrected figure", async () => {
    state.listings = [listing({ distId: "100", lowestAsk: 10 })]
    state.evRows = [evRow({ dist_id: "100", gross_ev: 20 })]
    state.corrRows = [{ dist_id: "100", corrected_gross_ev: null }]
    const { deals } = await getPackDeals("nfl-all-day")
    expect(deals[0].liveValueRatio).toBe(2)
  })
})

describe("getPackDeals — join & value math", () => {
  it("matches a listing to its EV row and computes ratio/discount", async () => {
    state.listings = [listing({ distId: "100", lowestAsk: 10 })]
    state.evRows = [evRow({ dist_id: "100", gross_ev: 20 })]
    const { deals, stats } = await getPackDeals("nba-top-shot")
    expect(stats.matched).toBe(1)
    expect(stats.positiveEv).toBe(1) // ratio 2 > 1
    expect(deals).toHaveLength(1)
    expect(deals[0].liveValueRatio).toBe(2)
    // discount = 1 - ask/ev = 1 - 10/20 = 0.5
    expect(deals[0].discountPct).toBeCloseTo(0.5, 5)
  })

  it("skips listings with no matching EV row and non-positive asks", async () => {
    state.listings = [listing({ distId: "100" }), listing({ distId: "999", packListingId: "L2" }), listing({ distId: "100", lowestAsk: 0, packListingId: "L3" })]
    state.evRows = [evRow({ dist_id: "100" })]
    const { deals, stats } = await getPackDeals("nba-top-shot")
    expect(stats.matched).toBe(1) // only the distId 100 with positive ask
    expect(deals).toHaveLength(1)
  })
})

describe("getPackDeals — a live node with no distribution", () => {
  // 2026-10-17: Dapper sent no distribution for 30 of 50 Top Shot sniper rows.
  // The listing then carries placeholders ("Pack #<id>", common, no image,
  // ONE slot), and the board published a 10-slot rare box as an untitled
  // 1-slot common flagged single_slot_chase.
  const placeholders = { title: false, tier: false, image: false, slots: false }

  it("takes title, tier, image and slots from the stored row, not the placeholders", async () => {
    state.listings = [
      listing({ distId: "8754", title: "Pack #8754", tier: "common", imageUrl: "", momentsPerPack: 1, liveFields: placeholders }),
    ]
    state.evRows = [
      evRow({ dist_id: "8754", slots: 10, title: "Run It Back: Origins Premium Pack", tier: "rare", image_url: "http://img/ribo.png" }),
    ]
    const { deals } = await getPackDeals("nba-top-shot")
    expect(deals[0].title).toBe("Run It Back: Origins Premium Pack")
    expect(deals[0].title).not.toMatch(/^Pack #/)
    expect(deals[0].tier).toBe("rare")
    expect(deals[0].imageUrl).toBe("http://img/ribo.png")
    expect(deals[0].slots).toBe(10)
    expect(deals[0].highVarianceReasons).not.toContain("single_slot_chase")
  })

  it("keeps the placeholder only when the stored row has nothing either", async () => {
    state.listings = [listing({ distId: "1", title: "Pack #1", tier: "common", imageUrl: "", momentsPerPack: 1, liveFields: placeholders })]
    state.evRows = [evRow({ dist_id: "1", slots: null, title: null, tier: null, image_url: null })]
    const { deals } = await getPackDeals("nba-top-shot")
    expect(deals[0].title).toBe("Pack #1")
    expect(deals[0].slots).toBe(1)
    expect(deals[0].imageUrl).toBe("")
  })

  it("lets fields Dapper did send win over the stored row", async () => {
    state.listings = [
      listing({ distId: "100", title: "Live Title", tier: "legendary", imageUrl: "live.png", momentsPerPack: 3,
        liveFields: { title: true, tier: true, image: true, slots: true } }),
    ]
    state.evRows = [evRow({ dist_id: "100", slots: 9, title: "Stored Title", tier: "common", image_url: "stored.png" })]
    const { deals } = await getPackDeals("nba-top-shot")
    expect(deals[0]).toMatchObject({ title: "Live Title", tier: "legendary", imageUrl: "live.png", slots: 3 })
  })
})

describe("getPackDeals — high-variance gating", () => {
  it("flags reasons and can drop high-variance packs", async () => {
    // ratio 30/10 = 3 (not > 3), so trigger via depletion + coverage + slots.
    state.listings = [listing({ distId: "100", lowestAsk: 10, momentsPerPack: 1 })]
    state.evRows = [evRow({ dist_id: "100", gross_ev: 15, depletion_pct: 65, fmv_coverage_pct: 70, slots: 1 })]
    const withHv = await getPackDeals("nba-top-shot", { includeHighVariance: true })
    expect(withHv.deals[0].highVariance).toBe(true)
    expect(withHv.deals[0].highVarianceReasons).toEqual(
      expect.arrayContaining(["depleted_60pct", "thin_fmv_coverage", "single_slot_chase"]),
    )
    expect(withHv.stats.highVariance).toBe(1)

    const noHv = await getPackDeals("nba-top-shot", { includeHighVariance: false })
    expect(noHv.deals).toHaveLength(0)
    expect(noHv.stats.highVariance).toBe(1) // still counted, just not returned
  })

  it("flags ev_gt_3x_ask when the ratio exceeds 3", async () => {
    state.listings = [listing({ distId: "100", lowestAsk: 10 })]
    state.evRows = [evRow({ dist_id: "100", gross_ev: 40 })] // ratio 4
    const { deals } = await getPackDeals("nba-top-shot")
    expect(deals[0].highVarianceReasons).toContain("ev_gt_3x_ask")
  })
})

describe("getPackDeals — recency overlay", () => {
  it("marks a freshly-listed dist as NEW and orders it first", async () => {
    const now = new Date()
    const recent = new Date(now.getTime() - 60 * 1000).toISOString() // 1 min ago (within 120m window)
    const old = new Date(now.getTime() - 10 * 60 * 60 * 1000).toISOString() // 10h ago
    state.listings = [
      listing({ distId: "100", packListingId: "A" }),
      listing({ distId: "200", packListingId: "B" }),
    ]
    state.evRows = [evRow({ dist_id: "100" }), evRow({ dist_id: "200" })]
    state.askMap = {
      "100": { lowest_ask: 10, prev_ask: null, ask_first_seen_at: old, ask_changed_at: old, low_ask_24h: null, low_ask_7d: null },
      "200": { lowest_ask: 10, prev_ask: null, ask_first_seen_at: recent, ask_changed_at: recent, low_ask_24h: null, low_ask_7d: null },
    }
    const { deals } = await getPackDeals("nba-top-shot")
    // dist 200 changed most recently → sorts first, and is flagged NEW.
    expect(deals[0].distId).toBe("200")
    expect(deals[0].isNew).toBe(true)
    expect(deals[1].isNew).toBe(false)
  })

  it("flags a price drop (not new) and computes askDropPct", async () => {
    const now = new Date()
    const changed = new Date(now.getTime() - 30 * 60 * 1000).toISOString() // 30m ago
    const firstSeen = new Date(now.getTime() - 5 * 60 * 60 * 1000).toISOString() // 5h ago (not new)
    state.listings = [listing({ distId: "100", lowestAsk: 8 })]
    state.evRows = [evRow({ dist_id: "100" })]
    state.askMap = {
      "100": { lowest_ask: 8, prev_ask: 10, ask_first_seen_at: firstSeen, ask_changed_at: changed, low_ask_24h: 8, low_ask_7d: 8 },
    }
    const { deals } = await getPackDeals("nba-top-shot")
    expect(deals[0].isNew).toBe(false)
    expect(deals[0].isPriceDrop).toBe(true)
    expect(deals[0].askDropPct).toBeCloseTo(0.2, 5) // 1 - 8/10
    expect(deals[0].atLow24h).toBe(true) // ask 8 <= low_ask_24h 8
  })

  it("degrades gracefully when the ask-state RPC errors (no recency flags)", async () => {
    state.listings = [listing({ distId: "100" })]
    state.evRows = [evRow({ dist_id: "100" })]
    state.askError = { message: "rpc down" }
    const { deals } = await getPackDeals("nba-top-shot")
    expect(deals[0].isNew).toBe(false)
    expect(deals[0].askChangedAt).toBeNull()
  })
})

describe("getPackDeals — limit", () => {
  it("caps the returned deals at the requested limit", async () => {
    state.listings = Array.from({ length: 5 }, (_, i) =>
      listing({ distId: String(i), packListingId: `L${i}` }),
    )
    state.evRows = Array.from({ length: 5 }, (_, i) => evRow({ dist_id: String(i) }))
    const { deals, stats } = await getPackDeals("nba-top-shot", { limit: 2 })
    expect(deals).toHaveLength(2)
    expect(stats.matched).toBe(5)
    expect(stats.returned).toBe(2)
  })
})

describe("getPackDeals — book freshness (#218: frozen Dapper pack index)", () => {
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString()
  const askRow = (changedAt: string) => ({
    lowest_ask: 10, prev_ask: null, ask_first_seen_at: changedAt, ask_changed_at: changedAt,
    low_ask_24h: null, low_ask_7d: null,
  })

  it("flags the book frozen when it has not changed for hours while the chain kept selling packs", async () => {
    state.listings = [listing({ distId: "100" })]
    state.evRows = [evRow({ dist_id: "100" })]
    state.askMap = { "100": askRow(hoursAgo(20)), "200": askRow(hoursAgo(24)) }
    state.chainCount = 428
    const { book } = await getPackDeals("nba-top-shot")
    expect(book.frozen).toBe(true)
    expect(book.chainSalesSince).toBe(428)
    expect(Date.parse(book.lastChangedAt!)).toBeCloseTo(Date.parse(hoursAgo(20)), -4)
  })

  it("does not call a quiet book frozen when the chain also sold almost nothing", async () => {
    state.askMap = { "100": askRow(hoursAgo(20)) }
    state.chainCount = 1
    const { book } = await getPackDeals("nfl-all-day")
    expect(book.frozen).toBe(false)
    expect(book.chainSalesSince).toBe(1)
  })

  it("does not consult the chain while the book changed recently", async () => {
    state.askMap = { "100": askRow(hoursAgo(0.5)) }
    state.chainCount = 999
    const { book } = await getPackDeals("nba-top-shot")
    expect(book.frozen).toBe(false)
    expect(book.chainSalesSince).toBeNull()
    expect(state.chainReads).toBe(0)
  })

  it("never claims frozen when the chain witness read fails", async () => {
    state.askMap = { "100": askRow(hoursAgo(20)) }
    state.chainError = { message: "timeout" }
    const { book } = await getPackDeals("nba-top-shot")
    expect(book.frozen).toBe(false)
    expect(book.chainSalesSince).toBeNull()
  })

  it("reports no book time (and no verdict) when the recency state is unavailable", async () => {
    state.askError = { message: "rpc down" }
    state.chainCount = 999
    const { book } = await getPackDeals("nba-top-shot")
    // Re-pinned 2026-10-31 (#218): the book also names its source. With no Atlas book the
    // source is Studio and asOf is null; the three-state freshness fields are unchanged.
    expect(book).toEqual({ lastChangedAt: null, chainSalesSince: null, frozen: false, source: "studio", asOf: null })
  })
})

describe("getPackBookFreshness — the pack detail page's witness (#218)", () => {
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString()

  it("flags frozen from the newest ask change + on-chain sales since", async () => {
    state.latestAskRows = [{ ask_changed_at: hoursAgo(20) }]
    state.chainCount = 431
    const book = await getPackBookFreshness("nba-top-shot")
    expect(book.frozen).toBe(true)
    expect(book.chainSalesSince).toBe(431)
  })

  it("a recent change is current without consulting the chain", async () => {
    state.latestAskRows = [{ ask_changed_at: hoursAgo(0.2) }]
    state.chainCount = 999
    const book = await getPackBookFreshness("nba-top-shot")
    expect(book.frozen).toBe(false)
    expect(state.chainReads).toBe(0)
  })

  it("a failed ask-state read is unchecked, never frozen", async () => {
    state.latestAskError = { message: "timeout" }
    state.chainCount = 999
    expect(await getPackBookFreshness("nba-top-shot")).toEqual({
      lastChangedAt: null, chainSalesSince: null, frozen: false,
    })
  })

  it("an unsupported collection is unchecked without a read", async () => {
    state.chainCount = 999
    const book = await getPackBookFreshness("disney-pinnacle")
    expect(book.frozen).toBe(false)
    expect(state.chainReads).toBe(0)
  })
})
