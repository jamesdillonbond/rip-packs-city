import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { readPinnacleChecklistForConcierge } from "@/lib/concierge/pinnacle-router"

// 2026-11-23: the concierge reads Disney Pinnacle's franchise / character checklists and its three new boards.
// Pins the honesty rules: a failed read is not "owns none"; an unindexed wallet makes ownership unknown; the
// never-sold asks stay outside the headline cost; a Pinnacle squeeze / pack-reality question is pointed at
// Pinnacle's own board, never answered with Top Shot rows.

const base = "https://www.rippackscity.com"
const db = (result: { data: unknown; error: unknown }, seen: unknown[] = []) => ({
  rpc: async (fn: string, args: unknown) => { seen.push({ fn, args }); return result },
})
const payload = {
  total: 3, owned: 1, missing: 2, wallet_cached: true,
  cost_at_ask_usd: 10, priced_at_ask: 1, cost_at_fmv_usd: 5, priced_at_fmv: 1,
  cost_ask_no_fmv_usd: 1_000_000, priced_ask_no_fmv: 0, unpriced: 0,
  pins: [
    { render_id: "A", name: "A", owned_count: 1, cost_usd: 3, cost_source: "ask" },
    { render_id: "B", name: "B", owned_count: 0, cost_usd: 10, cost_source: "ask" },
    { render_id: "C", name: "C", owned_count: 0, cost_usd: 5, cost_source: "fmv" },
  ],
}

describe("readPinnacleChecklistForConcierge", () => {
  it("calls the render-grain function with the kind and lists the most valuable missing pins", async () => {
    const seen: unknown[] = []
    const out = JSON.parse(await readPinnacleChecklistForConcierge(db({ data: payload, error: null }, seen), base, { kind: "franchise", name: "Star Wars™", wallet: "0xabc0000000000001", missingLimit: 5 }))
    expect(seen[0]).toEqual({ fn: "get_pinnacle_checklist", args: { p_kind: "franchise", p_name: "Star Wars™", p_wallet: "0xabc0000000000001" } })
    expect(out.status).toBe("ok")
    expect(out.owned).toBe(1)
    expect(out.most_valuable_missing.map((m: { pin: string }) => m.pin)).toEqual(["B", "C"])
    expect(out.page_url).toBe(`${base}/disney-pinnacle/team/star-wars`)
    expect(out.cost.never_sold_listed_usd).toBe(1_000_000)
    expect(out.how_to_read).toMatch(/never inside the headline/)
  })
  it("an unindexed wallet makes ownership unknown — never 'owns none'", async () => {
    const out = JSON.parse(await readPinnacleChecklistForConcierge(db({ data: { ...payload, wallet_cached: false, owned: 0, missing: 3 }, error: null }), base, { kind: "character", name: "Stitch", wallet: "0xabc0000000000001", missingLimit: 5 }))
    expect(out.wallet_indexed).toBe(false)
    expect(out.owned).toBeNull()
    expect(out.missing).toBeNull()
    expect(out.most_valuable_missing).toEqual([])
    expect(out.page_url).toBe(`${base}/disney-pinnacle/character/stitch`)
  })
  it("a failed read is an error that forbids 'owns none'; a subject with no pins is no_results", async () => {
    const bad = JSON.parse(await readPinnacleChecklistForConcierge(db({ data: null, error: { message: "timeout" } }), base, { kind: "franchise", name: "X", wallet: null, missingLimit: 5 }))
    expect(bad.status).toBe("error")
    expect(bad.message).toMatch(/never say the collector owns none/)
    const none = JSON.parse(await readPinnacleChecklistForConcierge(db({ data: null, error: null }), base, { kind: "franchise", name: "Nobody", wallet: null, missingLimit: 5 }))
    expect(none.status).toBe("no_results")
  })
})

describe("support-chat wiring", () => {
  const src = readFileSync(join(process.cwd(), "app/api/support-chat/route.ts"), "utf8")
  it("get_team_checklist answers Pinnacle from the checklist reader, not 'no teams'", () => {
    const start = src.indexOf('if (toolName === "get_team_checklist")')
    const end = src.indexOf('if (toolName === "get_team_intel")')
    const body = src.slice(start, end)
    expect(body).toContain("readPinnacleChecklistForConcierge(")
    expect(body).not.toContain("Disney Pinnacle has no teams")
  })
  it("get_insight_board knows the three Pinnacle boards and points Pinnacle squeeze / pack-reality at them", () => {
    for (const b of ['pinnacle_pack_reality: "pinnacle-pack-reality"', 'pinnacle_serial_premiums: "pinnacle-serial-premiums"', 'pinnacle_squeeze: "pinnacle-squeeze"']) {
      expect(src).toContain(b)
    }
    expect(src).toMatch(/onPinnacle && \(isSqueeze \|\| path === "pack-reality"\)/)
    expect(src).toMatch(/isMarket && onPinnacle \? "\?collection=disney-pinnacle"/)
  })
})

