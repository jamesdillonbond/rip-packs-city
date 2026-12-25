// @vitest-environment jsdom
//
// MFL price alerts (2026-12-24): what may be asked, the words, every channel's rendering, the form. Pins: an
// 'mfl_listing' row RENDERS in every channel (alerts-send marks it sent once a message goes out); each message says
// when the listings were read and that a Player may be gone; a failed read is never "no alerts"; signed out is a
// sign-in, never an error; Delete never sits where "Turn on" was.
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

vi.mock("next/link", () => ({ default: ({ children, href }: any) => <a href={href}>{children}</a> }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

import { buildDiscordEmbeds, buildEmailMessage, buildTelegramMessage, messageBatches } from "@/lib/alerts/format"
import { describeListingCriteria, listingAlertHeadline, listingAlertNote, parseListingCriteria } from "@/lib/alerts/mfl-listing"
import MflListingAlerts, { listingAlertStatus } from "@/components/alerts/MflListingAlerts"
import { MflSquadAlertControl } from "@/components/alerts/MflSquadAlerts"
import { squadWeek } from "@/lib/flow-items/mfl-squad-value"
import { squadWeekLine } from "@/components/item-collection/ItemWalletTiles"
import { resolveHref } from "@/lib/ia"
import type { Delivery, MflListingPayload } from "@/lib/alerts"

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const none = { position: null, min_overall: null, max_overall: null, max_age: null }
const payload: MflListingPayload = {
  alert_id: "19a4a91b-14a6-4229-9bb3-78b65b1bcd65", ...none, position: "ST", min_overall: 70, max_price: 10, count: 12, read_at: "2026-12-25T00:34:26Z",
  listings: [
    { listing_id: 1, player_id: 227264, name: "Nicuşor <Niculae>", positions: ["ST"], overall: 70, age: 31, price_usd: 6, listed_at: null },
    { listing_id: 2, player_id: 9, name: null, positions: null, overall: 72, age: null, price_usd: 7.5, listed_at: null },
  ],
}
const d: Delivery = { id: "00000000-0000-0000-0000-000000000009", owner_key: "u1", channel: "email", channel_user_id: "a@b.c", alert_kind: "mfl_listing", subject_key: payload.alert_id, dedup_bucket: "1", status: "pending", attempts: 0, payload }

describe("what an alert may ask for", () => {
  it("a price is required; everything else is optional; blanks are open ends", () => {
    expect(parseListingCriteria({ position: "", min_overall: "", max_overall: "", max_age: "", max_price: "5" })).toEqual({ ...none, max_price: 5 })
    expect(parseListingCriteria({ position: "ST", min_overall: "70", max_age: 28, max_price: 4.999 })).toEqual({ position: "ST", min_overall: 70, max_overall: null, max_age: 28, max_price: 5 })
  })
  it("refuses, and says why, rather than widen the ask", () => {
    for (const bad of [null, {}, { max_price: "" }, { max_price: 0 }, { max_price: -1 }, { max_price: "abc" }, { max_price: 5, position: "XX" }, { max_price: 5, min_overall: 70.5 }, { max_price: 5, max_overall: 100 }, { max_price: 5, min_overall: 80, max_overall: 70 }, { max_price: 5, max_age: 3 }])
      expect(parseListingCriteria(bad as any), JSON.stringify(bad)).toHaveProperty("error")
  })
  it("reads as a sentence", () => {
    expect(describeListingCriteria({ ...none, max_price: 5 })).toBe("Any Player at $5 or less")
    expect(describeListingCriteria({ position: "GK", min_overall: 60, max_overall: 65, max_age: 28, max_price: 3.5 })).toBe("GK rated 60 to 65, age 28 or under, at $3.50 or less")
    expect(describeListingCriteria({ ...none, position: "CB", max_overall: 50, max_price: 1 })).toBe("CB rated 50 or lower at $1 or less")
    expect(listingAlertHeadline({ ...payload, count: 1 })).toBe("1 new MFL listing: ST rated 70 or higher at $10 or less")
  })
  it("the note gives the read time in Pacific time, and claims none it does not have", () => {
    expect(listingAlertNote(payload)).toMatch(/^Read from MFL Dec 24, 4:34\sPM PT\. .*may already be sold/)
    expect(listingAlertNote({ read_at: null })).toMatch(/^RPC reads/)
  })
})

describe("every channel renders it", () => {
  it("email, text, telegram, discord", () => {
    const m = buildEmailMessage([d], new Date(), { pauseUrl: "https://x/p" })
    expect(m.subject).toBe("12 new MFL listings: ST rated 70 or higher at $10 or less")
    expect(m.html).toContain("Price alert")
    expect(m.html).toContain("Nicuşor &lt;Niculae&gt;")
    expect(m.html).toContain("https://www.rippackscity.com/mfl/item/player/227264")
    expect(m.html).toContain("Pause alert emails")
    expect(m.text).toContain("Player #9 (72 OVR): $7.50")
    expect(m.text).toContain("…and 10 more")
    expect(m.text).toContain("may already be sold")
    expect(`${m.html}${m.text}`).not.toMatch(/undefined|null|\bFMV\b|\bcheap\b/)
    const t = buildTelegramMessage([d])
    expect(t).toContain("Nicuşor &lt;Niculae&gt;</a> · $6")
    expect(messageBatches("telegram", [d])).toHaveLength(1)
    const e = buildDiscordEmbeds([d])
    expect(e).toHaveLength(1)
    expect(e[0].description).toContain("**$7.50**\n72 OVR")
  })
})

const res = (body: unknown, status = 200, redirected = false) => ({ ok: status < 400, status, redirected, json: async () => body })
const row = { id: "11111111-2222-4333-8444-555555555555", ...none, position: "ST", max_price: "5", active: true, last_fired_at: null, last_fired_count: null, open_now: 2 }

describe("the form", () => {
  const open = async (f: any) => { vi.stubGlobal("fetch", f); render(<MflListingAlerts page="market" />); expect(f).not.toHaveBeenCalled(); fireEvent.click(screen.getByText("Set a price alert")) }
  it("asks nothing until it is opened; signed out it offers the sign-in", async () => {
    await open(vi.fn(async () => res("<html>", 200, true)))
    await waitFor(() => expect(screen.getByText("Sign in")).toBeTruthy())
    expect(screen.queryByText("Turn on")).toBeNull()
  })
  it("a failed read says so, never an empty list", async () => {
    await open(vi.fn(async () => res({ error: "x" }, 500)))
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/says nothing about which are on/))
  })
  it("creates one, says what already matches, and shows the server's reason when refused", async () => {
    let refuse = false
    const f = vi.fn(async (_u: string, i?: RequestInit) => (i?.method === "POST" ? (refuse ? res({ error: "You already have this alert." }, 409) : res({ ok: true, open_now: 3 })) : res({ alerts: [row], channels: 0 })))
    await open(f)
    await waitFor(() => expect(screen.getByText("ST at $5 or less")).toBeTruthy())
    expect(screen.getByText(/Nothing can reach you yet/)).toBeTruthy()
    expect((screen.getByText("Turn on") as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(/Price up to/), { target: { value: "$1,000" } })
    fireEvent.click(screen.getByText("Turn on"))
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/3 listed now already match/))
    expect(JSON.parse(String(f.mock.calls.find((c) => c[1]?.method === "POST")![1]!.body)).max_price).toBe("1000")
    refuse = true
    fireEvent.change(screen.getByLabelText(/Price up to/), { target: { value: "5" } })
    fireEvent.click(screen.getByText("Turn on"))
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("You already have this alert."))
  })
  it("on the Alerts page: nothing for someone with none", async () => {
    const f = vi.fn(async () => res({ alerts: [], channels: 1 }))
    vi.stubGlobal("fetch", f)
    const { container } = render(<MflListingAlerts page="alerts" />)
    await waitFor(() => expect(f).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 0))
    expect(container.innerHTML).toBe("")
  })
  it("status lines", () => {
    expect(listingAlertStatus({ active: true, open_now: 0, last_fired_at: null, last_fired_count: null })).toBe("On · none listed now")
    expect(listingAlertStatus({ active: false, open_now: 2, last_fired_at: null, last_fired_count: null })).toBe("Paused · 2 listed now")
  })
})

