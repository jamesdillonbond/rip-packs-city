// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { readFileSync } from "node:fs"

type Answer = { data: unknown; error: unknown }
const state: Record<string, Answer> = {}
const asked: Array<{ table: string; order: string[]; limit: number | null }> = []
function from(table: string) {
  const call = { table, order: [] as string[], limit: null as number | null }
  asked.push(call)
  const q: Record<string, unknown> = {
    select: () => q,
    order: (c: string) => (call.order.push(c), q),
    limit: (n: number) => ((call.limit = n), q),
    abortSignal: () => q,
    then: (ok: (v: Answer) => unknown, no?: (e: unknown) => unknown) => Promise.resolve(state[table]).then(ok, no),
  }
  return q
}
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { from } }))

import RewardsStoreClient from "@/app/insights/topshot-rewards-store/RewardsStoreClient"
import { GET } from "@/app/api/public/insights/topshot-rewards-store/route"
import { readTopShotRewardsStoreForConcierge } from "@/lib/concierge/topshot-rewards-store"
import { coverageText, fetchStoreRows, normalizeStoreRow, type StoreRow, type StoreSummary } from "@/lib/insights/topshot-rewards-store"

const VIEW = "v_insights_topshot_store"
const SUM = "v_insights_topshot_store_summary"
const raw = (o: Record<string, unknown> = {}) => ({
  external_id: "149:5001", player_name: "Donovan Mitchell", team_name: "Cavs", set_name: "Season Tip-Off", printing: "Standard", tier: "RARE",
  circulation_count: 99, tickets: 63, tickets_low: 60, tickets_high: 70, sold_7d: 3, last_sold_at: "2026-12-20T21:59:00Z",
  low_ask: "14.99", avg_sale: "13.10", worth_usd: "13.10", usd_per_ticket: "0.2079", ...o,
})
const row = (o: Record<string, unknown> = {}) => normalizeStoreRow(raw(o)) as StoreRow
const totals = { sold_7d: 1200, tickets_7d: 5400, buyers_7d: 210, editions_7d: 400, usd_per_ticket_mid: "0.2", last_sold_at: "2026-12-25T05:00:00Z", editions_read: 600, editions_total: 15566 }
const summary: StoreSummary = { ...totals, usd_per_ticket_mid: 0.2 }
const req = (qs = "") => new Request(`https://x.test/api/public/insights/topshot-rewards-store${qs}`) as never

beforeEach(() => {
  asked.length = 0
  state[VIEW] = { data: [raw()], error: null }
  state[SUM] = { data: [totals], error: null }
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe("the rewards store board", () => {
  it("shows tickets as a count, and what the Moment is worth beside it", () => {
    const { container } = render(<RewardsStoreClient lists={{ value: [row()], bought: [], recent: null }} summary={summary} />)
    const text = container.textContent ?? ""
    expect(text).toContain("A ticket typically bought about $0.20 of Moment.")
    expect(text).toContain("60 to 70 tickets this week")
    expect(text).toContain("$13.10")
    expect(text).toContain("$0.21")
    expect(text).not.toContain("$63")
    expect(screen.getByRole("link", { name: "Donovan Mitchell" }).getAttribute("href")).toBe("/nba-top-shot/edition/149%3A5001")
  })
  it("a list that could not be read is not an empty store, and an empty one is not a failure", () => {
    const { container } = render(<RewardsStoreClient lists={{ value: [row()], bought: [], recent: null }} summary={null} />)
    fireEvent.click(screen.getByRole("tab", { name: "Latest" }))
    expect(container.textContent).toContain("Couldn't load this list just now")
    expect(container.textContent).not.toContain("no store purchases")
    fireEvent.click(screen.getByRole("tab", { name: "Most bought" }))
    expect(container.textContent).toContain("no store purchases on record")
    expect(container.textContent).not.toContain("Couldn't load")
  })
  it("a Moment with no known worth shows a dash, never $0", () => {
    const { container } = render(<RewardsStoreClient lists={{ value: [row({ avg_sale: null, worth_usd: null, usd_per_ticket: null })], bought: [], recent: [] }} summary={summary} />)
    expect(container.textContent).not.toContain("$0.00")
    expect(container.textContent).toContain("—")
  })
  it("says how much has been read until all of it has", () => {
    expect(coverageText(summary)).toContain("600 of 15,566 editions")
    expect(coverageText({ editions_read: 15566, editions_total: 15566 })).toBeNull()
  })
  it("drops a row it cannot show rather than guessing one", () => {
    expect(normalizeStoreRow(raw({ tickets: null }))).toBeNull()
    expect(normalizeStoreRow(raw({ external_id: "" }))).toBeNull()
  })
})

describe("reads", () => {
  it("ranks unknown worth last and always breaks ties by edition", async () => {
    await fetchStoreRows({ from } as never, "value", 10)
    await fetchStoreRows({ from } as never, "bought")
    expect(asked[0]).toMatchObject({ order: ["usd_per_ticket", "sold_7d", "external_id"], limit: 10 })
    expect(asked[1].order).toEqual(["sold_7d", "last_sold_at", "external_id"])
  })
  it("API: rows and totals", async () => {
    const res = await GET(req("?sort=recent&limit=900"))
    const j = await res.json()
    expect(res.status).toBe(200)
    expect(j.meta).toMatchObject({ sort: "recent", limit: 200, totals_error: false })
    expect(j.rows[0]).toMatchObject({ tickets: 63, worth_usd: 13.1 })
    expect(JSON.stringify(j)).not.toMatch(/buyer_address|0x[0-9a-f]{16}|confidence|fmv/i)
  })
  it("API: a failed read is an error, and missing totals are not zeros", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    state[SUM] = { data: null, error: { message: "boom" } }
    const partial = await GET(req())
    const j = await partial.json()
    expect(j.meta).toMatchObject({ totals: null, totals_error: true })
    expect(partial.headers.get("Cache-Control")).toBe("public, s-maxage=30")
    state[VIEW] = { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }
    const res = await GET(req())
    expect(res.status).toBe(503)
    expect(JSON.stringify(await res.json())).not.toMatch(/canceling|"rows"/)
  })
  it("concierge: tells the collector to check their own shelf, and errors on a failed read", async () => {
    const ok = JSON.parse(await readTopShotRewardsStoreForConcierge({ from } as never, { list: "sold", limit: 5 }))
    expect(ok).toMatchObject({ status: "ok", sorted_by: "bought", url: "/insights/topshot-rewards-store" })
    expect(ok.rows[0]).toMatchObject({ trade_tickets: 63, usd_of_moment_per_ticket: 0.2079 })
    expect(ok.how_to_read).toContain("check their own shelf")
    state[VIEW] = { data: null, error: { message: "secret driver text" } }
    const bad = await readTopShotRewardsStoreForConcierge({ from } as never, { limit: 5 })
    expect(JSON.parse(bad).status).toBe("error")
    expect(bad).not.toContain("secret driver text")
  })
})

describe("the SQL test's copy of the views", () => {
  it("is the committed migration's, word for word", () => {
    const views = (s: string) => [...s.matchAll(/CREATE OR REPLACE VIEW[\s\S]*?;\n/g)].map((m) => m[0])
    const mig = views(readFileSync("supabase/migrations/20261225052524_audit_20261224_topshot_store_board_views.sql", "utf8"))
    expect(mig).toHaveLength(2)
    expect(views(readFileSync("supabase/tests/v_insights_topshot_store.sql", "utf8"))).toEqual(mig)
  })
})
