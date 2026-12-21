import { describe, it, expect } from "vitest"

// The concierge's read of the Pulls feed (lib/concierge/pulls-board.ts, 2026-12-20). Honesty pinned:
//   · a failed read or a missing snapshot is an error payload, never "no rips";
//   · an opener with no username is "a collector" — the raw wallet never reaches the model;
//   · Candy is refused with its reason, never an empty list;
//   · Panini answers with cards seen pulled and their reading window, never an opener;
//   · a collection narrows rows AND stats.

import { readPullsForConcierge } from "@/lib/concierge/pulls-board"

const ROW = (o: Record<string, unknown> = {}) => ({
  source: "onchain", collection: "nba_top_shot", pack_nft_id: "555", dist_id: "9059", pack: "Origins", pack_image: null,
  price_usd: 6.64, price_kind: "market", opened_at: "2026-12-19T21:25:00Z", username: null, wallet: "0xabcdef0123456789",
  value_usd: 240.4, pulls: 3, pct: 0.99, drop_opens: 1881, mult: 36.2,
  hit: { name: "Cade Cunningham", set: "Mythic Motion", tier: "LEGENDARY", serial: 23, circ: 25, thumb: null, link_key: "296:9556", fmv_usd: 200 },
  ...o,
})

function db(result: { data?: unknown; error?: { message: string } | null }) {
  return {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: result.data ?? null, error: result.error ?? null }) }) }) }),
  }
}

const BOARD = {
  computed_at: "2026-12-21T01:00:00Z",
  stats: {
    nba_top_shot: { rips_24h: 10, rips_7d: 50, value_7d_usd: 500, best_usd: 240.4 },
    laliga_golazos: { rips_24h: 0, rips_7d: 1, value_7d_usd: 0.15, best_usd: 0.15 },
  },
  lists: {
    latest: [ROW(), ROW({ collection: "laliga_golazos", pack_nft_id: "1169853481", username: "SithlordGizmo87", pct: null, value_usd: 0.15 })],
    biggest: [], best_24h: [],
    best_roi: [ROW({ pack_nft_id: "7", mult: 3 }), ROW({ pack_nft_id: "8", mult: 75.4 })],
  },
  panini: {
    cards_7d: 37004, editions_7d: 6525, value_7d_usd: 81063.42,
    hits: [{ name: "Erling Haaland", set: "Base Mosaic Gold", product: "2022 Panini NFT Mosaic", tier: "LEGENDARY", circ: 10, pulled: 1, fmv_usd: 3000, since: "2026-12-09T12:19:51Z", seen: "2026-12-18T00:01:35Z", thumb: null, link_key: "packcard-1" }],
  },
}

describe("readPullsForConcierge", () => {
  it("best_roi returns the biggest multiple first", async () => {
    const out = JSON.parse(await readPullsForConcierge(db({ data: { board: BOARD, computed_at: BOARD.computed_at } }), { list: "best_roi", limit: 10 }))
    expect(out.list).toBe("best_roi")
    expect(out.rows.map((r: { rip_url: string }) => r.rip_url)).toEqual(["/insights/pulls/nba-top-shot/8", "/insights/pulls/nba-top-shot/7"])
    expect(out.how_to_read).toMatch(/best_roi = highest multiple/)
  })
  it("a failed read is an error, never an empty feed", async () => {
    const out = JSON.parse(await readPullsForConcierge(db({ error: { message: "timeout" } }), { limit: 10 }))
    expect(out.status).toBe("error")
    expect(out.message).toMatch(/never say there were no rips/)
    expect(out.rows).toBeUndefined()
  })
  it("a missing snapshot is an error too", async () => {
    const out = JSON.parse(await readPullsForConcierge(db({ data: null }), { limit: 10 }))
    expect(out.status).toBe("error")
  })
  it("names an opener only by username; a wallet never reaches the model", async () => {
    const raw = await readPullsForConcierge(db({ data: { board: BOARD, computed_at: BOARD.computed_at } }), { limit: 10 })
    expect(raw).not.toContain("0xabcdef0123456789")
    const out = JSON.parse(raw)
    expect(out.status).toBe("ok")
    expect(out.rows.map((r: { opened_by: string }) => r.opened_by)).toEqual(["a collector", "SithlordGizmo87"])
    expect(out.rows[0].rip_url).toBe("/insights/pulls/nba-top-shot/555")
    expect(out.rows[0].best_pull.url).toBe("/nba-top-shot/edition/296%3A9556")
    expect(out.rows[1].ranked_against_opens).toBeNull()
  })
  it("a collection narrows rows and stats", async () => {
    const out = JSON.parse(await readPullsForConcierge(db({ data: { board: BOARD } }), { collectionUrlSlug: "laliga-golazos", limit: 10 }))
    expect(out.rows).toHaveLength(1)
    expect(out.rows[0].collection).toBe("Golazos")
    expect(out.stats.map((s: { collection: string }) => s.collection)).toEqual(["Golazos"])
  })
  it("Candy is refused with its reason, without a read", async () => {
    const out = JSON.parse(await readPullsForConcierge(db({ error: { message: "should not be read" } }), { collectionUrlSlug: "candy-mlb", limit: 10 }))
    expect(out.status).toBe("not_applicable")
    expect(out.message).toMatch(/no transaction moves a pack and delivers its cards/)
  })
  it("Panini answers with cards seen pulled and their window, never an opener", async () => {
    const raw = await readPullsForConcierge(db({ data: { board: BOARD } }), { collectionUrlSlug: "panini-blockchain", limit: 10 })
    const out = JSON.parse(raw)
    expect(out.cards_pulled_7d).toBe(37004)
    expect(out.most_valuable[0].seen_between).toEqual(["2026-12-09T12:19:51Z", "2026-12-18T00:01:35Z"])
    expect(out.most_valuable[0].url).toBe("/panini-blockchain/edition/packcard-1")
    expect(raw).not.toMatch(/opened_by/)
  })
  it("a collection Pulls does not cover is not_applicable, never another collection's rows", async () => {
    const out = JSON.parse(await readPullsForConcierge(db({ data: { board: BOARD } }), { collectionUrlSlug: "ufc-strike", limit: 10 }))
    expect(out.status).toBe("not_applicable")
    expect(out.rows).toBeUndefined()
  })
})
