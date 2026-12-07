// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { render, cleanup, fireEvent, waitFor, screen } from "@testing-library/react"

// Regular-season Fast Break view. useWarmCache is mocked so each state of
// /api/fast-break/tonight can be rendered directly.
let warm: { data: unknown; loading: boolean; error: unknown } = { data: null, loading: false, error: null }
const refresh = vi.fn()
vi.mock("@/lib/warmup/WarmupContext", () => ({
  useWarmCache: (key: string) => ({ ...warm, dataKey: key, refresh }),
}))

import ThresholdLineupClient from "@/components/fast-break/ThresholdLineupClient"

const props = { walletAddr: "0xabcdef0123456789", runId: "run1", gameDate: "2026-11-27" }

function p(id: string, name: string, extra: Record<string, unknown> = {}) {
  return {
    nbaPlayerId: id, fullName: name, teamAbbr: "POR", proj: { fg3m: 3.4, fg3a: 8.1 },
    injuryStatus: "ACTIVE", remainingUses: 2, totalUses: 2, highestTier: "RARE",
    bestMomentId: `m-${id}`, bestSerial: 42, gameId: "g1", opponentTeamAbbr: "LAL", ...extra,
  }
}

const okData = {
  runName: "Classic Run — Nov 16–29",
  gameDate: "2026-11-27",
  dataStatus: "ok",
  objective: "Combine for 18 3-Pointers Made + 40 3-Pointers Attempted",
  targets: { fg3m: 18, fg3a: 40 },
  lineupSize: 5,
  hasCaptain: true,
  eligibleCount: 40,
  onSlateCount: 12,
  lineup: {
    players: [p("a", "Deni Avdija"), p("b", "Shaedon Sharpe", { remainingUses: null, totalUses: null }), p("c", "Player C"), p("d", "Player D"), p("e", "Player E")],
    captainNbaPlayerId: "a",
    bench: p("f", "Bench Guy"),
    winProbability: 0.83,
    targets: [
      { stat: "fg3m", label: "3-Pointers Made", target: 18, projected: 19.4, probability: 0.88 },
      { stat: "fg3a", label: "3-Pointers Attempted", target: 40, projected: 43.1, probability: 0.94 },
    ],
    serialSum: 210,
  },
  slateBest: { winProbability: 0.97, missing: [{ nbaPlayerId: "z", fullName: "Stephen Curry", teamAbbr: "GSW", reason: "not_owned" }] },
}

