// __tests__/api-cron-panini-collector-walk.test.ts
//
// POST /api/cron/panini-collector-walk — the receiver for scripts/panini-collector-walk.mjs.
// What must hold:
//   - no bearer, no write (401); a malformed body is a 400 before any DB call;
//   - an ingest reports what the RPC WROTE and whether the DB judged the walk complete;
//     a failed or count-less write — including the run row — is a non-2xx;
//   - the run is ok only when the walker AND the DB say complete.

import { beforeEach, describe, expect, it, vi } from "vitest"

const calls: Array<{ fn: string; args: Record<string, unknown> }> = []
const results: Record<string, { data: unknown; error: unknown }> = {}
const heartbeat = { landed: true, opts: null as unknown }

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args })
      return results[fn] ?? { data: null, error: null }
    },
  },
}))
vi.mock("@/lib/pipeline/heartbeat", () => ({
  writeInvocationHeartbeat: async (opts: unknown) => {
    heartbeat.opts = opts
    return heartbeat.landed
  },
}))

import { POST } from "@/app/api/cron/panini-collector-walk/route"
import { MAX_HOLDINGS, parseCollectorWalkBody } from "@/lib/chains/panini/collector-walk"

const TOKEN = "t0ken"
const base = { username: "Jamesdillonbond", walk_started_at: "2026-09-27T20:00:00.000Z" }
const ingest = (over: Record<string, unknown> = {}) => ({
  op: "ingest",
  ...base,
  complete: true,
  profile_state: "public",
  reported_total: 2,
  unopened_packs: 12,
  error: null,
  holdings: [{ url_key: "p__1_10", psku: "p", serial_number: 1, mint_cap: 10 }, { url_key: "q__4_99" }],
  ...over,
})
const req = (body: unknown, auth = `Bearer ${TOKEN}`) =>
  ({
    headers: new Headers(auth ? { authorization: auth } : {}),
    json: async () => {
      if (body === "BAD") throw new Error("bad json")
      return body
    },
  }) as never

beforeEach(() => {
  process.env.INGEST_SECRET_TOKEN = TOKEN
  calls.length = 0
  for (const k of Object.keys(results)) delete results[k]
  heartbeat.landed = true
  heartbeat.opts = null
})

describe("auth + validation", () => {
  it("401s without the bearer and never touches the DB", async () => {
    expect((await POST(req(ingest(), ""))).status).toBe(401)
    expect((await POST(req(ingest(), "Bearer nope"))).status).toBe(401)
    expect(calls).toHaveLength(0)
  })
  it("400s a non-JSON body and a bad op, before any DB call", async () => {
    expect((await POST(req("BAD"))).status).toBe(400)
    expect((await POST(req({ op: "delete", ...base }))).status).toBe(400)
    expect(calls).toHaveLength(0)
  })
  it("parseCollectorWalkBody names each rejection", () => {
    expect(parseCollectorWalkBody({ ...ingest(), username: "0x1234567890abcdef1234" })).toMatchObject({ ok: false, reason: /username/ })
    expect(parseCollectorWalkBody({ ...ingest(), walk_started_at: "yesterday" })).toMatchObject({ ok: false, reason: /walk_started_at/ })
    expect(parseCollectorWalkBody({ ...ingest(), holdings: {} })).toMatchObject({ ok: false, reason: /holdings/ })
    expect(parseCollectorWalkBody({ ...ingest(), holdings: [{ athlete: "x" }] })).toMatchObject({ ok: false, reason: /url_key/ })
    expect(parseCollectorWalkBody({ ...ingest(), holdings: new Array(MAX_HOLDINGS + 1).fill({ url_key: "a" }) })).toMatchObject({ ok: false, reason: /at most/ })
    expect(parseCollectorWalkBody({ ...ingest(), complete: "yes" })).toMatchObject({ ok: false, reason: /complete/ })
    expect(parseCollectorWalkBody({ ...ingest(), profile_state: "open" })).toMatchObject({ ok: false, reason: /profile_state/ })
    expect(parseCollectorWalkBody({ ...ingest(), unopened_packs: -1 })).toMatchObject({ ok: false, reason: /unopened_packs/ })
    expect(parseCollectorWalkBody({ op: "plan", limit: 0 })).toMatchObject({ ok: false, reason: /limit/ })
  })
  it("a walk that delivered holdings is never not_found (11-16: complete walks posted not_found from a bounced later tab)", () => {
    expect(parseCollectorWalkBody({ ...ingest(), profile_state: "not_found" })).toMatchObject({ ok: true, value: { profileState: "public" } })
    // With no holdings the walker's not_found stands — a missing user really is missing.
    expect(parseCollectorWalkBody({ ...ingest(), profile_state: "not_found", holdings: [], complete: false })).toMatchObject({ ok: true, value: { profileState: "not_found" } })
    // Only not_found is corrected; a private claim is left as sent.
    expect(parseCollectorWalkBody({ ...ingest(), profile_state: "private" })).toMatchObject({ ok: true, value: { profileState: "private" } })
  })
  it("an unread count stays null — never 0", () => {
    const r = parseCollectorWalkBody({ ...ingest(), unopened_packs: null, reported_total: undefined })
    expect(r).toMatchObject({ ok: true, value: { unopenedPacks: null, reportedTotal: null } })
  })
})

