import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  alertKey,
  formatAlert,
  minNetFromEnv,
  ptDay,
  DEFAULT_MIN_NET_USD,
  SEALED_GAMES,
  type SealedAlertCandidate,
} from "@/lib/sealed/release-alert"

// Sealed-product release-week alert (/api/cron/sealed-release-alert) and the admin spread
// board route (/api/admin/sealed-board). 2026-12-13. Both are internal (Trevor's sealed buying).

const state: {
  rpc: Record<string, { data: unknown; error: { message: string } | null }>
  from: { data: unknown; error: { message: string } | null }
  calls: Array<{ fn: string; args: unknown }>
  src?: { data: unknown; error: { message: string } | null }
  launch?: { data: unknown; error: { message: string } | null }
} = { rpc: {}, from: { data: [], error: null }, calls: [] }

vi.mock("@/lib/supabase", () => {
  const chain = () => {
    const c: any = {
      select: () => c,
      order: () => Promise.resolve(state.from),
      // sealed_products msrp_source read (2026-12-20)
      // sealed_products msrp_source read (2026-12-20) is awaited after .in(); the launch-coverage read
      // (2026-12-20, later) continues .in().gte().limit().
      in: () => {
        const src = () => Promise.resolve(state.src ?? { data: [], error: null })
        return {
          then: (ok: any, bad: any) => src().then(ok, bad),
          gte: () => ({ limit: () => Promise.resolve(state.launch ?? { data: [], error: null }) }),
        }
      },
    }
    return c
  }
  return {
    supabaseAdmin: {
      rpc: async (fn: string, args: unknown) => {
        state.calls.push({ fn, args })
        return state.rpc[fn] ?? { data: null, error: null }
      },
      from: () => chain(),
    },
  }
})

const sent: Array<{ key: string; subject: string; text: string }> = []
const sendResult = { suppressed: false, telegram: true, email: true } as any
vi.mock("@/lib/ops-alert", () => ({
  sendOpsAlert: async (o: { key: string; subject: string; text: string }) => {
    sent.push(o)
    return sendResult
  },
}))

import { GET as alertGET } from "@/app/api/cron/sealed-release-alert/route"
import { GET as boardGET } from "@/app/api/admin/sealed-board/route"

const SECRET = "cron-secret-test"
const ROOT = path.resolve(__dirname, "..")

function req(url: string, auth?: string) {
  const headers = new Headers()
  if (auth) headers.set("authorization", auth)
  return new NextRequest(url, { headers })
}

const cand = (id: string, net: number): SealedAlertCandidate => ({
  product_id: id,
  game: "pokemon",
  group_name: "ME03: Flowing Fists",
  group_published_on: "2026-12-12",
  name: `Product ${id}`,
  product_type: "booster_box",
  tcgplayer_url: `https://www.tcgplayer.com/product/${id}`,
  msrp_usd: "161.64",
  market_usd: "240.00",
  priced_on: "2026-12-13",
  spread_pct: "48.5",
  net_per_unit_usd: String(net),
})

beforeEach(() => {
  process.env.CRON_SECRET = SECRET
  process.env.RPC_ADMIN_TOKEN = SECRET
  delete process.env.SEALED_ALERT_MIN_NET_USD
  state.rpc = { log_pipeline_run: { data: null, error: null } }
  state.from = { data: [], error: null }
  state.calls = []
  state.launch = undefined
  sent.length = 0
  Object.assign(sendResult, { suppressed: false, telegram: true, email: true, telegramReason: undefined, emailReason: undefined })
})
afterEach(() => {
  delete process.env.CRON_SECRET
  delete process.env.RPC_ADMIN_TOKEN
})

