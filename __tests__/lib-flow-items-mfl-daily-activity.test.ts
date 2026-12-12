import { beforeEach, describe, expect, it, vi } from "vitest"

// readMflDailyActivity (2026-12-11) draws one bar per Pacific day. get_mfl_daily_activity returns
// EVERY day in the window, so a short answer is a failed read — a missing day must never render
// as a quiet day with $0 sold.

type Result = { data?: unknown; error?: { message: string } | null }
const state = vi.hoisted(() => ({ queue: [] as Result[], calls: [] as unknown[][] }))

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: (...args: unknown[]) => {
      state.calls.push(args)
      return Promise.resolve(state.queue.shift() ?? { data: null, error: null })
    },
  },
}))
vi.mock("@/lib/api/bounded-read", () => ({ boundedRead: (q: PromiseLike<unknown>) => q }))

import { readMflDailyActivity } from "@/lib/flow-items/read"

const day = (d: string, over: Record<string, unknown> = {}) => ({
  day: d, player_usd: "10.50", club_usd: 0, pack_resale_usd: 2, pack_primary_usd: 0, sales: 3, buyers: 2, openings: 4, openers: 1, ...over,
})

beforeEach(() => {
  state.queue = []
  state.calls = []
})

describe("readMflDailyActivity", () => {
  it("returns every day, numbers parsed, and asks the database for the window it was given", async () => {
    state.queue.push({ data: [day("2026-12-10"), day("2026-12-11", { sales: 0, player_usd: 0, pack_resale_usd: 0, openings: 0, buyers: 0, openers: 0 })], error: null })
    const r = await readMflDailyActivity(2)
    expect(state.calls[0]).toEqual(["get_mfl_daily_activity", { p_days: 2 }])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value).toHaveLength(2)
    expect(r.value[0].player_usd).toBe(10.5)
    expect(r.value[1].sales).toBe(0) // a real zero day is kept
  })

  it("a window with a missing day is a failed read, not a quiet day", async () => {
    state.queue.push({ data: [day("2026-12-11")], error: null })
    const r = await readMflDailyActivity(2)
    expect(r.ok).toBe(false)
  })

  it("an error or a malformed row is a failed read", async () => {
    state.queue.push({ data: null, error: { message: "timeout" } })
    expect((await readMflDailyActivity(1)).ok).toBe(false)
    state.queue.push({ data: [day("2026-12-11", { player_usd: null })], error: null })
    expect((await readMflDailyActivity(1)).ok).toBe(false)
  })
})

import { readMflPackDrops } from "@/lib/flow-items/read"

describe("readMflPackDrops", () => {
  const row = { template_id: "98", name: "Limited Pack", pack_type: "LIMITED", sold: 478, usd: "6901.22", median_usd: "14.99", buyers: 231, opened: 472, first_sold_at: "2026-11-18T22:00:28Z", last_sold_at: "2026-12-10T14:29:39Z" }

  it("parses rows and keeps a row whose type was not read (template null) so totals still add up", async () => {
    state.queue.push({ data: [row, { ...row, template_id: null, name: null, pack_type: null, sold: 2 }], error: null })
    const r = await readMflPackDrops(30)
    expect(state.calls.at(-1)).toEqual(["get_mfl_pack_drops", { p_days: 30 }])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value[0]).toMatchObject({ templateId: 98, usd: 6901.22, medianUsd: 14.99, opened: 472 })
    expect(r.value[1]).toMatchObject({ templateId: null, name: null, sold: 2 })
  })

  it("an error or a malformed row is a failed read, never an empty board", async () => {
    state.queue.push({ data: null, error: { message: "timeout" } })
    expect((await readMflPackDrops()).ok).toBe(false)
    state.queue.push({ data: [{ ...row, sold: null }], error: null })
    expect((await readMflPackDrops()).ok).toBe(false)
  })
})

import { readMflWalletPulls } from "@/lib/flow-items/read"
import { mergePulledPackTypes } from "@/lib/flow-items/format"

describe("readMflWalletPulls / mergePulledPackTypes", () => {
  const payload = { days: 90, opened: 5, players_delivered: 6, rated: 5, by_pack: [{ template_id: 98, name: "Limited Pack", opened: 3 }, { template_id: 52, name: "Limited Pack", opened: 1 }, { template_id: null, name: null, opened: 1 }], best: [{ nft_id: 360191, name: "Vincent de Winter", overall: 73, positions: ["LB"] }] }

  it("parses the wallet's openings and best pulls; a failed or malformed read is ok:false", async () => {
    state.queue.push({ data: payload, error: null })
    const r = await readMflWalletPulls("0xecc6cc6ecf4782da", 90)
    expect(state.calls.at(-1)).toEqual(["get_mfl_wallet_pulls", { p_address: "0xecc6cc6ecf4782da", p_days: 90 }])
    expect(r.ok && r.value).toMatchObject({ opened: 5, playersDelivered: 6, best: [{ nft_id: 360191, overall: 73 }] })
    state.queue.push({ data: null, error: { message: "x" } })
    expect((await readMflWalletPulls("0x1", 90)).ok).toBe(false)
    state.queue.push({ data: { ...payload, opened: null }, error: null })
    expect((await readMflWalletPulls("0x1", 90)).ok).toBe(false)
  })

  it("counts re-released Pack types with the same name together", () => {
    expect(mergePulledPackTypes(payload.by_pack.map((p) => ({ templateId: p.template_id, name: p.name, opened: p.opened })))).toEqual([
      { name: "Limited Pack", opened: 4 },
      { name: "Type not read", opened: 1 },
    ])
  })
})
