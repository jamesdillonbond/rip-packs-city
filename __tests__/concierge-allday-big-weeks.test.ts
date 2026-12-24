import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { readAllDayBigWeeksForConcierge } from "@/lib/concierge/allday-big-weeks"

// 2026-12-24: the concierge reads NFL All Day Big Weeks through the board's own reader. A failed read is an error, a bad
// date is an error, a week not held is not_held, and a named player with no line gets a reason, never a bare empty list.
const raw = (o: Record<string, unknown> = {}) => ({
  week_start: "2026-12-15", espn_id: "e1", player_name: "Ja'Marr Chase", allday_name: "Ja'Marr Chase", position: "WR", team_abbr: "CIN", opp_abbr: "CAR",
  receptions: 8, rec_yds: 126, rec_td: 1, fp_half_ppr: 22.6, def_big_plays: 0, editions: 34, floor_ask: 0.5, floor_external_id: "99",
  sales_before_7d: 7, sales_after_48h: 4, after_complete: true, ...o,
})
const dates = [{ week_start: "2026-12-15", season: 2026, season_type: 2, first_game: "2026-12-17", last_game: "2026-12-21", games: 16, players: 1 }]
const db = (week: any = { data: [raw(), raw({ espn_id: "d", player_name: "T.J. Watt", allday_name: "T.J. Watt", receptions: null, fp_half_ppr: 0, sacks: 3, def_big_plays: 3, tackles: 4 })], error: null }) =>
  ({ from: () => { const q: any = { select: () => q, eq: () => q, order: () => q, limit: async () => ({ data: dates, error: null }), range: async () => week }; return q } }) as never
const read = async (i: any, d = db()) => JSON.parse(await readAllDayBigWeeksForConcierge(d, { limit: 20, ...i }))

describe("concierge — allday_big_weeks", () => {
  it("answers the week by name with the player's line, page, ask and reaction beside everyone's", async () => {
    const a = await read({ player: "chase" })
    expect(a).toMatchObject({ status: "ok", week_name: "Week 15", game_days: "Dec 17–21", url: "/insights/allday-big-weeks?week=2026-12-15" })
    expect(a.rows).toHaveLength(1)
    expect(a.rows[0]).toMatchObject({ line: "8 rec, 126 yds, 1 TD", player_page: "/nfl-all-day/player/ja-marr-chase", cheapest_edition: "/nfl-all-day/edition/99", demand_lift: 2 })
    expect(a.all_players_market).toMatchObject({ before7d: 14, after48h: 8, lift: 2 })
    expect(JSON.stringify(a)).not.toMatch(/confidence|projection/i)
  })
  it("list 'defense' ranks defenders; an unknown list is offense", async () => {
    expect((await read({ list: "defense" })).rows[0].player).toBe("T.J. Watt")
    expect((await read({ list: "biggest" })).ranked_by).toBe("offense")
  })
  it("a named player with no line that week gets a reason", async () => {
    const a = await read({ player: "Brady" })
    expect(a.rows).toEqual([])
    expect(a.player_note).toContain("says nothing about his Moments' sales")
  })
  it("a bad date and a failed read are errors; a week not held is not_held", async () => {
    expect((await read({ date: "Sunday" })).status).toBe("error")
    expect((await read({}, db({ data: null, error: { message: "timeout" } }))).status).toBe("error")
    expect(await read({ date: "2026-08-20" })).toMatchObject({ status: "ok", not_held: true, rows: [] })
  })
  it("the route offers the board and refuses it for another collection", () => {
    const src = readFileSync("app/api/support-chat/route.ts", "utf8")
    expect(src).toMatch(/board: \{ type: "string", enum: \[[^\]]*"allday_big_weeks"[^\]]*\]/)
    const i = src.indexOf('if (toolInput.board === "allday_big_weeks") {')
    expect(i).toBeGreaterThan(0)
    const block = src.slice(i, i + 700)
    expect(block).toContain('getCollectionUuid("nfl-all-day")')
    expect(block).toContain('status: "unsupported_collection"')
  })
})
