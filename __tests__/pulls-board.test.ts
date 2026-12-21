import { describe, it, expect, beforeEach, vi } from "vitest"

// /insights/pulls (2026-12-20) — lib/insights/pulls-board.ts, /api/public/insights/pulls and
// /api/public/pulls/[collection]/[pack]. Pinned:
//   · a failed read AND a missing snapshot are a 5xx (503 for a timeout), never an empty board ("nobody pulled
//     anything" would be a market claim made out of a broken writer);
//   · a failed one-rip read is a 5xx, never a 404 ("never opened" would be false);
//   · an unknown or still-sealed pack is a 404 with nothing about it;
//   · an unranked rip (drop under 20 opens) shows NO rank, never "Top 100%";
//   · a market-price multiple says "pack price now", never passing for the drop price;
//   · an opener with no username shows a shortened wallet marked "…", or "A collector".

const state: { row: any; error: { message: string } | null; rpc: any; rpcError: { message: string } | null; rpcArgs: any } = {
  row: null, error: null, rpc: null, rpcError: null, rpcArgs: null,
}

vi.mock("@/lib/supabase", () => {
  const db = {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.row, error: state.error }) }) }) }),
    rpc: async (_fn: string, args: any) => { state.rpcArgs = args; return { data: state.rpc, error: state.rpcError } },
  }
  return { supabaseAdmin: db, supabase: db }
})

import { GET as boardGET } from "@/app/api/public/insights/pulls/route"
import { GET as ripGET } from "@/app/api/public/pulls/[collection]/[pack]/route"
import {
  shapePullsBoard, pctLabel, ripBadge, openerName, priceLabel, pullUnit, ripHref, hitHref, packHref, fmtUsd, pullThumb, ripPageHref,
  shapePaniniPulls, paniniWindowLabel, paniniHitHref,
} from "@/lib/insights/pulls-board"
import { fetchPackRip } from "@/lib/insights/pulls-fetch"
import { supabaseAdmin } from "@/lib/supabase"

const req = (u = "https://t/x") => ({ url: u, nextUrl: new URL(u) }) as any
const ctx = (collection: string, pack: string) => ({ params: Promise.resolve({ collection, pack }) })

const ROW = {
  source: "onchain", collection: "nba_top_shot", pack_nft_id: "48378514450849", dist_id: "9059", pack: "Origins Chance Hit",
  pack_image: null, price_usd: 6.64, price_kind: "market", opened_at: "2026-12-19T21:25:00Z", username: "Rigged", wallet: null,
  value_usd: 240.4, pulls: 3, pct: 1, drop_opens: 1881, mult: 36.2,
  hit: { name: "Cade Cunningham", set: "Mythic Motion", tier: "LEGENDARY", serial: 23, circ: 25, thumb: null, link_key: "296:9556", fmv_usd: 200 },
}
const RAW = {
  computed_at: "2026-12-20T19:20:00Z",
  stats: { nba_top_shot: { rips_24h: 3181, rips_7d: 14711, value_7d_usd: 111028.83, best_usd: 701.4 } },
  lists: { latest: [ROW, { bogus: true }], biggest: [ROW], best_24h: [] },
}

beforeEach(() => {
  state.error = null; state.rpcError = null; state.rpc = null; state.rpcArgs = null
  state.row = { board: RAW, computed_at: "2026-12-20T19:20:38Z" }
})

describe("GET /api/public/insights/pulls", () => {
  it("returns the shaped board; a malformed row is dropped, not rendered", async () => {
    const res = await boardGET(req())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.meta.computed_at).toBe("2026-12-20T19:20:38Z")
    expect(body.lists.latest).toHaveLength(1)
    expect(body.lists.latest[0].hit.name).toBe("Cade Cunningham")
    expect(body.stats.nba_top_shot.rips_7d).toBe(14711)
  })
  it("a failed read is a 503, not an empty board", async () => {
    state.error = { message: "canceling statement due to statement timeout" }
    const res = await boardGET(req())
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body.lists).toBeUndefined()
  })
  it("a missing snapshot is a 503, not an empty board", async () => {
    state.row = null
    const res = await boardGET(req())
    expect(res.status).toBeGreaterThanOrEqual(500)
  })
})

