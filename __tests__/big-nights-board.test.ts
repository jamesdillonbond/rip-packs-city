import { describe, it, expect, beforeEach, vi } from "vitest"

// 2026-12-12: /insights/big-nights — every NBA player's box-score line beside his Top Shot market. Pins: a player
// with no Moment has NULL sale counts (never a measured 0) and no player link; a missing ask is null (never $0);
// demand lift is null with no baseline (never a division by zero or an invented multiple); a date ASKED FOR but not
// held answers not_held with no rows — never another night's players; a failed read (either query) is data null and
// the route maps it to the shared 5xx envelope; sorting is stable on the player id.

const state: { result: any; throwErr: Error | null; lastRequested: any } = { result: null, throwErr: null, lastRequested: undefined }

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
vi.mock("@/lib/insights/nba-nights-board", async (orig) => {
  const actual = await orig<typeof import("@/lib/insights/nba-nights-board")>()
  return {
    ...actual,
    fetchBigNights: async (_db: any, requested: string | null) => {
      state.lastRequested = requested
      if (state.throwErr) throw state.throwErr
      return state.result
    },
  }
})

import { GET } from "@/app/api/public/insights/big-nights/route"
import {
  demandLift,
  fetchBigNights as _mocked,
  nightPlayerHref,
  normalizeNightRow,
  parseNightDate,
  parseNightSort,
  sortNight,
  type NightRow,
} from "@/lib/insights/nba-nights-board"

void _mocked
const req = (u: string) => ({ url: u, nextUrl: new URL(u) }) as any
const base = "https://t/api/public/insights/big-nights"

const raw = (o: Record<string, unknown> = {}) => ({
  game_date: "2026-12-10", nba_player_id: "p1", player_name: "Karl-Anthony Towns", topshot_name: "Karl-Anthony Towns",
  team_abbr: "NYK", opp_abbr: "CHA", is_home: true, team_score: 114, opp_score: 103, game_final: true,
  tipoff_at: "2026-12-11T00:30:00Z", starter: true, minutes: "36", pts: "33", reb: "10", ast: "6", stl: "1", blk: "0",
  fg3m: "3", fp_dk: "66.50", editions: 84, listed_editions: 80, floor_ask: "0.17", floor_external_id: "51:1738",
  sales_before_7d: 105, sales_after_24h: 22, after_complete: true, computed_at: "2026-12-12T15:43:00Z", ...o,
})
const row = (o: Record<string, unknown> = {}) => normalizeNightRow(raw(o)) as NightRow

beforeEach(() => {
  state.result = { data: { date: "2026-12-10", dates: [{ game_date: "2026-12-10", players: 2, games: 1, all_final: true, after_complete: true, computed_at: null }], rows: [row(), row({ nba_player_id: "p2", player_name: "Danny Wolf", topshot_name: "Danny Wolf", fp_dk: "51.5", pts: "21", floor_ask: "5.5", sales_before_7d: 0, sales_after_24h: 0 })], notHeld: false }, error: null }
  state.throwErr = null
  state.lastRequested = undefined
})

describe("normalizeNightRow", () => {
  it("parses numbers; a player with no Moment has null sale counts and no player link, never measured zeros", () => {
    const r = row()
    expect(r.pts).toBe(33)
    expect(r.floor_ask).toBe(0.17)
    const none = row({ editions: 0, topshot_name: null, floor_ask: null, floor_external_id: null, sales_before_7d: 0, sales_after_24h: 0 })
    expect(none.sales_before_7d).toBeNull()
    expect(none.sales_after_24h).toBeNull()
    expect(nightPlayerHref(none)).toBeNull()
    expect(nightPlayerHref(r)).toBe("/nba-top-shot/player/karl-anthony-towns")
  })
  it("a zero or missing ask is null (never $0) and drops its edition link", () => {
    const r = row({ floor_ask: "0", floor_external_id: "51:1738" })
    expect(r.floor_ask).toBeNull()
    expect(r.floor_external_id).toBeNull()
  })
  it("a row missing its player id or name is unrenderable and dropped", () => {
    expect(normalizeNightRow(raw({ nba_player_id: null }))).toBeNull()
    expect(normalizeNightRow(raw({ player_name: "" }))).toBeNull()
  })
})

