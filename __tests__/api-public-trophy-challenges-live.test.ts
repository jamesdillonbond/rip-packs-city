import { describe, it, expect, vi, beforeEach } from "vitest"

// GET /api/public/trophy-challenges/live (2026-12-12).
const state: any = {}
function chain(result: () => any) {
  const c: any = {}
  for (const m of ["select", "eq", "order", "limit", "in", "gte"]) c[m] = () => c
  c.then = (res: any, rej: any) => Promise.resolve(result()).then(res, rej)
  return c
}
vi.mock("@/lib/supabase", () => ({
  supabase: {},
  supabaseAdmin: { from: (t: string) => chain(() => (t === "trophy_challenges" ? state.challenges : t === "giveaway_drops" ? state.drops : t === "editions" ? state.editions : state.offers)) },
}))
import { GET, liveRuleLine, showcaseThumbs } from "@/app/api/public/trophy-challenges/live/route"

const ch = (over: any = {}) => ({ id: "c1", slug: "blazers-legends-3j", title: "Blazers Legends: 3J", is_active: true, starts_at: "2020-01-01T00:00:00Z", ends_at: "2099-01-01T00:00:00Z",
  rules: { player_names: ["CJ McCollum"], team_minimum: { count: 3, team_names: ["Portland Trail Blazers"], label: "his Blazers years" }, card_showcase: [{ thumbnail_url: "https://img/a.png" }, { thumbnail_url: "http://bad" }] }, ...over })

beforeEach(() => {
  state.challenges = { data: [ch()], error: null }
  state.drops = { data: [{ eligible_challenge_id: "c1", status: "sealed" }], error: null }
  state.editions = { data: [], error: null }
  state.offers = { data: [], error: null }
})

describe("live challenges route", () => {
  it("lists open challenges with rule, https showcase and reward", async () => {
    const j = await (await GET()).json()
    expect(j.challenges).toEqual([{ slug: "blazers-legends-3j", title: "Blazers Legends: 3J", rule: "Pin 6 CJ McCollum pieces · 3 from his Blazers years", showcase: ["https://img/a.png"], ends_at: "2099-01-01T00:00:00Z", reward: true, cost: null }])
  })
  it("drops closed / not-started challenges; a failed reward read promises no pack; a failed read is 503", async () => {
    state.challenges = { data: [ch({ ends_at: "2020-02-01T00:00:00Z" }), ch({ slug: "x", id: "c2", starts_at: "2099-01-01T00:00:00Z" })], error: null }
    expect((await (await GET()).json()).challenges).toEqual([])
    state.challenges = { data: [ch()], error: null }
    state.drops = { data: null, error: { message: "boom" } }
    expect((await (await GET()).json()).challenges[0].reward).toBe(false)
    state.challenges = { data: null, error: { message: "down" } }
    expect((await GET()).status).toBe(503)
  })
  it("carries the cheapest full set at confirmed Top Shot asks; a failed price read is no price, never $0", async () => {
    state.editions = { data: ["1:1", "1:2", "1:3", "2:1", "2:2", "2:3"].map((k, i) => ({ external_id: k, team_name: i < 3 ? "Portland Trail Blazers" : "New Orleans Pelicans" })), error: null }
    state.offers = { data: ["1:1", "1:2", "1:3", "2:1", "2:2", "2:3"].map((k, i) => ({ external_id: k, low_ask: 0.25 + i * 0.05 })), error: null }
    expect((await (await GET()).json()).challenges[0].cost).toEqual({ usd: 2.25, short: 0 })
    state.offers = { data: null, error: { message: "down" } }
    const j = await (await GET()).json()
    expect(j.challenges[0].cost).toBeNull()
    expect(j.challenges[0].title).toBe("Blazers Legends: 3J")
  })
  it("rule line and thumbs helpers", () => {
    expect(liveRuleLine({ player_names: ["A", "B"] })).toBeNull()
    expect(liveRuleLine({ player_names: ["Damian Lillard"] })).toBe("Pin 6 Damian Lillard pieces")
    expect(showcaseThumbs(null)).toEqual([])
  })
})
