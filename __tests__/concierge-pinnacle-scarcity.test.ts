// lib/concierge/pinnacle-scarcity.ts (2026-12-24): one pin's copies left, or the pins that lost most of their mint. An
// unknown count stays null, a failed read says so, a miss is a search miss.
import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
import { readPinnacleScarcityForConcierge } from "@/lib/concierge/pinnacle-scarcity"

const MERLIN = { render_id: "LEV1-INKP-MRLN-S6", character_name: "Merlin", variant_type: "Standard", set_name: "Ink and Paint Vol.1", mint_count: 333, burned_count: 242, copies_left: 91, pct_burned: 72.7, scarcity_vs_variant_pct: 65.9, fmv_usd: 72, floor_ask: 80 }
function makeDb(answer: { data?: unknown[] | null; error?: { message: string } | null }) {
  const calls: [string, unknown[]][] = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q: any = { then: (r: (v: unknown) => void) => r({ data: answer.data ?? null, error: answer.error ?? null }) }
  for (const f of ["select", "or", "order", "limit", "eq", "ilike", "lte"]) q[f] = (...a: unknown[]) => { calls.push([f, a]); return q }
  return { calls, from: () => q }
}
const read = async (db: ReturnType<typeof makeDb>, o = {}) => JSON.parse(await readPinnacleScarcityForConcierge(db, "https://x", o))

describe("readPinnacleScarcityForConcierge", () => {
  it("finds one pin by its words and says how many copies are left", async () => {
    const db = makeDb({ data: [MERLIN] })
    const a = await read(db, { pin: "Merlin Ink and Paint" })
    expect(a).toMatchObject({ status: "ok", pin_searched: "Merlin Ink and Paint", pins: [{ pin: "Merlin", minted: 333, burned: 242, copies_left: 91, pct_of_mint_burned: 72.7, url: "https://x/pinnacle/moment/LEV1-INKP-MRLN-S6" }] })
    expect(db.calls.filter(([f]) => f === "or")).toHaveLength(4)
  })
  it.each([["most_burned", "pct_burned"], ["fewest_left", "copies_left"], ["latest", "scarcity_vs_variant_pct"], [undefined, "scarcity_vs_variant_pct"]])("list %s orders by %s", async (list, col) => {
    const db = makeDb({ data: [MERLIN] })
    await read(db, { list, limit: 99 })
    expect(db.calls.find(([f]) => f === "order")![1][0]).toBe(col)
    expect(db.calls.find(([f]) => f === "limit")![1][0]).toBe(25)
  })
  it("an unknown count is null, never 0", async () => {
    const a = await read(makeDb({ data: [{ ...MERLIN, burned_count: null, copies_left: null, pct_burned: null }] }))
    expect(a.pins[0]).toMatchObject({ burned: null, copies_left: null })
  })
  it("a failed read and a miss are told apart", async () => {
    expect(await read(makeDb({ error: { message: "x" } }))).toMatchObject({ status: "error" })
    expect(await read(makeDb({ data: [] }), { pin: "Nobody" })).toMatchObject({ status: "no_results", message: expect.stringMatching(/search miss/) })
  })
})
