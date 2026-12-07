import { describe, it, expect } from "vitest"
import { scoreUserNight, scorePrediction, summarizeRunRecord, summarizeTrackRecord, type BoxLine, type GameState, type PredictedPick } from "@/lib/fast-break/track-record"

// Fast Break track record scoring: three states (pending until every game is final WITH box
// rows), Captain 1.5×, the bench replaces a starter who sat, and a sub never takes the bonus.

const pick = (id: string, extra: Partial<PredictedPick> = {}): PredictedPick => ({
  id, name: id, team: "POR", gameId: "g1", captain: false, bench: false, ...extra,
})
const final: Map<string, GameState> = new Map([["g1", { final: true, hasBoxRows: true }]])
const line = (pts: number, didPlay = true): BoxLine => ({ didPlay, pts })

describe("scorePrediction", () => {
  const picks = [pick("a", { captain: true }), pick("b"), pick("c"), pick("d"), pick("e"), pick("f", { bench: true })]

  it("is pending — not a miss — while a game is not final", () => {
    const r = scorePrediction(picks, { pts: 100 }, new Map(), new Map([["g1", { final: false, hasBoxRows: false }]]))
    expect(r).toEqual({ state: "pending", reason: "game_not_final" })
  })

  it("is pending when a final game has no box-score rows yet (an absent read is not a DNP)", () => {
    const r = scorePrediction(picks, { pts: 100 }, new Map(), new Map([["g1", { final: true, hasBoxRows: false }]]))
    expect(r).toEqual({ state: "pending", reason: "box_score_missing" })
  })

  it("counts the Captain 1.5× and clears at exactly the target", () => {
    const box = new Map([["a", line(20)], ["b", line(20)], ["c", line(20)], ["d", line(20)], ["e", line(10)], ["f", line(30)]])
    // 1.5×20 + 20 + 20 + 20 + 10 = 100
    const r = scorePrediction(picks, { pts: 100 }, box, final)
    expect(r).toMatchObject({ state: "scored", cleared: true, totals: { pts: 100 }, benchUsed: false })
  })

  it("misses one point under the target", () => {
    const box = new Map([["a", line(20)], ["b", line(20)], ["c", line(20)], ["d", line(20)], ["e", line(9)]])
    expect(scorePrediction(picks, { pts: 100 }, box, final)).toMatchObject({ state: "scored", cleared: false, totals: { pts: 99 } })
  })

  it("subs the bench in for a starter who sat, at 1× even when the Captain sat", () => {
    const box = new Map([["a", line(0, false)], ["b", line(20)], ["c", line(20)], ["d", line(20)], ["e", line(10)], ["f", line(30)]])
    const r = scorePrediction(picks, { pts: 100 }, box, final)
    expect(r).toMatchObject({ state: "scored", cleared: true, totals: { pts: 100 }, benchUsed: true })
    if (r.state === "scored") expect(r.used).toEqual(["f", "b", "c", "d", "e"])
  })

  it("treats a pick with no row in a final, box-scored game as not playing", () => {
    const box = new Map([["b", line(20)], ["c", line(20)], ["d", line(20)], ["e", line(10)]])
    const r = scorePrediction(picks, { pts: 100 }, box, final)
    expect(r).toMatchObject({ state: "scored", cleared: false, totals: { pts: 70 }, benchUsed: false })
  })
})

describe("summarizeTrackRecord", () => {
  it("averages the predicted chance over scored nights only, and reports no average with none scored", () => {
    expect(summarizeTrackRecord([
      { predicted_p: 0.8, cleared: true }, { predicted_p: "0.6", cleared: false }, { predicted_p: 0.9, cleared: null },
    ])).toEqual({ scored: 2, cleared: 1, avgPredicted: 0.7, pending: 1 })
    expect(summarizeTrackRecord([{ predicted_p: 0.9, cleared: null }]).avgPredicted).toBeNull()
  })
})