// 2026-12-06: kind "set" — the set page's checklist, with the per-finish numbers a "lock one finish" reward needs.
describe("readPinnacleChecklistForConcierge — kind set", () => {
  const FULL = "Walt Disney Animation Studios • Winnie the Pooh Gingerbread Vol.1"
  const setDb = (names: string[], result: { data: unknown; error: unknown }, seen: unknown[] = [], lookupError: unknown = null) => ({
    from: () => {
      const b: Record<string, unknown> = {}
      for (const m of ["select", "ilike", "order", "limit"]) b[m] = () => b
      b.then = (resolve: (v: unknown) => void) => resolve({ data: lookupError ? null : names.map((set_name) => ({ set_name })), error: lookupError })
      return b
    },
    rpc: async (fn: string, args: unknown) => { seen.push({ fn, args }); return result },
  })
  const setPayload = {
    ...payload, total: 4,
    pins: [
      { render_id: "S1", name: "Pooh", variant: "Standard", owned_count: 1, cost_usd: 2, cost_source: "ask" },
      { render_id: "S2", name: "Piglet", variant: "Standard", owned_count: 1, cost_usd: 3, cost_source: "ask" },
      { render_id: "G1", name: "Pooh", variant: "Golden", owned_count: 0, cost_usd: 5, cost_source: "ask" },
      { render_id: "G2", name: "Piglet", variant: "Golden", owned_count: 0, cost_usd: 900, cost_source: "ask_no_fmv" },
    ],
  }
  const opts = { kind: "set" as const, name: "Gingerbread Vol.1", wallet: "0xabc0000000000001", missingLimit: 5 }

  it("resolves a short set name to the catalog's full name, reads that, and links the set page", async () => {
    const seen: unknown[] = []
    const out = JSON.parse(await readPinnacleChecklistForConcierge(setDb([FULL, FULL], { data: setPayload, error: null }, seen) as never, base, opts))
    expect(seen[0]).toEqual({ fn: "get_pinnacle_checklist", args: { p_kind: "set", p_name: FULL, p_wallet: "0xabc0000000000001" } })
    expect(out.name).toBe(FULL)
    expect(out.page_url).toBe(`${base}/disney-pinnacle/set/walt-disney-animation-studios-winnie-the-pooh-gingerbread-vol-1`)
    // A completed finish leads; a never-sold pin's ask is counted as not priced, never summed.
    expect(out.by_finish).toEqual([
      { finish: "Standard", designs: 2, designs_held: 2, designs_to_buy: 0, cost_usd: null, not_priced: 0 },
      { finish: "Golden", designs: 2, designs_held: 0, designs_to_buy: 2, cost_usd: 5, not_priced: 1 },
    ])
  })
  it("several matching sets are offered back, none read — never a guess", async () => {
    const seen: unknown[] = []
    const out = JSON.parse(await readPinnacleChecklistForConcierge(setDb(["A • Mugs Vol.1", "A • Mugs Vol.2"], { data: setPayload, error: null }, seen) as never, base, { ...opts, name: "Mugs" }))
    expect(out.status).toBe("ambiguous")
    expect(out.candidates).toEqual(["A • Mugs Vol.1", "A • Mugs Vol.2"])
    expect(seen).toHaveLength(0)
  })
  it("an exact set name wins over longer names that contain it", async () => {
    const seen: unknown[] = []
    await readPinnacleChecklistForConcierge(setDb(["A • Frozen Vol.1", "A • Frozen Vol.10"], { data: setPayload, error: null }, seen) as never, base, { ...opts, name: "Frozen Vol.1" })
    expect((seen[0] as { args: { p_name: string } }).args.p_name).toBe("A • Frozen Vol.1")
  })
  it("no matching set is no_results; a failed lookup is an error, never 'no such set'", async () => {
    expect(JSON.parse(await readPinnacleChecklistForConcierge(setDb([], { data: null, error: null }) as never, base, opts)).status).toBe("no_results")
    const failed = JSON.parse(await readPinnacleChecklistForConcierge(setDb([], { data: null, error: null }, [], { message: "timeout" }) as never, base, opts))
    expect(failed.status).toBe("error")
  })
  it("NO-CHANGE CONTROL: a franchise answer carries no by_finish", async () => {
    const out = JSON.parse(await readPinnacleChecklistForConcierge(db({ data: payload, error: null }), base, { kind: "franchise", name: "Star Wars™", wallet: null, missingLimit: 5 }))
    expect(out.by_finish).toBeUndefined()
  })
})