describe("lib/sealed/release-alert", () => {
  it("a blank, bad or negative threshold falls back to the default, never to 0", () => {
    expect(minNetFromEnv(undefined)).toBe(DEFAULT_MIN_NET_USD)
    expect(minNetFromEnv("")).toBe(DEFAULT_MIN_NET_USD)
    expect(minNetFromEnv("abc")).toBe(DEFAULT_MIN_NET_USD)
    expect(minNetFromEnv("-5")).toBe(DEFAULT_MIN_NET_USD)
    expect(minNetFromEnv("25")).toBe(25)
  })
  it("the debounce key ignores order and changes when the set changes", () => {
    expect(alertKey(["b", "a"], "2026-12-13")).toBe(alertKey(["a", "b"], "2026-12-13"))
    expect(alertKey(["a", "b"], "2026-12-13")).not.toBe(alertKey(["a", "b", "c"], "2026-12-13"))
    expect(alertKey(["a"], "2026-12-13")).not.toBe(alertKey(["a"], "2026-12-14"))
  })
  it("ptDay is the Pacific date, not UTC", () => {
    // 2026-12-14 03:00 UTC is still 12-13 in Los Angeles.
    expect(ptDay(new Date("2026-12-14T03:00:00Z"))).toBe("2026-12-13")
  })
  it("the alert names each product with its net, market and MSRP, and counts what it cut", () => {
    const rows = Array.from({ length: 17 }, (_, i) => cand(String(i), 50 - i))
    const { subject, text } = formatAlert(rows, 10)
    expect(subject).toContain("17 release-week products")
    expect(text).toContain("net $50.00/unit; market $240.00 vs MSRP $161.64 (+48.5% vs MSRP)")
    expect(text).toContain("…and 2 more")
  })
  it("SEALED_GAMES matches the sealed_tcgcsv_categories CHECK", () => {
    const sql = readFileSync(path.join(ROOT, "supabase/migrations/20261213223755_audit_20261213_sealed_products_tcgcsv.sql"), "utf8")
    const m = sql.match(/game\s+text PRIMARY KEY CHECK \(game IN \(([^)]*)\)\)/)
    expect(m).not.toBeNull()
    const allowed = [...m![1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort()
    expect([...SEALED_GAMES].sort()).toEqual(allowed)
  })
})

describe("GET /api/cron/sealed-release-alert", () => {
  const url = "https://t/api/cron/sealed-release-alert"

  it("401s without the cron secret and reads nothing", async () => {
    expect((await alertGET(req(url))).status).toBe(401)
    expect((await alertGET(req(url, "Bearer wrong"))).status).toBe(401)
    expect(state.calls).toEqual([])
  })

  it("a failed read is a 500 and an ok=false run — never 'no candidates'", async () => {
    state.rpc.get_sealed_release_alert_candidates = { data: null, error: { message: "canceling statement due to statement timeout" } }
    const res = await alertGET(req(url, `Bearer ${SECRET}`))
    expect(res.status).toBeGreaterThanOrEqual(500)
    const body = await res.json()
    expect(body.candidates).toBeUndefined()
    expect(sent).toEqual([])
    const log = state.calls.find((c) => c.fn === "log_pipeline_run")!.args as any
    expect(log.p_ok).toBe(false)
    expect(log.p_error).toContain("read:")
  })

  it("no candidates: sends nothing, logs ok with a measured zero", async () => {
    state.rpc.get_sealed_release_alert_candidates = { data: [], error: null }
    const res = await alertGET(req(url, `Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    expect((await res.json()).sent).toBe(false)
    expect(sent).toEqual([])
    const log = state.calls.find((c) => c.fn === "log_pipeline_run")!.args as any
    expect(log.p_ok).toBe(true)
    expect(log.p_rows_found).toBe(0)
  })

  it("candidates: one alert, threshold from env passed to the read", async () => {
    process.env.SEALED_ALERT_MIN_NET_USD = "25"
    state.rpc.get_sealed_release_alert_candidates = { data: [cand("a", 40), cand("b", 30)], error: null }
    const res = await alertGET(req(url, `Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    expect(sent).toHaveLength(1)
    expect(sent[0].key).toMatch(/^sealed-release:\d{4}-\d{2}-\d{2}:[0-9a-f]+$/)
    const read = state.calls.find((c) => c.fn === "get_sealed_release_alert_candidates")!.args as any
    expect(read.p_min_net).toBe(25)
  })

  it("an alert that reached no channel is NOT ok", async () => {
    state.rpc.get_sealed_release_alert_candidates = { data: [cand("a", 40)], error: null }
    Object.assign(sendResult, { telegram: false, email: false, telegramReason: "not_configured", emailReason: "http_500" })
    const res = await alertGET(req(url, `Bearer ${SECRET}`))
    expect(res.status).toBe(502)
    const log = state.calls.find((c) => c.fn === "log_pipeline_run")!.args as any
    expect(log.p_ok).toBe(false)
    expect(log.p_error).toContain("not delivered")
  })

  it("is scheduled in vercel.json after the ingest window closes (01:57 UTC)", () => {
    const v = JSON.parse(readFileSync(path.join(ROOT, "vercel.json"), "utf8"))
    const c = v.crons.find((x: { path: string }) => x.path === "/api/cron/sealed-release-alert")
    expect(c).toBeTruthy()
    const [min, hour] = c.schedule.split(" ").map(Number)
    expect(hour * 60 + min).toBeGreaterThan(1 * 60 + 57)
    expect(hour).toBeLessThan(21) // and before the next day's window opens
  })
})

describe("GET /api/admin/sealed-board", () => {
  const url = "https://t/api/admin/sealed-board"

  it("401s fail-closed", async () => {
    expect((await boardGET(req(url, "Bearer nope"))).status).toBe(401)
  })

  it("400s on an unknown game rather than reading every game", async () => {
    const res = await boardGET(req(`${url}?game=candy_mlb`, `Bearer ${SECRET}`))
    expect(res.status).toBe(400)
    expect(state.calls).toEqual([])
  })

  it("a failed board read is a 500 naming the board — not an empty board", async () => {
    state.rpc.get_sealed_spread_board = { data: null, error: { message: "boom" } }
    const res = await boardGET(req(`${url}?game=pokemon`, `Bearer ${SECRET}`))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toContain("board:")
  })

  it("a failed ingest-state read is a 500 too (the page cannot tell 'not ingested' from 'empty' without it)", async () => {
    state.rpc.get_sealed_spread_board = { data: [], error: null }
    state.from = { data: null, error: { message: "nope" } }
    const res = await boardGET(req(url, `Bearer ${SECRET}`))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toContain("ingest state:")
  })

  it("happy path passes the filters through and flattens the ingest state", async () => {
    state.rpc.get_sealed_spread_board = { data: [{ product_id: "x" }], error: null }
    state.from = {
      data: [{ game: "pokemon", category_name: "Pokemon", category_id: 3, enabled: true, sealed_ingest_state: { snapshot_date: "2026-12-13", status: "done", group_cursor: 10, groups_total: 10, last_error: null, updated_at: "t" } }],
      error: null,
    }
    const res = await boardGET(req(`${url}?game=pokemon&minMarket=20&limit=9999`, `Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rows).toHaveLength(1)
    expect(body.rows[0].msrp_verified).toBe(false)
    expect(body.games[0]).toMatchObject({ game: "pokemon", resolved: true, status: "done", groups_total: 10 })
    const args = state.calls.find((c) => c.fn === "get_sealed_spread_board")!.args as any
    expect(args).toEqual({ p_game: "pokemon", p_min_market: 20, p_limit: 500 })
  })

  it("flags each row's MSRP as verified only from a 'verified' source; a failed source read is a 500", async () => {
    state.rpc.get_sealed_spread_board = { data: [{ product_id: "x" }, { product_id: "y" }], error: null }
    state.from = { data: [], error: null }
    state.src = { data: [{ id: "x", msrp_source: "verified 2026-12-13: acdd.com" }, { id: "y", msrp_source: "UNVERIFIED assumed" }], error: null }
    const body = await (await boardGET(req(`${url}?game=pokemon`, `Bearer ${SECRET}`))).json()
    expect(body.rows.map((r: any) => r.msrp_verified)).toEqual([true, false])
    state.src = { data: null, error: { message: "timeout" } }
    const res = await boardGET(req(`${url}?game=pokemon`, `Bearer ${SECRET}`))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toMatch(/^msrp source: /)
    state.src = undefined
  })

  it("returns the per-game launch coverage from the catalogue; a failed coverage read is a 500", async () => {
    state.rpc.get_sealed_spread_board = { data: [], error: null }
    state.from = { data: [], error: null }
    state.launch = { data: [
      { game: "one_piece", product_type: "booster_box", msrp_usd: "119.76", msrp_source: "verified (derived) 2026-12-20" },
      { game: "pokemon", product_type: "etb", msrp_usd: "59.99", msrp_source: "UNVERIFIED assumed" },
    ], error: null }
    const body = await (await boardGET(req(`${url}?game=pokemon`, `Bearer ${SECRET}`))).json()
    expect(body.launch.launched).toEqual(["one_piece"])
    expect(body.launch.byGame.pokemon).toMatchObject({ core: 1, verified: 0, meetsBar: false })
    state.launch = { data: null, error: { message: "timeout" } }
    const res = await boardGET(req(`${url}?game=pokemon`, `Bearer ${SECRET}`))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toMatch(/^launch coverage: /)
  })
})
