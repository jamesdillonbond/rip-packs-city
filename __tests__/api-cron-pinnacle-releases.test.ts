import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { makeReq } from "./cron-req-helper"

// /api/cron/pinnacle-releases — reads Disney Pinnacle's official releases page and hands the parsed
// release book (price, window, units sold, mystery-capsule odds) to ingest_pinnacle_releases (2026-12-06).

let captured: (() => Promise<void>) | null = null
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (fn: () => Promise<void>) => { captured = fn } }
})
const heartbeat = vi.fn<(opts: unknown) => Promise<boolean>>(async () => true)
vi.mock("@/lib/pipeline/heartbeat", () => ({ writeInvocationHeartbeat: (opts: unknown) => heartbeat(opts) }))
const terminal = vi.fn<(opts: unknown) => Promise<boolean>>(async () => true)
vi.mock("@/lib/pipeline/terminal-run", () => ({ logTerminalRun: (opts: unknown) => terminal(opts) }))

const sb = vi.hoisted(() => {
  const s: any = { rpcCalls: [] as any[], rpcResult: { data: null, error: null } as any }
  s.rpc = (fn: string, args: any) => { s.rpcCalls.push({ fn, args }); return Promise.resolve(s.rpcResult) }
  return s
})
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: sb, supabase: sb }))

import { GET, POST } from "@/app/api/cron/pinnacle-releases/route"

const PAGE = readFileSync(join(__dirname, "fixtures", "pinnacle-releases-page.html"), "utf8")

function stubPage(answer: { status?: number; body?: string } | "throw") {
  const f = vi.fn(async () => {
    if (answer === "throw") throw new Error("connect ETIMEDOUT")
    return { ok: (answer.status ?? 200) < 400, status: answer.status ?? 200, text: async () => answer.body ?? PAGE }
  })
  vi.stubGlobal("fetch", f as any)
  return f
}

const saved = { cron: process.env.CRON_SECRET, ingest: process.env.INGEST_SECRET_TOKEN }
beforeEach(() => {
  process.env.CRON_SECRET = "cron-tok"
  process.env.INGEST_SECRET_TOKEN = "ingest-tok"
  captured = null
  sb.rpcCalls = []
  sb.rpcResult = { data: { releases: 3, odds_rows: 9, odds_removed: 0, purchase_counts: 3 }, error: null }
  heartbeat.mockClear()
  terminal.mockClear()
})
afterEach(() => {
  vi.unstubAllGlobals()
  if (saved.cron === undefined) delete process.env.CRON_SECRET
  else process.env.CRON_SECRET = saved.cron
  if (saved.ingest === undefined) delete process.env.INGEST_SECRET_TOKEN
  else process.env.INGEST_SECRET_TOKEN = saved.ingest
})

const req = (auth?: string) => makeReq({ url: "https://t/api/cron/pinnacle-releases", auth })
const lastTerminal = () => terminal.mock.calls.at(-1)?.[0] as any

describe("/api/cron/pinnacle-releases", () => {
  it("rejects a request without the cron or ingest secret, and does no work", async () => {
    const f = stubPage({})
    expect((await GET(req())).status).toBe(401)
    expect((await GET(req("Bearer nope"))).status).toBe(401)
    expect(captured).toBeNull()
    expect(f).not.toHaveBeenCalled()
  })

  it("accepts the secret Vercel cron injects and the ingest token, on GET and POST", async () => {
    stubPage({})
    expect((await GET(req("Bearer cron-tok"))).status).toBe(202)
    expect((await POST(req("Bearer ingest-tok"))).status).toBe(202)
  })

  it("vercel.json schedules the route", () => {
    const v = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8"))
    expect(v.crons.filter((c: any) => c.path === "/api/cron/pinnacle-releases")).toHaveLength(1)
  })

  it("hands the whole parsed page to the writer and reports what the writer says it wrote", async () => {
    const f = stubPage({})
    await GET(req("Bearer cron-tok"))
    await captured!()
    expect(heartbeat).toHaveBeenCalledTimes(1)
    expect(String((f.mock.calls[0] as any[])[0])).toBe("https://disneypinnacle.com/releases")
    expect(sb.rpcCalls).toHaveLength(1)
    expect(sb.rpcCalls[0].fn).toBe("ingest_pinnacle_releases")
    const offered = sb.rpcCalls[0].args.p_releases
    expect(offered.map((r: any) => r.title)).toEqual([
      "Winnie the Pooh Gingerbread Vol.1",
      "Winnie the Pooh: Friends-Giving Vol.2",
      "Walt Disney Mugs Vol.2",
    ])
    expect(offered[0].capsuleEditions[0]).toEqual({ editionId: "2996", odds: 192667, sortOrder: 0 })
    const t = lastTerminal()
    expect(t).toMatchObject({ pipeline: "pinnacle-releases", ok: true, error: null, rowsFound: 3, rowsWritten: 3 })
    expect(t.extra).toMatchObject({ releases_read: 3, capsule_releases: 2, odds_read: 9, on_sale: ["Winnie the Pooh Gingerbread Vol.1"] })
  })

  it("⛔ a page without the release book fails the run and writes nothing", async () => {
    stubPage({ body: "<html><body>Just a moment...</body></html>" })
    await GET(req("Bearer cron-tok"))
    await captured!()
    expect(sb.rpcCalls).toHaveLength(0)
    const t = lastTerminal()
    expect(t.ok).toBe(false)
    expect(t.error).toMatch(/^read: .*no release objects/)
    // Unknown, not zero: nothing was read, so nothing is counted.
    expect(t.rowsFound).toBeNull()
    expect(t.rowsWritten).toBeNull()
  })

  it("⛔ an HTTP error or a thrown fetch fails the run and writes nothing", async () => {
    stubPage({ status: 503 })
    await GET(req("Bearer cron-tok"))
    await captured!()
    expect(lastTerminal()).toMatchObject({ ok: false, error: "read: releases page HTTP 503" })
    stubPage("throw")
    await GET(req("Bearer cron-tok"))
    await captured!()
    expect(lastTerminal().ok).toBe(false)
    expect(lastTerminal().error).toMatch(/^read: connect ETIMEDOUT/)
    expect(sb.rpcCalls).toHaveLength(0)
  })

  it("⛔ a write error fails the run — `ok` is never a hardcoded true", async () => {
    stubPage({})
    sb.rpcResult = { data: null, error: { message: "permission denied for function ingest_pinnacle_releases" } }
    await GET(req("Bearer cron-tok"))
    await captured!()
    const t = lastTerminal()
    expect(t.ok).toBe(false)
    expect(t.error).toMatch(/^write: permission denied/)
    expect(t.rowsFound).toBe(3)
    expect(t.rowsWritten).toBeNull()
  })

  it("⛔ a writer that reports fewer releases than were offered is a failed run", async () => {
    stubPage({})
    sb.rpcResult = { data: { releases: 2, odds_rows: 9, odds_removed: 0, purchase_counts: 0 }, error: null }
    await GET(req("Bearer cron-tok"))
    await captured!()
    expect(lastTerminal()).toMatchObject({ ok: false, error: "wrote 2 of 3 releases", rowsWritten: 2 })
  })

  it("⛔ a writer that answers with no counts is a failed run, not a zero", async () => {
    stubPage({})
    sb.rpcResult = { data: null, error: null }
    await GET(req("Bearer cron-tok"))
    await captured!()
    expect(lastTerminal().ok).toBe(false)
    expect(lastTerminal().error).toMatch(/^write: unexpected result/)
  })
})
