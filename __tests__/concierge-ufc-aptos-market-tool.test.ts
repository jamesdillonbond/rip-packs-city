// The concierge's get_ufc_aptos_market tool (2026-12-24): recent UFC Strike sales and listings on Aptos, and who holds
// the most of an edition. A failed read is never "nothing sold" or "nobody owns it", and activity names no wallet.
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { runUfcAptosMarketTool } from "@/lib/concierge/ufc-aptos-market-tool"

const A = "0x" + "a".repeat(60) + "beef"
const activity = {
  as_of: "2026-12-24T21:00:00Z", current: true, sales_30d: 27, volume_30d_usd: 263.22, buyers_30d: 2, migrated_7d: 1204,
  events: [{ kind: "sale", at: "2026-12-23T18:00:00Z", moments: 1, serial: 7, price_usd: 1.36, estimated: false, from_store: true, edition_key: "ERIN X", player: "Erin Blanchfield", set_name: "Submission" }],
}
const owners = [{ owner_address: A, moment_count: 41, low_serial: 12, total_holders: 427, total_moments: 1734 }]
type Res = { data: unknown; error: unknown }
const db = (rpc: Record<string, Res>, edition: Res = { data: { id: "e1", external_id: "ERIN X", player_name: "Erin Blanchfield", set_name: "Submission" }, error: null }) => {
  const b: any = { select: () => b, eq: () => b, maybeSingle: async () => edition }
  return { from: () => b, rpc: async (fn: string) => rpc[fn] ?? { data: null, error: { message: "unexpected " + fn } } }
}

describe("get_ufc_aptos_market tool", () => {
  it("answers recent sales with 30-day facts and an edition link, and no wallet address", async () => {
    const out = await runUfcAptosMarketTool({}, { supabase: db({ get_ufc_aptos_activity: { data: activity, error: null } }) })
    expect(out).toMatchObject({ status: "ok", current: true, single_sales_30d: 27, buyers_30d: 2, moments_moved_from_flow_7d: 1204 })
    expect((out.latest as any[])[0]).toMatchObject({ what: "Sold", title: "Erin Blanchfield #7", price_usd: 1.36, seller_is_ufc_strike_store: true, edition: "/ufc/edition/ERIN%20X" })
    expect(JSON.stringify(out)).not.toMatch(/0x[0-9a-f]{16}/)
  })
  const bundle = (over: Record<string, unknown> = {}) => ({ listing: "0xb", price_usd: 4.59, price_apt: 13, moments: 2, with_single: 2, singles_usd: 7.21, from_store: true, items: [{ player: "Dan Ige", serial: 1, edition_key: "D", single_usd: 5 }, { player: "Dan Ige", serial: 2, edition_key: "D", single_usd: 2.21 }], ...over })
  it("names the best-value bundles, compares only when every Moment inside is listed, and never calls a failed read 'none'", async () => {
    const ask = async (b: Res) => runUfcAptosMarketTool({}, { supabase: db({ get_ufc_aptos_activity: { data: activity, error: null }, get_ufc_aptos_bundles: b }) })
    const ok = await ask({ data: { current: true, checked_at: "x", bundles: [bundle(), bundle({ with_single: 1, listing: "0xc" })] }, error: null })
    expect(ok.bundles_for_sale).toBe(2)
    expect((ok.best_value_bundles as any[])[0]).toEqual({ moments: 2, price_usd: 4.59, price_apt: 13, one_at_a_time_usd: 7.21, percent_less: 36, seller_is_ufc_strike_store: true, fighters: ["Dan Ige"] })
    expect((ok.best_value_bundles as any[])[1]).toMatchObject({ one_at_a_time_usd: null, percent_less: null })
    for (const b of [{ data: null, error: { message: "boom" } }, { data: { current: false, bundles: [] }, error: null }]) {
      const out = await ask(b)
      expect(out.status).toBe("ok")
      expect(out.bundles_error).toMatch(/could not be read/)
      expect(out).not.toHaveProperty("bundles_for_sale")
    }
  })
  it("says when the read is behind the chain", async () => {
    const out = await runUfcAptosMarketTool({}, { supabase: db({ get_ufc_aptos_activity: { data: { ...activity, current: false }, error: null } }) })
    expect(out.behind_note).toMatch(/behind the chain/)
  })
  it("ranks an edition's owners by shortened address", async () => {
    const out = await runUfcAptosMarketTool({ editionKey: "ERIN X" }, { supabase: db({ get_ufc_edition_top_owners: { data: owners, error: null } }) })
    expect(out).toMatchObject({ status: "ok", collectors_holding_on_aptos: 427, moments_held_by_collectors_on_aptos: 1734 })
    const o = (out.top_owners as any[])[0]
    expect(o).toMatchObject({ rank: 1, moments: 41, lowest_serial: 12, binder: `/ufc/collection?wallet=${A}` })
    expect(o.owner.length).toBeLessThan(20)
  })
  it("keeps failed, unknown and unranked apart", async () => {
    const bad = { data: null, error: { message: "boom" } }
    expect((await runUfcAptosMarketTool({}, { supabase: db({ get_ufc_aptos_activity: bad }) })).status).toBe("error")
    expect((await runUfcAptosMarketTool({}, { supabase: db({ get_ufc_aptos_activity: { data: { events: "x" }, error: null } }) })).status).toBe("error")
    expect((await runUfcAptosMarketTool({ editionKey: "ERIN X" }, { supabase: db({ get_ufc_edition_top_owners: bad }) })).status).toBe("error")
    expect((await runUfcAptosMarketTool({ editionKey: "ERIN X" }, { supabase: db({}, bad) })).status).toBe("error")
    expect((await runUfcAptosMarketTool({ editionKey: "nope" }, { supabase: db({}, { data: null, error: null }) })).status).toBe("not_found")
    expect((await runUfcAptosMarketTool({ editionKey: "ERIN X" }, { supabase: db({ get_ufc_edition_top_owners: { data: [], error: null } }) })).status).toBe("owners_unavailable")
    expect((await runUfcAptosMarketTool({}, { supabase: { rpc: async () => { throw new Error("x") } } })).status).toBe("error")
  })
  it("is registered in the concierge: definition, handler, timeout", () => {
    const src = readFileSync("app/api/support-chat/route.ts", "utf8")
    expect(src).toMatch(/name: "get_ufc_aptos_market"/)
    expect(src).toMatch(/toolName === "get_ufc_aptos_market"/)
    expect(src).toMatch(/get_ufc_aptos_market: \d+/)
  })
})