it("the squad control ends in the picker, where Turn on was: a double tap never deletes", async () => {
  const W = "0x100eaccd89365a06"
  vi.stubGlobal("fetch", vi.fn(async () => res({ wallets: [], alerts: [{ id: row.id, wallet_addr: W, label: null, cadence: "daily", active: true, last_checked_at: null, last_fired_at: null, last_fired_count: null }], channels: 1 })))
  const { container } = render(<MflSquadAlertControl wallet={W} />)
  await waitFor(() => expect(screen.getByText("Delete")).toBeTruthy())
  const controls = [...container.querySelectorAll("button, select")]
  expect(controls.at(-1)!.tagName).toBe("SELECT")
})

describe("squad value over a week (dashboard tile)", () => {
  const now = Date.parse("2026-12-31T20:00:00Z")
  const day = (d: string, value_usd: number, players = 107) => ({ day: d, value_usd, players, priced: players })
  it("needs a day 7 to 9 days back, and a newest day that is recent", () => {
    expect(squadWeek([], now)).toBeNull()
    expect(squadWeek([day("2026-12-30", 340), day("2026-12-24", 334)], now)).toBeNull()
    expect(squadWeek([day("2026-12-24", 334.05), day("2026-12-31", 346.45)], now)).toEqual({ from_day: "2026-12-24", to_day: "2026-12-31", change_usd: 12.4, players_from: 107, players_to: 107 })
    expect(squadWeek([day("2026-12-24", 334), day("2026-12-31", 334)], now + 5 * 86_400_000)).toBeNull()
  })
  it("says so when the squad itself changed size", () => {
    const w = { from_day: "2026-12-24", to_day: "2026-12-31", change_usd: -3, players_from: 107, players_to: 100 }
    expect(squadWeekLine(w)).toBe("-$3.00 since Dec 24 (107 → 100 Players)")
    expect(squadWeekLine({ ...w, change_usd: 0, players_to: 107 })).toBe("No change since Dec 24")
  })
})

it("Packs from the menu inside MFL opens MFL's own Packs, not Top Shot's", () => {
  expect(resolveHref("/{collection}/packs", "mfl", "packs")).toBe("/mfl/market?view=packs")
  expect(resolveHref("/{collection}/packs", "ufc", "packs")).toBe("/nba-top-shot/packs")
})
