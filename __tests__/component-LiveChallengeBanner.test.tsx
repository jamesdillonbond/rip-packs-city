// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, waitFor, cleanup } from "@testing-library/react"

// The "Live now" challenge banner (2026-12-12). Renders a live challenge with its rule, showcase art,
// the reward line only when a reward exists, and a link to the board; renders NOTHING on a failed or
// empty read.
const track = vi.fn()
vi.mock("@/lib/telemetry/track", () => ({ track: (...a: unknown[]) => track(...a) }))
import LiveChallengeBanner, { parseLive } from "@/components/challenges/LiveChallengeBanner"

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
})
