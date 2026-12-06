import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextRequest } from "next/server"

// 2026-12-06: the MFL API reader runs in a real browser on app.playmfl.com and POSTs here
// cross-origin. Pinned: nothing is written without a well-formed token; a token the DATABASE
// refuses is a 401; a failed write is a 503, never ok; CORS answers MFL's app origin only; the
// run's pipeline_runs row says ok only when the listings walk COMPLETED.

const state = vi.hoisted(() => ({ rpc: [] as Array<[string, Record<string, unknown>]>, answers: [] as unknown[], run: null as unknown }))

vi.mock("@/lib/api/bounded-read", () => ({ boundedRead: (q: PromiseLike<unknown>) => q }))
vi.mock("@/lib/supabase", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["select", "not", "order", "limit"]) chain[m] = () => chain
  chain.maybeSingle = () => Promise.resolve({ data: state.run, error: null })
  return {
    supabaseAdmin: {
      rpc: (name: string, args: Record<string, unknown>) => {
        state.rpc.push([name, args])
        if (name === "log_pipeline_run") return Promise.resolve({ data: null, error: null })
        return Promise.resolve(state.answers.shift() ?? { data: null, error: { message: "no answer queued" } })
      },
      from: () => chain,
    },
  }
})

import { GET, OPTIONS, POST } from "@/app/api/public/mfl/api-sync/route"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { MFL_API_READER_SOURCE, MFL_APP_ORIGIN, MFL_LISTING_HORIZON_DAYS, MFL_LISTING_PAGE_GAP_MS } from "@/lib/flow-items/mfl-api-reader"

const TOKEN = "a".repeat(64)
const post = (body: unknown) => POST(new NextRequest("https://www.rippackscity.com/api/public/mfl/api-sync", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "text/plain" } }))
const calls = (name: string) => state.rpc.filter((c) => c[0] === name)

beforeEach(() => {
  state.rpc = []
  state.answers = []
  state.run = null
})

describe("/api/public/mfl/api-sync", () => {
  it("CORS answers MFL's app origin only, on every verb", async () => {
    expect(OPTIONS().headers.get("access-control-allow-origin")).toBe(MFL_APP_ORIGIN)
    const r = await post({ token: "nope", action: "ingest" })
    expect(r.headers.get("access-control-allow-origin")).toBe("https://app.playmfl.com")
    expect(r.headers.get("access-control-allow-origin")).not.toBe("*")
  })

  it("GET ?reader=1 serves the reader text; any other GET is a 404", async () => {
    const r = GET(new NextRequest("https://x.test/api/public/mfl/api-sync?reader=1"))
    expect(r.status).toBe(200)
    expect(await r.text()).toBe(MFL_API_READER_SOURCE)
    expect(GET(new NextRequest("https://x.test/api/public/mfl/api-sync")).status).toBe(404)
  })

  it("a missing or malformed token is refused before the database is touched", async () => {
    for (const body of [{ action: "ingest" }, { token: "short", action: "ingest" }, { token: 5, action: "targets" }, { token: "Z".repeat(64), action: "ingest" }]) {
      expect((await post(body)).status).toBe(401)
    }
    expect((await post("not json")).status).toBe(400)
    expect((await post([1])).status).toBe(400)
    expect((await post({ token: TOKEN, action: "delete" })).status).toBe(400)
    expect(state.rpc).toHaveLength(0)
  })

  it("a token the database refuses is a 401 and carries its reason; a failed write is a 503", async () => {
    for (const reason of ["unknown_token", "run_finished", "token_expired"]) {
      state.answers.push({ data: { ok: false, error: reason }, error: null })
      const r = await post({ token: TOKEN, action: "ingest", players: [{ id: 1, age: 20 }] })
      expect(r.status).toBe(401)
      expect(await r.json()).toEqual({ ok: false, error: reason })
    }
    state.answers.push({ data: null, error: { message: "Service temporarily unavailable." } })
    const failed = await post({ token: TOKEN, action: "ingest", players: [{ id: 1, age: 20 }] })
    expect(failed.status).toBe(503)
    expect((await failed.json()).ok).toBe(false)
  })

  it("ingest passes the rows through with the token and reports what the database wrote", async () => {
    state.answers.push({ data: { ok: true, listings: 2, players: 1 }, error: null })
    const r = await post({ token: TOKEN, action: "ingest", players: [{ id: 1, age: 20 }], listings: [{ id: 9, player_id: 1, price: 5 }, { id: 10, player_id: 2, price: 7 }] })
    expect(await r.json()).toEqual({ ok: true, listings: 2, players: 1 })
    const [, args] = calls("mfl_api_sync_ingest")[0]
    expect(args.p_token).toBe(TOKEN)
    expect(args.p_payload).toMatchObject({ finish: false, listings_complete: false, players: [{ id: 1, age: 20 }] })
    expect(calls("log_pipeline_run")).toHaveLength(0)
  })

  it("more than 2,000 rows in one call is refused, not truncated", async () => {
    const r = await post({ token: TOKEN, action: "ingest", listings: Array.from({ length: 2001 }, (_, i) => ({ id: i })) })
    expect(r.status).toBe(413)
    expect(state.rpc).toHaveLength(0)
  })

  it("targets checks the token with an EMPTY ingest first, then returns ids; a refused token gets none", async () => {
    state.answers.push({ data: { ok: true, listings: 0, players: 0 }, error: null }, { data: [{ player_id: 11 }, { player_id: "12" }, { player_id: null }], error: null })
    const r = await post({ token: TOKEN, action: "targets" })
    expect(await r.json()).toEqual({ ok: true, targets: [11, 12] })
    expect(calls("mfl_api_sync_ingest")[0][1].p_payload).toEqual({})
    state.rpc = []
    state.answers.push({ data: { ok: false, error: "token_expired" }, error: null })
    expect((await post({ token: TOKEN, action: "targets" })).status).toBe(401)
    expect(calls("mfl_api_sync_targets")).toHaveLength(0)
  })

  it("finish logs one run: ok only when the listings walk completed, with the run row's own counts", async () => {
    state.answers.push({ data: { ok: true, listings: 0, players: 0 }, error: null })
    state.run = { listings_complete: true, listings_seen: 4100, players_seen: 300, note: "pages 82", started_at: "2026-12-06T19:00:00Z" }
    await post({ token: TOKEN, action: "ingest", finish: true, listings_complete: true, note: "pages 82" })
    expect(calls("log_pipeline_run")[0][1]).toMatchObject({ p_pipeline: "mfl-api-sync", p_ok: true, p_error: null, p_rows_written: 4400 })

    state.rpc = []
    state.answers.push({ data: { ok: true, listings: 0, players: 0 }, error: null })
    state.run = { listings_complete: false, listings_seen: 1850, players_seen: 0, note: "listings stopped 0 at page 37", started_at: "2026-12-06T19:00:00Z" }
    await post({ token: TOKEN, action: "ingest", finish: true, listings_complete: false })
    const log = calls("log_pipeline_run")[0][1]
    expect(log.p_ok).toBe(false)
    expect(String(log.p_error)).toContain("listings walk incomplete")
  })
})

