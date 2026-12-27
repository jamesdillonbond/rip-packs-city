// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, cleanup, waitFor } from "@testing-library/react"

vi.mock("@/lib/telemetry/track", () => ({ track: vi.fn() }))
import FollowedNewEditions, { resetPreviousVisit } from "@/components/entity/FollowedNewEditions"

const ed = (key: string, added_at: string, printings = 1) => ({ key, set_name: `Set ${key}`, tier: "LEGENDARY", printings, added_at })
let store: Record<string, string> = {}
let answer: { ok: boolean; body?: unknown }
beforeEach(() => {
  store = {}
  resetPreviousVisit()
  Object.defineProperty(window, "localStorage", { configurable: true, value: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v } } })
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: answer.ok, json: async () => answer.body })))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const KEY = "rpc_followed_new_editions_seen"
const two = { players: [{ slug: "damian-lillard", name: "Damian Lillard", editions: [ed("295:9552", "2026-12-20T00:00:00Z", 3), ed("1:2", "2026-12-03T00:00:00Z")] }] }

describe("FollowedNewEditions", () => {
  it("links each edition and marks only what was added since the last visit", async () => {
    store[KEY] = "2026-12-10T00:00:00Z"
    answer = { ok: true, body: two }
    render(<FollowedNewEditions />)
    expect((await screen.findByText("Set 295:9552")).getAttribute("href")).toBe("/nba-top-shot/edition/295%3A9552")
    expect(screen.getAllByText("NEW")).toHaveLength(1)
    expect(screen.getByText(/Legendary · \+2 parallels/)).toBeTruthy()
    expect(store[KEY] > "2026-12-20").toBe(true)
  })
  it("a first visit marks nothing, and coming back to the tab keeps the marks", async () => {
    answer = { ok: true, body: two }
    const first = render(<FollowedNewEditions />)
    await screen.findByText("Set 1:2")
    expect(screen.queryByText("NEW")).toBeNull()
    first.unmount()
    resetPreviousVisit()
    store[KEY] = "2026-12-10T00:00:00Z"
    const second = render(<FollowedNewEditions />)
    await screen.findByText("NEW")
    second.unmount()
    render(<FollowedNewEditions />)
    await screen.findByText("NEW")
  })
  it("a failed read is not 'nothing added', and does not count as a visit", async () => {
    answer = { ok: false }
    render(<FollowedNewEditions explain />)
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/couldn't be checked/))
    expect(store[KEY]).toBeUndefined()
  })
  it("nothing new: said on My Teams, absent on the dashboard", async () => {
    answer = { ok: true, body: { players: [] } }
    render(<FollowedNewEditions explain />)
    await screen.findByText(/Nothing added in the last 30 days/)
    cleanup()
    const { container } = render(<FollowedNewEditions />)
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    expect(container.innerHTML).toBe("")
  })
})
