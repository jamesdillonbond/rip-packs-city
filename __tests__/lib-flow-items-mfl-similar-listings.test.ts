import { beforeEach, describe, expect, it, vi } from "vitest"

// readMflSimilarListings (2026-12-11) feeds "Listed now" on MFL Player pages. Three states: a
// failed read is ok:false; a missing or >30 h old census is ok + null (the page says it can't tell
// what is listed — never "nothing is listed"); a fresh census with no rows is ok + [].

type Result = { data?: unknown; error?: { message: string } | null }
const state = vi.hoisted(() => ({ rpc: null as Result | null, walk: null as Result | null, calls: [] as unknown[][] }))

vi.mock("@/lib/supabase", () => {
  const chain = { select: () => chain, order: () => chain, limit: () => Promise.resolve(state.walk ?? { data: [], error: null }) }
  return {
    supabaseAdmin: {
      rpc: (...args: unknown[]) => {
        state.calls.push(args)
        return Promise.resolve(state.rpc ?? { data: [], error: null })
      },
      from: () => chain,
    },
  }
})
vi.mock("@/lib/api/bounded-read", () => ({ boundedRead: (q: PromiseLike<unknown>) => q }))

import { __resetSharedReads } from "@/lib/api/shared-read"
import { readMflSimilarListings } from "@/lib/flow-items/read"

// The walk time is kept in server memory between reads; each test starts without it.
beforeEach(() => __resetSharedReads())

const recent = () => new Date(Date.now() - 2 * 3600_000).toISOString()
const row = (over: Record<string, unknown> = {}) => ({
  listing_id: 1, player_id: 10, name: "A", overall: 70, positions: ["CB"], age: 24, price_usd: "12.5", listed_at: recent(), is_this_player: false, walk_finished_at: recent(), open_in_group: 5, ...over,
})

beforeEach(() => {
  state.rpc = null
  state.walk = null
  state.calls = []
})

describe("readMflSimilarListings", () => {
  it("parses rows, keeps this Player's flag, and carries the group count", async () => {
    state.walk = { data: [{ walk_finished_at: recent() }], error: null }
    state.rpc = { data: [row({ player_id: 99, is_this_player: true }), row({ listing_id: 2 })], error: null }
    const r = await readMflSimilarListings(99, 8)
    expect(state.calls[0]).toEqual(["get_mfl_similar_listings", { p_player_id: 99, p_limit: 8 }])
    expect(r.ok && r.value).toBeTruthy()
    if (!r.ok || !r.value) return
    expect(r.value.openInGroup).toBe(5)
    expect(r.value.rows[0].isThisPlayer).toBe(true)
    expect(r.value.rows[1].priceUsd).toBe(12.5)
  })

  it("a fresh census with no listing in the group is ok + empty rows", async () => {
    state.walk = { data: [{ walk_finished_at: recent() }], error: null }
    const r = await readMflSimilarListings(1)
    expect(r).toMatchObject({ ok: true, value: { rows: [], openInGroup: 0 } })
  })

  it("a stale or missing census is ok + null, never an empty list", async () => {
    state.walk = { data: [{ walk_finished_at: new Date(Date.now() - 31 * 3600_000).toISOString() }], error: null }
    expect(await readMflSimilarListings(1)).toEqual({ ok: true, value: null })
    state.walk = { data: [], error: null }
    expect(await readMflSimilarListings(1)).toEqual({ ok: true, value: null })
  })

  it("a failed read on either half is ok:false, and a malformed row fails the read", async () => {
    state.walk = { data: null, error: { message: "boom" } }
    expect((await readMflSimilarListings(1)).ok).toBe(false)
    state.walk = { data: [{ walk_finished_at: recent() }], error: null }
    state.rpc = { data: null, error: { message: "timeout" } }
    expect((await readMflSimilarListings(1)).ok).toBe(false)
    state.rpc = { data: [row({ price_usd: null })], error: null }
    expect((await readMflSimilarListings(1)).ok).toBe(false)
  })
})
