import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"
import {
  makeSupabaseFixture,
  installFetchMock,
  jsonRoute,
  type InstalledFetchMock,
} from "./helpers/route-harness"

// Pins the `FMV Freshness` sentinel arm: the age of the NEWEST fmv_snapshots row
// against two thresholds (defaults 2 h warn / 6 h critical, overridable from
// sentinel_threshold_config).
//
// The route-level suites cover this arm with one point inside each band (0 h,
// 4 h, 9 h). A point inside a band cannot see a threshold move: 4 h is "warn"
// whether the warn edge sits at 2 h or at 3.9 h. These cases sit ON each edge
// and one millisecond under it, against a FROZEN clock, so the edge itself is
// what is asserted.

const state = vi.hoisted(() => ({ sb: null as unknown }))

vi.mock("@supabase/supabase-js", () => ({
  createClient: () =>
    new Proxy({}, { get: (_t, prop) => (state.sb as Record<PropertyKey, unknown>)[prop] }),
}))

process.env.INGEST_SECRET_TOKEN = "sentinel-token"
// No notification env: these tests are about check classification, not delivery.
delete process.env.TELEGRAM_BOT_TOKEN
delete process.env.TELEGRAM_CHAT_ID
delete process.env.RESEND_API_KEY
delete process.env.ALERT_EMAIL

const { POST } = await import("@/app/api/sentinel/route")

interface Check { name: string; status: string; detail: string; value?: string | number }
type Config = Array<{ check_name: string; warn_at: number | null; crit_at: number | null; enabled: boolean }>

const ARM = "FMV Freshness"
// An arbitrary instant at an off-schedule hour. The route takes `now` from
// Date.now() once, so with Date frozen an age below is exact to the millisecond.
const NOW = Date.UTC(2026, 5, 15, 19, 30, 0)
const HOUR = 3_600_000
const aged = (ms: number) => ({ data: [{ computed_at: new Date(NOW - ms).toISOString() }], error: null })

function post(): NextRequest {
  return new NextRequest("https://t/api/sentinel", {
    method: "POST",
    headers: new Headers({ authorization: "Bearer sentinel-token" }),
  })
}

/**
 * Only fmv_snapshots and the threshold config carry content; every other read
 * falls through to the harness default and its check lands wherever it lands.
 * `order` arguments are recorded because the fixture's chainables discard them:
 * a status assertion alone passes just as happily on the OLDEST snapshot.
 */
