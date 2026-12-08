import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { makeReq } from "./cron-req-helper"

// /api/cron/topshot-container-recipe-seed — the route around lib/packs/container-recipe-seed.ts
// (its parser and writer are tested in lib-packs-container-recipe-seed.test.ts). Pinned here: the
// auth gate, the 202 + after() shape, a heartbeat before the work, and the run's honesty — ok and
// rows_written come from the run's result (rows the insert RETURNED), and a THROWN run is a failed
// run with its message, never ok with zero rows. Added 2026-12-07 when the route shipped without a
// test (api-route-tsx-test-completeness reddened main).

let captured: (() => Promise<void>) | null = null
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (fn: () => Promise<void>) => { captured = fn } }
})
const heartbeat = vi.fn<(opts: unknown) => Promise<boolean>>(async () => true)
vi.mock("@/lib/pipeline/heartbeat", () => ({ writeInvocationHeartbeat: (opts: unknown) => heartbeat(opts) }))
const terminal = vi.fn<(opts: unknown) => Promise<boolean>>(async () => true)
vi.mock("@/lib/pipeline/terminal-run", () => ({ logTerminalRun: (opts: unknown) => terminal(opts) }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { tag: "admin" }, supabase: {} }))

const seed = vi.hoisted(() => ({ impl: async (_db: unknown): Promise<unknown> => ({}) }))
vi.mock("@/lib/packs/container-recipe-seed", () => ({ runContainerRecipeSeed: (db: unknown) => seed.impl(db) }))

import { GET, POST } from "@/app/api/cron/topshot-container-recipe-seed/route"

type TerminalOpts = { pipeline: string; ok: boolean; error?: string | null; rowsFound: number; rowsWritten: number; rowsSkipped: number; extra: { seeded: string[] } }

const saved = { cron: process.env.CRON_SECRET, ingest: process.env.INGEST_SECRET_TOKEN }
beforeEach(() => {
  process.env.CRON_SECRET = "cron-tok"
  process.env.INGEST_SECRET_TOKEN = "ingest-tok"
  captured = null
  heartbeat.mockClear()
  terminal.mockClear()
  seed.impl = async () => ({
    ok: true,
    error: null,
    containers: 4,
    pending: 2,
    seeded: ["8967"],
    rowsWritten: 3,
    skipped: [{ dist_id: "8968", reason: "pack total does not reconcile" }],
  })
})
afterEach(() => {
  process.env.CRON_SECRET = saved.cron
  process.env.INGEST_SECRET_TOKEN = saved.ingest
})

describe("/api/cron/topshot-container-recipe-seed", () => {
  it("401s without a matching bearer and schedules no work", async () => {
    const res = await POST(makeReq({ auth: "Bearer wrong" }))
    expect(res.status).toBe(401)
    expect(captured).toBeNull()
  })

  it("accepts either secret with a 202 and runs the work in after()", async () => {
    for (const [handler, tok] of [[POST, "cron-tok"], [GET, "ingest-tok"]] as const) {
      captured = null
      const res = await handler(makeReq({ auth: `Bearer ${tok}` }))
      expect(res.status).toBe(202)
      expect(await res.json()).toMatchObject({ ok: true, accepted: true, pipeline: "topshot-container-recipe-seed" })
      expect(captured).toBeTypeOf("function")
    }
  })

  it("writes the heartbeat BEFORE the work and logs the run's own result", async () => {
    const order: string[] = []
    heartbeat.mockImplementationOnce(async () => (order.push("heartbeat"), true))
    seed.impl = async (db) => {
      order.push("seed")
      expect(db).toEqual({ tag: "admin" })
      return { ok: true, error: null, containers: 4, pending: 2, seeded: ["8967"], rowsWritten: 3, skipped: [{ dist_id: "8968", reason: "x" }] }
    }
    await POST(makeReq({ auth: "Bearer cron-tok" }))
    await captured!()
    expect(order).toEqual(["heartbeat", "seed"])
    expect(terminal).toHaveBeenCalledTimes(1)
    const t = terminal.mock.calls[0][0] as TerminalOpts
    expect(t.pipeline).toBe("topshot-container-recipe-seed")
    expect(t.ok).toBe(true)
    expect(t.rowsFound).toBe(2)
    expect(t.rowsWritten).toBe(3)
    expect(t.rowsSkipped).toBe(1)
    expect(t.extra.seeded).toEqual(["8967"])
  })

  it("a failed run (ok:false) is logged as failed with its error, not as success", async () => {
    seed.impl = async () => ({ ok: false, error: "insert failed: lock timeout", containers: 4, pending: 2, seeded: [], rowsWritten: 0, skipped: [] })
    await POST(makeReq({ auth: "Bearer cron-tok" }))
    await captured!()
    const t = terminal.mock.calls[0][0] as TerminalOpts
    expect(t.ok).toBe(false)
    expect(t.error).toContain("lock timeout")
    expect(t.rowsWritten).toBe(0)
  })

  it("a THROWN run is a failed run carrying its message — never ok with zero rows", async () => {
    seed.impl = async () => {
      throw new Error("pack_distributions: canceling statement due to statement timeout")
    }
    await POST(makeReq({ auth: "Bearer cron-tok" }))
    await captured!()
    const t = terminal.mock.calls[0][0] as TerminalOpts
    expect(t.ok).toBe(false)
    expect(t.error).toContain("statement timeout")
    expect(t.rowsWritten).toBe(0)
  })
})
