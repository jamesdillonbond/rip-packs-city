import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"
import {
  makeSupabaseFixture,
  installFetchMock,
  jsonRoute,
  type InstalledFetchMock,
} from "./helpers/route-harness"

// Pins the `Pipeline Success` sentinel arm — the long-horizon one, NOT `Pipeline
// Success Coverage` (which has its own file). detect_pipelines_without_success()
// returns the armed watchlist rows whose newest ok=true run is older than their
// own max_minutes_without_success. Like Pipeline Silence, the verdict turns on
// SEVERITY, not on count: one high row pages, any number of lower ones warn, and
// an empty array is the only thing that reads ok.
//
// It is a SEPARATE RPC from Silence's, and that is asserted here too: a pipeline
// that runs and fails is invisible to detect_stalled_pipelines by design, so an
// arm wired to the wrong function would read green through exactly that case.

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

const ARM = "Pipeline Success"
const RPC = "detect_pipelines_without_success"
// The sentence the arm may only say after a read that returned an array.
const HEALTHY = "Every armed pipeline has succeeded inside its own no-success window"

const failing = (pipeline: string, severity: string, minutes = 972, max = 360) => ({
  pipeline,
  severity,
  minutes_without_success: minutes,
  max_minutes_without_success: max,
})

function post(): NextRequest {
  return new NextRequest("https://t/api/sentinel", {
    method: "POST",
    headers: new Headers({ authorization: "Bearer sentinel-token" }),
  })
}

/**
 * Only this arm's RPC carries content; every other read — including Silence's
 * detect_stalled_pipelines — falls through to the harness default (an empty
 * array). `{ throws }` makes the RPC REJECT, which is the catch branch.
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

async function runChecks(): Promise<Check[]> {
  const report = await (await POST(post())).json()
  return report.checks as Check[]
}
async function runCheck(): Promise<Check> {
  const c = (await runChecks()).find((x) => x.name === ARM)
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

describe("sentinel — Pipeline Success", () => {
  it("an EMPTY ARRAY is ok, and a single pipeline without a success is not", async () => {
    install({ data: [], error: null })
    const none = await runCheck()
    expect(none.status).toBe("ok")
    expect(none.value).toBe(0)
    expect(none.detail).toBe(HEALTHY)

    install({ data: [failing("topshot-fmv-populate", "medium")], error: null })
    const one = await runCheck()
    expect(one.status).toBe("warn")
    expect(one.value).toBe(1)
    expect(one.detail).toBe("topshot-fmv-populate 972m since the last success (>360m, medium)")
  })

  it("warns without paging however many pipelines are failing, while none is high severity", async () => {
    const many = Array.from({ length: 12 }, (_, i) => failing(`lane-${i}`, i % 2 ? "medium" : "low"))
    install({ data: many, error: null })
    const c = await runCheck()
    expect(c.status).toBe("warn")
    expect(c.value).toBe(12)
  })

  it("pages critical as soon as ONE row is high severity", async () => {
    const lower = [failing("lane-a", "medium"), failing("lane-b", "low")]
    install({ data: lower, error: null })
    expect((await runCheck()).status).toBe("warn")

    install({ data: [...lower, failing("topshot-sales-indexer", "high", 185, 60)], error: null })
    const c = await runCheck()
    expect(c.status).toBe("critical")
    expect(c.value).toBe(3)
    expect(c.detail).toContain("topshot-sales-indexer 185m since the last success (>60m, high)")
  })

  it("reads its OWN RPC — a no-success row does not move Pipeline Silence", async () => {
    install({ data: [failing("topshot-sales-indexer", "high")], error: null })
    const checks = await runChecks()
    expect(checks.find((c) => c.name === ARM)?.status).toBe("critical")
    expect(checks.find((c) => c.name === "Pipeline Silence")?.status).toBe("ok")
  })

  it("an RPC error is never ok and never claims every pipeline succeeded", async () => {
    install({ data: null, error: { message: "permission denied for function detect_pipelines_without_success" } })
    const c = await runCheck()
    expect(c.status).not.toBe("ok")
    expect(c.status).toBe("warn")
    expect(c.detail).not.toContain(HEALTHY)
    // No count either: "0 failing" is a measurement this read did not make.
    expect(c.value).toBeUndefined()
    expect(c.detail).toContain("permission denied for function detect_pipelines_without_success")
  })

  it("an RPC error that arrives WITH an array payload is still an error, not that array's verdict", async () => {
    install({ data: [], error: { message: "boom" } })
    const c = await runCheck()
    expect(c.status).not.toBe("ok")
    expect(c.detail).not.toContain(HEALTHY)
    expect(c.value).toBeUndefined()
  })

  it("a THROWN RPC is never ok and never claims every pipeline succeeded", async () => {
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