describe("summarizeRunRecord", () => {
  it("counts nights won, lost, missed and still to play from the synced Top Shot chips", () => {
    const rows = ["won", "won", "lost", "won", "missed", "open", "upcoming"].map(status => ({ status }))
    expect(summarizeRunRecord(rows)).toEqual({ won: 3, lost: 1, missed: 1, toPlay: 2, awaitingScore: 0 })
  })
  it("does not count a LIVE night — played, not yet scored by Top Shot — as still to play", () => {
    // 12-07: Dec 4-6 sat at LIVE three days on; "9 to play" counted three nights already locked.
    const rows = ["lost", "won", "live", "live", "live", "open", "upcoming"].map(status => ({ status }))
    const r = summarizeRunRecord(rows)
    expect(r?.toPlay).toBe(2)
    expect(r?.awaitingScore).toBe(3)
  })
  it("is null when fewer nights are synced than the run has — a short record is not the record", () => {
    expect(summarizeRunRecord([{ status: "won" }, { status: "lost" }], 13)).toBeNull()
    expect(summarizeRunRecord([{ status: "won" }, { status: "lost" }], 2)).toEqual({ won: 1, lost: 1, missed: 0, toPlay: 0, awaitingScore: 0 })
  })
  it("is null — not a 0-win record — when nothing has been synced", () => {
    expect(summarizeRunRecord([])).toBeNull()
  })
})

describe("scoreUserNight (the collector's own finished night, 2026-11-29)", () => {
  // 11-28 Classic, as Top Shot showed it: SGA came in for Giddey; 31 assists against 32.
  const result = {
    date: "2026-11-28", status: "lost" as const, rank: 580, totals: { Assists: 31 },
    players: [
      { name: "Shai Gilgeous-Alexander", bench: false, sub_for: "Josh Giddey", not_needed: false, nba_player_id: "sga" },
      { name: "Trae Young", bench: false, sub_for: null, not_needed: false, nba_player_id: "trae" },
      { name: "Andrew Nembhard", bench: false, sub_for: null, not_needed: false, nba_player_id: "nem" },
      { name: "Alperen Şengün", bench: false, sub_for: null, not_needed: false, nba_player_id: "sen" },
      { name: "Fred VanVleet", bench: false, sub_for: null, not_needed: false, nba_player_id: "fvv" },
    ],
  }
  const snaps = new Map<string, Record<string, number>>([
    ["sga", { ast: 5.06 }], ["trae", { ast: 9.02 }], ["nem", { ast: 6.92 }], ["sen", { ast: 7.11 }], ["fvv", { ast: 5.39 }],
  ])

  it("scores the five who counted against the pre-tip projection and Top Shot's own total", () => {
    const n = scoreUserNight(result, { ast: 32 }, snaps as any)
    expect(n.targets).toEqual([{ stat: "ast", label: "Assists", target: 32, actual: 31, projected: 33.5 }])
    expect(n.probability).toBeGreaterThan(0.5)
    expect(n.probability).toBeLessThan(0.75)
    expect(n.subIn).toEqual({ name: "Shai Gilgeous-Alexander", for: "Josh Giddey" })
    expect(n.missingProjection).toEqual([])
  })

  it("leaves RPC's number out (not a guess) when a counted player has no pre-tip snapshot, and ignores an unused bench", () => {
    const withBench = { ...result, players: [...result.players, { name: "Bench Guy", bench: true, sub_for: null, not_needed: true, nba_player_id: "b" }] }
    const partial = new Map(snaps); partial.delete("sen")
    const n = scoreUserNight(withBench, { ast: 32 }, partial as any)
    expect(n.probability).toBeNull()
    expect(n.targets[0].projected).toBeNull()
    expect(n.targets[0].actual).toBe(31)
    expect(n.missingProjection).toEqual(["Alperen Şengün"])
    expect(n.counted).not.toContain("Bench Guy")
  })

  it("never scores a partial read as the lineup (11-29 11:24 AM PT: one player kept on two-stat nights)", () => {
    const one = { ...result, players: [result.players[0]] }
    const n = scoreUserNight(one, { ast: 32 }, snaps as any)
    expect(n.incomplete).toBe(true)
    expect(n.probability).toBeNull()
    expect(n.targets[0].projected).toBeNull()
    expect(n.targets[0].actual).toBe(31)
  })
})