describe("GET /api/public/pulls/[collection]/[pack]", () => {
  it("returns the rip with every pull; the best pull is the hit", async () => {
    state.rpc = { found: true, ...ROW, hit: undefined, pulls_count: 3, pulls: [ROW.hit, { name: "Jordan Hawkins", fmv_usd: 0.2 }] }
    const res = await ripGET(req(), ctx("nba-top-shot", "48378514450849"))
    expect(res.status).toBe(200)
    const { rip } = await res.json()
    expect(state.rpcArgs).toEqual({ p_collection_slug: "nba_top_shot", p_pack_nft_id: "48378514450849" })
    expect(rip.pull_list).toHaveLength(2)
    expect(rip.hit.name).toBe("Cade Cunningham")
    expect(rip.pulls).toBe(3)
  })
  it("an unknown or sealed pack is a 404", async () => {
    state.rpc = { found: false }
    const res = await ripGET(req(), ctx("nba-top-shot", "123"))
    expect(res.status).toBe(404)
  })
  it("an unknown collection is a 404 without a read", async () => {
    const res = await ripGET(req(), ctx("not-a-collection", "123"))
    expect(res.status).toBe(404)
    expect(state.rpcArgs).toBeNull()
  })
  it("a failed read is a 503, never a 404", async () => {
    state.rpcError = { message: "connection reset" }
    const res = await ripGET(req(), ctx("nba-top-shot", "123"))
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(res.status).not.toBe(404)
  })
  it("a collection without opens (Panini) and a malformed id never reach the database", async () => {
    expect(await fetchPackRip(supabaseAdmin, "panini_blockchain", "1")).toEqual({ rip: null })
    expect(await fetchPackRip(supabaseAdmin, "nba_top_shot", "1; drop table")).toEqual({ rip: null })
    expect(state.rpcArgs).toBeNull()
  })
})

