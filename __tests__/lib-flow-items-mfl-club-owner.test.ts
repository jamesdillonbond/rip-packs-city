import { beforeEach, describe, expect, it, vi } from "vitest"

// readMflClubOwner (2026-12-11): ok + null = no holder recorded (never "nobody owns it"); a failed
// or malformed read is ok:false; an uncounted wallet keeps its numbers null, never 0.

type Result = { data?: unknown; error?: { message: string } | null }
const state = vi.hoisted(() => ({ next: null as Result | null, calls: [] as unknown[][] }))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: { rpc: (...args: unknown[]) => { state.calls.push(args); return Promise.resolve(state.next ?? { data: null, error: null }) } },
}))
vi.mock("@/lib/api/bounded-read", () => ({ boundedRead: (q: PromiseLike<unknown>) => q }))

import { readMflClubOwner } from "@/lib/flow-items/read"

beforeEach(() => { state.next = null; state.calls = [] })

describe("readMflClubOwner", () => {
  it("parses the owner and the wallet's best Players", async () => {
    state.next = { data: { address: "0xabc", checked_at: "2026-12-11T00:00:00Z", source: "sale", username: null, kind: "collector", counted: true, clubs: 2, players: "40", best_overall: 88, top11_avg: "80.5", rated_85_plus: 1, stats_at: null, best: [{ nft_id: 1, name: "A", overall: 88, positions: ["ST"] }, { nft_id: null, overall: 70 }] }, error: null }
    const r = await readMflClubOwner(7)
    expect(state.calls[0]).toEqual(["get_mfl_club_owner", { p_club_id: 7 }])
    expect(r.ok && r.value).toMatchObject({ source: "sale", players: 40, top11Avg: 80.5, best: [{ nft_id: 1 }] })
  })
  it("no holder is ok + null; an uncounted wallet keeps null numbers", async () => {
    expect(await readMflClubOwner(7)).toEqual({ ok: true, value: null })
    state.next = { data: { address: "0xabc", kind: "collector", counted: false, clubs: null, players: null, best: [] }, error: null }
    const r = await readMflClubOwner(7)
    expect(r.ok && r.value && r.value.players).toBeNull()
  })
  it("a failed or malformed read is ok:false", async () => {
    state.next = { data: null, error: { message: "timeout" } }
    expect((await readMflClubOwner(7)).ok).toBe(false)
    state.next = { data: { kind: "collector" }, error: null }
    expect((await readMflClubOwner(7)).ok).toBe(false)
  })
})
