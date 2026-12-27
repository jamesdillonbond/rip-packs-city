// 2026-12-07 — /insights/drops second pass ("Keep going and improving this"). Pinned:
//   - Pinnacle pin art comes only from the drop's OWN set, chasers first, never another set's pins;
//   - Panini supply is stated only when both store counts are real and some are left;
//   - Top Shot values pass the pack page's own gates (fresh snapshot, coverage, survivor bias,
//     holding/sentinel rows), and no verdict against retail is produced;
//   - a failed value read is reported (ev_read_ok false), never as "no value".
import { afterEach, describe, it, expect, beforeEach, vi } from "vitest"
import { pinArtForTitle, buildPaniniDrops, paniniStoreUrl, type PinArtRow, type PaniniDropSourceRow } from "@/lib/insights/pack-calendar"
import { dropEvFromRow, attachTopShotEv, attachContainerValues, type PackEvRow, type DropsBoardItem } from "@/lib/insights/drops-board"

const pin = (render_id: string, set_name: string, over: Partial<PinArtRow> = {}): PinArtRow => ({
  render_id,
  set_name,
  edition_type: "Open Edition",
  thumbnail_url: `/api/public/pinnacle-image/${render_id}`,
  is_chaser: false,
  ...over,
})

describe("pinArtForTitle", () => {
  const gb = "Walt Disney Animation Studios • Winnie the Pooh Gingerbread Vol.1"
  it("takes pins from the drop's own set, chaser first, at most three, via our image route", () => {
    const rows = [pin("OEV1-WPGB-AAAA-S2", gb), pin("OEV1-WPGB-BBBB-S2", gb), pin("OEV1-WPGB-CCCC-S2", gb, { is_chaser: true }), pin("OEV1-WPGB-DDDD-S2", gb)]
    const { art, setPins } = pinArtForTitle("Winnie the Pooh Gingerbread Vol.1", rows)
    expect(art.map((a) => a.render_id)).toEqual(["OEV1-WPGB-CCCC-S2", "OEV1-WPGB-AAAA-S2", "OEV1-WPGB-BBBB-S2"])
    expect(art[0]).toEqual({ render_id: "OEV1-WPGB-CCCC-S2", src: "/api/public/pinnacle-image/OEV1-WPGB-CCCC-S2?v=thumb", chaser: true })
    expect(setPins).toBe(4)
  })

  it("never borrows a pin from another set that merely shares words (Vol.1 vs Vol.11, a prefix set)", () => {
    const rows = [pin("OEV1-X-1", "Disney • Gingerbread Vol.11"), pin("OEV1-X-2", "Disney • Winnie the Pooh Gingerbread Vol.1 Extra")]
    expect(pinArtForTitle("Gingerbread Vol.1", rows)).toEqual({ art: [], setPins: null })
  })

  it("shows one pin per design before repeating a design's variants", () => {
    const set = "Disney • D23 2026 Vol.1"
    const rows = ["ELSA-E2", "ELSA-E3", "ELSA-E4", "MICK-E2", "STCH-E2"].map((x) => pin(`OEEV1-D231-${x}`, set))
    expect(pinArtForTitle("D23 2026 Vol.1", rows).art.map((a) => a.render_id)).toEqual(["OEEV1-D231-ELSA-E2", "OEEV1-D231-MICK-E2", "OEEV1-D231-STCH-E2"])
    const one = ["FRIE-E2", "FRIE-E3", "FRIE-E4"].map((x) => pin(`OEEV3-TRAD-${x}`, "Disney • Trading Event Vol.3"))
    expect(pinArtForTitle("Trading Event Vol.3", one).art).toHaveLength(3)
  })

  it("an Open Edition title keeps to its bracketed edition type", () => {
    const rows = [
      pin("OEEV1-D231-ELSA-E2", "Disney • D23 2026 Vol.1", { edition_type: "Open Event Edition" }),
      pin("LEEV1-D231-ELSA-E6", "Disney • D23 2026 Vol.1", { edition_type: "Limited Event Edition" }),
    ]
    const { art, setPins } = pinArtForTitle("D23 2026 Vol.1 (Open Event Edition)", rows)
    expect(art.map((a) => a.render_id)).toEqual(["OEEV1-D231-ELSA-E2"])
    expect(setPins).toBe(1)
  })

  it("a pin with no thumbnail or an unsafe id is counted but never drawn", () => {
    const set = "Disney • Odd Vol.1"
    const { art, setPins } = pinArtForTitle("Odd Vol.1", [pin("OK-1", set, { thumbnail_url: null }), pin("../x", set)])
    expect(art).toEqual([])
    expect(setPins).toBe(2)
  })
})

