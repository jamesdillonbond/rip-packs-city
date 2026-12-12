import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { readPinnacleCapsulesForConcierge } from "@/lib/concierge/pinnacle-capsules"

// 2026-12-06: the concierge answers Disney Pinnacle capsule-odds questions from the issuer's release book
// (get_insight_board board 'pinnacle_capsules'). Probed live before the build: "what are the odds of pulling
// Piglet Digital Display from a capsule?" → "RPC doesn't have a published per-pin or per-capsule drop rate".

const fin = (variant: string, chance: number, avg: number, cost: number) => ({ variant, n_pins: 15, chance_pct: chance, avg_fmv_usd: avg, cost_usd: cost, n_at_ask: 15, n_at_fmv: 0, n_unpriced: 0 })
const GINGER = {
  release_id: "80c62891-b1a1-4ecc-8877-18303649fe60", title: "Winnie the Pooh Gingerbread Vol.1", set_key: "OEV1-WPGB", price_usd: 4.99,
  purchase_start: "2026-12-01T17:00:00+00:00", purchase_end: "2027-01-05T17:00:00+00:00", is_purchasable: true, total_purchase_count: 19169,
  odds_seen_at: "2026-12-06T18:34:00+00:00", n_pins: 60, n_priced: 60, priced_chance_pct: 100, packed_pool_dist_ids: [], ev_usd: 3.65, pct_worth_price: 4.3,
  finishes: [fin("Standard", 58.5, 1.47, 32), fin("Digital Display", 3.34, 54.47, 934)],
  pins: [
    { edition_id: "3000", render_id: "OEV1-WPGB-PIGL-S2", name: "Piglet", variant: "Standard", chance_pct: 3.9, fmv_usd: 2 },
    { edition_id: "3003", render_id: "OEV1-WPGB-PIGL-S5", name: "Piglet", variant: "Digital Display", chance_pct: 0.223, fmv_usd: 202.5 },
    { edition_id: "2999", render_id: "OEV1-WPGB-WINN-S5", name: "Winnie the Pooh", variant: "Digital Display", chance_pct: 0.223, fmv_usd: 49 },
  ],
}
const MUGS1 = {
  ...GINGER, release_id: "f3454f08-8c70-4997-8827-16d1d324ff40", title: "Walt Disney Mugs Vol.1", price_usd: 9.99,
  purchase_start: "2026-11-09T17:00:00+00:00", purchase_end: "2026-11-23T17:00:00+00:00", is_purchasable: false, total_purchase_count: 5613,
  packed_pool_dist_ids: ["8922"], ev_usd: null, pct_worth_price: null,
  pins: [{ edition_id: "2932", render_id: "OEV1-WDMG-MICK-S2", name: "Mickey Mouse Mug", variant: "Standard", chance_pct: 9.75, fmv_usd: 1 }],
}
const db = (data: unknown, error: unknown = null) => ({ rpc: async () => ({ data, error }) })
const NOW = Date.parse("2026-12-06T19:00:00Z")
const BASE = "https://www.rippackscity.com"
const read = async (d: unknown, opts: { pin?: string | null; set?: string | null } = {}, limit = 5) =>
  JSON.parse(await readPinnacleCapsulesForConcierge(d, BASE, limit, { ...opts, now: NOW }))

