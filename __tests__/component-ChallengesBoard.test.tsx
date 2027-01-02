// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import ChallengesBoard from "@/components/challenges/ChallengesBoard"
import type { ChallengeRow } from "@/lib/challenges/board"

vi.mock("@/lib/telemetry/track", () => ({ track: vi.fn() }))
const own = vi.hoisted(() => ({ wallet: null as string | null }))
vi.mock("@/lib/hooks/useOwnFlowWallet", () => ({ useOwnFlowWallet: () => ({ wallet: own.wallet, loading: false }) }))

const row = (over: Partial<ChallengeRow> = {}): ChallengeRow => ({
  challengeId: "c1", slug: "tsq-1", name: "Complete Mojo", challengeType: "set_locking", endsAt: "2099-01-05T04:00:00Z",
  rewardKind: "other", rewardLabel: "Standard", rewardTiers: [{ label: "Omega /1", cap: 1, claimed: 1 }, { label: "Standard", cap: null, claimed: null }],
  totalRewardAllocation: null, completedCount: 3, totalRequired: 10, totalSlots: 10, momentsRequired: 10, momentsHeld: 0,
  missingCount: 10, unresolvedSlots: 0, completionPct: 0, costToComplete: 1793, rewardValue: null, netEv: null, worthIt: null, ...over,
})
const json = (body: unknown, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => body } as Response)
const fetchMock = vi.fn()
/** "Has this wallet been read?", asked as each check starts (askWalletRead, 2027-01-01). Its own mock: fetchMock answers in order. */
const readCheck = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  readCheck.mockReset().mockImplementation(() => json({ wallet: null, reads: null, unfinished: null }))
  own.wallet = null
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => (String(url).startsWith("/api/public/queue-wallet") ? readCheck : fetchMock)(url, init))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const check = (who: string) => {
  fireEvent.change(screen.getByLabelText("Top Shot username or wallet address"), { target: { value: who } })
  fireEvent.click(screen.getByRole("button", { name: "Check my progress" }))
}