describe("the reader source", () => {
  it("is one self-contained script: parses, no backticks / backslashes / template holes, paced, token never in a URL", () => {
    expect(() => new Function(MFL_API_READER_SOURCE)).not.toThrow()
    expect(MFL_API_READER_SOURCE).not.toMatch(/[`\\]|\$\{/)
    expect(MFL_API_READER_SOURCE).toContain(`await sleep(${MFL_LISTING_PAGE_GAP_MS})`)
    expect(MFL_LISTING_PAGE_GAP_MS).toBeGreaterThanOrEqual(3000)
    expect(MFL_API_READER_SOURCE).not.toMatch(/[?&]token=/)
    // A walk is complete ONLY on a short last page or on reaching the horizon; a refusal or the
    // time cap breaks out with complete still false.
    expect(MFL_API_READER_SOURCE).toContain("if (rows.length < 50) { complete = true; break; }")
    expect(MFL_API_READER_SOURCE).toContain("if (oldest !== null && oldest < HORIZON) { complete = true;")
    expect(MFL_API_READER_SOURCE.match(/complete = true/g)).toHaveLength(2)
  })

  it("the reader's horizon is the horizon the database publishes (3 days on both sides)", () => {
    expect(MFL_API_READER_SOURCE).toContain("var HORIZON = T0 - " + MFL_LISTING_HORIZON_DAYS * 86_400_000 + ";")
    const dir = join(process.cwd(), "supabase", "migrations")
    // The NEWEST migration that (re)defines the function is the live body.
    const files = readdirSync(dir).filter((f) => /^\d{14}_/.test(f)).sort()
    const defs = files.filter((f) => /create or replace function public\.get_mfl_open_listings\(/.test(readFileSync(join(dir, f), "utf8")))
    expect(defs.length).toBeGreaterThan(0)
    const body = readFileSync(join(dir, defs[defs.length - 1]), "utf8")
    expect(body).toContain("l.listed_at >= w.started_at - interval '" + MFL_LISTING_HORIZON_DAYS + " days'")
  })
})