describe("plan", () => {
  it("returns linked usernames, capped at the limit", async () => {
    results.panini_collector_walk_targets = {
      data: [
        { username: "a", nickname: "A", last_complete_at: null },
        { username: "b", nickname: "B", last_complete_at: "2026-09-26T00:00:00Z" },
      ],
      error: null,
    }
    const r = await POST(req({ op: "plan", limit: 1 }))
    expect(await r.json()).toEqual({ targets: [{ username: "a", nickname: "A", last_complete_at: null }] })
  })
  it("a failed plan read is a non-2xx, not an empty plan", async () => {
    results.panini_collector_walk_targets = { data: null, error: { message: "boom" } }
    expect((await POST(req({ op: "plan", limit: 5 }))).status).toBeGreaterThanOrEqual(500)
  })
})

describe("rotation", () => {
  it("asks the rotation RPC with the limit and returns its names, capped", async () => {
    results.panini_collector_rotation_targets = {
      data: [
        { username: "cbark", nickname: "CBark", cards_seen: 3887, last_walk_at: null },
        { username: "xenuity", nickname: "Xenuity", cards_seen: 669, last_walk_at: "2026-09-20T00:00:00Z" },
      ],
      error: null,
    }
    const r = await POST(req({ op: "rotation", limit: 1 }))
    expect(await r.json()).toEqual({ targets: [{ username: "cbark", nickname: "CBark", last_walk_at: null }] })
    expect(calls).toEqual([{ fn: "panini_collector_rotation_targets", args: { p_limit: 1 } }])
  })
  it("never reads the opt-in plan list, and the plan never reads the rotation", async () => {
    await POST(req({ op: "rotation", limit: 3 }))
    await POST(req({ op: "plan", limit: 3 }))
    expect(calls.map((c) => c.fn)).toEqual(["panini_collector_rotation_targets", "panini_collector_walk_targets"])
  })
  it("a failed rotation read is a non-2xx, not an empty rotation", async () => {
    results.panini_collector_rotation_targets = { data: null, error: { message: "boom" } }
    expect((await POST(req({ op: "rotation", limit: 5 }))).status).toBeGreaterThanOrEqual(500)
  })
  it("rejects a limit outside 1..50", () => {
    expect(parseCollectorWalkBody({ op: "rotation", limit: 0 })).toMatchObject({ ok: false, reason: /limit/ })
    expect(parseCollectorWalkBody({ op: "rotation", limit: 51 })).toMatchObject({ ok: false, reason: /limit/ })
  })
})

describe("heartbeat", () => {
  it("writes the marker at the walk's start; a miss is a 503", async () => {
    expect((await POST(req({ op: "heartbeat", ...base }))).status).toBe(200)
    expect(heartbeat.opts).toMatchObject({ pipeline: "panini-collector-walk", startedAtMs: Date.parse(base.walk_started_at), extra: { username: "jamesdillonbond" } })
    heartbeat.landed = false
    expect((await POST(req({ op: "heartbeat", ...base }))).status).toBe(503)
  })
})

