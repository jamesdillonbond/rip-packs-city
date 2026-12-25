// @vitest-environment jsdom
//
// MFL squad alerts (2026-12-24): the words, every channel's rendering, the Alerts page section and the Binder's
// control. Pins: alerts-send marks a row sent once its message goes out, so an 'mfl_squad' row must RENDER in
// every channel; a failed read is never "off" or "nothing changed"; an alert with no linked channel says so.
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

vi.mock("next/link", () => ({ default: ({ children, href }: any) => <a href={href}>{children}</a> }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

import { buildDiscordEmbeds, buildEmailMessage, buildTelegramMessage, messageBatches } from "@/lib/alerts/format"
import { changeMove, squadAlertHeadline, squadAlertMore, squadChangeSummary } from "@/lib/alerts/mfl-squad-format"
import { parseItemChanges } from "@/lib/flow-items/mfl-changes"
import MflSquadAlerts, { MflSquadAlertControl, squadAlertStatus, squadRows } from "@/components/alerts/MflSquadAlerts"
import SquadChanges from "@/components/item-collection/SquadChanges"
import type { Delivery, MflSquadPayload } from "@/lib/alerts"

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const W = "0x100eaccd89365a06"
const payload: MflSquadPayload = {
  alert_id: "19a4a91b-14a6-4229-9bb3-78b65b1bcd65", wallet_addr: W, label: "trev", cadence: "daily", players_held: 162, clubs_held: 8,
  players_changed: 12, players_up: 12, clubs_changed: 1, clubs_promoted: 1,
  players: [
    { id: 316347, name: "Brahim <Durand>", positions: ["CDM", "CM"], from: 64, to: 66, read_before: "2026-12-17T13:23:06Z", seen_at: "2026-12-24T13:23:06Z" },
    { id: 9, name: null, positions: null, from: 58, to: 59, read_before: null, seen_at: "2026-12-24T13:23:06Z" },
  ],
  clubs: [{ id: 6572, name: "Atlético Guayas", from: 9, to: 8, read_before: null, seen_at: "2026-12-24T18:57:19Z" }],
}
const d: Delivery = { id: "00000000-0000-0000-0000-000000000009", owner_key: "u1", channel: "email", channel_user_id: "a@b.c", alert_kind: "mfl_squad", subject_key: payload.alert_id, dedup_bucket: "20261224185719", status: "pending", attempts: 0, payload }

describe("the words", () => {
  it("counts say gained, lost or changed; a promotion is a lower division number", () => {
    expect(squadAlertHeadline(payload)).toBe("trev: 12 Players gained rating, 1 Club promoted")
    expect(squadChangeSummary({ players_changed: 1, players_up: 0, clubs_changed: 2, clubs_promoted: 0 })).toBe("1 Player lost rating, 2 Clubs relegated")
    expect(squadChangeSummary({ players_changed: 3, players_up: 1, clubs_changed: 2, clubs_promoted: 1 })).toBe("3 Players changed rating, 2 Clubs changed division")
    expect(changeMove("player", { ...payload.players[0], from: 66, to: 64 })).toBe("66 → 64 (-2)")
    expect(changeMove("club", { ...payload.clubs[0], from: 8, to: 9 })).toBe("Division 8 → 9 (relegated)")
    expect(squadAlertMore(payload)).toBe("…and 10 more Players")
    expect(squadAlertMore({ ...payload, players_changed: 2 })).toBeNull()
  })
  it("an unnamed squad goes by its short address", () => {
    expect(squadAlertHeadline({ ...payload, label: null })).toMatch(/^0x100e…5a06: /)
  })
})

describe("every channel renders it", () => {
  const mail = buildEmailMessage([d], new Date(), { pauseUrl: "https://x/pause" })
  it("email: brand, its own subject, every row escaped, the remainder, pause link, no price", () => {
    expect(mail.subject).toBe("trev: 12 Players gained rating, 1 Club promoted")
    expect(mail.html).toContain("Squad alert")
    expect(mail.html).toContain("Brahim &lt;Durand&gt;")
    expect(mail.html).not.toContain("<Durand>")
    expect(mail.html).toContain("https://www.rippackscity.com/mfl/item/player/316347")
    expect(mail.html).toContain("https://www.rippackscity.com/mfl/item/club/6572")
    expect(mail.html).toContain(`/mfl/collection?wallet=${W}`)
    expect(mail.html).toContain("Pause alert emails")
    expect(mail.text).toContain("Brahim <Durand> (CDM/CM): 64 → 66 (+2)")
    expect(mail.text).toContain("Player #9: 58 → 59 (+1)")
    expect(mail.text).toContain("Atlético Guayas (Club promoted): Division 9 → 8")
    expect(mail.text).toContain("…and 10 more Players")
    expect(`${mail.html}${mail.text}`).not.toMatch(/\$\d|\bFMV\b|undefined|null/)
  })
  it("email beside another kind: generic subject, and the squad's line still shows", () => {
    const fmv = { ...d, id: "00000000-0000-0000-0000-00000000000a", alert_kind: "fmv", payload: { alert_id: 1, edition_key: "x", player_name: "Someone", set_name: null, alert_type: "fmv_below", threshold: 1, current_fmv: 2, lowest_ask: 3, confidence: null } } as Delivery
    const m = buildEmailMessage([d, fmv])
    expect(m.subject).toBe("2 Rip Packs City alerts")
    expect(m.html).toContain("trev: 12 Players gained rating, 1 Club promoted")
  })
  it("telegram and discord", () => {
    const t = buildTelegramMessage([d])
    expect(t).toContain("trev: 12 Players gained rating, 1 Club promoted")
    expect(t).toContain('<a href="https://www.rippackscity.com/mfl/item/player/316347">Brahim &lt;Durand&gt;</a> · CDM/CM')
    expect(messageBatches("telegram", [d])).toHaveLength(1)
    const e = buildDiscordEmbeds([d])
    expect(e).toHaveLength(1)
    expect(e[0].description).toContain("Club promoted\nDivision 9 → 8")
    expect(e[0].url).toContain(W)
  })
})

describe("parseItemChanges", () => {
  it("reads the function's shape and refuses anything else (a failed read, never 'no change')", () => {
    expect(parseItemChanges({ players_changed: 0, players_up: 0, clubs_changed: 0, clubs_promoted: 0, players: [], clubs: [] })).toMatchObject({ players_changed: 0 })
    expect(parseItemChanges(null)).toBeNull()
    expect(parseItemChanges({ players_changed: 1, players_up: 1, clubs_changed: 0, clubs_promoted: 0, players: [{ id: 1, from: 60 }], clubs: [] })).toBeNull()
  })
})

describe("Changed this week (Binder)", () => {
  const none = { players_changed: 0, players_up: 0, clubs_changed: 0, clubs_promoted: 0, players: [], clubs: [] }
  it("three states", () => {
    const a = render(<SquadChanges changes={null} />)
    expect(a.container.textContent).toMatch(/Couldn't check for rating changes/)
    expect(a.container.textContent).not.toMatch(/No Player here changed/)
    a.unmount()
    const b = render(<SquadChanges changes={none} />)
    expect(b.container.textContent).toMatch(/No Player here changed rating and no Club changed division in the last 7 days/)
    b.unmount()
    const c = render(<SquadChanges changes={payload} />)
    expect(c.container.textContent).toMatch(/12 Players gained rating, 1 Club promoted\./)
    expect(c.container.querySelector('a[href="/mfl/item/club/6572"]')).toBeTruthy()
    expect(c.container.textContent).toMatch(/and 10 more Players/)
  })
})

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, redirected: false, json: async () => body })
const alertRow = { id: "11111111-2222-4333-8444-555555555555", wallet_addr: W, label: "trev", cadence: "daily", active: true, last_checked_at: null, last_fired_at: null, last_fired_count: null }
const answer = (o: object = {}) => ({ wallets: [{ wallet_addr: W, label: "trev", players: 107, clubs: 3 }, { wallet_addr: "0xbbbbbbbbbbbbbbbb", label: "other", players: null, clubs: null }], alerts: [], channels: 1, ...o })

describe("the Alerts page section", () => {
  it("status lines", () => {
    expect(squadAlertStatus({ ...alertRow, active: false })).toBe("Paused")
    expect(squadAlertStatus(alertRow)).toMatch(/first check in the morning/)
    expect(squadAlertStatus({ ...alertRow, last_checked_at: "2026-12-25T14:30:00Z" })).toMatch(/nothing to report yet/)
    expect(squadAlertStatus({ ...alertRow, last_fired_at: new Date().toISOString(), last_fired_count: 1 })).toMatch(/last alert .*\(1 change\)/)
  })
  it("an alert on a wallet no longer saved still lists, so it can be turned off", () => {
    expect(squadRows([], [alertRow as any]).map((r) => r.wallet)).toEqual([W])
  })
  it("a collector with no MFL sees nothing", async () => {
    const f = vi.fn(async () => json(answer({ wallets: [{ wallet_addr: "0xbbbbbbbbbbbbbbbb", label: "other", players: null, clubs: null }] })))
    vi.stubGlobal("fetch", f)
    const { container } = render(<MflSquadAlerts />)
    await waitFor(() => expect(f).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 0))
    expect(container.innerHTML).toBe("")
  })
  it("a failed read says so, never 'Off'", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "x" }, 500)))
    render(<MflSquadAlerts />)
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/says nothing about which are on/))
    expect(document.body.textContent).not.toMatch(/\bOff\b/)
  })
  it("lists only the MFL wallet and turns it on", async () => {
    const f = vi.fn(async (_u: string, i?: RequestInit) => (i?.method === "POST" ? json({ ok: true }) : json(answer())))
    vi.stubGlobal("fetch", f)
    render(<MflSquadAlerts />)
    await waitFor(() => expect(screen.getByText(/107 Players · 3 Clubs · Off/)).toBeTruthy())
    expect(screen.queryByText("other")).toBeNull()
    fireEvent.click(screen.getByText("Turn on"))
    await waitFor(() => expect(f.mock.calls.some((c) => c[1]?.method === "POST")).toBe(true))
    expect(JSON.parse(String(f.mock.calls.find((c) => c[1]?.method === "POST")![1]!.body))).toEqual({ wallet_addr: W, cadence: "daily" })
  })
})

describe("the Binder's control", () => {
  it("on with no linked channel says nothing can reach you; an unknown channel count says nothing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(answer({ alerts: [alertRow], channels: 0 }))))
    const a = render(<MflSquadAlertControl wallet={W} />)
    await waitFor(() => expect(screen.getByText(/Nothing can reach you yet/)).toBeTruthy())
    a.unmount()
    vi.stubGlobal("fetch", vi.fn(async () => json(answer({ alerts: [alertRow], channels: null }))))
    render(<MflSquadAlertControl wallet={W} />)
    await waitFor(() => expect(screen.getByText(/first check in the morning/)).toBeTruthy())
    expect(screen.queryByText(/Nothing can reach you yet/)).toBeNull()
  })
  it("shows the server's reason when a change is refused", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_u: string, i?: RequestInit) => (i?.method ? json({ error: "You can have up to 25 squad alerts." }, 409) : json(answer()))))
    render(<MflSquadAlertControl wallet={W} />)
    await waitFor(() => expect(screen.getByText("Turn on")).toBeTruthy())
    fireEvent.click(screen.getByText("Turn on"))
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("You can have up to 25 squad alerts."))
  })
})