function install(fmv: { data?: unknown; error?: unknown } | { throws: string }, config: Config = []) {
  const base = makeSupabaseFixture({
    sentinel_threshold_config: { data: config, error: null },
    ...("throws" in fmv ? {} : { fmv_snapshots: fmv }),
  }) as { from: (t: string) => Record<string, unknown> }
  const orders: unknown[][] = []
  const baseFrom = base.from.bind(base)
  base.from = (table: string) => {
    const b = baseFrom(table)
    if (table !== "fmv_snapshots") return b
    b.order = (...args: unknown[]) => {
      orders.push(args)
      return b
    }
    if ("throws" in fmv) {
      b.then = (onF?: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
        Promise.reject(new Error(fmv.throws)).then(onF, onR)
    }
    return b
  }
  state.sb = base
  return { orders }
}

async function runCheck(): Promise<Check> {
  const report = await (await POST(post())).json()
  const c = (report.checks as Check[]).find((x) => x.name === ARM)
  if (!c) throw new Error(`${ARM} check missing from report`)
  return c
}

let fetchStub: InstalledFetchMock
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(NOW))
  // The Sniper Feed check makes a real fetch; stub it so it cannot reach out.
  fetchStub = installFetchMock([jsonRoute("sniper-feed", { deals: [] })])
})
afterEach(() => {
  fetchStub.restore()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("sentinel — FMV Freshness", () => {
  it("is ok one millisecond under the 2 h warn edge and warn exactly on it", async () => {
    install(aged(2 * HOUR - 1))
    const under = await runCheck()
    expect(under.status).toBe("ok")
    expect(under.value).toBe("2.0h")

    install(aged(2 * HOUR))
    expect((await runCheck()).status).toBe("warn")
  })

  it("is warn one millisecond under the 6 h critical edge and critical exactly on it", async () => {
    install(aged(6 * HOUR - 1))
    expect((await runCheck()).status).toBe("warn")

    install(aged(6 * HOUR))
    const at = await runCheck()
    expect(at.status).toBe("critical")
    expect(at.detail).toBe("Latest FMV snapshot: 6.0h ago")
  })

  it("takes both edges from sentinel_threshold_config, on both sides of each", async () => {
    const config: Config = [{ check_name: ARM, warn_at: 1, crit_at: 3, enabled: true }]
    const statusAt = async (ms: number) => {
      install(aged(ms), config)
      return (await runCheck()).status
    }
    // 1 h and 3 h sit inside the DEFAULT ok and warn bands, so each line below
    // fails if the configured value is ignored in favour of the fallback.
    expect(await statusAt(1 * HOUR - 1)).toBe("ok")
    expect(await statusAt(1 * HOUR)).toBe("warn")
    expect(await statusAt(3 * HOUR - 1)).toBe("warn")
    expect(await statusAt(3 * HOUR)).toBe("critical")
  })

  it("asks for the NEWEST snapshot — computed_at descending", async () => {
    const spy = install(aged(0))
    expect((await runCheck()).status).toBe("ok")
    expect(spy.orders).toEqual([["computed_at", { ascending: false }]])
  })

  it("a query error is never ok and states no snapshot age", async () => {
    install({ data: null, error: { message: "permission denied for table fmv_snapshots" } })
    const c = await runCheck()
    expect(c.status).not.toBe("ok")
    expect(c.status).toBe("critical")
    // The false claim would be an AGE derived from a read that returned nothing.
    expect(c.detail).not.toMatch(/Latest FMV snapshot|\dh ago/)
    expect(c.value).toBeUndefined()
    expect(c.detail).toContain("permission denied for table fmv_snapshots")
  })

  it("a statement-timeout query error is an INCONCLUSIVE warn — not ok, and not a page", async () => {
    install({ data: null, error: { message: "canceling statement due to statement timeout" } })
    const c = await runCheck()
    expect(c.status).not.toBe("ok")
    expect(c.status).toBe("warn")
    expect(c.detail).toMatch(/^INCONCLUSIVE \(db saturated\)/)
    expect(c.detail).not.toMatch(/Latest FMV snapshot|\dh ago/)
    expect(c.value).toBeUndefined()
  })

  it("a THROWN read is never ok and states no snapshot age", async () => {
    install({ throws: "socket hang up" })
    const c = await runCheck()
    expect(c.status).not.toBe("ok")
    expect(c.status).toBe("critical")
    expect(c.detail).toContain("socket hang up")
    expect(c.detail).not.toMatch(/Latest FMV snapshot|\dh ago/)
    expect(c.value).toBeUndefined()
  })

  it("an empty table is critical, not a fresh reading", async () => {
    install({ data: [], error: null })
    const c = await runCheck()
    expect(c.status).toBe("critical")
    expect(c.detail).not.toMatch(/\dh ago/)
    expect(c.value).toBeUndefined()
  })

  it("a read with no error and no rows payload does not claim the table is empty", async () => {
    install({ data: null, error: null })
    const c = await runCheck()
    expect(c.status).toBe("critical")
    expect(c.detail).not.toContain("No FMV snapshots found")
    expect(c.detail).toContain("not evaluated")
    expect(c.detail).not.toMatch(/h ago/)
    expect(c.value).toBeUndefined()
  })

  it("an unreadable computed_at states no age — never 'NaNh ago'", async () => {
    install({ data: [{ computed_at: "not-a-timestamp" }], error: null })
    const c = await runCheck()
    expect(c.status).toBe("critical")
    expect(c.detail).not.toContain("NaN")
    expect(c.detail).not.toMatch(/h ago/)
    expect(c.detail).toContain("not-a-timestamp")
    expect(c.value).toBeUndefined()
  })

  it("a NULL computed_at on the newest row states no age", async () => {
    // new Date(null) is the epoch, which is a real number: 495,000 hours "ago".
    install({ data: [{ computed_at: null }], error: null })
    const c = await runCheck()
    expect(c.status).toBe("critical")
    expect(c.detail).not.toMatch(/\dh ago/)
    expect(c.value).toBeUndefined()
  })
})
