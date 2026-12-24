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
