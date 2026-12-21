// @vitest-environment jsdom
//
// /alerts "Wallet alerts" section (2026-12-20). Pins: a failed read says it says
// nothing about which alerts are on (never "no wallets"); every saved wallet gets a
// row, named the way the reader saved it; Turn on posts that wallet at the default
// 20%; an alert left on a wallet that was since unsaved still lists, so it can be
// turned off.
import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup, waitFor, fireEvent, screen } from "@testing-library/react"

vi.mock("next/link", () => ({ default: ({ children, href }: any) => <a href={href}>{children}</a> }))

import WalletMoveAlerts, { walletAlertStatus, mergeRows } from "@/components/alerts/WalletMoveAlerts"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, redirected: false, json: async () => body })

describe("walletAlertStatus", () => {
  it("says where the alert stands", () => {
    expect(walletAlertStatus({ active: false, baseline_at: null, last_fired_at: null, last_fired_count: null })).toBe("Paused")
    expect(walletAlertStatus({ active: true, baseline_at: null, last_fired_at: null, last_fired_count: null })).toMatch(/first check/)
    expect(walletAlertStatus({ active: true, baseline_at: "2026-12-20T00:00:00Z", last_fired_at: null, last_fired_count: null })).toMatch(/nothing has moved that much yet/)
    expect(walletAlertStatus({ active: true, baseline_at: "2026-12-20T00:00:00Z", last_fired_at: new Date().toISOString(), last_fired_count: 3 })).toMatch(/last alert .*\(3 Moments\)/)
  })
})

describe("mergeRows", () => {
  it("keeps an alert whose wallet is no longer saved", () => {
    const rows = mergeRows([{ wallet_addr: "0xa", label: "Main", moments: 5 }], [{ id: "1", wallet_addr: "0xgone", label: "Old", move_pct: 20, active: true, baseline_at: null, last_fired_at: null, last_fired_count: null }])
    expect(rows.map((r) => r.wallet)).toEqual(["0xa", "0xgone"])
    expect(rows[1].alert?.id).toBe("1")
  })
})

describe("<WalletMoveAlerts />", () => {
  it("a failed read is not 'no wallets'", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "x" }, 500)))
    render(<WalletMoveAlerts />)
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/says nothing about which alerts are on/))
    expect(screen.queryByText(/No saved wallets yet/)).toBeNull()
  })

  it("lists saved wallets and turns one on at 20%", async () => {
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return json({ ok: true })
      return json({ wallets: [{ wallet_addr: "0xf77bf547fccf6656", label: "trev", moments: 48627 }, { wallet_addr: "0xbbbbbbbbbbbbbbbb", label: null, moments: null }], alerts: [] })
    })
    vi.stubGlobal("fetch", f)
    render(<WalletMoveAlerts />)
    await waitFor(() => expect(screen.getByText("trev")).toBeTruthy())
    expect(screen.getByText("0xbbbb…bbbb")).toBeTruthy()
    expect(screen.getByText(/48,627 Moments · Off/)).toBeTruthy()
    fireEvent.click(screen.getAllByText("Turn on")[0])
    await waitFor(() => expect(f.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === "POST")).toBe(true))
    const post = f.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "POST")!
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ wallet_addr: "0xf77bf547fccf6656", move_pct: 20 })
  })

  it("shows the server's reason when a save is refused", async () => {
    const f = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") return json({ error: "You can have up to 25 wallet alerts." }, 409)
      return json({ wallets: [{ wallet_addr: "0xa", label: "Main", moments: 1 }], alerts: [] })
    })
    vi.stubGlobal("fetch", f)
    render(<WalletMoveAlerts />)
    await waitFor(() => expect(screen.getByText("Main")).toBeTruthy())
    fireEvent.click(screen.getByText("Turn on"))
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("You can have up to 25 wallet alerts."))
  })
})