describe("buildPaniniDrops supply", () => {
  const now = new Date("2026-12-07T20:00:00Z")
  const row = (over: Partial<PaniniDropSourceRow>): PaniniDropSourceRow => ({
    pack_id: "1060",
    name: "2026 Panini NFT Prizm The Rolling Stones Packs",
    sport: "ENTERTAINMENT",
    price_usd: 15,
    cards_per_pack: 5,
    start_at: "2026-12-01T16:00:00Z",
    end_at: null,
    in_stock: true,
    is_available: true,
    remaining_qty: 11550,
    total_qty: 21826,
    image_url: null,
    description: null,
    last_seen_at: "2026-12-07T19:50:00Z",
    ...over,
  })
  it("states packs left of the total on an open drop", () => {
    const [d] = buildPaniniDrops([row({})], now)
    expect(d.status).toBe("open")
    expect(d.supply_left).toBe(11550)
    expect(d.supply_total).toBe(21826)
  })
  it("states nothing when a count is missing, zero left, or the drop is not open", () => {
    expect(buildPaniniDrops([row({ total_qty: null })], now)[0].supply_left).toBeUndefined()
    expect(buildPaniniDrops([row({ remaining_qty: 0, total_qty: 800 })], now)[0].supply_left).toBeUndefined()
    expect(buildPaniniDrops([row({ start_at: "2026-12-11T16:00:00Z" })], now)[0].supply_left).toBeUndefined()
  })
})

describe("dropEvFromRow — the pack page's gates", () => {
  const now = new Date("2026-12-07T20:00:00Z")
  const base: PackEvRow = {
    dist_id: "8957",
    title: "Origins Jukebox Pack",
    gross_ev: "2.28",
    typical_ev: "0.51",
    pack_ev: null,
    edition_count: 174,
    fmv_coverage_pct: 100,
    ev_depletion_pct: null,
    secondary_available: false,
    secondary_ask: null,
    retail_price_usd: null,
    ev_snapshotted_at: "2026-12-07T18:00:00Z",
  }
  it("a fresh, covered row states both values", () => {
    expect(dropEvFromRow(base, base.title!, now)).toEqual({ sealed_value: 2.28, typical_pull: 0.51, as_of: "2026-12-07T18:00:00Z" })
  })
  it("withholds the sealed value under 80% FMV coverage but keeps the typical pull", () => {
    expect(dropEvFromRow({ ...base, fmv_coverage_pct: 49 }, base.title!, now)).toEqual({ sealed_value: null, typical_pull: 0.51, as_of: base.ev_snapshotted_at })
  })
  it("withholds the sealed value when survivor-biased (pool ≥90% drawn, or > 3× a live ask)", () => {
    expect(dropEvFromRow({ ...base, ev_depletion_pct: 95 }, base.title!, now)?.sealed_value).toBeNull()
    expect(dropEvFromRow({ ...base, secondary_available: true, secondary_ask: "0.50" }, base.title!, now)?.sealed_value).toBeNull()
  })
  it("states nothing on a stale snapshot, a no-pool sentinel, or a holding pack", () => {
    expect(dropEvFromRow({ ...base, ev_snapshotted_at: "2026-12-03T00:00:00Z" }, base.title!, now)).toBeNull()
    expect(dropEvFromRow({ ...base, ev_snapshotted_at: null }, base.title!, now)).toBeNull()
    expect(dropEvFromRow({ ...base, edition_count: 0 }, base.title!, now)).toBeNull()
    expect(dropEvFromRow({ ...base, fmv_coverage_pct: null }, base.title!, now)).toBeNull()
    expect(dropEvFromRow({ ...base, retail_price_usd: 99999 }, base.title!, now)).toBeNull()
  })
})

