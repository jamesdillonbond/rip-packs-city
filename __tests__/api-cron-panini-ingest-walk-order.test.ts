import { describe, it, expect, beforeEach, vi } from "vitest"
import { makeReq } from "./cron-req-helper"

// The GET arm of /api/cron/panini-ingest: the walk ORDER the residential Panini runner uses.
//
// WHY THIS FILE EXISTS, AND WHY THE `complete` FLAG IS THE THING IT PINS.
// The runner classifies an enumerated psku as a BRAND-NEW discovery when it is absent from this
// response, and walks brand-new discoveries FIRST (a card with no row has no price at all). That
// test is only sound when the response is the COMPLETE catalogue. The first version of this route
// returned the stalest 1,000 — under which every RECENTLY WALKED edition is also absent, so it
// reads as "brand new" and gets promoted to the front of the queue. The grid surfaces the most
// actively listed cards, i.e. the ones walked most recently, so that would have put hundreds of
// already-fresh editions ahead of the stale backlog the whole change exists to drain.
//
// ⭐ The durable shape: an "absent from the list" test is only as good as the list's COMPLETENESS,
// and a bound chosen for the reader's convenience silently redefines what absence means. So the
// route must never claim `complete` when it paged off or trimmed anything, and these cases fail
// if it ever does.

const st = vi.hoisted(() => ({
  total: 1003 as number,
  pageCalls: [] as Array<[number, number]>,
  // Multi-product (2026-09-28): the registry reads the GET now makes beside the catalogue.
  products: { data: [{ set_id: 2332, name: "WC", walk_cards: true }] as unknown[] | null, error: null as null | { message: string } },
  pages: { data: [{ url: "https://nft.paniniamerica.net/marketplace-details/subpack-5270763-1038.html" }] as unknown[] | null, error: null as null | { message: string } },
  // Set ids of the catalogue rows by index, so a test can put another product in the catalogue.
  setIdAt: ((): number => 2332) as (i: number) => number,
  // panini_user_holdings (the collector walk) — held pskus, 2026-09-29.
  holdings: [] as Array<{ psku: string | null }>,
  holdingsError: null as null | { message: string },
  // Epoch ms of catalogue row 0's last_seen_at (rows ascend 1 s apart). Recent by default, so the
  // aged-priority rule (2026-10-03) stays out of tests about something else.
  baseMs: 0,
  // Optional per-row last_seen_at (epoch ms); overrides baseMs + i s when set (2026-10-10).
  seenAt: null as null | ((i: number) => number),
  pageOrder: [] as Array<[string, unknown]>,
  // panini_pack_ev_board (ev_modeled) — products with a live pack-EV model (2026-10-18). Empty by
  // default so the modeled slice stays out of tests about something else.
  modeled: { data: [] as unknown[] | null, error: null as null | { message: string } },
  // panini_recently_sold_pskus — editions with a sale in 30 days (2026-12-06). null = the mock's
  // default rpc answer (no array), which the route must read as "no hot list", never as a failure.
  hotSold: null as null | unknown,
  hotError: null as null | { message: string },
  // panini_pack_state.sport — the sport each pack page names (2026-12-24).
  packSports: { data: [] as unknown[] | null, error: null as null | { message: string } },
}))

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: () => {} }
})

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: async (fn: string) =>
      fn === "panini_recently_sold_pskus" ? { data: st.hotError ? null : st.hotSold, error: st.hotError } : { data: null, error: null },
    from: (table: string) => {
      if (table === "panini_user_holdings") {
        const h: any = {
          select: () => h, order: () => h,
          range: async (from: number, to: number) =>
            st.holdingsError ? { data: null, error: st.holdingsError } : { data: st.holdings.slice(from, to + 1), error: null },
        }
        return h
      }
      if (table === "panini_pack_ev_board") {
        const r: any = { select: () => r, eq: () => r, then: (f: any, g: any) => Promise.resolve(st.modeled).then(f, g) }
        return r
      }
      if (table === "panini_pack_state") {
        const r: any = { select: () => r, not: () => r, order: () => r, limit: () => r, then: (f: any, g: any) => Promise.resolve(st.packSports).then(f, g) }
        return r
      }
      if (table === "panini_products" || table === "panini_pack_pages") {
        const res = table === "panini_products" ? st.products : st.pages
        const r: any = { select: () => r, eq: () => r, order: (col: string, o: unknown) => { if (table === "panini_pack_pages") st.pageOrder.push([col, o]); return r }, then: (f: any, g: any) => Promise.resolve(res).then(f, g) }
        return r
      }
      const b: any = {
        select: () => b,
        order: () => b,
        range: async (from: number, to: number) => {
          st.pageCalls.push([from, to])
          const size = to - from + 1
          const rows = []
          for (let i = from; i < Math.min(from + size, st.total); i++) {
            rows.push({
              external_id: `packcard-${st.setIdAt(i)}_1_${i}_1`,
              // Ascending age index doubles as the stalest-first assertion below.
              last_seen_at: new Date(st.seenAt ? st.seenAt(i) : st.baseMs + i * 1000).toISOString(),
            })
          }
          return { data: rows, error: null }
        },
      }
      return b
    },
  },
}))

