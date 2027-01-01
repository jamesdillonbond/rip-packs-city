import { beforeEach, describe, expect, it, vi } from "vitest"

const st = vi.hoisted(() => ({ calls: [] as string[], answer: {} as Record<string, { data: unknown; error: unknown; count?: number }> }))
vi.mock("@/lib/supabase", () => {
  const chain = (name: string): unknown => {
    let sel = ""
    const q: unknown = new Proxy({}, {
      get: (_t, prop) => {
        if (prop === "then") return (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => {
          st.calls.push(name + (sel ? `?${sel}` : ""))
          return Promise.resolve(st.answer[name] ?? { data: null, error: null }).then(ok, no)
        }
        return (...a: unknown[]) => { if (prop === "select") sel = String(a[0]).slice(0, 20); return q }
      },
    })
    return q
  }
  return { supabaseAdmin: { from: chain, rpc: (fn: string, args: { p_overall?: number }) => chain(args?.p_overall === undefined ? fn : `${fn}:${args.p_overall}`) } }
})

import { JOIN_WITHIN_MS, __resetSharedReads, sharedRead } from "@/lib/api/shared-read"
import { MFL_SHARED_TTL_MS, MFL_WALK_TTL_MS, readMflLastAgeTurn, readMflRatingRarity, readMflSimilarListings, readPlayerAge } from "@/lib/flow-items/read"
import { fetchPaniniEditionOffers } from "@/lib/panini/edition-extras"

const asked = (name: string) => st.calls.filter((c) => c.startsWith(name)).length
beforeEach(() => { __resetSharedReads(); st.calls = []; st.answer = {}; vi.useRealTimers() })

describe("sharedRead", () => {
  const good = (d: unknown) => d === "x"
  it("keeps a good answer until its time is up, per key", async () => {
    vi.useFakeTimers()
    const ask = vi.fn(async () => ({ data: "x", error: null }))
    await Promise.all([sharedRead("a", 1000, ask, good), sharedRead("a", 1000, ask, good)])
    await sharedRead("a", 1000, ask, good)
    expect(ask).toHaveBeenCalledTimes(1)
    await sharedRead("b", 1000, ask, good)
    expect(ask).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1001)
    await sharedRead("a", 1000, ask, good)
    expect(ask).toHaveBeenCalledTimes(3)
  })
  it("never keeps an error, a refused answer or a rejection", async () => {
    const answers = [{ data: "x", error: { message: "boom" } }, { data: null, error: null }]
    for (const a of answers) {
      expect(await sharedRead("k", 1000, async () => a, good)).toBe(a)
      expect((await sharedRead("k", 1000, async () => ({ data: "y", error: null }), good)).data).toBe("y")
    }
    await expect(sharedRead("k", 1000, async () => { throw new Error("socket") }, good)).rejects.toThrow("socket")
    expect((await sharedRead("k", 1000, async () => ({ data: "x", error: null }), good)).data).toBe("x")
  })
  it("a request left hanging is not joined for ever, and finishing late does not drop the newer one", async () => {
    vi.useFakeTimers()
    let finish: (v: { data: unknown; error: null }) => void = () => {}
    const slow = sharedRead("k", 1000, () => new Promise<{ data: unknown; error: null }>((r) => { finish = r }), good)
    await vi.advanceTimersByTimeAsync(JOIN_WITHIN_MS + 1)
    const second = vi.fn(() => new Promise<{ data: unknown; error: null }>(() => {}))
    void sharedRead("k", 1000, second, good)
    await vi.advanceTimersByTimeAsync(0)
    expect(second).toHaveBeenCalledTimes(1)
    finish({ data: "no", error: null })
    await slow
    void sharedRead("k", 1000, second, good)
    await vi.advanceTimersByTimeAsync(0)
    expect(second).toHaveBeenCalledTimes(1) // joined the newer request
  })
})