describe("attachTopShotEv", () => {
  const now = new Date("2026-12-07T20:00:00Z")
  const drop = (over: Partial<DropsBoardItem>): DropsBoardItem =>
    ({
      collection: "nba_top_shot",
      dist_id: "8957",
      title: "Origins Jukebox Pack",
      tier: "common",
      pack_type: "pack",
      kind: "sale",
      slots: 3,
      retail_usd: 10,
      start_time: "2026-12-05T20:00:00Z",
      end_time: null,
      status: "open",
      detail_href: "/nba-top-shot/pack/dist/8957",
      page_live: true,
      ...over,
    }) as DropsBoardItem
  const sbWith = (result: { data: unknown; error: unknown }, seen: { ids?: string[] } = {}) => ({
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        in: (_c: string, ids: string[]) => {
          seen.ids = ids
          return q
        },
        limit: async () => result,
      }
      return q
    },
  })
  it("reads only page-live Top Shot packs (no box/case, no trade-in, no other collection)", async () => {
    const seen: { ids?: string[] } = {}
    const drops = [
      drop({}),
      drop({ dist_id: "8967", pack_type: "box" }),
      drop({ dist_id: "8999", page_live: false }),
      drop({ dist_id: "1", collection: "panini_blockchain" }),
    ]
    const ok = await attachTopShotEv(sbWith({ data: [], error: null }, seen), drops, now)
    expect(ok).toBe(true)
    expect(seen.ids).toEqual(["8957"])
    expect(drops.every((d) => d.ev === undefined)).toBe(true)
  })
  it("a failed read returns false and attaches nothing", async () => {
    const drops = [drop({})]
    const ok = await attachTopShotEv(sbWith({ data: null, error: { message: "timeout" } }), drops, now)
    expect(ok).toBe(false)
    expect(drops[0].ev).toBeUndefined()
  })
})

describe("attachContainerValues — the pack page's box/case totals", () => {
  const box = (over: Partial<DropsBoardItem> = {}): DropsBoardItem =>
    ({
      collection: "nba_top_shot",
      dist_id: "8967",
      title: "Origins Box",
      tier: "legendary",
      pack_type: "box",
      kind: "rsvp",
      slots: 6,
      retail_usd: 250,
      start_time: "2026-12-05T20:00:00Z",
      end_time: null,
      status: "open",
      detail_href: "/nba-top-shot/pack/dist/8967",
      page_live: true,
      ...over,
    }) as DropsBoardItem
  const contents = (ripEv: number | null, sealedValue: number | null) => ({
    ok: true,
    data: { source: "description" as const, lines: [], packCount: 6, ripEv, sealedValue, unpricedLines: 0, unlistedLines: 0 },
  })
  it("reads only page-live Top Shot boxes and cases, and attaches the stated totals", async () => {
    const seen: string[] = []
    const drops = [box(), box({ dist_id: "8968", pack_type: "case" }), box({ dist_id: "8966", pack_type: "pack" }), box({ dist_id: "9", page_live: false })]
    const ok = await attachContainerValues({}, drops, async (_c, _s, id) => {
      seen.push(id)
      return id === "8967" ? contents(312.4, 287) : contents(null, null)
    })
    expect(ok).toBe(true)
    expect(seen).toEqual(["8967", "8968"])
    expect(drops[0].container).toEqual({ rip_ev: 312.4, sealed_value: 287, packs: 6 })
    // both totals withheld (an unpriced inner pack) → nothing on the card, not "$0"
    expect(drops[1].container).toBeUndefined()
  })
  it("a failed read is reported and attaches nothing", async () => {
    const drops = [box()]
    expect(await attachContainerValues({}, drops, async () => ({ ok: false, data: null }))).toBe(false)
    expect(await attachContainerValues({}, drops, async () => { throw new Error("timeout") })).toBe(false)
    expect(drops[0].container).toBeUndefined()
  })
})