describe("demandLift + sortNight", () => {
  it("lift = 24 h after ÷ the average day before; null with no baseline or no Moment", () => {
    expect(demandLift({ sales_before_7d: 14, sales_after_24h: 6 })).toBe(3)
    expect(demandLift({ sales_before_7d: 0, sales_after_24h: 5 })).toBeNull()
    expect(demandLift({ sales_before_7d: null, sales_after_24h: null })).toBeNull()
  })
  it("sorts each key descending (floor: cheapest first), rows without the key last, ties by player id", () => {
    const a = row({ nba_player_id: "a", fp_dk: "40", pts: "10", floor_ask: "3", sales_before_7d: 7, sales_after_24h: 2 })
    const b = row({ nba_player_id: "b", fp_dk: "50", pts: "30", floor_ask: "1", sales_before_7d: 7, sales_after_24h: 5 })
    const c = row({ nba_player_id: "c", fp_dk: "50", pts: "5", floor_ask: null, sales_before_7d: 0, sales_after_24h: 1 })
    expect(sortNight([a, b, c], "fantasy").map((r) => r.nba_player_id)).toEqual(["b", "c", "a"])
    expect(sortNight([a, b, c], "pts").map((r) => r.nba_player_id)).toEqual(["b", "a", "c"])
    expect(sortNight([a, b, c], "floor").map((r) => r.nba_player_id)).toEqual(["b", "a", "c"])
    expect(sortNight([a, b, c], "lift").map((r) => r.nba_player_id)).toEqual(["b", "a", "c"])
  })
  it("parsers: unknown sort is fantasy; only YYYY-MM-DD is a date", () => {
    expect(parseNightSort("LIFT")).toBe("lift")
    expect(parseNightSort("bogus")).toBe("fantasy")
    expect(parseNightDate("2026-12-10")).toBe("2026-12-10")
    expect(parseNightDate("12/10/2026")).toBeNull()
  })
})

describe("GET /api/public/insights/big-nights", () => {
  it("answers the latest night by default, best line first, with the demand lift and the night list", async () => {
    const res = await GET(req(base))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(state.lastRequested).toBeNull()
    expect(body.meta.date).toBe("2026-12-10")
    expect(body.meta.not_held).toBe(false)
    expect(body.meta.nights[0]).toMatchObject({ date: "2026-12-10", games: 1 })
    expect(body.rows.map((r: any) => r.player_name)).toEqual(["Karl-Anthony Towns", "Danny Wolf"])
    expect(body.rows[0].demand_lift).toBe(1.5)
    // a baseline of zero is no number, never Infinity or 0
    expect(body.rows[1].demand_lift).toBeNull()
    expect(res.headers.get("cache-control")).toContain("s-maxage=600")
  })
  it("a malformed date is a 400, never the latest night under a wrong label", async () => {
    const res = await GET(req(`${base}?date=last-night`))
    expect(res.status).toBe(400)
  })
  it("a date asked for but not held is not_held with no rows — never another night's players", async () => {
    state.result = { data: { date: "2026-12-09", dates: [], rows: [], notHeld: true }, error: null }
    const body = await (await GET(req(`${base}?date=2026-12-09`))).json()
    expect(state.lastRequested).toBe("2026-12-09")
    expect(body.meta).toMatchObject({ date: "2026-12-09", not_held: true, total_rows: 0 })
    expect(body.rows).toEqual([])
  })
  it("player search is accent-blind; sort and limit apply; truncation is reported", async () => {
    const body = await (await GET(req(`${base}?player=WOLF&sort=pts&limit=5`))).json()
    expect(body.rows.map((r: any) => r.player_name)).toEqual(["Danny Wolf"])
    const cut = await (await GET(req(`${base}?limit=1`))).json()
    expect(cut.meta).toMatchObject({ total_rows: 2, returned_rows: 1, truncated: true })
  })
  it("a failed read (error or throw) is the shared 5xx envelope, never an empty night", async () => {
    state.result = { data: null, error: { message: "timeout" } }
    const res = await GET(req(base))
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect((await res.json()).rows).toBeUndefined()
    state.throwErr = new Error("boom")
    expect((await GET(req(base))).status).toBeGreaterThanOrEqual(500)
  })
})
