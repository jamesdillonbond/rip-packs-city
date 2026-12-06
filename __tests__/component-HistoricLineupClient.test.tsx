// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup, waitFor, screen } from "@testing-library/react"

// Fast Break Historic on RPC: a failed read says so (never an empty lineup); nothing synced
// asks for a sync; a lower-bound total says "at least".
import HistoricLineupClient from "@/components/fast-break/HistoricLineupClient"

function respond(body: unknown, ok = true) {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok, status: ok ? 200 : 500, json: async () => body })))
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const legend = (name: string, extra: Record<string, unknown> = {}) =>
  ({ name, rp: 70, pts: 25, reb: 6, ast: 4, stl: 1, blk: 1, fbp: 45, projected: 46.2, fbpIsLowerBound: false, locked: false, ...extra })

describe("HistoricLineupClient", () => {
  it("names a failed read", async () => {
    respond({}, false)
    render(<HistoricLineupClient />)
    await waitFor(() => expect(document.body.textContent).toContain("Couldn't load tonight's Historic lineup"))
  })

  it("asks for a sync when nothing is synced tonight", async () => {
    respond({ dataStatus: "not_synced", date: "2026-11-28" })
    render(<HistoricLineupClient />)
    await waitFor(() => expect(document.body.textContent).toContain("hasn't read tonight's Historic pool"))
  })

  it("asks for a re-sync when the pool is too small", async () => {
    respond({ dataStatus: "pool_too_small", date: "2026-11-28", lineup: null })
    render(<HistoricLineupClient />)
    await waitFor(() => expect(document.body.textContent).toContain("Fewer than five legends are still open"))
  })

  it("renders the lineup, the budget used, and 'at least' for a lower bound", async () => {
    respond({
      dataStatus: "ok", date: "2026-11-28", capturedAt: "2026-11-28T20:00:00Z", poolSize: 45,
      lineup: {
        players: [legend("Damian Lillard", { stl: null, blk: null, fbpIsLowerBound: true, locked: true }), legend("Clyde Drexler"), legend("Bill Walton"), legend("Brandon Roy"), legend("LaMarcus Aldridge")],
        rpUsed: 348, projectedPoints: 225, projectedIsLowerBound: true,
      },
      startedKnown: true, startedCount: 3,
      keepChecks: [{ name: "Allen Iverson", gap: 9.3, breakEvenStlBlk: 3.1 }],
      upgrades: [{ name: "Clyde Drexler", tier: "Rare", pct: 10, rpNow: 76, rpAfter: 72, gain: 4.1 }, { name: "Bill Walton", tier: "Ultimate", pct: 20, rpNow: 70, rpAfter: 56, gain: 2 }],
      saved: { players: [{ name: "Damian Lillard", rp: 70, projected: 41, started: true }], rpUsed: 70, projected: 41, isLowerBound: true },
    })
    render(<HistoricLineupClient />)
    await waitFor(() => expect(screen.getByText(/At least 225 Fast Break Points/)).toBeTruthy())
    expect(document.body.textContent).toContain("348 / 350 Roster Points")
    expect(document.body.textContent).toContain("≥ 46.2")
    expect(document.body.textContent).toContain("card avg 45")
    expect(document.body.textContent).toContain("Damian Lillard · locked in")
    expect(document.body.textContent).toContain("3 legends' games have started")
    expect(document.body.textContent).toContain("Own a Rare Clyde Drexler Moment (−10 %): 76 → 72 RP")
    expect(document.body.textContent).toContain("Own an Ultimate Bill Walton Moment")
    expect(document.body.textContent).toContain("Double-double +5")
    // Synced well over 30 minutes ago: the page says a since-started game isn't reflected.
    expect(document.body.textContent).toContain("a game that has started since then isn't reflected")
    expect(document.body.textContent).toContain("Your saved lineup on Top Shot")
    expect(document.body.textContent).toContain("Allen Iverson: 3.1 a game (RPC's pick is 9.3 points ahead without them)")
    // A lower-bound saved lineup says the gap to RPC's pick is overstated, and how to compare fully.
    expect(document.body.textContent).toContain("any gap to RPC's pick above is overstated")
  })

  it("asks for a fresh sync when the stored pool predates the started flag", async () => {
    respond({ dataStatus: "ok", date: "2026-11-28", poolSize: 5, startedKnown: false, startedCount: 0,
      lineup: { players: [legend("A A"), legend("B B"), legend("C C"), legend("D D"), legend("E E")], rpUsed: 350, projectedPoints: 230, projectedIsLowerBound: false } })
    render(<HistoricLineupClient />)
    await waitFor(() => expect(document.body.textContent).toContain("About 230 Fast Break Points"))
    expect(document.body.textContent).toContain("sync again so it can leave those legends out")
  })

  it("shows finished nights with RPC's projection beside the score, even when tonight isn't synced", async () => {
    respond({
      dataStatus: "not_synced", date: "2026-11-29", trackRecordFailed: false,
      trackRecord: [{ date: "2026-11-28", rank: 310, points: 197.5, winnerPoints: 266, bestPossible: 269.5, projected: 184.1, projectedIsLowerBound: true, legends: [{ name: "Artis Gilmore", points: 51, projected: 39.6 }] }],
    })
    render(<HistoricLineupClient />)
    await waitFor(() => expect(document.body.textContent).toContain("Your finished Historic nights"))
    expect(document.body.textContent).toContain("2026-11-28 · 197.5 pts · 310th")
    expect(document.body.textContent).toContain("RPC projected at least 184.1 · winner 266 · best possible 269.5")
    expect(document.body.textContent).toContain("13.4 more Fast Break Points than RPC projected")
    expect(document.body.textContent).toContain("Artis Gilmore 51 (proj 39.6)")
  })

  it("names a failed finished-nights read", async () => {
    respond({ dataStatus: "not_synced", date: "2026-11-29", trackRecord: [], trackRecordFailed: true })
    render(<HistoricLineupClient />)
    await waitFor(() => expect(document.body.textContent).toContain("finished Historic nights couldn't be loaded"))
  })

  it("says there is no Historic slate tonight instead of asking for a sync that has nothing to read", async () => {
    respond({ dataStatus: "not_synced", date: "2026-12-05", slateTonight: false, nextSlate: "2026-12-06", trackRecord: [], trackRecordFailed: false })
    render(<HistoricLineupClient />)
    await waitFor(() => expect(document.body.textContent).toContain("Top Shot has no Historic slate tonight — the next one is Sun, Dec 6"))
    expect(document.body.textContent).not.toContain("hasn't read tonight's Historic pool")
  })

  it("still asks for a sync when the slate is unknown", async () => {
    respond({ dataStatus: "not_synced", date: "2026-12-05", slateTonight: null, nextSlate: null })
    render(<HistoricLineupClient />)
    await waitFor(() => expect(document.body.textContent).toContain("hasn't read tonight's Historic pool"))
    expect(document.body.textContent).not.toContain("no Historic slate")
  })
})
