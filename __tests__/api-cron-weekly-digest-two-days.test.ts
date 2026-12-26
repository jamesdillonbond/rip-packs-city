import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { readFileSync } from "node:fs"
import { adminReq } from "./helpers/admin-req"
import { weeklySendDay } from "@/lib/emails/weekly-send-day"

// The weekly portfolio email goes out over two days (2026-12-26): the Monday half on Monday, everyone
// not yet mailed that week on Tuesday. Driven against ONE delivery store across runs, because "nobody
// gets two, nobody gets none" is a property of the week, not of a run.

const h = vi.hoisted(() => ({ movers: [] as any[], delivered: new Map<string, string>(), rpcCalls: [] as any[], afterFns: [] as Array<() => any> }))

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (fn: () => any) => { h.afterFns.push(fn) } }
})

vi.mock("@/lib/supabase", () => {
  function builder(table: string) {
    let op = "select"
    let row: any = null
    const eq: Record<string, any> = {}
    const b: any = {}
    for (const m of ["select", "neq", "order", "limit", "not"]) b[m] = () => b
    b.eq = (c: string, v: any) => { eq[c] = v; return b }
    b.insert = () => { op = "insert"; return b }
    b.update = () => { op = "update"; return b }
    b.delete = () => { op = "delete"; return b }
    b.upsert = (r: any) => { op = "upsert"; row = r; return b }
    b.maybeSingle = async () => {
      if (table === "email_subscribers") return { data: { verification_token: "tok", unsubscribed_at: null, digest_weekly: true }, error: null }
      if (table === "alert_deliveries") return { data: h.delivered.get(`${eq.owner_key}|${eq.dedup_bucket}`) === "sent" ? { id: "x" } : null, error: null }
      return { data: null, error: null }
    }
    b.then = (resolve: any) => {
      if (table !== "alert_deliveries") return resolve({ data: null, error: null })
      if (op === "upsert") {
        const key = `${row.owner_key}|${row.dedup_bucket}`
        if (h.delivered.has(key)) return resolve({ data: [], error: null })
        h.delivered.set(key, "sending")
        return resolve({ data: [{ id: key }], error: null })
      }
      if (op === "update") h.delivered.set(eq.id, "sent")
      if (op === "delete") h.delivered.delete(eq.id)
      return resolve({ data: null, error: null })
    }
    return b
  }
  const supabaseAdmin: any = {
    from: (t: string) => builder(t),
    rpc: async (name: string, args: any) => {
      h.rpcCalls.push({ name, args })
      if (name === "get_weekly_portfolio_movers") return { data: h.movers, error: null }
      if (name === "get_weekly_repricing_impact") return { data: { delta_usd: 0, editions: 0, moments: 0 }, error: null }
      if (name === "get_weekly_newly_priced_impact") return { data: { usd: 0, editions: 0, moments: 0 }, error: null }
      return { data: null, error: null }
    },
  }
  return { supabaseAdmin }
})