describe("Panini store link (verified in Chrome 12-07: /<url_key> renders the pack, a made-up key 404s)", () => {
  it("is Panini's own pack page for a store url_key, and nothing for anything else", () => {
    expect(paniniStoreUrl("pack-2026_Panini_NFT_Prizm_The_Rolling_Stones_Packs")).toBe("https://nft.paniniamerica.net/pack-2026_Panini_NFT_Prizm_The_Rolling_Stones_Packs")
    expect(paniniStoreUrl("pack-2026_Panini_NFT_Prizm_The_Rolling_Stones_Packs.html")).toBeNull()
    expect(paniniStoreUrl("https://evil.example/pack-x")).toBeNull()
    expect(paniniStoreUrl("pack-../../x")).toBeNull()
    expect(paniniStoreUrl(null)).toBeNull()
  })
  it("rides on a Panini drop built from the store row", () => {
    const now = new Date("2026-12-07T20:00:00Z")
    const [d] = buildPaniniDrops([{ pack_id: "1060", name: "2026 Panini NFT Prizm The Rolling Stones Packs", sport: "ENTERTAINMENT", price_usd: 15, cards_per_pack: 5, start_at: "2026-12-01T16:00:00Z", end_at: null, in_stock: true, is_available: true, remaining_qty: 1, total_qty: 2, url_key: "pack-2026_Panini_NFT_Prizm_The_Rolling_Stones_Packs", image_url: null, description: null, last_seen_at: "2026-12-07T19:50:00Z" }], now)
    expect(d.store_url).toBe("https://nft.paniniamerica.net/pack-2026_Panini_NFT_Prizm_The_Rolling_Stones_Packs")
  })
})

// ── Supply and resale (2026-12-08) ─────────────────────────────────────────────────────────────
import { dropSupplyFrom, dropResaleFrom, supplyLabel, attachSupplyAndResale } from "@/lib/insights/drops-board"

describe("dropSupplyFrom — the pack page's supply gate", () => {
  const now = new Date("2026-12-08T17:00:00Z")
  const tiers = { remaining_by_tier: { common: 5625 }, original_by_tier: { common: 6000 } }
  const atlas = { dist_id: "8963", summary_fetched_at: "2026-12-08T02:45:00Z", unopened_count: 1875, total_pack_count: 2000, ...tiers }
  it("minted and still sealed from a fresh, consistent summary", () => {
    expect(dropSupplyFrom(atlas, 100, now)).toEqual({ minted: 2000, sealed: 1875, as_of: "2026-12-08T02:45:00Z" })
  })
  it("drops the summary WHOLE when opens we watched on chain refute it", () => {
    expect(dropSupplyFrom(atlas, 200, now)).toBeNull() // 125 opened per Dapper < 200 seen opening
  })
  it("states nothing from a summary older than 24 h, or with no packs minted", () => {
    expect(dropSupplyFrom({ ...atlas, summary_fetched_at: "2026-12-06T20:47:00Z" }, 0, now)).toBeNull()
    expect(dropSupplyFrom({ ...atlas, total_pack_count: 0, unopened_count: 0 }, 0, now)).toBeNull()
    expect(dropSupplyFrom(undefined, 0, now)).toBeNull()
  })
})

describe("dropResaleFrom", () => {
  const now = new Date("2026-12-08T17:00:00Z")
  const row = { dist_id: "8963", lowest_ask: "88.88", is_listed: true, last_checked_at: "2026-12-08T14:08:00Z" }
  it("the lowest live ask, recently checked", () => {
    expect(dropResaleFrom(row, now, false)).toEqual({ ask: 88.88, checked_at: "2026-12-08T14:08:00Z" })
  })
  it("nothing when unlisted, stale (> 6 h), unpriced, or the pack book is frozen", () => {
    expect(dropResaleFrom({ ...row, is_listed: false }, now, false)).toBeNull()
    expect(dropResaleFrom({ ...row, last_checked_at: "2026-12-08T09:00:00Z" }, now, false)).toBeNull()
    expect(dropResaleFrom({ ...row, lowest_ask: null }, now, false)).toBeNull()
    expect(dropResaleFrom(row, now, true)).toBeNull()
  })
})