describe("ChallengesBoard", () => {
  it("shows the reward left, not the one already won, and how many finished", () => {
    render(<ChallengesBoard challenges={[row()]} />)
    expect(screen.getByText("Reward for finishing now").nextSibling?.textContent).toBe("Standard")
    expect(screen.getByText("Omega /1: 1 of 1 claimed")).toBeTruthy()
    expect(screen.getByText(/3 finished/)).toBeTruthy()
    expect(screen.getByText("$1,793.00")).toBeTruthy()
  })

  it("never prints '0 finished' (the feed sends 0 before anyone claims)", () => {
    render(<ChallengesBoard challenges={[row({ completedCount: 0 })]} />)
    expect(document.body.textContent).not.toMatch(/0 finished/)
  })

  it("a wallet's own cost and progress replace the whole-challenge cost", async () => {
    fetchMock.mockReturnValue(json({ walletIndexed: true, challenges: [row({ ownedCount: 4, momentsHeld: 4, missingCount: 6, costToComplete: 610 })] }))
    render(<ChallengesBoard challenges={[row()]} />)
    check("somebody")
    await screen.findByText("Left for this wallet")
    expect(fetchMock.mock.calls[0][0]).toBe("/api/topshot/challenges?wallet=somebody")
    expect(screen.getByText("$610.00")).toBeTruthy()
    expect(screen.getByText("4 of 10")).toBeTruthy()
  })

  it("a signed-in reader's own wallet is checked on arrival, once, and called theirs; signed out asks nothing", async () => {
    render(<ChallengesBoard challenges={[row()]} />)
    expect(fetchMock).not.toHaveBeenCalled()
    cleanup()
    own.wallet = "0xbd94cade097e50ac"
    fetchMock.mockReturnValue(json({ walletIndexed: true, challenges: [row({ ownedCount: 4, momentsHeld: 4, missingCount: 6, costToComplete: 610 })] }))
    const { rerender } = render(<ChallengesBoard challenges={[row()]} />)
    await screen.findByText(/Showing what your wallet still needs/)
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(["/api/topshot/challenges?wallet=0xbd94cade097e50ac"])
    expect(readCheck.mock.calls[0][0]).toBe("/api/public/queue-wallet?wallet=0xbd94cade097e50ac")
    // another wallet replaces it, and the own one does not come back
    check("somebody")
    await screen.findByText(/Showing what somebody still needs/)
    own.wallet = "0x0000000000000001"
    rerender(<ChallengesBoard challenges={[row()]} />)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("a failed check says nothing about the wallet and leaves the cards as they were", async () => {
    fetchMock.mockReturnValue(json({ error: "x" }, 503))
    render(<ChallengesBoard challenges={[row()]} />)
    check("somebody")
    await screen.findByText(/says nothing about what it holds/)
    expect(screen.queryByText("Left for this wallet")).toBeNull()
    expect(screen.getByText("$1,793.00")).toBeTruthy()
  })

  it("a wallet RPC has never read is not shown as holding 0", async () => {
    fetchMock.mockReturnValue(json({ walletIndexed: false, challenges: [row()] }))
    render(<ChallengesBoard challenges={[row()]} />)
    check("0xbd94cade097e50ac")
    await screen.findByText(/has no Top Shot Moments on file that count here/)
    expect(document.body.textContent).not.toMatch(/Collection tab/) // the note above reads it; no errand
    expect(screen.queryByText("This wallet holds")).toBeNull()
  })

  it("names an unknown username and a mistyped address apart", async () => {
    render(<ChallengesBoard challenges={[row()]} />)
    fetchMock.mockReturnValueOnce(json({ code: "unknown_username" }, 404))
    check("ghost")
    await screen.findByText(/doesn't know that username/)
    fetchMock.mockReturnValueOnce(json({ code: "invalid_wallet" }, 400))
    check("0x12")
    await screen.findByText(/isn't a Top Shot username or a 0x wallet/)
  })

  it("opens into the Moments, a few at first, each linked; a failed list offers a retry", async () => {
    render(<ChallengesBoard challenges={[row()]} />)
    fetchMock.mockReturnValueOnce(json({ error: "x" }, 500))
    fireEvent.click(screen.getByRole("button", { name: "See the Moments" }))
    await screen.findByText(/Couldn't load this challenge's list/)
    const slots = Array.from({ length: 10 }, (_, i) => ({
      slotOrder: i + 1, label: `Player ${i + 1}`, targetCount: 1, haveCount: 0, lockedCount: 0, slotCost: i + 1, filled: false, eligibleCount: 1,
      picks: [{ externalId: `295:${i}`, playerName: `Player ${i + 1}`, setName: "Mojo", printing: "Standard", lowAsk: i + 1 }],
    }))
    fetchMock.mockReturnValueOnce(json({ description: "Lock one of each.", costToComplete: 55, slots }))
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByText("Player 1")
    expect(screen.queryByText("Player 9")).toBeNull()
    expect(screen.getAllByRole("link", { name: "Mojo · Standard" })[0].getAttribute("href")).toBe("/nba-top-shot/edition/295%3A0")
    fireEvent.click(screen.getByRole("button", { name: "Show all 10" }))
    expect(screen.getByText("Player 10")).toBeTruthy()
  })

  it("a held Moment that is not locked is named: only locked ones count", async () => {
    fetchMock.mockReturnValueOnce(json({ walletIndexed: true, challenges: [row({ ownedCount: 10, momentsHeld: 10, missingCount: 0, costToComplete: 0 })] }))
    render(<ChallengesBoard challenges={[row()]} />)
    check("somebody")
    await screen.findByText("Nothing to buy")
    fetchMock.mockReturnValueOnce(json({ walletIndexed: true, slots: [
      { slotOrder: 1, label: "A", targetCount: 1, haveCount: 1, lockedCount: 0, filled: true, eligibleCount: 1 },
      { slotOrder: 2, label: "B", targetCount: 1, haveCount: 1, lockedCount: 1, filled: true, eligibleCount: 1 },
    ] }))
    fireEvent.click(screen.getByRole("button", { name: "See what's missing" }))
    await screen.findByText("Held, not all locked")
    expect(screen.getByText("Held and locked")).toBeTruthy()
    await waitFor(() => expect(fetchMock.mock.calls[1][0]).toContain("wallet=somebody"))
  })
})