let GET: any
beforeEach(async () => {
  vi.resetModules()
  st.total = 1003
  st.pageCalls = []
  st.products = { data: [{ set_id: 2332, name: "WC", walk_cards: true }], error: null }
  st.pages = { data: [{ url: "https://nft.paniniamerica.net/marketplace-details/subpack-5270763-1038.html" }], error: null }
  st.setIdAt = () => 2332
  st.holdings = []
  st.holdingsError = null
  st.baseMs = Date.now() - 3_600_000
  st.seenAt = null
  st.pageOrder = []
  st.modeled = { data: [], error: null }
  st.hotSold = null
  st.hotError = null
  st.packSports = { data: [], error: null }
  delete process.env.PANINI_DISCOVERY_SPORTS
  delete process.env.PANINI_HOT_WALK
  process.env.INGEST_SECRET_TOKEN = "tok"
  ;({ GET } = await import("@/app/api/cron/panini-ingest/route"))
})

const req = (qs = "", auth: string | null = "Bearer tok") =>
  makeReq({ url: `https://t/api/cron/panini-ingest${qs}`, method: "GET", ...(auth ? { auth } : {}) })

describe("GET /api/cron/panini-ingest — walk order", () => {
  it("401s without the ingest token", async () => {
    expect((await GET(req("", null))).status).toBe(401)
    expect((await GET(req("", "Bearer wrong"))).status).toBe(401)
  })

  it("returns the WHOLE catalogue, stalest first, and says so", async () => {
    const j = await (await GET(req())).json()
    expect(j.count).toBe(1003)
    expect(j.pskus).toHaveLength(1003)
    expect(j.order).toBe("last_seen_at_asc")
    // Paged past the 1,000-row PostgREST cap rather than being clamped by it (#71).
    expect(st.pageCalls.length).toBeGreaterThan(1)
    expect(j.complete).toBe(true)
    expect(j.truncated).toBe(false)
    // Stalest first: the first psku is the oldest last_seen_at, the last is the newest.
    expect(new Date(j.oldest_last_seen_at).getTime())
      .toBeLessThan(new Date(j.newest_returned_last_seen_at).getTime())
  })

  it("⚠ a TRIMMED list is never `complete` — this is the defect that shipped and was caught", async () => {
    const j = await (await GET(req("?limit=5"))).json()
    expect(j.count).toBe(5)
    expect(j.pskus).toHaveLength(5)
    // The rows themselves are still the stalest — the flag is about COMPLETENESS, not order.
    expect(j.complete).toBe(false)
    // A caller that promotes "absent from pskus" to the front of its queue must not do so here.
    expect(j.complete).not.toBe(true)
  })

  it("a catalogue larger than maxPages reports truncated, not a silent short list", async () => {
    st.total = 105_000 // 100 pages x 1,000 is the route's ceiling (was 20 until 2026-10-09)
    const j = await (await GET(req())).json()
    expect(j.count).toBe(100_000)
    expect(j.truncated).toBe(true)
    expect(j.complete).toBe(false)
  })

  it("a catalogue past the OLD 20-page ceiling (22,110 rows on 2026-10-09) is served complete", async () => {
    st.total = 22_110
    const j = await (await GET(req())).json()
    expect(j.count).toBe(22_110)
    expect(j.truncated).toBe(false)
    expect(j.complete).toBe(true)
  })
})