beforeEach(() => {
  warm = { data: null, loading: false, error: null }
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, idempotent: false }) }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("ThresholdLineupClient", () => {
  it("shows a loading line, then an outage line that blames us — not the roster — on error", () => {
    const { rerender } = render(<ThresholdLineupClient {...props} />)
    expect(screen.getByText(/Building tonight's lineup/)).toBeTruthy()
    warm = { data: null, loading: false, error: new Error("tonight 500") }
    rerender(<ThresholdLineupClient {...props} />)
    expect(screen.getByText(/problem on our side/)).toBeTruthy()
  })

  it("renders the objective, the odds, both targets, five players with the Captain, and the bench", () => {
    warm = { data: okData, loading: false, error: null }
    render(<ThresholdLineupClient {...props} />)
    expect(screen.getByText("Combine for 18 3-Pointers Made + 40 3-Pointers Attempted")).toBeTruthy()
    expect(screen.getByText("83%")).toBeTruthy()
    expect(screen.getByText("3-Pointers Made")).toBeTruthy()
    expect(screen.getByText("3-Pointers Attempted")).toBeTruthy()
    expect(screen.getByText(/Captain 1.5×/)).toBeTruthy()
    expect(screen.getByText(/Unlimited uses/)).toBeTruthy()
    expect(screen.getByText("Bench Guy")).toBeTruthy()
    expect(screen.getByText(/Stephen Curry/)).toBeTruthy()
    expect(screen.getByText(/not in your collection/)).toBeTruthy()
  })

  it("says the targets are not recorded yet instead of building a lineup without them", () => {
    warm = { data: { ...okData, dataStatus: "targets_unknown", objective: null, lineup: null, slateBest: null }, loading: false, error: null }
    render(<ThresholdLineupClient {...props} />)
    expect(screen.getByText(/haven't been recorded on RPC yet/)).toBeTruthy()
    expect(screen.queryByText("Save this lineup")).toBeNull()
  })

  it("says how many players are short when the roster can't fill five", () => {
    warm = { data: { ...okData, lineup: null, onSlateCount: 3, slateBest: null }, loading: false, error: null }
    render(<ThresholdLineupClient {...props} />)
    expect(screen.getByText(/Only 3 of your players/)).toBeTruthy()
  })

  it("blames started games, not the roster, when tip-off has taken players out", () => {
    warm = { data: { ...okData, lineup: null, onSlateCount: 2, startedGames: 3, startedLeftOut: 6, slateBest: null }, loading: false, error: null }
    render(<ThresholdLineupClient {...props} />)
    expect(screen.getByText(/6 of your players are in games that have already started/)).toBeTruthy()
    expect(screen.queryByText(/None of your players are on tonight's slate/)).toBeNull()
  })

  it("notes the players left out because their game started, beside a lineup", () => {
    warm = { data: { ...okData, startedGames: 2, startedLeftOut: 4 }, loading: false, error: null }
    render(<ThresholdLineupClient {...props} />)
    expect(screen.getByText(/2 of tonight's games have started — 4 of your players in them are left out/)).toBeTruthy()
  })

  it("says how many Moments Top Shot marks not fieldable tonight, and says nothing when none are", () => {
    warm = { data: { ...okData, notFieldable: 195, cardCount: 215 }, loading: false, error: null }
    const { unmount } = render(<ThresholdLineupClient {...props} />)
    expect(screen.getByText(/Top Shot marks 195 of your 215 Moments as not fieldable tonight/)).toBeTruthy()
    unmount()
    warm = { data: { ...okData, notFieldable: 0, cardCount: 215 }, loading: false, error: null }
    render(<ThresholdLineupClient {...props} />)
    expect(screen.queryByText(/not fieldable tonight/)).toBeNull()
  })

  it("shows a Pro night's lineup rule, and names an unreadable one instead of hiding it", () => {
    warm = { data: { ...okData, requirement: "Only Moments with the Rookie Year badge can be fielded.", requirementCount: 1 }, loading: false, error: null }
    const { unmount } = render(<ThresholdLineupClient {...props} />)
    expect(screen.getByText(/Tonight's lineup rule \(Top Shot\): Only Moments with the Rookie Year badge can be fielded\./)).toBeTruthy()
    unmount()
    warm = { data: { ...okData, requirement: null, requirementCount: 2 }, loading: false, error: null }
    render(<ThresholdLineupClient {...props} />)
    expect(screen.getByText(/Top Shot lists 2 lineup rules for this night that RPC couldn't read/)).toBeTruthy()
  })

  it("shows the collector's finished nights beside RPC's pre-tip projection, and a missing projection honestly", () => {
    warm = { data: { ...okData, yourNightsFailed: false, yourNights: [
      { date: "2026-11-28", status: "lost", rank: 580, targets: [{ stat: "ast", label: "Assists", target: 32, actual: 31, projected: 33.5 }], probability: 0.61, counted: [], subIn: { name: "Shai Gilgeous-Alexander", for: "Josh Giddey" }, missingProjection: [] },
      { date: "2026-11-27", status: "lost", rank: null, targets: [{ stat: "fg3m", label: "3-Pointers Made", target: 18, actual: 15, projected: null }], probability: null, counted: [], subIn: null, missingProjection: ["Somebody Else"] },
    ] }, loading: false, error: null }
    render(<ThresholdLineupClient {...props} />)
    expect(screen.getByText("Your finished nights")).toBeTruthy()
    expect(screen.getByText(/Assists 31 \/ 32 \(RPC projected 33.5\) · RPC gave these five 61%/)).toBeTruthy()
    expect(screen.getByText(/Shai Gilgeous-Alexander came in for Josh Giddey/)).toBeTruthy()
    expect(screen.getByText(/No pre-tip projection saved for Somebody Else/)).toBeTruthy()
  })

  it("says a partly-read night's RPC number is left out, instead of showing a one-player projection", () => {
    warm = { data: { ...okData, yourNightsFailed: false, yourNights: [
      { date: "2026-11-27", status: "lost", rank: 664, targets: [{ stat: "fg3m", label: "3-Pointers Made", target: 18, actual: 9, projected: null }], probability: null, counted: ["Luka Dončić"], subIn: null, missingProjection: [], incomplete: true },
    ] }, loading: false, error: null }
    render(<ThresholdLineupClient {...props} />)
    expect(screen.getByText(/Only part of this night's lineup was read from Top Shot/)).toBeTruthy()
    expect(screen.queryByText(/RPC gave these five/)).toBeNull()
  })

  it("tells the collector the run has ended", () => {
    warm = { data: { ...okData, dataStatus: "run_ended", lineup: null, objective: null }, loading: false, error: null }
    render(<ThresholdLineupClient {...props} />)
    expect(screen.getByText(/This run has ended/)).toBeTruthy()
  })

  it("does not claim open slots are being filled when every slot is locked", () => {
    const all = okData.lineup.players.map((p: any) => ({ ...p, locked: true }))
    warm = { data: { ...okData, startedGames: 5, startedLeftOut: 9, lockedInLineup: 5, lineup: { ...okData.lineup, players: all } }, loading: false, error: null }
    render(<ThresholdLineupClient {...props} />)
    expect(screen.queryByText(/fills only your open slots/)).toBeNull()
    expect(screen.getByText(/every slot is set, so there is nothing left to pick/)).toBeTruthy()
  })

  it("says locked players are kept and tags them", () => {
    const locked = { ...okData.lineup.players[0], locked: true }
    warm = { data: { ...okData, startedGames: 2, startedLeftOut: 4, lockedInLineup: 2, lineup: { ...okData.lineup, players: [locked, ...okData.lineup.players.slice(1)] } }, loading: false, error: null }
    render(<ThresholdLineupClient {...props} />)
    expect(screen.getByText(/The 2 already locked in your Top Shot lineup are kept and counted/)).toBeTruthy()
    expect(screen.getAllByText("Locked in").length).toBe(1)
  })

  it("says the bench subs in for a ruled-out starter and tags him in that slot", () => {
    const sub = { ...okData.lineup.players[0], locked: true, subFor: "Josh Giddey" }
    warm = { data: { ...okData, startedGames: 5, startedLeftOut: 9, lockedInLineup: 6, benchSub: { out: "Josh Giddey", sub: sub.fullName }, lineup: { ...okData.lineup, bench: null, players: [sub, ...okData.lineup.players.slice(1)] } }, loading: false, error: null }
    render(<ThresholdLineupClient {...props} />)
    expect(screen.getByText(/Josh Giddey is out, so .* subs in from your bench and is counted in his slot/)).toBeTruthy()
    expect(screen.getByText("Bench · subs in")).toBeTruthy()
    expect(screen.getByText(/For Josh Giddey \(out\)/)).toBeTruthy()
    // okData's other four are not locked here, so open slots remain.
    expect(screen.getByText(/RPC fills only your open slots/)).toBeTruthy()
  })

  it("names a failed saved-lineup read rather than implying nothing is locked", () => {
    warm = { data: { ...okData, startedGames: 2, startedLeftOut: 4, savedLineupFailed: true }, loading: false, error: null }
    render(<ThresholdLineupClient {...props} />)
    expect(screen.getByText(/couldn't read your saved Top Shot lineup/)).toBeTruthy()
  })

  it("saves the lineup with its Captain and confirms", async () => {
    warm = { data: okData, loading: false, error: null }
    render(<ThresholdLineupClient {...props} />)
    fireEvent.click(screen.getByText("Save this lineup"))
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Lineup saved/))
    const body = JSON.parse((fetch as any).mock.calls[0][1].body)
    expect(body.players).toHaveLength(5)
    expect(body.captainNbaPlayerId).toBe("a")
    expect(refresh).toHaveBeenCalled()
  })

  it("surfaces a use-budget refusal from the save route", async () => {
    warm = { data: okData, loading: false, error: null }
    ;(fetch as any).mockResolvedValueOnce({ ok: false, status: 409, json: () => Promise.resolve({ error: "exceeds_use_budget" }) })
    render(<ThresholdLineupClient {...props} />)
    fireEvent.click(screen.getByText("Save this lineup"))
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/exceeds use budget/))
  })

  it("states RPC's own record this run once a night is scored, and says nothing before", () => {
    warm = { data: { ...okData, trackRecord: { scored: 4, cleared: 3, avgPredicted: 0.71, pending: 1 } }, loading: false, error: null }
    const { container, unmount } = render(<ThresholdLineupClient {...props} />)
    expect(container.textContent).toContain("cleared 3 of 4 nights")
    expect(container.textContent).toContain("71% chance on average")
    unmount()
    warm = { data: { ...okData, trackRecord: { scored: 0, cleared: 0, avgPredicted: null, pending: 1 } }, loading: false, error: null }
    expect(render(<ThresholdLineupClient {...props} />).container.textContent).not.toContain("cleared")
  })

  it("says the record failed to load rather than implying there is none", () => {
    warm = { data: { ...okData, trackRecord: null, trackRecordFailed: true }, loading: false, error: null }
    expect(render(<ThresholdLineupClient {...props} />).container.textContent).toContain("record for this run couldn't be loaded")
  })

  it("labels a Pro night and tells the collector to sync when Pro eligibility is unknown", () => {
    warm = { data: { ...okData, dataStatus: "pro_eligibility_unknown", lineup: null, slateBest: null }, loading: false, error: null }
    const { container } = render(<ThresholdLineupClient {...props} mode="pro" />)
    expect(container.textContent).toContain("Pro · Tonight")
    expect(container.textContent).toContain("Sync from Top Shot")
  })

  it("shows the collector's run record from Top Shot, or that it failed — never a made-up zero", () => {
    warm = { data: { ...okData, runRecord: { won: 9, lost: 2, missed: 0, toPlay: 2 } }, loading: false, error: null }
    const { container, unmount } = render(<ThresholdLineupClient {...props} />)
    expect(container.textContent).toContain("Your run on Top Shot: won 9 of 11 nights · 2 to play")
    unmount()
    // Played-but-unscored nights are named as such, never folded into "to play" (12-07).
    warm = { data: { ...okData, runRecord: { won: 1, lost: 3, missed: 0, toPlay: 6, awaitingScore: 3 } }, loading: false, error: null }
    const r1 = render(<ThresholdLineupClient {...props} />)
    expect(r1.container.textContent).toContain("won 1 of 4 nights · 3 awaiting Top Shot's score · 6 to play")
    expect(r1.container.textContent).not.toContain("9 to play")
    r1.unmount()
    warm = { data: { ...okData, runRecord: null, runRecordFailed: true }, loading: false, error: null }
    const r2 = render(<ThresholdLineupClient {...props} />)
    expect(r2.container.textContent).toContain("run record couldn't be loaded")
    expect(r2.container.textContent).not.toContain("won 0")
    r2.unmount()
    warm = { data: { ...okData, runRecord: null }, loading: false, error: null }
    expect(render(<ThresholdLineupClient {...props} />).container.textContent).not.toContain("Your run on Top Shot")
    cleanup()
    warm = { data: { ...okData, runRecord: null, runRecordPartial: true }, loading: false, error: null }
    expect(render(<ThresholdLineupClient {...props} />).container.textContent).toContain("only partly synced")
  })

  it("explains a held player and the two-night trade-off", () => {
    warm = {
      data: {
        ...okData,
        lookahead: {
          date: "2026-11-29", objective: "Combine for 125 Points", tonightProbability: 0.8, tomorrowProbability: 0.71,
          expectedNights: 1.51, greedyExpectedNights: 1.32, held: [{ nbaPlayerId: "x", fullName: "Tyler Herro" }],
        },
      },
      loading: false,
      error: null,
    }
    const text = render(<ThresholdLineupClient {...props} />).container.textContent ?? ""
    expect(text).toContain("Next night · Sunday · Combine for 125 Points")
    expect(text).toContain("Holding Tyler Herro for Sunday")
    expect(text).toContain("1.51 nights won on average, against 1.32")
  })

  it("shows the plan for every remaining night, who tonight saves and for when, and an unplanned night's reason", () => {
    warm = {
      data: {
        ...okData,
        runPlan: {
          nights: [
            { date: "2026-11-27", objective: okData.objective, requirement: null, probability: 0.83, players: [] },
            { date: "2026-12-02", objective: "Combine for 48 Rebounds + 5 Blocks", requirement: null, probability: 0.55,
              players: [{ nbaPlayerId: "j", fullName: "Nikola Jokic", teamAbbr: "DEN" }] },
            { date: "2026-12-08", objective: "Combine for 22 Assists", requirement: null, probability: null, players: [], unplannedReason: "slate_unknown" },
            { date: "2026-12-11", objective: "Combine for 50 Points", requirement: "Only Rare or higher Moments of players under 25 can be fielded.",
              probability: null, players: [], unplannedReason: "rule_unknown" },
          ],
          expectedNights: 8.23, greedyExpectedNights: 8.14, plannedNights: 11,
          held: [{ nbaPlayerId: "j", fullName: "Nikola Jokic", nights: ["2026-12-02"] }],
        },
      },
      loading: false,
      error: null,
    }
    const text = render(<ThresholdLineupClient {...props} />).container.textContent ?? ""
    expect(text).toContain("Your plan for the rest of the run")
    expect(text).toContain("Tonight saves Nikola Jokic (for Wed, Dec 2)")
    expect(text).toContain("8.2 nights won on average")
    expect(text).toContain("48 Rebounds + 5 Blocks · 55%")
    expect(text).toContain("Games not set yet (NBA Cup)")
    expect(text).toContain("couldn't be read — not planned")
    // Tonight is the lineup card above, not a row of the plan.
    expect(text.match(/Fri, Nov 27/g)).toBeNull()
  })
})
