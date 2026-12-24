import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"
import {
  makeSupabaseFixture,
  installFetchMock,
  jsonRoute,
  type InstalledFetchMock,
} from "./helpers/route-harness"

// Pins the `Pipeline Silence` sentinel arm: detect_stalled_pipelines() returns the
// active watchlist rows past their max_silent_minutes, and the arm's verdict is
// decided by SEVERITY, not by count — one high-severity stall pages, any number
// of lower ones warn, and an empty array is the only thing that reads ok.
//
// The edge here is categorical, so "both sides" means: the same payload with and
// without a single high row, and the same arm with and without a single row.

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

const ARM = "Pipeline Silence"
const RPC = "detect_stalled_pipelines"
// The sentence the arm may only say after a read that returned an array.
const HEALTHY = "All watchlisted pipelines running within their max-silent window"

const stall = (pipeline: string, severity: string, silent = 90, max = 60) => ({
  pipeline,
  severity,
  silent_minutes: silent,
  max_silent_minutes: max,
  last_run: "2026-06-15T18:00:00Z",
})

function post(): NextRequest {
  return new NextRequest("https://t/api/sentinel", {
    method: "POST",
    headers: new Headers({ authorization: "Bearer sentinel-token" }),
  })
}

/**
 * Only this arm's RPC carries content; every other read falls through to the
 * harness default. `{ throws }` makes the RPC REJECT, which is the catch branch —
 * supabase-js normally RETURNS its error, so the two paths are tested apart.
 */
function install(answer: { data?: unknown; error?: unknown } | { throws: string }) {
  const base = makeSupabaseFixture({
    sentinel_threshold_config: { data: [], error: null },
    ...("throws" in answer ? {} : { [`rpc:${RPC}`]: answer }),
  }) as { rpc: (name: string) => Promise<unknown> }
  if ("throws" in answer) {
    const baseRpc = base.rpc.bind(base)
    base.rpc = (name: string) =>
      name === RPC ? Promise.reject(new Error(answer.throws)) : baseRpc(name)
  }
  state.sb = base
}

async function runCheck(): Promise<Check> {
  const report = await (await POST(post())).json()
  const c = (report.checks as Check[]).find((x) => x.name === ARM)
  if (!c) throw new Error(`${ARM} check missing from report`)
  return c
}

let fetchStub: InstalledFetchMock
beforeEach(() => {
  // The Sniper Feed check makes a real fetch; stub it so it cannot reach out.
  fetchStub = installFetchMock([jsonRoute("sniper-feed", { deals: [] })])
})
afterEach(() => {
  fetchStub.restore()
  vi.restoreAllMocks()
})

describe("sentinel — Pipeline Silence", () => {
  it("an EMPTY ARRAY is ok, and a single stalled row is not", async () => {
    install({ data: [], error: null })
    const none = await runCheck()
    expect(none.status).toBe("ok")
    expect(none.value).toBe(0)
    expect(none.detail).toBe(HEALTHY)

    install({ data: [stall("wmc-fmv-populate", "medium")], error: null })
    const one = await runCheck()
    expect(one.status).toBe("warn")
    expect(one.value).toBe(1)
    expect(one.detail).toBe("wmc-fmv-populate silent 90m (>60m, medium)")
  })

  it("warns without paging however many stalls there are, while none is high severity", async () => {
    const many = Array.from({ length: 12 }, (_, i) => stall(`lane-${i}`, i % 2 ? "medium" : "low"))
    install({ data: many, error: null })
    const c = await runCheck()
    expect(c.status).toBe("warn")
    expect(c.value).toBe(12)
  })

  it("pages critical as soon as ONE row is high severity", async () => {
    const lower = [stall("lane-a", "medium"), stall("lane-b", "low")]
    install({ data: lower, error: null })
    expect((await runCheck()).status).toBe("warn")

    install({ data: [...lower, stall("topshot-sales-indexer", "high", 400, 30)], error: null })
    const c = await runCheck()
    expect(c.status).toBe("critical")
    expect(c.value).toBe(3)
    expect(c.detail).toContain("topshot-sales-indexer silent 400m (>30m, high)")
  })

  it("an RPC error is never ok and never claims the watchlist is running", async () => {
    install({ data: null, error: { message: "permission denied for function detect_stalled_pipelines" } })
    const c = await runCheck()
    expect(c.status).not.toBe("ok")
    expect(c.status).toBe("warn")
    expect(c.detail).not.toContain(HEALTHY)
    // No count either: "0 stalled" is a measurement this read did not make.
    expect(c.value).toBeUndefined()
    expect(c.detail).toContain("permission denied for function detect_stalled_pipelines")
  })

  // 2026-12-23. The Measurement Blackout arm counts warns that carry the
  // INCONCLUSIVE marker. This arm's error branch had none, so a database that
  // answered nothing left one blind tripwire uncounted (Pipeline Success, the arm
  // below it in the route, has carried the marker since 09-13).
  it("marks a saturation error INCONCLUSIVE so the blackout arm can count it, and marks no other error", async () => {
    for (const message of [
      "canceling statement due to statement timeout",
      "<!DOCTYPE html><html><head><title>522: Connection timed out</title>",
      "",
    ]) {
      install({ data: null, error: { message } })
      const c = await runCheck()
      expect(c.status, message).toBe("warn")
      expect(c.detail.startsWith("INCONCLUSIVE"), `${JSON.stringify(message)} → ${c.detail}`).toBe(true)
      expect(c.detail, message).not.toContain(HEALTHY)
    }

    // A real refusal is a finding, not a blind sweep: no marker.
    install({ data: null, error: { message: "permission denied for function detect_stalled_pipelines" } })
    expect((await runCheck()).detail).not.toContain("INCONCLUSIVE")

    // Nor is an unreadable payload with no error at all.
    install({ data: { rows: [] }, error: null })
    expect((await runCheck()).detail).not.toContain("INCONCLUSIVE")
  })

  it("an RPC error that arrives WITH an array payload is still an error, not that array's verdict", async () => {
    install({ data: [], error: { message: "boom" } })
    const c = await runCheck()
    expect(c.status).not.toBe("ok")
    expect(c.detail).not.toContain(HEALTHY)
    expect(c.value).toBeUndefined()
  })

  it("a THROWN RPC is never ok and never claims the watchlist is running", async () => {
    install({ throws: "socket hang up" })
    const c = await runCheck()
    expect(c.status).not.toBe("ok")
    expect(c.status).toBe("warn")
    expect(c.detail).not.toContain(HEALTHY)
    expect(c.value).toBeUndefined()
    expect(c.detail).toContain("socket hang up")
  })

  it("a payload with no error and no array is never ok", async () => {
    install({ data: null, error: null })
    const c = await runCheck()
    expect(c.status).not.toBe("ok")
    expect(c.detail).not.toContain(HEALTHY)
    expect(c.value).toBeUndefined()
  })
})
