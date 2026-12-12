// The concierge's get_ufc_fight_card tool (2026-12-11). Three states never collapse: a failed or malformed read
// is `error` (never "no fights"), a successful read with no card is `no_card`, otherwise the bouts with records,
// UFC Strike editions, the cheapest Aptos ask and the winner once decided.
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { runUfcFightCardTool } from "@/lib/concierge/ufc-fight-card-tool"

const sb = (data: unknown, error: unknown = null) => ({ rpc: async () => ({ data, error }) })
const side = (o: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: "Charles Oliveira", winner: null, rpc_name: "Charles Oliveira", editions: 5, editions_listed: 3, min_ask_usd: 0.34,
  cheapest_edition_key: "CHARLES-OLIVEIRA-X", cheapest_set_name: "UFC 289 KO TKO", top_fmv_usd: 1, top_fmv_edition_key: "Y", top_fmv_set_name: "S",
  ufc_fights: 37, ufc_wins: 25, ufc_losses: 11, ...o,
})
const lopes = side({ name: "Diego Lopes", rpc_name: null, editions: 0, editions_listed: 0, min_ask_usd: null, cheapest_edition_key: null, ufc_fights: 10, ufc_wins: 7, ufc_losses: 3 })
const card = (completed = false, a = side(), b = lopes) => ({
  event_id: "1", event_name: "UFC 335: Oliveira vs. Lopes", event_at: "2026-12-12T22:00:00+00:00", card_read_at: "2026-12-11T09:16:00+00:00",
  bouts: [{ competition_id: "1", rounds: 5, weight_class: "Lightweight", completed, end_period: completed ? 2 : 0, end_clock: completed ? "3:01" : "-", fighters: [a, b] }],
})

describe("get_ufc_fight_card tool", () => {
  it("returns the card with records, editions, the cheapest ask and links", async () => {
    const out = await runUfcFightCardTool({ supabase: sb(card()) })
    expect(out.status).toBe("ok")
    expect(out.finished).toBe(false)
    const f = (out.bouts as any[])[0].fighters
    expect(f[0]).toMatchObject({ name: "Charles Oliveira", ufc_record: "UFC 25–11–1", ufc_strike_editions: 5, cheapest_aptos_ask_usd: 0.34, cheapest_edition: "/ufc/edition/CHARLES-OLIVEIRA-X", fighter_page: "/ufc/player/charles-oliveira" })
    expect(f[1]).toMatchObject({ name: "Diego Lopes", ufc_strike_editions: 0, fighter_page: null })
    expect((out.bouts as any[])[0].winner).toBeNull()
    expect(out.fighters_with_ufc_strike_moments).toBe(1)
  })
  it("names the winner and the finish once decided", async () => {
    const out = await runUfcFightCardTool({ supabase: sb(card(true, side({ winner: true }), { ...lopes, winner: false })) })
    expect(out.finished).toBe(true)
    expect((out.bouts as any[])[0]).toMatchObject({ winner: "Charles Oliveira", ended: "R2 3:01" })
  })
  it("no card is a successful read, said as such", async () => {
    expect((await runUfcFightCardTool({ supabase: sb(null) })).status).toBe("no_card")
  })
  it("a failed, throwing or malformed read is an error — never no_card", async () => {
    expect((await runUfcFightCardTool({ supabase: sb(null, { message: "boom" }) })).status).toBe("error")
    expect((await runUfcFightCardTool({ supabase: { rpc: async () => { throw new Error("x") } } })).status).toBe("error")
    expect((await runUfcFightCardTool({ supabase: sb({ event_name: "x" }) })).status).toBe("error")
  })
  it("is registered in the concierge: definition, handler, timeout", () => {
    const src = readFileSync("app/api/support-chat/route.ts", "utf8")
    expect(src).toMatch(/name: "get_ufc_fight_card"/)
    expect(src).toMatch(/toolName === "get_ufc_fight_card"/)
    expect(src).toMatch(/get_ufc_fight_card: \d+/)
  })
})