// Multi-product (2026-09-28). The GET is also how the runner learns WHICH products to walk, which
// sports to enumerate for discovery and which pack pages to open — so a registry that cannot be
// read must narrow the walk to the historical WC scope, never widen it or empty it.
describe("GET /api/cron/panini-ingest — multi-product walk scope", () => {
  it("serves only catalogue rows of products with walk_cards, plus the scope it used", async () => {
    st.total = 6
    st.setIdAt = (i) => (i % 2 === 0 ? 2332 : 9999) // 9999 = a product the registry has not admitted
    const j = await (await GET(req())).json()
    expect(j.walk_set_ids).toEqual([2332])
    expect(j.pskus).toHaveLength(3)
    for (const p of j.pskus) expect(p.startsWith("packcard-2332_")).toBe(true)
    expect(j.pack_urls).toEqual(["https://nft.paniniamerica.net/marketplace-details/subpack-5270763-1038.html"])
    expect(Array.isArray(j.discovery_sports) && j.discovery_sports.includes("Soccer")).toBe(true)
    // NWSL (drop #1065) lives ONLY under the marketplace's "Womens Soccer" grid; without it the drop's
    // setIds are never discovered and its cards never reach the catalogue (2026-11-22: 0 cards 2 days
    // after a 13,000-pack sellout).
    expect(j.discovery_sports).toContain("Womens Soccer")
    // WWE + Collegiate: marketplace sport tabs whose products had never been discovered (11-22).
    expect(j.discovery_sports).toEqual(expect.arrayContaining(["WWE", "Collegiate"]))
    // Combat Anthology (drop #1072): 0 cards three days after the drop, found 2026-12-24.
    expect(j.discovery_sports).toContain("Combat")
  })

  it("a sport a pack page names joins the scan by itself; known ones are not repeated", async () => {
    st.packSports = { data: [{ sport: "CRICKET" }, { sport: "WOMENS SOCCER" }, { sport: "COMBAT" }, { sport: "CRICKET" }], error: null }
    const j = await (await GET(req())).json()
    expect(j.pack_sports_added).toEqual(["Cricket"])
    expect(j.discovery_sports.filter((s: string) => /cricket|soccer|combat/i.test(s))).toEqual(["Soccer", "Womens Soccer", "Combat", "Cricket"])
    expect(j.pack_sports_error).toBeNull()
  })

  it("a failed pack-sport read keeps the base list and says so; the env override is taken as given", async () => {
    st.packSports = { data: null, error: { message: "boom" } }
    const j = await (await GET(req())).json()
    expect(j.discovery_sports).toContain("Combat")
    expect(j.pack_sports_added).toEqual([])
    expect(j.pack_sports_error).toBe("boom")
    st.packSports = { data: [{ sport: "CRICKET" }], error: null }
    process.env.PANINI_DISCOVERY_SPORTS = "Soccer"
    try { expect((await (await GET(req())).json()).discovery_sports).toEqual(["Soccer"]) } finally { delete process.env.PANINI_DISCOVERY_SPORTS }
  })

  it("a registry READ FAILURE falls back to WC only and says so — never an empty or widened walk", async () => {
    st.total = 4
    st.setIdAt = (i) => (i < 2 ? 2332 : 9999)
    st.products = { data: null, error: { message: "boom" } }
    const j = await (await GET(req())).json()
    expect(j.walk_set_ids).toEqual([2332])
    expect(j.products_error).toBe("boom")
    expect(j.pskus).toHaveLength(2)
  })

  // ── BOOTSTRAP (2026-09-30) ────────────────────────────────────────────────
  // 2420 (2026 Prizm WNBA) was admitted with 0 catalogue rows and 0 cards were written 3 hours
  // later: fresh discoveries queue behind the held list and every other sport's new cards.
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()
  it("narrows the walk to a just-admitted product with NO catalogue rows that the grid lists", async () => {
    st.total = 4
    st.products = { data: [
      { set_id: 2332, name: "WC", walk_cards: true },
      { set_id: 2420, name: "WNBA", walk_cards: true, last_grid_items: 1580, walk_cards_since: hoursAgo(3) },
    ], error: null }
    st.holdings = [{ psku: "packcard-2332_9_9_9" }, { psku: "packcard-2420_1_2_3" }]
    const j = await (await GET(req())).json()
    expect(j.walk_set_ids).toEqual([2420])
    expect(j.bootstrap_set_ids).toEqual([2420])
    // Nothing of the other products is served, so the runner's fresh 2420 discoveries go first.
    expect(j.pskus).toEqual(["packcard-2420_1_2_3"])
    expect(j.priority_pskus).toEqual(["packcard-2420_1_2_3"])
    expect(j.complete).toBe(true)
  })

  it("does NOT bootstrap once the product has a catalogue row, when it is off the grid, or after the age bound", async () => {
    for (const [p2420, setIdAt] of [
      [{ last_grid_items: 1580, walk_cards_since: hoursAgo(3) }, (i: number) => (i === 0 ? 2420 : 2332)], // has a row
      [{ last_grid_items: 0, walk_cards_since: hoursAgo(3) }, () => 2332],                                // not on the grid
      [{ last_grid_items: 1580, walk_cards_since: hoursAgo(13) }, () => 2332],                            // admitted > 12 h ago
      [{ last_grid_items: 1580, walk_cards_since: null }, () => 2332],                                    // no admission stamp
    ] as const) {
      st.total = 4
      st.setIdAt = setIdAt
      st.products = { data: [{ set_id: 2332, name: "WC", walk_cards: true }, { set_id: 2420, name: "WNBA", walk_cards: true, ...p2420 }], error: null }
      const j = await (await GET(req())).json()
      expect(j.bootstrap_set_ids).toEqual([])
      expect(j.walk_set_ids).toEqual([2332, 2420])
    }
  })

  it("YIELDS to the aged list once an admitted edition is >= 6.5 days old — the 7-day line beats a bootstrap (2026-10-10)", async () => {
    const products = { data: [
      { set_id: 2332, name: "WC", walk_cards: true },
      { set_id: 2420, name: "WNBA", walk_cards: true, last_grid_items: 1580, walk_cards_since: hoursAgo(3) },
    ], error: null }
    // Oldest WC edition 6.6 days old: no bootstrap, full scope, the candidate reported as yielded.
    st.total = 4
    st.setIdAt = () => 2332
    st.baseMs = Date.now() - 6.6 * 86_400_000
    st.products = products
    let j = await (await GET(req())).json()
    expect(j.bootstrap_set_ids).toEqual([])
    expect(j.bootstrap_yielded_set_ids).toEqual([2420])
    expect(j.walk_set_ids).toEqual([2332, 2420])
    // Control: 6.0 days old -> the bootstrap still runs.
    st.baseMs = Date.now() - 6.0 * 86_400_000
    st.products = products
    j = await (await GET(req())).json()
    expect(j.bootstrap_set_ids).toEqual([2420])
    expect(j.bootstrap_yielded_set_ids).toEqual([])
  })

  // FOCUS SCAN (2026-11-22): a parallel runner process for a product whose catalogue lags its grid.
  it("names a FOCUS product whose catalogue is under 35% of its grid listings, even while the bootstrap yields", async () => {
    // NWSL shape on 11-22: 2478 had a few catalogue rows (held cards) and 2,068 grid listings; the
    // oldest edition was 8.6 days old, so the bootstrap yielded — focus must not.
    st.total = 6
    st.setIdAt = (i: number) => (i < 2 ? 2478 : 2332)
    st.baseMs = Date.now() - 8.6 * 86_400_000
    st.products = { data: [
      { set_id: 2332, name: "WC", walk_cards: true },
      { set_id: 2478, name: "NWSL", walk_cards: true, last_grid_items: 2068, last_grid_sport: "Womens Soccer", walk_cards_since: hoursAgo(8) },
    ], error: null }
    const j = await (await GET(req())).json()
    expect(j.focus_set_ids).toEqual([2478])
    // the scheduled run itself is NOT narrowed — focus costs it nothing
    expect(j.walk_set_ids).toEqual([2332, 2478])
    expect(j.run_mode).not.toBe("focus")
  })

  it("?focus=1 serves ONLY the focus products: their cards, their sport's grid, no pack pages", async () => {
    st.total = 6
    st.setIdAt = (i: number) => (i < 2 ? 2478 : 2332)
    st.products = { data: [
      { set_id: 2332, name: "WC", walk_cards: true, last_grid_sport: "Soccer" },
      { set_id: 2478, name: "NWSL", walk_cards: true, last_grid_items: 2068, last_grid_sport: "Womens Soccer", walk_cards_since: hoursAgo(8) },
    ], error: null }
    const j = await (await GET(req("?focus=1"))).json()
    expect(j.run_mode).toBe("focus")
    expect(j.walk_set_ids).toEqual([2478])
    expect(j.focus_set_ids).toEqual([2478])
    expect(j.discovery_sports).toEqual(["Womens Soccer"])
    expect(j.full_enum_sports).toEqual(["Womens Soccer"])
    expect(j.pack_urls).toEqual([])
    expect(j.pskus.every((p: string) => p.startsWith("packcard-2478_"))).toBe(true)
    expect(j.pskus.length).toBe(2)
  })

  it("focus stays on below 90% of the distinct cards the grid served (2 of 3 = 67%)", async () => {
    st.total = 6
    st.setIdAt = (i: number) => (i < 2 ? 2478 : 2332)
    st.products = { data: [
      { set_id: 2332, name: "WC", walk_cards: true },
      { set_id: 2478, name: "NWSL", walk_cards: true, last_grid_items: 3, last_grid_sport: "Womens Soccer", walk_cards_since: hoursAgo(8) },
    ], error: null }
    expect((await (await GET(req())).json()).focus_set_ids).toEqual([2478])
  })

  it("no focus once the catalogue reaches 90% of the distinct cards the grid served, off the grid, or after 7 days — and ?focus=1 then names nothing", async () => {
    for (const [p2478, setIdAt] of [
      [{ last_grid_items: 2, walk_cards_since: hoursAgo(8) }, (i: number) => (i < 2 ? 2478 : 2332)],   // 2 rows >= 0.9 x 2 distinct cards
      [{ last_grid_items: 0, walk_cards_since: hoursAgo(8) }, () => 2332],                              // not on the grid
      [{ last_grid_items: 2068, walk_cards_since: hoursAgo(24 * 8) }, () => 2332],                      // admitted > 7 days ago
      [{ last_grid_items: 2068, walk_cards_since: null }, () => 2332],                                  // no admission stamp
    ] as const) {
      st.total = 6
      st.setIdAt = setIdAt
      st.products = { data: [{ set_id: 2332, name: "WC", walk_cards: true }, { set_id: 2478, name: "NWSL", walk_cards: true, last_grid_sport: "Womens Soccer", ...p2478 }], error: null }
      expect((await (await GET(req())).json()).focus_set_ids).toEqual([])
      const f = await (await GET(req("?focus=1"))).json()
      expect(f.focus_set_ids).toEqual([])
      expect(f.walk_set_ids).toEqual([])
    }
  })

  it("a product that is not admitted never gets a focus scan", async () => {
    st.total = 4
    st.products = { data: [
      { set_id: 2332, name: "WC", walk_cards: true },
      { set_id: 1875, name: "WWE", walk_cards: false, last_grid_items: 1362, last_grid_sport: "WWE", walk_cards_since: null },
    ], error: null }
    expect((await (await GET(req())).json()).focus_set_ids).toEqual([])
  })

  it("never bootstraps off a TRUNCATED catalogue — it cannot prove a count of zero", async () => {
    st.total = 105_000 // past the route's 100-page ceiling
    st.products = { data: [
      { set_id: 2332, name: "WC", walk_cards: true },
      { set_id: 2420, name: "WNBA", walk_cards: true, last_grid_items: 1580, walk_cards_since: hoursAgo(1) },
    ], error: null }
    const j = await (await GET(req())).json()
    expect(j.truncated).toBe(true)
    expect(j.bootstrap_set_ids).toEqual([])
    expect(j.walk_set_ids).toEqual([2332, 2420])
  })

  // ── AGED PRIORITY (2026-10-03) ────────────────────────────────────────────
  // A runner that walks every fresh discovery before any known edition stopped refreshing the
  // catalogue after 22 products were admitted (514 editions > 6 days old). Every runner walks
  // priority_pskus first, so editions past the age line are served there, stalest first, capped.
  // RE-PINNED 2026-10-03 ~4:40 PM PT: aged and held now ALTERNATE (aged first). Held-first starved the
  // aged list once the collector walk named 4,164 held pskus against ~300-370 refreshed per run.
  it("serves catalogue editions older than 5 days in priority_pskus, stalest first, alternating with the held", async () => {
    st.total = 6
    // 5.5 days: past the aged line, short of the 6-day CRITICAL line (2026-10-10), so the interleave applies.
    st.baseMs = Date.now() - 5.5 * 86_400_000
    st.products = { data: [{ set_id: 2332, name: "WC", walk_cards: true }, { set_id: 1941, name: null, walk_cards: true }], error: null }
    st.holdings = [{ psku: "packcard-1941_377959_9989801_273" }]
    const j = await (await GET(req())).json()
    expect(j.priority_pskus).toEqual([
      "packcard-2332_1_0_1", "packcard-1941_377959_9989801_273",
      ...Array.from({ length: 5 }, (_, i) => `packcard-2332_1_${i + 1}_1`),
    ])
    expect(j.aged_priority).toBe(6)
    expect(j.held_uncatalogued).toBe(1)
    expect(j.complete).toBe(true)
  })

  it("a FLOOD of held cards cannot starve the aged list: half of any run-sized prefix is aged", async () => {
    st.total = 400
    st.baseMs = Date.now() - 5.5 * 86_400_000 // aged, not critical — the interleave case
    st.products = { data: [{ set_id: 2332, name: "WC", walk_cards: true }, { set_id: 1941, name: null, walk_cards: true }], error: null }
    st.holdings = Array.from({ length: 4000 }, (_, i) => ({ psku: `packcard-1941_9_${i}_9` }))
    const j = await (await GET(req())).json()
    const run = (j.priority_pskus as string[]).slice(0, 340) // ~one run's refreshes, measured 10-03
    expect(run.filter((p) => p.startsWith("packcard-2332_")).length).toBe(170)
    expect(run[0]).toBe("packcard-2332_1_0_1") // the stalest edition leads
  })

  it("CRITICAL editions (>= 6 days) lead the run ahead of held cards; the rest still alternate (2026-10-10)", async () => {
    st.total = 4
    st.products = { data: [{ set_id: 2332, name: "WC", walk_cards: true }, { set_id: 1941, name: null, walk_cards: true }], error: null }
    st.holdings = Array.from({ length: 3 }, (_, i) => ({ psku: `packcard-1941_9_${i}_9` }))
    // rows 0,1 are 6.4 days old (critical); rows 2,3 are ~5.5 days old (aged, not critical).
    st.baseMs = Date.now() - 6.4 * 86_400_000
    const ages = [6.4, 6.4, 5.5, 5.5]
    st.seenAt = (i: number) => Date.now() - ages[i] * 86_400_000 + i * 1000
    const j = await (await GET(req())).json()
    expect(j.aged_priority).toBe(4)
    expect(j.aged_critical).toBe(2)
    expect(j.priority_pskus).toEqual([
      "packcard-2332_1_0_1", "packcard-2332_1_1_1",            // critical first, no held card between them
      "packcard-2332_1_2_1", "packcard-1941_9_0_9",            // then aged/held alternate
      "packcard-2332_1_3_1", "packcard-1941_9_1_9",
      "packcard-1941_9_2_9",
    ])
  })

  it("serves NO aged priority while every edition is fresher than 5 days", async () => {
    st.total = 6
    const j = await (await GET(req())).json()
    expect(j.aged_priority).toBe(0)
    expect(j.priority_pskus).toEqual([])
  })

  it("caps aged priority at 300 per run so discovery keeps most of the run", async () => {
    st.total = 1003
    st.baseMs = Date.now() - 10 * 86_400_000
    const j = await (await GET(req())).json()
    expect(j.aged_priority).toBe(300)
    expect(j.priority_pskus[0]).toBe("packcard-2332_1_0_1") // the stalest
    expect(j.priority_pskus).toHaveLength(300)
  })

  it("serves run_mode (walk-only runs between the full ones), and a bootstrap run is always full", async () => {
    process.env.PANINI_RUN_MODE = "walk"
    try {
      expect((await (await GET(req())).json()).run_mode).toBe("walk")
      // Bootstrap exists to DISCOVER a just-admitted product's cards — only the grids do that.
      st.total = 4
      st.products = { data: [
        { set_id: 2332, name: "WC", walk_cards: true },
        { set_id: 2420, name: "WNBA", walk_cards: true, last_grid_items: 1580, walk_cards_since: new Date(Date.now() - 3 * 3_600_000).toISOString() },
      ], error: null }
      const j = await (await GET(req())).json()
      expect(j.bootstrap_set_ids).toEqual([2420])
      expect(j.run_mode).toBe("full")
    } finally {
      delete process.env.PANINI_RUN_MODE
    }
  })

  it("pack pages are served stalest-walk first, so pages past the runner's per-run cap still rotate in", async () => {
    // 2026-10-03: the secondary-market pack grid can register more pages than PANINI_PACK_PAGES_MAX
    // (40). Ordered by url alone, every page past the cap would never be opened.
    await GET(req())
    expect(st.pageOrder[0]).toEqual(["last_walked_at", { ascending: true, nullsFirst: true }])
  })

  it("a pack-pages read failure is pack_urls:null (runner keeps its built-in list), not []", async () => {
    st.pages = { data: null, error: { message: "nope" } }
    const j = await (await GET(req())).json()
    expect(j.pack_urls).toBeNull()
    expect(j.pack_urls_error).toBe("nope")
  })

  // ── HELD-BUT-UNCATALOGUED (2026-09-29) ────────────────────────────────────
  // A card nobody has listed is on neither the catalogue nor the grid, so a collector's held
  // edition in an admitted product was never walked (135 of 135 measured). The collector walk
  // knows its psku, and the runner walks any psku it is handed — so it goes first.
  it("queues a held, uncatalogued edition of an admitted product FIRST", async () => {
    st.total = 3
    st.products = { data: [{ set_id: 2332, name: "WC", walk_cards: true }, { set_id: 1941, name: null, walk_cards: true }], error: null }
    st.holdings = [
      { psku: "packcard-1941_377959_9989801_273" },   // admitted, uncatalogued -> queued
      { psku: "packcard-1941_377959_9989801_273" },   // held twice -> once
      { psku: "packcard-2332_1_0_1" },                // already catalogued -> not duplicated
      { psku: "packcard-1783_1_2_3" },                // product NOT admitted -> never widened
      { psku: null },
    ]
    const j = await (await GET(req())).json()
    expect(j.pskus[0]).toBe("packcard-1941_377959_9989801_273")
    expect(j.held_uncatalogued).toBe(1)
    // Served as its own list too: the runner walks grid discoveries before `pskus` and cannot
    // pick the held ones out of it.
    expect(j.priority_pskus).toEqual(["packcard-1941_377959_9989801_273"])
    expect(j.pskus.filter((p: string) => p === "packcard-2332_1_0_1")).toHaveLength(1)
    expect(j.pskus).not.toContain("packcard-1783_1_2_3")
    expect(j.count).toBe(4)
    expect(j.complete).toBe(true)
  })

  // ── SOLD-BUT-UNCATALOGUED (2026-12-26) ────────────────────────────────────
  it("a card known only from a sale leads the walk, ahead of critical and held cards, once", async () => {
    st.total = 3
    st.baseMs = Date.now() - 8 * 86_400_000 // every catalogue row is past the critical line
    st.products = { data: [{ set_id: 2332, name: "WC", walk_cards: true }, { set_id: 1828, name: null, walk_cards: true }], error: null }
    st.hotSold = ["packcard-2332_1_0_1", "packcard-1783_1_2_3", "packcard-1828_348521_9088482_1", "packcard-1828_348521_9088482_1"]
    st.holdings = [{ psku: "packcard-1828_348521_9088482_1" }, { psku: "packcard-1828_1_1_1" }]
    const j = await (await GET(req())).json()
    expect(j.priority_pskus[0]).toBe("packcard-1828_348521_9088482_1")
    expect(j.pskus[0]).toBe("packcard-1828_348521_9088482_1")
    for (const list of [j.priority_pskus, j.pskus] as string[][]) {
      expect(list.filter((p) => p === "packcard-1828_348521_9088482_1")).toHaveLength(1)
      expect(list).not.toContain("packcard-1783_1_2_3") // product not admitted: never widened
      expect(new Set(list).size).toBe(list.length)
    }
    expect(j.sold_uncatalogued).toBe(1)
    expect(j.held_uncatalogued).toBe(1)
    expect(j.complete).toBe(true)
  })

  it("a flood of sold, uncatalogued cards leads with 50 and leaves the rest to alternate with aged cards", async () => {
    st.total = 100
    st.baseMs = Date.now() - 5.5 * 86_400_000 // aged, not critical
    st.hotSold = Array.from({ length: 80 }, (_, i) => `packcard-2332_9_${i}_9`)
    const j = await (await GET(req())).json()
    const p = j.priority_pskus as string[]
    expect(p.slice(0, 50).every((x) => x.startsWith("packcard-2332_9_"))).toBe(true)
    expect(p[50]).toBe("packcard-2332_1_0_1")
    expect(p.slice(50, 110).filter((x) => x.startsWith("packcard-2332_1_"))).toHaveLength(30)
    expect(j.sold_uncatalogued).toBe(80)
    expect(j.held_uncatalogued).toBe(0)
  })

  it("a failed sold read, or the hot child's own list, adds nothing", async () => {
    st.total = 3
    st.hotError = { message: "57014" }
    const f = await (await GET(req())).json()
    expect(f.sold_uncatalogued).toBe(0)
    expect(f.pskus).toHaveLength(3)
    st.hotError = null
    st.hotSold = ["packcard-2332_9_1_9"]
    const h = await (await GET(req("?focus=1&hot=1"))).json()
    expect(h.hot).toBe(true)
    expect(h.priority_pskus).not.toContain("packcard-2332_9_1_9")
  })

  it("a failed holdings read serves the catalogue alone, says so, and does not touch `complete`", async () => {
    st.total = 3
    st.holdingsError = { message: "canceling statement due to statement timeout" }
    const j = await (await GET(req())).json()
    expect(j.pskus).toHaveLength(3)
    expect(j.held_uncatalogued).toBe(0)
    expect(j.priority_pskus).toEqual([])
    expect(j.held_error).toBeTruthy()
    expect(j.complete).toBe(true)
  })
})