describe("supplyLabel", () => {
  const d = (over: Record<string, unknown>) => ({ collection: "nba_top_shot", pack_type: "pack", ...over }) as unknown as DropsBoardItem
  it("names how many are still sealed once any are opened, otherwise how many were minted, in the right unit", () => {
    expect(supplyLabel(d({ supply: { minted: 2000, sealed: 1875, as_of: "x" } }))).toBe("1,875 of 2,000 sealed")
    expect(supplyLabel(d({ pack_type: "case", supply: { minted: 60, sealed: 60, as_of: "x" } }))).toBe("60 cases minted")
    expect(supplyLabel(d({ pack_type: "box", supply: { minted: 1750, sealed: 1750, as_of: "x" } }))).toBe("1,750 boxes minted")
    expect(supplyLabel(d({}))).toBeNull()
  })
})

describe("attachSupplyAndResale", () => {
  const now = new Date("2026-12-08T17:00:00Z")
  const tables: Record<string, { data: unknown[] | null; error: { message: string } | null }> = {}
  // topshot_confirmed_opens_as_of(dist, at): CONFIRMED opens up to the summary's stamp (the pack page's floor).
  let confirmedAsOf: number | null = null
  const rpcCalls: Array<{ p_dist_id: string; p_at: string }> = []
  const sb = {
    from: (t: string) => {
      const b = { select: () => b, eq: () => b, in: () => b, limit: async () => tables[t] }
      return b
    },
    rpc: async (_fn: string, args: { p_dist_id: string; p_at: string }) => {
      rpcCalls.push(args)
      return confirmedAsOf == null ? { data: null, error: { message: "timeout" } } : { data: confirmedAsOf, error: null }
    },
  }
  const drop = { collection: "nba_top_shot", dist_id: "8962", title: "AJ Dybantsa Origins Tip-Off Pack", pack_type: "pack", kind: "sale", page_live: true } as unknown as DropsBoardItem
  const ATLAS = { dist_id: "8962", summary_fetched_at: "2026-12-08T13:36:00Z", unopened_count: 488, total_pack_count: 2000, remaining_by_tier: { c: 1464 }, original_by_tier: { c: 6000 } }
  beforeEach(() => {
    tables.topshot_atlas_dists = { data: [ATLAS], error: null }
    tables.pack_ask_state = { data: [{ dist_id: "8962", lowest_ask: 13.25, is_listed: true, last_checked_at: "2026-12-08T16:33:00Z" }], error: null }
    tables.pack_table_rows = { data: [{ dist_id: "8962", observed_packs_opened: 1513 }], error: null }
    confirmedAsOf = 1512
    rpcCalls.length = 0
  })

  it("opens after the summary do not refute it: the floor is re-read to the summary's own stamp (live case 8962)", async () => {
    const a = { ...drop }
    expect(await attachSupplyAndResale(sb, [a], now, async () => false)).toBe(true)
    expect(rpcCalls).toEqual([{ p_dist_id: "8962", p_at: "2026-12-08T13:36:00Z" }])
    expect(a.supply).toEqual({ minted: 2000, sealed: 488, as_of: "2026-12-08T13:36:00Z" })
    expect(a.resale?.ask).toBe(13.25)
  })
  it("more CONFIRMED opens by the summary's stamp than it admits does refute it — no supply stated", async () => {
    confirmedAsOf = 1513
    const a = { ...drop }
    expect(await attachSupplyAndResale(sb, [a], now, async () => false)).toBe(true)
    expect(a.supply).toBeUndefined()
  })
  // INVERTED 2026-12-26. This test asserted `true` here: a drop whose opens-as-of read failed stated no
  // supply and the board was told every figure had loaded. The floor rule is unchanged (unknown never admits);
  // what changed is that the board now hears about it, so the page's "not loaded this time" line is shown.
  it("a failed as-of re-read keeps the all-time floor (unknown never admits) AND is reported as a figure not loaded", async () => {
    confirmedAsOf = null
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const a = { ...drop }
      expect(await attachSupplyAndResale(sb, [a], now, async () => false)).toBe(false)
      expect(a.supply).toBeUndefined()
      // what could be read is still attached: the resale ask does not depend on the failed read
      expect(a.resale?.ask).toBe(13.25)
      expect(warn.mock.calls.map((c) => String(c[0]))).toContain(
        "[drops-board] supply: 1 of 1 drop(s) could not be checked against the opens seen by their summary's stamp; no supply stated for them",
      )
    } finally {
      vi.restoreAllMocks()
    }
  })
  it("a drop that IS refuted at its own stamp is an answer, not an unread figure: no supply, and true", async () => {
    confirmedAsOf = 1600
    const a = { ...drop }
    expect(await attachSupplyAndResale(sb, [a], now, async () => false)).toBe(true)
    expect(a.supply).toBeUndefined()
  })
  it("one unchecked drop does not cost the others their supply", async () => {
    const other = { ...drop, dist_id: "8963" } as DropsBoardItem
    tables.topshot_atlas_dists = { data: [ATLAS, { ...ATLAS, dist_id: "8963" }], error: null }
    tables.pack_table_rows = { data: [{ dist_id: "8962", observed_packs_opened: 1513 }, { dist_id: "8963", observed_packs_opened: 1500 }], error: null }
    confirmedAsOf = null
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const a = { ...drop }
      expect(await attachSupplyAndResale(sb, [a, other], now, async () => false)).toBe(false)
      expect(a.supply).toBeUndefined()
      expect(other.supply).toEqual({ minted: 2000, sealed: 488, as_of: "2026-12-08T13:36:00Z" })
    } finally {
      vi.restoreAllMocks()
    }
  })
  it("a summary the all-time count already admits is not re-read", async () => {
    tables.pack_table_rows = { data: [{ dist_id: "8962", observed_packs_opened: 1500 }], error: null }
    const a = { ...drop }
    expect(await attachSupplyAndResale(sb, [a], now, async () => false)).toBe(true)
    expect(rpcCalls).toEqual([])
    expect(a.supply?.sealed).toBe(488)
  })
  it("a frozen book keeps supply and drops resale", async () => {
    const b = { ...drop }
    expect(await attachSupplyAndResale(sb, [b], now, async () => true)).toBe(true)
    expect(b.supply?.minted).toBe(2000)
    expect(b.resale).toBeUndefined()
  })
  // 2026-12-26: the refresh job waits longer for the opens-as-of read than a page does.
  describe("asOfTimeoutMs", () => {
    const slowSb = (ms: number) => ({
      ...sb,
      rpc: (_fn: string, args: { p_dist_id: string; p_at: string }) => {
        rpcCalls.push(args)
        return new Promise((resolve) => setTimeout(() => resolve({ data: 1512, error: null }), ms))
      },
    })
    afterEach(() => {
      vi.unstubAllEnvs()
      vi.restoreAllMocks()
    })
    it("with no option the read gets the default wait: a slow answer is lost and the drop is unchecked", async () => {
      vi.stubEnv("API_DB_READ_TIMEOUT_MS", "15")
      vi.spyOn(console, "warn").mockImplementation(() => {})
      vi.spyOn(console, "error").mockImplementation(() => {})
      const a = { ...drop }
      expect(await attachSupplyAndResale(slowSb(80), [a], now, async () => false)).toBe(false)
      expect(a.supply).toBeUndefined()
    })
    it("with the option the same slow answer is waited for: supply stated, nothing unread", async () => {
      vi.stubEnv("API_DB_READ_TIMEOUT_MS", "15")
      const a = { ...drop }
      expect(await attachSupplyAndResale(slowSb(80), [a], now, async () => false, { asOfTimeoutMs: 2_000 })).toBe(true)
      expect(a.supply).toEqual({ minted: 2000, sealed: 488, as_of: "2026-12-08T13:36:00Z" })
      expect(rpcCalls).toEqual([{ p_dist_id: "8962", p_at: "2026-12-08T13:36:00Z" }])
    })
  })
  it("a failed read returns false and attaches nothing", async () => {
    tables.pack_ask_state = { data: null, error: { message: "timeout" } }
    const c = { ...drop }
    expect(await attachSupplyAndResale(sb, [c], now, async () => false)).toBe(false)
    expect(c.supply).toBeUndefined()
    expect(c.resale).toBeUndefined()
  })
})