describe("the MFL answers every Player page shares", () => {
  const WALK = () => new Date(Date.now() - 3600_000).toISOString()
  it("many Players: one season-turn read, one listings-walk read, one read per rating", async () => {
    st.answer = {
      get_mfl_last_age_turn: { data: "2026-12-08T23:47:59+00:00", error: null },
      mfl_player_api: { data: { age: 20, read_at: "2026-12-20T00:00:00Z" }, error: null },
      mfl_open_listings_cache: { data: [{ walk_finished_at: WALK() }], error: null },
      get_mfl_similar_listings: { data: [], error: null },
      "get_mfl_rating_rarity:70": { data: { players_read: 100, at_or_above: 9, same: 2 }, error: null },
      "get_mfl_rating_rarity:71": { data: { players_read: 100, at_or_above: 7, same: 1 }, error: null },
    }
    for (const id of [1, 2, 3]) {
      expect((await readPlayerAge(id)).ok).toBe(true)
      expect((await readMflSimilarListings(id)).ok).toBe(true)
    }
    await readMflLastAgeTurn()
    expect(asked("get_mfl_last_age_turn")).toBe(1)
    expect(asked("mfl_open_listings_cache")).toBe(1)
    expect(asked("mfl_player_api")).toBe(3) // the Player's own facts are read every time
    expect(asked("get_mfl_similar_listings")).toBe(3)
    expect(await readMflRatingRarity(70)).toMatchObject({ value: { atOrAbove: 9 } })
    expect(await readMflRatingRarity(71)).toMatchObject({ value: { atOrAbove: 7 } })
    expect(await readMflRatingRarity(70)).toMatchObject({ value: { overall: 70, atOrAbove: 9 } })
    expect(asked("get_mfl_rating_rarity")).toBe(2)
  })
  it("a failed or empty read is asked again, and is never served twice", async () => {
    st.answer = { get_mfl_last_age_turn: { data: null, error: { message: "x" } }, mfl_open_listings_cache: { data: [], error: null }, get_mfl_similar_listings: { data: [], error: null }, "get_mfl_rating_rarity:70": { data: { players_read: 0, at_or_above: 0, same: 0 }, error: null } }
    expect((await readMflLastAgeTurn()).ok).toBe(false)
    expect(await readMflSimilarListings(1)).toEqual({ ok: true, value: null })
    await readMflRatingRarity(70)
    st.answer.get_mfl_last_age_turn = { data: "2026-12-08T23:47:59+00:00", error: null }
    st.answer.mfl_open_listings_cache = { data: [{ walk_finished_at: WALK() }], error: null }
    st.answer["get_mfl_rating_rarity:70"] = { data: { players_read: 100, at_or_above: 9, same: 2 }, error: null }
    expect(await readMflLastAgeTurn()).toMatchObject({ ok: true, value: "2026-12-08T23:47:59+00:00" })
    expect((await readMflSimilarListings(1)) as { value: unknown }).toMatchObject({ value: { openInGroup: 0 } })
    expect(await readMflRatingRarity(70)).toMatchObject({ value: { playersRead: 100 } })
  })
  it("a walk kept in memory still goes too old on time", async () => {
    vi.useFakeTimers()
    st.answer = { mfl_open_listings_cache: { data: [{ walk_finished_at: new Date(Date.now() - 30 * 3600_000 + 60_000).toISOString() }], error: null }, get_mfl_similar_listings: { data: [], error: null } }
    expect(await readMflSimilarListings(1)).toMatchObject({ value: { rows: [] } })
    await vi.advanceTimersByTimeAsync(61_000)
    expect(await readMflSimilarListings(1)).toEqual({ ok: true, value: null })
    expect(asked("mfl_open_listings_cache")).toBe(1)
  })
  it("the times are minutes, not hours", () => {
    expect(MFL_SHARED_TTL_MS).toBeLessThanOrEqual(10 * 60_000)
    expect(MFL_WALK_TTL_MS).toBeLessThanOrEqual(5 * 60_000)
  })
})

describe("Panini offers", () => {
  it("one request answers both the list and the count; no count is unknown, not zero", async () => {
    st.answer = { panini_card_serials: { data: [{ serial_number: 1, best_offer_usd: 5, owner: "a" }], error: null, count: 14 } }
    expect(await fetchPaniniEditionOffers("e")).toMatchObject({ rows: [{ bestOfferUsd: 5 }], serialsWithOffer: 14 })
    expect(asked("panini_card_serials")).toBe(1)
    delete st.answer.panini_card_serials.count
    const r = await fetchPaniniEditionOffers("e")
    expect(r.rows).toHaveLength(1)
    expect(r.serialsWithOffer).toBeNull()
  })
})