// MODELED PRIORITY (2026-10-18). WC (2332, the collection, a modeled pack-EV product) got 5.6 % of its
// editions walked per day against 16.6 % for the rest, p50 75 h, because it sat just under the 5-day
// aged line. Modeled-product editions older than 36 h now go right after the critical list, capped.
describe("GET /api/cron/panini-ingest — modeled products are walked ahead of the interleave", () => {
  const H = 3_600_000

  it("serves modeled editions older than 36 h, stalest first, capped at 150", async () => {
    st.modeled = { data: [{ product_set_id: 2332 }], error: null }
    st.total = 400
    st.seenAt = (i) => Date.now() - 48 * H + i * 1000 // all 48 h old, ascending
    const j = await (await GET(req())).json()
    expect(j.modeled_set_ids).toEqual([2332])
    expect(j.modeled_priority).toBe(150)
    expect(j.priority_pskus).toHaveLength(150)
    expect(j.priority_pskus[0]).toBe("packcard-2332_1_0_1")
    expect(j.priority_pskus[149]).toBe("packcard-2332_1_149_1")
    expect(j.modeled_error).toBeNull()
  })

  it("leaves modeled editions fresher than 36 h alone", async () => {
    st.modeled = { data: [{ product_set_id: 2332 }], error: null }
    st.seenAt = (i) => Date.now() - 20 * H + i * 1000
    const j = await (await GET(req())).json()
    expect(j.modeled_priority).toBe(0)
    expect(j.priority_pskus).toEqual([])
  })

  it("CONTROL — an equally stale NON-modeled product gets no slice", async () => {
    st.modeled = { data: [{ product_set_id: 2332 }], error: null }
    st.products = { data: [{ set_id: 2332, name: "WC", walk_cards: true }, { set_id: 1941, name: "X", walk_cards: true }], error: null }
    st.total = 4
    st.setIdAt = (i) => (i < 2 ? 1941 : 2332)
    st.seenAt = (i) => Date.now() - 48 * H + i * 1000
    const j = await (await GET(req())).json()
    expect(j.priority_pskus).toEqual(["packcard-2332_1_2_1", "packcard-2332_1_3_1"])
  })

  it("a modeled product that is not admitted gets no slice", async () => {
    st.modeled = { data: [{ product_set_id: 2420 }], error: null }
    st.seenAt = (i) => Date.now() - 48 * H + i * 1000
    const j = await (await GET(req())).json()
    expect(j.modeled_set_ids).toEqual([])
    expect(j.modeled_priority).toBe(0)
  })

  it("a failed modeled read falls back to WC and says so — it must not drop WC's slice", async () => {
    st.modeled = { data: null, error: { message: "timeout" } }
    st.total = 3
    st.seenAt = (i) => Date.now() - 48 * H + i * 1000
    const j = await (await GET(req())).json()
    expect(j.modeled_error).toBe("timeout")
    expect(j.modeled_set_ids).toEqual([2332])
    expect(j.modeled_priority).toBe(3)
  })

  it("an edition already in the critical list is not served twice", async () => {
    st.modeled = { data: [{ product_set_id: 2332 }], error: null }
    st.total = 3
    st.seenAt = (i) => Date.now() - 7 * 24 * H + i * 1000 // past the 6-day critical line
    const j = await (await GET(req())).json()
    expect(j.aged_critical).toBe(3)
    expect(j.modeled_priority).toBe(0)
    expect(j.priority_pskus).toEqual(["packcard-2332_1_0_1", "packcard-2332_1_1_1", "packcard-2332_1_2_1"])
  })

  it("a 5-day aged (not critical) modeled edition is served once, in the modeled slice", async () => {
    st.modeled = { data: [{ product_set_id: 2332 }], error: null }
    st.total = 2
    st.seenAt = (i) => Date.now() - 5.5 * 24 * H + i * 1000
    const j = await (await GET(req())).json()
    expect(j.aged_priority).toBe(2)
    expect(j.modeled_priority).toBe(2)
    expect(j.priority_pskus).toEqual(["packcard-2332_1_0_1", "packcard-2332_1_1_1"])
  })

  // RECENTLY SOLD second walker (2026-12-06, lib/chains/panini/hot-walk.ts).
  describe("hot mode — the recently sold second walker", () => {
    const H = 3_600_000
    // 10 editions, one every 20 hours: row 0 is 185 h old, row 9 is 5 h old (stalest first). No row sits
    // on a window edge, so the clock moving between fixture and read cannot change the answer.
    const tenRows = () => { st.total = 10; const now = Date.now(); st.seenAt = (i) => now - (185 - i * 20) * H }
    const id = (i: number) => `packcard-2332_1_${i}_1`

    it("every answer counts the sold cards last seen 36-120 h ago; the scheduled walk itself is unchanged", async () => {
      tenRows()
      st.hotSold = [id(0), id(1), id(4), id(5), id(7), id(8), id(9), "packcard-9999_1_5_1"]
      const j = await (await GET(req())).json()
      // rows 0-3 are over 120 h (the scheduled walk's next targets), rows 8-9 under 36 h (fresh).
      expect(j.hot_available).toBe(3) // rows 4, 5, 7
      expect(j.hot).toBe(false)
      expect(j.hot_error).toBeNull()
      expect(j.pskus).toHaveLength(10)
      expect(j.complete).toBe(true)
      expect(j.run_mode).not.toBe("focus")
    })

    it("?focus=1&hot=1 serves ONLY those cards: no known list, no grid, no pack page, never complete", async () => {
      tenRows()
      st.hotSold = [id(7), id(5), id(4), id(0), id(9)]
      const j = await (await GET(req("?focus=1&hot=1"))).json()
      expect(j.hot).toBe(true)
      expect(j.run_mode).toBe("focus")
      expect(j.priority_pskus).toEqual([id(4), id(5), id(7)]) // stalest first
      expect(j.pskus).toEqual([])
      expect(j.complete).toBe(false)
      expect(j.discovery_sports).toEqual([])
      expect(j.full_enum_sports).toEqual([])
      expect(j.pack_urls).toEqual([])
      expect(j.walk_set_ids).toEqual([2332])
    })

    it("a failed or switched-off read is no hot list and says why — it never fails the walk order", async () => {
      tenRows()
      st.hotError = { message: "57014" }
      const failed = await GET(req())
      expect(failed.status).toBe(200)
      const f = await failed.json()
      expect(f.hot_available).toBe(0)
      expect(f.hot_error).toBe("57014")
      expect(f.pskus).toHaveLength(10)
      st.hotError = null
      st.hotSold = [id(4), id(5)]
      process.env.PANINI_HOT_WALK = "0"
      const off = await (await GET(req("?focus=1&hot=1"))).json()
      expect(off.hot_available).toBe(0)
      expect(off.priority_pskus).toEqual([])
      expect(off.hot_error).toMatch(/PANINI_HOT_WALK=0/)
    })

    it("a product focus wins: ?focus=1&hot=1 is then an ordinary focus answer", async () => {
      tenRows()
      st.hotSold = [id(4), id(5)]
      st.products = { data: [
        { set_id: 2332, name: "WC", walk_cards: true },
        { set_id: 2478, name: "NWSL", walk_cards: true, last_grid_items: 900, last_grid_sport: "Womens Soccer", walk_cards_since: new Date(Date.now() - 86_400_000).toISOString() },
      ], error: null }
      const j = await (await GET(req("?focus=1&hot=1"))).json()
      expect(j.focus_set_ids).toEqual([2478])
      expect(j.hot).toBe(false)
      expect(j.walk_set_ids).toEqual([2478])
      expect(j.priority_pskus).not.toContain(id(4))
    })
  })
})