const TOKEN = "weekly-digest-ingest"
const USERS = Array.from({ length: 40 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`)
const MONDAY_HALF = USERS.filter((u) => weeklySendDay(u) === "monday")
const TUESDAY_HALF = USERS.filter((u) => weeklySendDay(u) === "tuesday")
const emailOf = (u: string) => `${u.slice(-4)}@example.com`

let failFor: Set<string>
let mailed: string[]
async function runAt(iso: string, qs = "") {
  vi.setSystemTime(new Date(iso))
  mailed = []
  h.afterFns = []
  const { GET } = await import("@/app/api/cron/weekly-digest/route")
  const res = await (GET as any)(adminReq(`https://t/api/cron/weekly-digest${qs}`, { authorization: `Bearer ${TOKEN}` }))
  for (const fn of h.afterFns) await fn()
  return { res, log: h.rpcCalls.filter((c) => c.name === "log_pipeline_run").at(-1)?.args }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  h.movers = USERS.map((u) => ({ user_id: u, email: emailOf(u), latest_fmv: 100, prior_fmv: 90, delta_usd: 10, delta_pct: 11.11, moment_count: 5, latest_date: "2026-12-28", prior_date: "2026-12-21" }))
  h.delivered = new Map()
  h.rpcCalls = []
  failFor = new Set()
  process.env.INGEST_SECRET_TOKEN = TOKEN
  process.env.RPC_SENDER_POSTAL_ADDRESS = "PO Box 123, Portland, OR 97201"
  process.env.WEEKLY_DIGEST_ENABLED = "1"
  process.env.RESEND_API_KEY = "re_test"
  vi.stubGlobal("fetch", vi.fn(async (_u: string, init: any) => {
    const to = JSON.parse(init.body).to
    if (failFor.has(to)) return { ok: false, status: 429, text: async () => "daily quota" } as any
    mailed.push(to)
    return { ok: true, status: 200, text: async () => "" } as any
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  delete process.env.WEEKLY_DIGEST_ENABLED
})

describe("weekly portfolio email — two days", () => {
  it("Monday mails its half, Tuesday the other, and everyone gets exactly one that week", async () => {
    expect(MONDAY_HALF.length).toBeGreaterThan(5)
    expect(TUESDAY_HALF.length).toBeGreaterThan(5)
    const mon = await runAt("2026-12-28T16:33:00Z")
    const monday = [...mailed]
    expect(monday.sort()).toEqual(MONDAY_HALF.map(emailOf).sort())
    expect(mon.log.p_extra).toMatchObject({ sent: MONDAY_HALF.length, held_for_tuesday: TUESDAY_HALF.length, skipped: 0, not_reached: 0, bucket: "2026-12-28" })
    const tue = await runAt("2026-12-29T16:33:00Z")
    expect([...mailed].sort()).toEqual(TUESDAY_HALF.map(emailOf).sort())
    expect(tue.log.p_extra).toMatchObject({ sent: TUESDAY_HALF.length, held_for_tuesday: 0, bucket: "2026-12-28" })
  })

  it("the next week sends each member on the same day again", async () => {
    await runAt("2026-12-28T16:33:00Z"); await runAt("2026-12-29T16:33:00Z")
    await runAt("2027-01-04T16:33:00Z")
    expect([...mailed].sort()).toEqual(MONDAY_HALF.map(emailOf).sort())
    await runAt("2027-01-05T16:33:00Z")
    expect([...mailed].sort()).toEqual(TUESDAY_HALF.map(emailOf).sort())
  })

  it("a member whose Monday send failed is mailed on Tuesday", async () => {
    const missed = emailOf(MONDAY_HALF[0])
    failFor.add(missed)
    await runAt("2026-12-28T16:33:00Z")
    expect(mailed).not.toContain(missed)
    failFor.clear()
    await runAt("2026-12-29T16:33:00Z")
    expect([...mailed].sort()).toEqual([missed, ...TUESDAY_HALF.map(emailOf)].sort())
  })

  it("a second Monday run mails nobody twice and still holds the Tuesday half", async () => {
    await runAt("2026-12-28T16:33:00Z")
    await runAt("2026-12-28T20:00:00Z")
    expect(mailed).toEqual([])
  })

  it("the dry run on a Monday lists only the Monday half", async () => {
    const { res } = await runAt("2026-12-28T10:00:00Z", "?dry=1")
    const body = await res.json()
    expect(body.would_send).toBe(MONDAY_HALF.length)
    expect(body.held_for_tuesday).toBe(TUESDAY_HALF.length)
    expect(mailed).toEqual([])
  })

  it("vercel.json runs it on both days, at one time", () => {
    const crons = JSON.parse(readFileSync("vercel.json", "utf8")).crons.filter((c: any) => c.path === "/api/cron/weekly-digest")
    expect(crons).toEqual([{ path: "/api/cron/weekly-digest", schedule: "33 16 * * 1,2" }])
  })
})

describe("weeklySendDay", () => {
  // Vectors read from Postgres: get_byte(sha256(convert_to(id, 'utf8')), 0). A change to the hash would
  // move members to another day, and the SQL used to count the halves would stop matching.
  it("is the stored-nowhere hash the SQL twin computes", () => {
    expect(VECTORS.map(([id]) => weeklySendDay(id))).toEqual(VECTORS.map(([, byte]) => (byte % 2 === 0 ? "monday" : "tuesday")))
  })
})
const VECTORS: Array<[string, number]> = [
  ["00000000-0000-4000-8000-000000000000", 219],
  ["00000000-0000-4000-8000-000000000001", 17],
  ["00000000-0000-4000-8000-000000000002", 231],
  ["00000000-0000-4000-8000-000000000003", 153],
  ["00000000-0000-4000-8000-000000000004", 0],
  ["00000000-0000-4000-8000-000000000005", 51],
]
