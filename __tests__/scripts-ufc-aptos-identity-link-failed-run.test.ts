import { describe, it, expect, afterEach } from "vitest"
import { spawn } from "node:child_process"
import http from "node:http"
import path from "node:path"
import type { AddressInfo } from "node:net"
import { isStatementTimeout, readWithTimeoutRetry } from "../scripts/lib/retry-statement-timeout.mjs"

// 2026-12-03 9:34 PM PT: GitHub run 47274742020 went red. scripts/ufc-aptos-identity-link.mjs opens with
// get_ufc_identity_link_candidates, which took 42 s cold against service_role's 30 s statement_timeout
// (19 s on the very next call). The script threw the PostgrestError at top level: nothing printed, no
// pipeline_runs row. These pin the two halves of the fix — a killed read is re-sent, and a run that
// still fails is RECORDED as failed instead of vanishing.

const TIMEOUT = { code: "57014", message: "canceling statement due to statement timeout", details: null, hint: null }

describe("readWithTimeoutRetry", () => {
  it("re-sends a read killed by statement_timeout and returns the attempt that worked", async () => {
    const answers = [{ data: null, error: TIMEOUT }, { data: null, error: TIMEOUT }, { data: [{ w: "0xabc" }], error: null }]
    let calls = 0
    const retried: number[] = []
    const r = await readWithTimeoutRetry(async () => answers[calls++], { sleep: async () => {}, onRetry: (n: number) => retried.push(n) })
    expect(r).toEqual({ data: [{ w: "0xabc" }], error: null, attempts: 3 })
    expect(calls).toBe(3)
    expect(retried).toEqual([1, 2])
  })

  it("gives up after the last attempt and hands back the error, never a success", async () => {
    let calls = 0
    const r = await readWithTimeoutRetry(async () => { calls++; return { data: null, error: TIMEOUT } }, { attempts: 3, sleep: async () => {} })
    expect(calls).toBe(3)
    expect(r.error).toBe(TIMEOUT)
    expect(r.data).toBeNull()
    expect(r.attempts).toBe(3)
  })

  it("does not re-send any other error (a missing grant is not fixed by asking again)", async () => {
    const denied = { code: "42501", message: "permission denied for function get_ufc_identity_link_candidates" }
    let calls = 0
    const r = await readWithTimeoutRetry(async () => { calls++; return { data: null, error: denied } }, { sleep: async () => {} })
    expect(calls).toBe(1)
    expect(r.error).toBe(denied)
  })

  it("only 57014 is a statement timeout", () => {
    expect(isStatementTimeout(TIMEOUT)).toBe(true)
    expect(isStatementTimeout({ code: "57P01", message: "terminating connection" })).toBe(false)
    expect(isStatementTimeout({ message: "canceling statement due to statement timeout" })).toBe(false)
    expect(isStatementTimeout(null)).toBe(false)
  })
})

// The script itself, run as CI runs it, against a stand-in for PostgREST.
type LogBody = {
  p_pipeline?: string
  p_ok?: boolean
  p_error?: string
  p_rows_found?: number | null
  p_rows_written?: number | null
  p_extra?: { candidates_read_attempts?: number }
}
type Hit = { path: string; body: LogBody }
let server: http.Server | undefined

function standIn(answer: (hit: Hit, nth: number) => { status: number; json: unknown }) {
  const hits: Hit[] = []
  const counts = new Map<string, number>()
  return new Promise<{ url: string; hits: Hit[] }>((resolve) => {
    server = http.createServer((req, res) => {
      let raw = ""
      req.on("data", (c) => (raw += c))
      req.on("end", () => {
        const p = (req.url ?? "").split("?")[0]
        const hit: Hit = { path: p, body: raw ? (JSON.parse(raw) as LogBody) : {} }
        hits.push(hit)
        const nth = (counts.get(p) ?? 0) + 1
        counts.set(p, nth)
        const a = answer(hit, nth)
        res.writeHead(a.status, { "content-type": "application/json" })
        res.end(JSON.stringify(a.json))
      })
    })
    server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}`, hits }))
  })
}

function runScript(url: string, args: string[]) {
  return new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
    const child = spawn(process.execPath, [path.resolve("scripts/ufc-aptos-identity-link.mjs"), ...args], {
      env: { ...process.env, SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: "test-key", APTOS_API_KEY: "" },
    })
    let out = ""
    let err = ""
    child.stdout.on("data", (c) => (out += c))
    child.stderr.on("data", (c) => (err += c))
    child.on("close", (code) => resolve({ code, out, err }))
  })
}

const CANDIDATES = "/rest/v1/rpc/get_ufc_identity_link_candidates"
const LOG = "/rest/v1/rpc/log_pipeline_run"

afterEach(async () => {
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()))
  server = undefined
})

describe("scripts/ufc-aptos-identity-link.mjs", () => {
  it("a candidates read that times out on every attempt is recorded as a FAILED run, and the process exits 1", async () => {
    const s = await standIn((hit) => (hit.path === CANDIDATES ? { status: 500, json: TIMEOUT } : { status: 200, json: null }))
    const r = await runScript(s.url, ["--apply"])
    expect(r.code).toBe(1)
    expect(s.hits.filter((h) => h.path === CANDIDATES)).toHaveLength(4)
    const logs = s.hits.filter((h) => h.path === LOG)
    expect(logs).toHaveLength(1)
    expect(logs[0].body.p_pipeline).toBe("ufc-aptos-identity-link")
    expect(logs[0].body.p_ok).toBe(false)
    expect(logs[0].body.p_error).toContain("candidates read")
    expect(logs[0].body.p_error).toContain("57014")
    // Not 0: the run counted nothing, and a 0 would read as "nothing to link".
    expect(logs[0].body.p_rows_found).toBeNull()
    expect(logs[0].body.p_rows_written).toBeNull()
    expect(r.err).toContain("FAILED at candidates read")
  }, 30_000)

  it("a candidates read that is killed once and then answers finishes the run as ok", async () => {
    const s = await standIn((hit, nth) => {
      if (hit.path === CANDIDATES) return nth === 1 ? { status: 500, json: TIMEOUT } : { status: 200, json: [] }
      if (hit.path === "/rest/v1/ufc_aptos_wallet_links") return { status: 200, json: [] }
      return { status: 200, json: null }
    })
    const r = await runScript(s.url, ["--apply"])
    expect(r.code).toBe(0)
    expect(s.hits.filter((h) => h.path === CANDIDATES)).toHaveLength(2)
    const logs = s.hits.filter((h) => h.path === LOG)
    expect(logs).toHaveLength(1)
    expect(logs[0].body.p_ok).toBe(true)
    expect(logs[0].body.p_extra?.candidates_read_attempts).toBe(2)
  }, 30_000)

  it("a dry run that fails writes NO pipeline_runs row (it is not a production run) but still exits 1", async () => {
    const s = await standIn((hit) => (hit.path === CANDIDATES ? { status: 403, json: { code: "42501", message: "permission denied" } } : { status: 200, json: null }))
    const r = await runScript(s.url, [])
    expect(r.code).toBe(1)
    expect(s.hits.filter((h) => h.path === CANDIDATES)).toHaveLength(1)
    expect(s.hits.filter((h) => h.path === LOG)).toHaveLength(0)
  }, 30_000)
})