describe("readPinnacleCapsulesForConcierge", () => {
  it("lists the release on sale first, with the issuer's odds per finish and the average capsule", async () => {
    const r = await read(db([MUGS1, GINGER]))
    expect(r.status).toBe("ok")
    expect(r.on_sale_now).toEqual(["Winnie the Pooh Gingerbread Vol.1"])
    expect(r.releases.map((x: any) => x.release)).toEqual(["Winnie the Pooh Gingerbread Vol.1", "Walt Disney Mugs Vol.1"])
    const g = r.releases[0]
    expect(g).toMatchObject({ capsule_price_usd: 4.99, sale_state: "on_sale", sale_closes: "Tue, Jan 5, 2027, 9 AM PT", capsules_sold_per_issuer: 19169, average_capsule_usd: 3.65, pct_capsules_worth_price: 4.3, value_note: null })
    expect(g.finishes[1]).toMatchObject({ finish: "Digital Display", chance_pct: 3.34, one_in: "1 in 30", one_of_every_design_usd: 934 })
    // Without a pin filter: the most valuable pins, dearest first.
    expect(g.pins[0]).toMatchObject({ pin: "Piglet", finish: "Digital Display", one_in: "1 in 448", pin_url: `${BASE}/pinnacle/moment/OEV1-WPGB-PIGL-S5` })
  })

  it("a pin question returns that pin's own odds and only the releases that hold it", async () => {
    const r = await read(db([MUGS1, GINGER]), { pin: "Piglet Digital Display" })
    expect(r.releases).toHaveLength(1)
    expect(r.releases[0].pins).toEqual([
      { pin: "Piglet", finish: "Digital Display", chance_pct: 0.223, one_in: "1 in 448", fmv_usd: 202.5, pin_url: `${BASE}/pinnacle/moment/OEV1-WPGB-PIGL-S5` },
    ])
    const byName = await read(db([MUGS1, GINGER]), { pin: "piglet" })
    expect(byName.releases[0].pins).toHaveLength(2)
  })

  it("a set question narrows to that release", async () => {
    const r = await read(db([MUGS1, GINGER]), { set: "Gingerbread Vol.1" })
    expect(r.releases.map((x: any) => x.release)).toEqual(["Winnie the Pooh Gingerbread Vol.1"])
  })

  it("⛔ a release with a packed pool carries odds but no capsule value, and says why", async () => {
    const m = (await read(db([MUGS1]))).releases[0]
    expect(m.average_capsule_usd).toBeNull()
    expect(m.pct_capsules_worth_price).toBeNull()
    expect(m.value_note).toMatch(/separate pack pool/)
    expect(m.sale_state).toBe("ended")
  })

  it("⛔ a pin in no capsule release is no_results with an instruction not to estimate", async () => {
    const r = await read(db([GINGER]), { pin: "Darth Vader" })
    expect(r.status).toBe("no_results")
    expect(r.releases).toEqual([])
    expect(r.message).toMatch(/no capsule odds for it\. Do not estimate/)
  })

  it("⛔ a failed read is an error that forbids 'there are no capsule odds'", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    const r = await read(db(null, { message: "timeout" }))
    spy.mockRestore()
    expect(r.status).toBe("error")
    expect(r.message).toMatch(/never that there are no capsule odds/)
    expect(r.releases).toBeUndefined()
  })

  it("⛔ returns no FMV confidence and tells the model whose odds these are", async () => {
    const raw = await readPinnacleCapsulesForConcierge(db([GINGER]), BASE, 5, { now: NOW })
    expect(raw).not.toMatch(/confidence|ASK_ONLY|"HIGH"|"MEDIUM"/)
    expect(JSON.parse(raw).how_to_read).toMatch(/Disney Pinnacle's OWN published odds/)
    expect(JSON.parse(raw).how_to_read).toMatch(/never call a capsule profitable/)
  })

  it("caps the releases returned", async () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ ...MUGS1, release_id: `r${i}`, title: `Old ${i}` }))
    expect((await read(db(many), {}, 3)).releases).toHaveLength(3)
  })

  it("the route offers the board, routes it to this reader, and names it in the prompt", () => {
    const route = readFileSync(join(process.cwd(), "app/api/support-chat/route.ts"), "utf8")
    expect(route).toContain('if (toolInput.board === "pinnacle_capsules") {')
    expect(route).toContain("readPinnacleCapsulesForConcierge(supabase, base,")
    expect(route).toMatch(/"candy_squeeze", "pinnacle_capsules"(, "[a-z_]+")*\], description: "Which public insight board to read/)
    expect(route).toContain("pinnacle_capsules (Disney Pinnacle mystery-capsule odds")
  })
})
