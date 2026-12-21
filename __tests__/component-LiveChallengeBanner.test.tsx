// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, waitFor, cleanup } from "@testing-library/react"

// The "Live now" challenge banner (2026-12-12). Renders a live challenge with its rule, showcase art,
// the reward line only when a reward exists, and a link to the board; renders NOTHING on a failed or
// empty read.
const track = vi.fn()
vi.mock("@/lib/telemetry/track", () => ({ track: (...a: unknown[]) => track(...a) }))
import LiveChallengeBanner, { parseLive, parseNeeds, needsLine, fullSetLine, fmtCost } from "@/components/challenges/LiveChallengeBanner"

const live = { slug: "blazers-legends-3j", title: "Blazers Legends: 3J", rule: "Pin 6 CJ McCollum pieces · 3 from his Blazers years", showcase: ["https://img/a.png", "https://img/b.png"], ends_at: null, reward: true }

beforeEach(() => { cleanup(); track.mockReset() })

describe("LiveChallengeBanner", () => {
  it("shows the live challenge with rule, art, reward line and a board link", async () => {
    global.fetch = vi.fn(async () => new Response(JSON.stringify({ challenges: [live] }), { status: 200 })) as any
    const { container } = render(<LiveChallengeBanner surface="home" />)
    await waitFor(() => expect(screen.getByText("Blazers Legends: 3J")).toBeTruthy())
    expect(screen.getByText(/Pin 6 CJ McCollum pieces · 3 from his Blazers years\. Top Shot Moments and Panini cards both count\. Every finisher gets a reward pack\./)).toBeTruthy()
    expect(container.querySelectorAll("img")).toHaveLength(2)
    const a = screen.getByText("Enter free →") as HTMLAnchorElement
    expect(a.getAttribute("href")).toBe("/trophy-challenges/blazers-legends-3j")
    a.click()
    expect(track).toHaveBeenCalledWith("live-challenge-banner-click", { surface: "home", challenge: "blazers-legends-3j" })
  })
  it("on the dashboard the button says where it goes; no reward → no promise", async () => {
    global.fetch = vi.fn(async () => new Response(JSON.stringify({ challenges: [{ ...live, reward: false, showcase: [], rule: null }] }), { status: 200 })) as any
    render(<LiveChallengeBanner surface="dashboard" />)
    await waitFor(() => expect(screen.getByText("Go to the challenge →")).toBeTruthy())
    expect(screen.queryByText(/reward pack/)).toBeNull()
  })
  it("renders nothing on a failed or empty read", async () => {
    global.fetch = vi.fn(async () => new Response("x", { status: 503 })) as any
    const { container } = render(<LiveChallengeBanner surface="home" />)
    await new Promise((r) => setTimeout(r, 20))
    expect(container.innerHTML).toBe("")
    expect(parseLive(null)).toEqual([])
    expect(parseLive({ challenges: [{ slug: 1 }] })).toEqual([])
  })
  it("shows the cheapest full set signed out, and never calls the signed-in route there", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ challenges: [{ ...live, cost: { usd: 1.36, short: 0 } }] }), { status: 200 }))
    global.fetch = f as any
    render(<LiveChallengeBanner surface="home" />)
    await waitFor(() => expect(screen.getByText("Finish it for about $1.36 at today's lowest Top Shot asks.")).toBeTruthy())
    expect(f).toHaveBeenCalledTimes(1)
  })
  it("on the dashboard shows what this collector still needs; a failed personal read falls back to the full set", async () => {
    const needs = { held: 4, need: 2, teamNeed: 1, teamLabel: "his Blazers years", costUsd: 0.45, short: 0, wallets: 1 }
    global.fetch = vi.fn(async (u: string) =>
      String(u).includes("/needs?slug=blazers-legends-3j")
        ? new Response(JSON.stringify(needs), { status: 200 })
        : new Response(JSON.stringify({ challenges: [{ ...live, cost: { usd: 1.36, short: 0 } }] }), { status: 200 }),
    ) as any
    render(<LiveChallengeBanner surface="dashboard" />)
    await waitFor(() => expect(screen.getByText("You hold 4 of 6. You need 2 more (1 from his Blazers years), about $0.45 at today's lowest Top Shot asks.")).toBeTruthy())
    cleanup()
    global.fetch = vi.fn(async (u: string) =>
      String(u).includes("/needs?") ? new Response("x", { status: 503 }) : new Response(JSON.stringify({ challenges: [{ ...live, cost: { usd: 1.36, short: 0 } }] }), { status: 200 }),
    ) as any
    render(<LiveChallengeBanner surface="dashboard" />)
    await waitFor(() => expect(screen.getByText(/Finish it for about \$1\.36/)).toBeTruthy())
    expect(screen.queryByText(/You hold/)).toBeNull()
  })
  it("price lines never claim $0 or a complete price that isn't", () => {
    expect(fullSetLine(null)).toBeNull()
    expect(fullSetLine({ usd: 0, short: 6 })).toBeNull()
    expect(fullSetLine({ usd: 2, short: 2 })).toBe("4 of the 6 cost about $2.00 at today's lowest Top Shot asks; 2 more have no listing right now.")
    expect(needsLine(null)).toBeNull()
    expect(needsLine({ held: 0, need: 6, teamNeed: 3, teamLabel: "x", costUsd: 1, short: 0, wallets: 0 })).toBeNull()
    expect(needsLine({ held: 6, need: 0, teamNeed: 0, teamLabel: null, costUsd: null, short: 0, wallets: 1 })).toBe("You already hold enough to finish. Pin them on the board.")
    expect(needsLine({ held: 3, need: 3, teamNeed: 0, teamLabel: null, costUsd: null, short: 3, wallets: 1 })).toBe("You hold 3 of 6. You need 3 more.")
    expect(needsLine({ held: 3, need: 3, teamNeed: 0, teamLabel: null, costUsd: 5, short: 1, wallets: 1 })).toBe("You hold 3 of 6. You need 3 more: 2 cost about $5.00 at today's lowest Top Shot asks, and 1 has no listing right now.")
    expect(parseNeeds({ held: 1 })).toBeNull()
    expect(fmtCost(1240.4)).toBe("$1,240")
  })
})