describe("ingest", () => {
  it("sends the whole walk in one RPC call and logs an ok run when walker and DB agree", async () => {
    results.panini_collector_walk_ingest = { data: { written: 2, retired: 1, collected: 2, complete: true }, error: null }
    const r = await POST(req(ingest()))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ written: 2, retired: 1, collected: 2, complete: true, logged: true })
    expect(calls[0].fn).toBe("panini_collector_walk_ingest")
    expect(calls[0].args.p).toMatchObject({ username: "jamesdillonbond", complete: true, profile_state: "public", reported_total: 2, unopened_packs: 12 })
    expect((calls[0].args.p as { holdings: unknown[] }).holdings).toHaveLength(2)
    expect(calls[1]).toMatchObject({ fn: "log_pipeline_run", args: { p_pipeline: "panini-collector-walk", p_ok: true, p_error: null, p_rows_written: 2 } })
  })
  it("a walker 'complete' the DB rejects is logged NOT ok, with the reason", async () => {
    results.panini_collector_walk_ingest = { data: { written: 2, retired: 0, collected: 2, complete: false }, error: null }
    await POST(req(ingest()))
    expect(calls[1].args).toMatchObject({ p_ok: false, p_error: expect.stringMatching(/DB disagreed/) })
  })
  it("an incomplete walk is logged not ok", async () => {
    results.panini_collector_walk_ingest = { data: { written: 1, retired: 0, collected: 1, complete: false }, error: null }
    await POST(req(ingest({ complete: false, error: "stopped at 1/2 cards" })))
    expect(calls[1].args).toMatchObject({ p_ok: false, p_error: "stopped at 1/2 cards" })
  })
  // R131 (2026-10-15): the exact clause shapes production logged (pipeline_runs, 10-12 → 10-15).
  const CAP = "per-walk cap of 10 min reached after 29 of 128 collections"
  const CHUNKED = "per-walk cap of 10 min reached after 50 of 65 collections; 5721 cards posted in 2 chunks of at most 5000 (over the per-call limit), so this walk retires nothing; chunk 1/2"
  it("a walk stopped ONLY by the designed cap is ok + partial, and never claims complete", async () => {
    results.panini_collector_walk_ingest = { data: { written: 1025, retired: 0, collected: 7543, complete: false }, error: null }
    await POST(req(ingest({ complete: false, error: CAP })))
    expect(calls[1].args).toMatchObject({ p_ok: true, p_error: null })
    expect(calls[1].args.p_extra).toMatchObject({ complete: false, partial: true, partial_reason: CAP })
  })
  // 2026-12-06: the walker posts where its time went; the run row must keep it.
  it("the walker's extra.timing reaches the run row unchanged", async () => {
    results.panini_collector_walk_ingest = { data: { written: 1, retired: 0, collected: 1, complete: false }, error: null }
    const timing = { list_ms: 3100, collections: [{ ms: 41000, goto_ms: 29000, first_answer_ms: 33000, loads: 1, pages: 1, read: 4, count: 4 }] }
    await POST(req(ingest({ complete: false, error: CAP, extra: { answers: 2, timing } })))
    expect(calls[1].args.p_extra).toMatchObject({ timing })
  })
  it("cap + over-limit chunking is still a designed partial", async () => {
    results.panini_collector_walk_ingest = { data: { written: 5000, retired: 0, collected: 5867, complete: false }, error: null }
    await POST(req(ingest({ complete: false, error: CHUNKED })))
    expect(calls[1].args).toMatchObject({ p_ok: true, p_error: null })
  })
  it("a cap PLUS any other clause (a short collection) still fails, with the walker's text", async () => {
    const err = `${CAP}; short in 1 collection(s): 2021 Panini NFT Select Football 3/9`
    results.panini_collector_walk_ingest = { data: { written: 3, retired: 0, collected: 3, complete: false }, error: null }
    await POST(req(ingest({ complete: false, error: err })))
    expect(calls[1].args).toMatchObject({ p_ok: false, p_error: err })
    expect(calls[1].args.p_extra).not.toHaveProperty("partial")
  })
  it("a capped walk on a profile that is not public is not a designed partial", async () => {
    results.panini_collector_walk_ingest = { data: { written: 0, retired: 0, collected: 0, complete: false }, error: null }
    await POST(req(ingest({ complete: false, profile_state: "unknown", error: CAP })))
    expect(calls[1].args).toMatchObject({ p_ok: false, p_error: CAP })
  })

  it("an RPC error is a non-2xx and publishes no driver message", async () => {
    results.panini_collector_walk_ingest = { data: null, error: { message: 'relation "panini_user_holdings" does not exist', code: "42P01" } }
    const r = await POST(req(ingest()))
    expect(r.status).toBeGreaterThanOrEqual(400)
    expect(JSON.stringify(await r.json())).not.toMatch(/panini_user_holdings/)
  })
  it("an answer with no write count is a 502, never a success", async () => {
    results.panini_collector_walk_ingest = { data: { retired: 0 }, error: null }
    expect((await POST(req(ingest()))).status).toBe(502)
  })
  it("a run row that did not land is a 503 that still says what was written", async () => {
    results.panini_collector_walk_ingest = { data: { written: 2, retired: 0, collected: 2, complete: true }, error: null }
    results.log_pipeline_run = { data: null, error: { message: "boom" } }
    const r = await POST(req(ingest()))
    expect(r.status).toBe(503)
    expect(await r.json()).toMatchObject({ written: 2, logged: false })
  })
})
