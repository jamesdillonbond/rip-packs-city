// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, screen, waitFor } from "@testing-library/react"

// 2026-12-24: NFL All Day Founding Collector. Shown only on proof. "No proof", a failed read and a malformed answer all
// render nothing (the chip never says anyone did NOT qualify), and one profile's chip never shows on the next.
const s: { profile: any; owned: string[]; rows: any; in: any[] } = { profile: null, owned: [], rows: null, in: [] }
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: { from: () => { const q: any = { select: () => q, in: (_c: string, v: string[]) => { s.in.push(v); return Promise.resolve(s.rows) } }; return q } },
  supabase: {},
}))
vi.mock("@/lib/profile/public-profile", () => ({ getPublicProfile: async () => s.profile, publicProfileOwnedAddresses: () => s.owned }))
import { GET } from "@/app/api/public/profile/[username]/founding/route"
import FoundingCollectorChip from "@/components/profile/FoundingCollectorChip"
import { foundingFromRows, foundingSince, parseFounding } from "@/lib/allday/founding-collector"

const call = (u: string) => GET({} as any, { params: Promise.resolve({ username: u }) })
let answers: Record<string, { status: number; body: unknown }>
beforeEach(() => {
  s.profile = { ok: true, data: {} }
  s.owned = ["0x00000000000000AB", "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"]
  s.rows = { data: [{ first_arrival_at: "2022-03-01T00:00:00Z" }, { first_arrival_at: "2021-12-22T04:31:03Z" }], error: null }
  s.in = []
  answers = {}
  globalThis.fetch = vi.fn(async (u: RequestInfo | URL) => {
    const a = answers[String(u)] ?? { status: 503, body: {} }
    return { ok: a.status < 300, status: a.status, json: async () => a.body } as Response
  }) as typeof fetch
})
afterEach(cleanup)
const url = (u: string) => `/api/public/profile/${u}/founding`

describe("founding route", () => {
  it("asks only about the Flow wallets the profile OWNS, and answers the earliest arrival; no address leaves", async () => {
    const body = await (await call("trev")).json()
    expect(s.in).toEqual([["0x00000000000000ab"]])
    expect(body).toEqual({ founding: { proven: true, since: "2021-12-22T04:31:03Z" } })
    expect(JSON.stringify(body)).not.toContain("0x")
  })
  it("no proof row, or no owned Flow wallet, is 'no proof' — an answer", async () => {
    s.rows = { data: [], error: null }
    expect(await (await call("new")).json()).toEqual({ founding: { proven: false } })
    s.owned = []
    s.in = []
    expect(await (await call("new")).json()).toEqual({ founding: { proven: false } })
    expect(s.in).toEqual([])
  })
  it("a failed read is a 5xx, never 'not proven'; a missing profile keeps its own status", async () => {
    s.rows = { data: null, error: { message: "timeout" } }
    const r = await call("trev")
    expect(r.status).toBeGreaterThanOrEqual(500)
    expect((await r.json()).founding).toBeUndefined()
    s.profile = { ok: false, status: 404, error: "Not found" }
    expect((await call("ghost")).status).toBe(404)
    s.profile = { ok: false, status: 503, error: "slow" }
    expect((await call("trev")).status).toBe(503)
  })
})

describe("chip", () => {
  it("shows the badge and the month of the first Moment on record, in Pacific Time", async () => {
    answers[url("trev")] = { status: 200, body: { founding: { proven: true, since: "2022-01-01T03:00:00Z" } } }
    render(<FoundingCollectorChip username="trev" />)
    await waitFor(() => expect(screen.getByTestId("founding-collector-chip").textContent).toContain("NFL All Day Founding Collector · since Dec 2021"))
  })
  it("renders nothing with no proof or a failed read, and drops the last profile's chip", async () => {
    answers[url("trev")] = { status: 200, body: { founding: { proven: true, since: null } } }
    answers[url("new")] = { status: 200, body: { founding: { proven: false } } }
    const { rerender, container } = render(<FoundingCollectorChip username="trev" />)
    await waitFor(() => expect(screen.getByTestId("founding-collector-chip").textContent).not.toContain("since"))
    rerender(<FoundingCollectorChip username="new" />)
    expect(container.innerHTML).toBe("")
    rerender(<FoundingCollectorChip username="broken" />)
    await new Promise((r) => setTimeout(r, 20))
    expect(container.innerHTML).toBe("")
  })
  it("parse and month helpers", () => {
    expect(parseFounding({ proven: "yes" })).toBeNull()
    expect(parseFounding({ proven: true, since: "junk" })).toEqual({ proven: true, since: null })
    expect(foundingSince(null)).toBeNull()
    expect(foundingFromRows([{ first_arrival_at: null }])).toEqual({ proven: true, since: null })
  })
})
