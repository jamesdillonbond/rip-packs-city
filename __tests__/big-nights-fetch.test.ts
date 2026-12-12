import { describe, it, expect } from "vitest"

// 2026-12-12: the Big Nights readers against a fake PostgREST builder. A failed date-list read or a failed night read
// is data null (never an empty night); an unknown requested date is notHeld with no night read at all; no date asked
// = the newest night; an empty table is date null (genuinely empty, distinct from failed).

import { fetchBigNights, fetchNight, fetchNightDates } from "@/lib/insights/nba-nights-board"

type Res = { data: any[] | null; error: any }
function fakeDb(answers: Record<string, Res>) {
  const calls: string[] = []
  const db = {
    from: (t: string) => {
      const q: any = {
        select: (_c: string) => q,
        eq: (c: string, v: string) => { calls.push(`${t}:eq:${c}:${v}`); return q },
        order: (c: string, o: { ascending: boolean }) => { calls.push(`${t}:order:${c}:${o.ascending}`); return q },
        limit: (_n: number) => Promise.resolve(answers[t]),
      }
      calls.push(`${t}:from`)
      return q
    },
  }
  return { db, calls }
}
const D = "v_insights_topshot_nba_night_dates"
const N = "v_insights_topshot_nba_nights"
const dates = [{ game_date: "2026-12-11", players: 28, games: 1 }, { game_date: "2026-12-10", players: 337, games: 13 }]
const nightRow = { game_date: "2026-12-11", nba_player_id: "p1", player_name: "A", editions: 3 }

describe("Big Nights readers", () => {
  it("no date asked: the newest night, its rows read by date with a unique tiebreak", async () => {
    const f = fakeDb({ [D]: { data: dates, error: null }, [N]: { data: [nightRow], error: null } })
    const r = await fetchBigNights(f.db as never, null)
    expect(r.data).toMatchObject({ date: "2026-12-11", notHeld: false })
    expect(r.data?.rows).toHaveLength(1)
    expect(f.calls).toContain(`${N}:eq:game_date:2026-12-11`)
    expect(f.calls).toContain(`${N}:order:nba_player_id:true`)
  })
  it("an asked-for date that is not held: notHeld, no rows, and no night read", async () => {
    const f = fakeDb({ [D]: { data: dates, error: null }, [N]: { data: [nightRow], error: null } })
    const r = await fetchBigNights(f.db as never, "2026-12-09")
    expect(r.data).toMatchObject({ date: "2026-12-09", notHeld: true, rows: [] })
    expect(f.calls).not.toContain(`${N}:from`)
  })
  it("a failed date list or a failed night read is data null, never an empty night", async () => {
    const a = await fetchBigNights(fakeDb({ [D]: { data: null, error: { message: "x" } } }).db as never, null)
    expect(a.data).toBeNull()
    const b = await fetchBigNights(fakeDb({ [D]: { data: dates, error: null }, [N]: { data: null, error: { message: "57014" } } }).db as never, null)
    expect(b.data).toBeNull()
    expect(b.error?.message).toBe("57014")
    expect((await fetchNightDates(fakeDb({ [D]: { data: null, error: null } }).db as never)).data).toBeNull()
    expect((await fetchNight(fakeDb({ [N]: { data: null, error: null } }).db as never, "2026-12-10")).data).toBeNull()
  })
  it("an empty table is date null (genuinely empty), not a failure", async () => {
    const r = await fetchBigNights(fakeDb({ [D]: { data: [], error: null } }).db as never, null)
    expect(r).toMatchObject({ data: { date: null, rows: [], notHeld: false }, error: null })
  })
})
