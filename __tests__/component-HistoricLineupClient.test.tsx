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
  ({ name, rp: 70, pts: 25, reb: 6, ast: 4, stl: 1, blk: 1, fbp: 45, fbpIsLowerBound: false, ...extra })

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
    await waitFor(() => expect(document.body.textContent).toContain("Fewer than five legends"))
  })

  it("renders the lineup, the budget used, and 'at least' for a lower bound", async () => {
    respond({
      dataStatus: "ok", date: "2026-11-28", capturedAt: "2026-11-28T20:00:00Z", poolSize: 45,
      lineup: {
        players: [legend("Damian Lillard", { stl: null, blk: null, fbpIsLowerBound: true }), legend("Clyde Drexler"), legend("Bill Walton"), legend("Brandon Roy"), legend("LaMarcus Aldridge")],
        rpUsed: 348, projectedPoints: 225, projectedIsLowerBound: true,
      },
      saved: { players: [{ name: "Damian Lillard", rp: 70, fbpAtLeast: 41 }], rpUsed: 70, pointsAtLeast: 41 },
    })
    render(<HistoricLineupClient />)
    await waitFor(() => expect(screen.getByText(/At least 225 Fast Break Points/)).toBeTruthy())
    expect(document.body.textContent).toContain("348 / 350 Roster Points")
    expect(document.body.textContent).toContain("≥ 45")
    expect(document.body.textContent).toContain("Your saved lineup on Top Shot")
  })
})