describe("pulls-board helpers", () => {
  it("pctLabel: top share for the best rips, 'better than' below, nothing when unranked", () => {
    expect(pctLabel(1)).toBe("Top 1%")
    expect(pctLabel(0.97)).toBe("Top 3%")
    expect(pctLabel(0.62)).toBe("Better than 62%")
    expect(pctLabel(null)).toBeNull()
  })
  it("ripBadge: gem for the top 1 %, fire for the top 10 %", () => {
    expect(ripBadge(0.99)).toBe("gem")
    expect(ripBadge(0.9)).toBe("fire")
    expect(ripBadge(0.5)).toBeNull()
    expect(ripBadge(null)).toBeNull()
  })
  it("openerName: username, else a shortened wallet marked …, else A collector; Solana keeps its case", () => {
    expect(openerName({ username: "Rigged", wallet: null })).toBe("Rigged")
    expect(openerName({ username: null, wallet: "0xc85f43d19c337e61" })).toBe("0xc85f…7e61")
    expect(openerName({ username: null, wallet: "AbCdEfGhIjKlMnOp" })).toBe("AbCd…MnOp")
    expect(openerName({ username: null, wallet: null })).toBe("A collector")
  })
  it("priceLabel never lets a market price pass for the drop price", () => {
    expect(priceLabel({ price_usd: 6.64, price_kind: "market" })).toBe("$6.64 pack price now")
    expect(priceLabel({ price_usd: 9, price_kind: "drop" })).toBe("$9.00 drop price")
    expect(priceLabel({ price_usd: null, price_kind: null })).toBeNull()
  })
  it("pullUnit: Pins on Pinnacle, Moments elsewhere", () => {
    expect(pullUnit("disney_pinnacle", 1)).toBe("Pin")
    expect(pullUnit("disney_pinnacle", 3)).toBe("Pins")
    expect(pullUnit("nba_top_shot", 3)).toBe("Moments")
  })
  it("links: rip page, edition page (Pinnacle render route), pack detail page (never the simulator)", () => {
    expect(ripHref(ROW)).toBe("/insights/pulls/nba-top-shot/48378514450849")
    expect(hitHref("nba_top_shot", ROW.hit)).toBe("/nba-top-shot/edition/296%3A9556")
    expect(hitHref("disney_pinnacle", { link_key: "OEV1-ASTC-MARI-S2" })).toContain("OEV1-ASTC-MARI-S2")
    expect(packHref(ROW)).toBe("/nba-top-shot/pack/dist/9059")
    expect(packHref({ ...ROW, dist_id: null })).toBeNull()
    expect(hitHref("nba_top_shot", null)).toBeNull()
  })
  it("pullThumb asks Top Shot's CDN for a tile-sized image and leaves our own paths alone", () => {
    expect(pullThumb("https://assets.nbatopshot.com/media/53280688?type=hero", 72)).toMatch(/type=hero&width=\d+$/)
    expect(pullThumb("/api/public/pinnacle-image/OEV1-ASTC-MARI-S2", 44)).toBe("/api/public/pinnacle-image/OEV1-ASTC-MARI-S2")
    expect(pullThumb(null, 72)).toBeNull()
  })
  it("ripPageHref: only a numeric pack id on a collection with per-pack opens", () => {
    expect(ripPageHref("nba-top-shot", "555")).toBe("/insights/pulls/nba-top-shot/555")
    expect(ripPageHref("nba-top-shot", "burst-abc")).toBeNull()
    expect(ripPageHref("panini-blockchain", "555")).toBeNull()
  })
  it("fmtUsd: dash for unknown, never $0", () => {
    expect(fmtUsd(null)).toBe("—")
    expect(fmtUsd(240.4)).toBe("$240.40")
    expect(fmtUsd(1234.5)).toBe("$1,235")
  })
  it("shapePullsBoard tolerates a missing lists object and keeps unknown numbers null", () => {
    const b = shapePullsBoard({ stats: { x: { rips_7d: "5", best_usd: null } } }, null)
    expect(b.lists.latest).toEqual([])
    expect(b.stats.x.rips_7d).toBe(5)
    expect(b.stats.x.best_usd).toBeNull()
    expect(b.computed_at).toBeNull()
    expect(b.panini).toBeNull()
  })
  it("shapePaniniPulls: a board without the block is null (no fabricated zero); bad hits are dropped", () => {
    expect(shapePaniniPulls(undefined)).toBeNull()
    expect(shapePaniniPulls({ hits: [] })).toBeNull()
    const p = shapePaniniPulls({
      cards_7d: 37004, editions_7d: 6525, value_7d_usd: "81063.42",
      hits: [
        { name: "Erling Haaland", set: "Base Mosaic Gold", circ: 10, pulled: 1, fmv_usd: 3000, since: "2026-12-09T12:19:51Z", seen: "2026-12-18T00:01:35Z", link_key: "packcard-1605_293028_7959144_56" },
        { name: "No count", pulled: 0 },
        { pulled: 2 },
      ],
    })
    expect(p?.value_7d_usd).toBe(81063.42)
    // a set named without a product prefix yields its own name as the "product": dropped, not repeated
    expect(shapePaniniPulls({ cards_7d: 1, editions_7d: 1, value_7d_usd: 5, hits: [{ name: "Lamine Yamal", set: "Color Blast", product: "Color Blast", pulled: 1 }] })?.hits[0].product).toBeNull()
    expect(p?.hits.map((h) => h.name)).toEqual(["Erling Haaland"])
  })
  it("paniniWindowLabel: both ends in PT days; one day once; 'by' with no start; nothing without the reading", () => {
    // 2026-12-18T00:01Z is Dec 17 in Portland.
    expect(paniniWindowLabel("2026-12-09T12:19:51Z", "2026-12-18T00:01:35Z")).toBe("Dec 9 – Dec 17")
    expect(paniniWindowLabel("2026-12-17T18:00:00Z", "2026-12-17T20:00:00Z")).toBe("Dec 17")
    expect(paniniWindowLabel(null, "2026-12-18T00:01:35Z")).toBe("by Dec 17")
    expect(paniniWindowLabel("2026-12-09T12:19:51Z", null)).toBeNull()
  })
  it("paniniHitHref: the Panini edition page; nothing without a key", () => {
    expect(paniniHitHref({ link_key: "packcard-1605_293028_7959144_56" })).toBe("/panini-blockchain/edition/packcard-1605_293028_7959144_56")
    expect(paniniHitHref({ link_key: null })).toBeNull()
  })
})
