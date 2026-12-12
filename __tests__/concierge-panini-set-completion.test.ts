import { describe, it, expect } from "vitest"
import { readPaniniSetCompletionForConcierge } from "@/lib/concierge/panini-boards"

/**
 * get_set_completion_cost / get_cheapest_sets_to_complete on a Panini page (2026-10-26).
 * The ranking is filtered and ordered SERVER-side (one collector has 2,712 set rows, past
 * PostgREST's 1,000-row clamp), costs with an unpriced missing edition are FLOORS, and a
 * failed read is never "no sets in progress".
 */

type Call = { m: string; a: unknown[] }
function db(result: { data: unknown; error: unknown }) {
  const calls: Call[] = []
  const chain: any = {}
  for (const m of ["gt", "ilike", "order", "range"]) {
    chain[m] = (...a: unknown[]) => { calls.push({ m, a }); return chain }
  }
  chain.then = (resolve: (v: unknown) => unknown) => resolve(result)
  return {
    calls,
    rpc: (name: string, args: unknown) => { calls.push({ m: "rpc", a: [name, args] }); return chain },
  }
}
const ROW = {
  product_set_id: 2332, product_name: "2026 Panini NFT Prizm World Cup", sport: "Soccer", set_name: "Base Prizms Gold",
  editions_seen: 40, players_seen: 40, owned: 38, missing: 2, missing_asked: 1, missing_unasked: 1,
  cost_usd: 120, max_missing_ask_usd: 120, owner_last_seen_at: "2026-10-26T10:00:00Z", fmv_confidence: "HIGH",
}

describe("readPaniniSetCompletionForConcierge", () => {
  it("adds players held and rank among holders per set (2026-12-11); a failed rank read says so and states no rank", async () => {
    const rankRes = { data: [{ set_name: "Base Prizms Gold", players: 40, owned_players: 39, rank: 2, holders: 17 }], error: null as unknown }
    const make = (rk: { data: unknown; error: unknown }) => {
      const base = db({ data: [ROW], error: null })
      const rpc = base.rpc
      return { ...base, rpc: (name: string, args: unknown) => (name === "get_panini_set_ranks" ? { then: (res: (v: unknown) => unknown) => res(rk) } : rpc(name, args)) }
    }
    let r = JSON.parse(await readPaniniSetCompletionForConcierge(make(rankRes), "https://x", { username: "Spinotron" }))
    expect(r.sets[0]).toMatchObject({ players_in_set: 40, players_held: 39, rank_among_holders: 2, holders: 17 })
    expect(String(r.rank_note)).toMatch(/floors/)
    r = JSON.parse(await readPaniniSetCompletionForConcierge(make({ data: null, error: { message: "timeout" } }), "https://x", { username: "Spinotron" }))
    expect(r.sets[0].rank_among_holders).toBeUndefined()
    expect(String(r.rank_note)).toMatch(/do not state a rank/)
  })

  it("adds sets completed / one player away with the missing player (2026-12-11 evening); a failed read states no count", async () => {
    const make = (oa: { data: unknown; error: unknown }) => {
      const base = db({ data: [ROW], error: null })
      const rpc = base.rpc
      return { ...base, rpc: (name: string, args: unknown) => (name === "get_panini_one_away_sets" ? { then: (res: (v: unknown) => unknown) => res(oa) } : rpc(name, args)) }
    }
    const OA = { completed: 17, one_away: 10, sets_held: 462, computed_at: null, sets: [
      { product_set_id: 1733, set_name: "Base Prizms Blue", set_slug: "p1733-base-prizms-blue", product_name: "2022 WC", cards: 9, holders: 175, completers: 27, player_name: "Lionel Messi", edition_external_id: "packcard-1733_1_2_7" },
    ] }
    let r = JSON.parse(await readPaniniSetCompletionForConcierge(make({ data: OA, error: null }), "https://x", { username: "Spinotron" }))
    expect(r.completion_summary).toMatchObject({ sets_completed: 17, sets_one_player_away: 10 })
    expect(r.completion_summary.one_player_away[0]).toEqual({ set: "Base Prizms Blue", product: "2022 WC", players_in_set: 9, missing_player: "Lionel Messi", set_url: "https://x/panini-blockchain/set/p1733-base-prizms-blue" })
    r = JSON.parse(await readPaniniSetCompletionForConcierge(make({ data: null, error: { message: "timeout" } }), "https://x", { username: "Spinotron" }))
    expect(r.completion_summary.status).toBe("unavailable")
    expect(r.completion_summary.sets_completed).toBeUndefined()
  })

  it("filters to sets in progress and orders server-side: fully priced first, then cheapest", async () => {
    const d = db({ data: [ROW], error: null })
    const r = JSON.parse(await readPaniniSetCompletionForConcierge(d, "https://x", { username: "Spinotron", limit: 3 }))
    expect(r.status).toBe("ok")
    const ms = d.calls.map((c) => c.m)
    expect(d.calls[0].a).toEqual(["panini_set_progress_all", { p_username: "Spinotron" }])
    expect(d.calls.filter((c) => c.m === "gt").map((c) => c.a[0])).toEqual(["owned", "missing"])
    expect(d.calls.filter((c) => c.m === "order").map((c) => c.a[0])).toEqual(["missing_unasked", "cost_usd", "missing", "product_set_id", "set_name"])
    expect(d.calls.find((c) => c.m === "range")!.a).toEqual([0, 2])
    expect(ms).not.toContain("ilike")
  })
  it("a cost with a missing edition that has no ask is a FLOOR, and links the Sets tab for that product and username", async () => {
    const d = db({ data: [ROW], error: null })
    const r = JSON.parse(await readPaniniSetCompletionForConcierge(d, "https://x", { username: "spinotron" }))
    expect(r.sets[0].cost_is_floor).toBe(true)
    expect(r.sets[0].missing_without_ask).toBe(1)
    expect(r.sets[0].sets_tab_url).toBe("https://x/panini-blockchain/sets?username=spinotron&product=2332")
    expect(String(r.how_to_read)).toMatch(/floor/)
    expect(JSON.stringify(r)).not.toMatch(/HIGH|confidence/)
  })
  it("a named set is matched by set name, with LIKE wildcards in the input escaped", async () => {
    const d = db({ data: [ROW], error: null })
    await readPaniniSetCompletionForConcierge(d, "https://x", { username: "spinotron", setName: "100%_Gold" })
    expect(d.calls.find((c) => c.m === "ilike")!.a).toEqual(["set_name", "%100\\%\\_Gold%"])
  })
  it("a failed read is an error that forbids 'no sets in progress'; an empty read says RPC hasn't SEEN one", async () => {
    let r = JSON.parse(await readPaniniSetCompletionForConcierge(db({ data: null, error: { message: "timeout" } }), "https://x", { username: "spinotron" }))
    expect(r.status).toBe("error")
    expect(String(r.message)).toMatch(/never say this collector has no sets in progress/)
    r = JSON.parse(await readPaniniSetCompletionForConcierge(db({ data: [], error: null }), "https://x", { username: "spinotron" }))
    expect(r.status).toBe("no_results")
    expect(String(r.message)).toMatch(/does NOT mean they own nothing/)
  })
  it("a malformed username is refused without a read", async () => {
    const d = db({ data: [], error: null })
    const r = JSON.parse(await readPaniniSetCompletionForConcierge(d, "https://x", { username: "0x0b2a3299cc857e29<>" }))
    expect(r.status).toBe("bad_username")
    expect(d.calls).toHaveLength(0)
  })
})
