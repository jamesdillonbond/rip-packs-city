// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup, fireEvent, waitFor, screen } from "@testing-library/react"
const tracked: Array<[string, Record<string, unknown>]> = []
vi.mock("@/lib/telemetry/track", () => ({ track: (n: string, p: Record<string, unknown>) => { tracked.push([n, p]) } }))

import TrophyPickerModal, { labelOnTeam, type PickerMoment } from "@/components/profile/TrophyPickerModal"
import type { TeamMinimum } from "@/lib/trophy/challenge-rules"

// 2026-12-12, Blazers Legends: 3J. hatedjay picked six; the 6th was refused at pin time as a 4th off-team
// piece, and nothing before that had stated the "3 from his Blazers years" rule. The picker now states it and
// TAGS pieces whose own team label matches. The server decides by franchise, so the tag is POSITIVE-ONLY:
// a non-match is never marked off-team and never blocked.

const RULE: TeamMinimum = { count: 3, teamNames: ["Portland Trail Blazers"], franchiseKey: "NBA:blazers", label: "his Blazers years" }

const mk = (id: string, name: string, team: string | null): PickerMoment => ({
  moment_id: id,
  collection_id: "95f28a17-224a-4025-96ad-adf8a4c63bfd",
  collection_slug: "nba-top-shot",
  wallet_address: "0xbd94cade097e50ac",
  player_name: name,
  set_name: "Base Set",
  team_name: team,
  tier: "COMMON",
  serial_number: 1,
  mint_count: 100,
  fmv_usd: 5,
  image_url: null,
  is_locked: false,
  series_number: 4,
  edition_key: "1:" + id,
  league: "nba",
})
const ROWS = [mk("1", "CJ Blazers", "Portland Trail Blazers"), mk("2", "CJ Pelicans", "New Orleans Pelicans"), mk("3", "CJ Unknown", null)]

function stub(refuse?: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      if (String(url).includes("/api/profile/top-moments")) {
        return Promise.resolve({ ok: true, json: async () => ({ moments: ROWS, hasMore: false }) } as Response)
      }
      if (String(url).includes("/api/profile/trophy") && init?.method === "POST") {
        const b = JSON.parse(String(init.body))
        if (b.momentId === refuse) {
          return Promise.resolve({ ok: false, status: 422, json: async () => ({ error: "needs 3 from his Blazers years" }) } as Response)
        }
        return Promise.resolve({ ok: true, json: async () => ({}) } as Response)
      }
      return Promise.resolve({ ok: true, json: async () => ({}) } as Response)
    }),
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  tracked.length = 0
})

describe("labelOnTeam", () => {
  it("matches the rule's team label, case- and space-insensitively", () => {
    expect(labelOnTeam({ team_name: "portland  trail blazers" }, RULE)).toBe(true)
  })
  it("returns false (can't tell) for another team, a missing label, or no rule", () => {
    expect(labelOnTeam({ team_name: "New Orleans Pelicans" }, RULE)).toBe(false)
    expect(labelOnTeam({ team_name: null }, RULE)).toBe(false)
    expect(labelOnTeam({ team_name: "Portland Trail Blazers" }, null)).toBe(false)
  })
})

describe("TrophyPickerModal team rule", () => {
  it("states the rule and tags only the matching piece — never marks the others off-team", async () => {
    stub()
    render(<TrophyPickerModal slot={1} ownerKey={null} onClose={() => {}} onPinned={() => {}} openSlots={[1, 2, 3]} teamRule={RULE} />)
    await screen.findByText("CJ Blazers")
    expect(screen.getByTestId("team-rule-hint").textContent).toMatch(/3 of your 6 must be from his Blazers years/)
    const tags = screen.getAllByTestId("team-rule-tag")
    expect(tags).toHaveLength(1)
    expect(tags[0].closest("button")?.textContent).toMatch(/CJ Blazers/)
    expect(document.body.textContent).not.toMatch(/doesn.t count|off-team|not from/i)
  })

  it("counts matching picks live", async () => {
    stub()
    render(<TrophyPickerModal slot={1} ownerKey={null} onClose={() => {}} onPinned={() => {}} openSlots={[1, 2, 3]} teamRule={RULE} />)
    fireEvent.click((await screen.findByText("CJ Blazers")).closest("button")!)
    fireEvent.click((await screen.findByText("CJ Pelicans")).closest("button")!)
    await waitFor(() => expect(screen.getByTestId("team-rule-hint").textContent).toMatch(/1 picked so far/))
  })

  it("does not block an unmatched piece — the server decides", async () => {
    stub()
    render(<TrophyPickerModal slot={1} ownerKey={null} onClose={() => {}} onPinned={() => {}} openSlots={[1, 2, 3]} teamRule={RULE} />)
    const b = (await screen.findByText("CJ Unknown")).closest("button")!
    expect(b.hasAttribute("disabled")).toBe(false)
    fireEvent.click(b)
    await waitFor(() => expect(screen.getByText(/1 of 3 picked/)).toBeTruthy())
  })

  it("shows no rule line when the challenge has no team rule", async () => {
    stub()
    render(<TrophyPickerModal slot={1} ownerKey={null} onClose={() => {}} onPinned={() => {}} openSlots={[1, 2, 3]} />)
    await screen.findByText("CJ Blazers")
    expect(screen.queryByTestId("team-rule-hint")).toBeNull()
    expect(screen.queryByTestId("team-rule-tag")).toBeNull()
  })

  it("records the server's refusal on the multi-pin event, so a review can see WHY a pick did not land", async () => {
    stub("2")
    render(<TrophyPickerModal slot={1} ownerKey={null} onClose={() => {}} onPinned={() => {}} openSlots={[1, 2, 3]} teamRule={RULE} />)
    fireEvent.click((await screen.findByText("CJ Blazers")).closest("button")!)
    fireEvent.click((await screen.findByText("CJ Pelicans")).closest("button")!)
    fireEvent.click(screen.getByText("Pin 2"))
    await waitFor(() => expect(tracked.some(([n]) => n === "trophy-multi-pin")).toBe(true))
    const ev = tracked.find(([n]) => n === "trophy-multi-pin")![1]
    expect(ev).toMatchObject({ picked: 2, landed: 1, refusal: "needs 3 from his Blazers years" })
  })
})
