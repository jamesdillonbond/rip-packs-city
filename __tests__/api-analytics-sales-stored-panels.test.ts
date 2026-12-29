import { describe, it, expect, beforeEach, vi } from "vitest"

// On a window longer than 90 days the Sales panels come from the database's stored answers
// (lib/analytics/sales-panel-stored.ts). What must stay true:
//   - only the request the dashboard itself makes is answered from the store: another limit,
//     bucket, minimum volume or window is read live;
//   - the stored answer carries the time it was read;
//   - "none stored", an unreadable store or a malformed answer is a LIVE read, never an empty board;
//   - when the live read then fails, the route still answers an error.

const calls: { name: string; args: any }[] = []
let storedAnswer: { data: any; error: any }
let liveAnswer: { data: any; error: any }

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: async (name: string, args: any) => {
      calls.push({ name, args })
      return name === "analytics_sales_answer_stored" ? storedAnswer : liveAnswer
    },
  },
}))
vi.mock("@/lib/flowty-username", () => ({
  resolveUsernames: async () => new Map<string, string>([["0xabc", "alice"]]),
  displayName: (addr: string, names: Map<string, string>) => names.get(addr) ?? addr,
}))

import { GET as leaderboard } from "@/app/api/analytics/sales/leaderboard/route"
import { GET as timeseries } from "@/app/api/analytics/sales/timeseries/route"
import { GET as topMoves } from "@/app/api/analytics/sales/top-moves/route"

const AS_OF = "2026-12-29T10:00:00+00:00"
const req = (path: string) => ({ url: `https://t/api/analytics/sales/${path}` }) as any
const get = async (route: (r: any) => Promise<Response>, path: string) => {
  const res = await route(req(path))
  return { status: res.status, body: await res.json() }
}

const PANELS = [
  { kind: "sales_buyers", live: "analytics_sales_leaderboard", route: leaderboard, path: "leaderboard?role=buyer&min_volume=100", other: "leaderboard?role=buyer&min_volume=100&limit=10" },
  { kind: "sales_sellers", live: "analytics_sales_leaderboard", route: leaderboard, path: "leaderboard?role=seller&min_volume=100", other: "leaderboard?role=seller&min_volume=5" },
  { kind: "sales_timeseries", live: "analytics_sales_timeseries", route: timeseries, path: "timeseries?x=1", other: "timeseries?bucket=week" },
  { kind: "sales_top_moves", live: "analytics_sales_top_moves", route: topMoves, path: "top-moves?limit=20", other: "top-moves?limit=50" },
]

beforeEach(() => {
  calls.length = 0
  storedAnswer = { data: { rows: [{ addr: "0xabc", from: "store" }], as_of: AS_OF, source: "stored" }, error: null }
  liveAnswer = { data: [{ addr: "0xabc", from: "live" }], error: null }
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {})
})

describe.each(PANELS)("stored $kind", ({ kind, live, route, path, other }) => {
  it("answers a long window from the store, with the time it was read", async () => {
    const { status, body } = await get(route, `${path}&window=all`)
    expect(status).toBe(200)
    expect(body.rows[0].from).toBe("store")
    expect(body.as_of).toBe(AS_OF)
    expect(calls).toEqual([{ name: "analytics_sales_answer_stored", args: { p_kind: kind, p_window: "all", p_collection: "all" } }])
  })

  it("asks for one collection's own answer", async () => {
    await get(route, `${path}&window=y2025&collections=topshot`)
    expect(calls[0].args).toEqual({ p_kind: kind, p_window: "y2025", p_collection: "topshot" })
  })

  it("reads live for a short window, two collections, or arguments the store does not hold", async () => {
    for (const p of [`${path}&window=l30`, `${path}&window=all&collections=topshot,allday`, `${other}&window=all`]) {
      calls.length = 0
      const { body } = await get(route, p)
      expect(calls.map((c) => c.name), p).toEqual([live])
      expect(body.rows[0].from, p).toBe("live")
      expect(body.as_of, p).toBeUndefined()
    }
  })

  it("reads live when nothing usable is stored", async () => {
    for (const s of [
      { data: null, error: null },
      { data: null, error: { message: "canceling statement", code: "57014" } },
      { data: { as_of: AS_OF }, error: null },
      { data: { rows: [] }, error: null },
    ]) {
      storedAnswer = s
      const { body } = await get(route, `${path}&window=all`)
      expect(body.rows[0].from, JSON.stringify(s)).toBe("live")
    }
  })

  it("is an error, not an empty board, when the live read fails too", async () => {
    storedAnswer = { data: null, error: null }
    liveAnswer = { data: null, error: { message: "canceling statement", code: "57014" } }
    const { status, body } = await get(route, `${path}&window=all`)
    expect(status).toBeGreaterThanOrEqual(500)
    expect(body.rows).toBeUndefined()
  })
})
