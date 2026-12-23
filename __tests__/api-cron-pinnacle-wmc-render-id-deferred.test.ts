import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"

// Deep drive of /api/cron/pinnacle-wmc-render-id's DEFERRED after() body (the
// sibling test only pins auth + the 202 ack). This route pulls unresolved Pinnacle
// wmc rows, resolves render_id/serial via mint records then Dapper's Atlas
// GetNFTs (through the DB: atlas_disney_begin + atlas_await_response — the
// Studio GraphQL died 2026-11-17, #218), updates wmc,
// derives catalog fields, and drains a batch of pinnacle_sales render_ids — all in
// after(). The legs worth pinning (each a documented 2026-06-10 dark-500 risk or a
// best-effort guard):
//   - candidate-read { error } → logs ok:false "candidate_read: ..." and returns
//     (the statement that used to 500 before log_pipeline_run)
//   - happy path → Atlas-resolved rows update wmc, derive runs, sales drain updates,
//     final log ok:true with the telemetry envelope
//   - an Atlas chunk failing → atlasErrors++ and final ok:false "N atlas chunk errors"
//   - the sales drain never STOPS the wmc work, but its failure fails the run
//     (inverted 2026-09-26 — it used to report ok:true over a broken lane)
//   - resolved / derived count rows that LANDED, never rows attempted
//   - null-render_id nodes are skipped

vi.hoisted(() => {
  process.env.INGEST_SECRET_TOKEN = "tok"
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co"
  process.env.SUPABASE_SERVICE_ROLE_KEY = "svc"
})

let capturedAfter: null | (() => Promise<void>) = null
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (fn: () => Promise<void>) => { capturedAfter = fn } }
})

// Configurable Supabase behavior.
const st = vi.hoisted(() => ({
  selectResult: { data: [] as any, error: null as any },
  updateResult: { data: null as any, error: null as any },
  // pinnacle_mint_events (lib/pinnacle/render-lookup.ts, 2026-11-08): none unless a test plants them
  mintResult: { data: [] as any, error: null as any },
  rpcImpl: {} as Record<string, (params?: any) => Promise<any>>,
}))
const rpc = vi.hoisted(() => vi.fn(async (name: string, params?: any) => {
  const impl = st.rpcImpl[name]
  return impl ? impl(params) : { data: null, error: null }
}))
function makeBuilder(table?: string) {
  let op: "select" | "update" = "select"
  let inIds: string[] | null = null
  const b: any = {
    in: (_c: string, ids: string[]) => { inIds = ids; return b },
    not: () => b,
    // .update(...).select("moment_id") is still the update (the route reads the landed rows).
    select: () => { if (op !== "update") op = "select"; return b },
    update: () => { op = "update"; return b },
    eq: () => b,
    is: () => b,
    limit: () => b,
    then: (resolve: any) => {
      if (table === "pinnacle_mint_events") {
        if (st.mintResult.error) return resolve(st.mintResult)
        return resolve({ data: (st.mintResult.data ?? []).filter((r: any) => !inIds || inIds.includes(r.nft_id)), error: null })
      }
      return resolve(op === "update" ? st.updateResult : st.selectResult)
    },
  }
  return b
}
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ from: (t: string) => makeBuilder(t), rpc: (...a: any[]) => rpc(...(a as [string, any?])) }),
}))

import { GET } from "@/app/api/cron/pinnacle-wmc-render-id/route"

const url = "https://t/api/cron/pinnacle-wmc-render-id"
const req = (opts: { auth?: string; token?: string } = {}) => {
  const u = new URL(url + (opts.token ? `?token=${opts.token}` : ""))
  const headers = new Headers()
  if (opts.auth) headers.set("authorization", opts.auth)
  return { headers, nextUrl: u, url: u.toString() } as any
}

// Atlas fixture: id -> { serialNumber, renderId }. GetNFTs echoes back an NFT per
// requested id the fixture knows (an unknown id is simply absent, as on Atlas).
const atlasFixture: Record<string, { serialNumber: string | null; renderId: string | null }> = {}
let atlasMode: "ok" | "notok" | "nobody" = "ok"
const atlasAsked: string[][] = []
const pending = new Map<number, any>()
let nextReq = 1

function installAtlas() {
  // The production transport (lib/pinnacle/atlas-disney.ts): begin enqueues, await answers.
  st.rpcImpl.atlas_disney_begin = async (params: any) => {
    const id = nextReq++
    pending.set(id, params)
    return { data: id, error: null }
  }
  st.rpcImpl.atlas_await_response = async (params: any) => {
    const begun = pending.get(params.p_request_id)
    expect(begun.p_method).toBe("NFTService/GetNFTs")
    const ids: string[] = begun.p_body.nftIds
    atlasAsked.push(ids)
    if (atlasMode === "notok") return { data: { ok: false, status: 400, error: '{"code":"invalid_argument"}' }, error: null }
    if (atlasMode === "nobody") return { data: { ok: true, body: {} }, error: null }
    return {
      data: {
        ok: true,
        body: {
          nfts: ids
            .filter((id) => atlasFixture[id])
            .map((id) => ({ id, serialNumber: atlasFixture[id].serialNumber, renderId: atlasFixture[id].renderId })),
        },
      },
      error: null,
    }
  }
}
const atlasCalls = () => rpc.mock.calls.filter((c) => c[0] === "atlas_disney_begin").length

function logParams() {
  return rpc.mock.calls.find((c) => c[0] === "log_pipeline_run")?.[1]
}
async function drive(r = req({ auth: "Bearer tok" })) {
  const res = await GET(r)
  expect(res.status).toBe(202)
  expect(typeof capturedAfter).toBe("function")
  await capturedAfter!()
}

beforeEach(() => {
  process.env.INGEST_SECRET_TOKEN = "tok"
  capturedAfter = null
  rpc.mockClear()
  st.selectResult = { data: [], error: null }
  // Each update lands on one row unless a test says otherwise.
  st.updateResult = { data: [{ moment_id: "x" }], error: null }
  st.mintResult = { data: [], error: null }
  st.rpcImpl = {
    log_pipeline_run: async () => ({ data: null, error: null }),
    derive_pinnacle_wmc_from_catalog: async () => ({ data: 1, error: null }),
    pinnacle_sales_unresolved_render_nft_ids: async () => ({ data: [] }),
    pinnacle_sales_set_render_ids: async () => ({ data: 0 }),
    pinnacle_sales_fill_render_from_siblings: async () => ({ data: 0, error: null }),
  }
  for (const k of Object.keys(atlasFixture)) delete atlasFixture[k]
  atlasMode = "ok"
  atlasAsked.length = 0
  pending.clear()
  installAtlas()
})
afterEach(() => vi.unstubAllGlobals())

describe("/api/cron/pinnacle-wmc-render-id — deferred body", () => {
  it("401 with a wrong bearer and with the correct secret in ?token= (the query form is retired (2026-11-26)); accepts the bearer", async () => {
    expect((await GET(req({ auth: "Bearer nope" }))).status).toBe(401)
    // ?token= form is refused even with the correct secret, and queues no deferred work
    st.selectResult = { data: [], error: null }
    capturedAfter = null
    const refused = await GET(req({ token: "tok" }))
    expect(refused.status).toBe(401)
    expect((await refused.json()).accepted).toBeUndefined()
    expect(capturedAfter).toBeNull()
    // the header form is the accepted lane
    const res = await GET(req({ auth: "Bearer tok" }))
    expect(res.status).toBe(202)
  })

  it("candidate-read { error } → logs ok:false 'candidate_read:' and returns early (no Atlas)", async () => {
    st.selectResult = { data: null, error: { message: "statement timeout" } }
    await drive()
    const p = logParams()
    expect(p.p_ok).toBe(false)
    expect(p.p_error).toBe("candidate_read: statement timeout")
    expect(atlasCalls()).toBe(0)
    expect(p.p_extra.stage).toBe("candidate_read")
  })

  it("happy path → Atlas-resolved rows update wmc, derive runs, sales drain updates, ok:true", async () => {
    st.selectResult = { data: [{ moment_id: "1" }, { moment_id: "2" }], error: null }
    atlasFixture["1"] = { serialNumber: "5", renderId: "r1" }
    atlasFixture["2"] = { serialNumber: null, renderId: null } // no render_id → skipped
    atlasFixture["9"] = { serialNumber: "2", renderId: "r9" }
    st.rpcImpl.pinnacle_sales_unresolved_render_nft_ids = async () => ({ data: ["9"] })
    st.rpcImpl.pinnacle_sales_set_render_ids = async () => ({ data: 3 })

    await drive()

    const p = logParams()
    expect(p.p_ok).toBe(true)
    expect(p.p_error).toBeNull()
    expect(p.p_rows_found).toBe(2) // unresolved ids
    expect(p.p_rows_written).toBe(1) // only id 1 had a render_id
    expect(p.p_extra.resolved).toBe(1)
    expect(p.p_extra.derived).toBe(1) // derive ran because resolved>0
    expect(p.p_extra.sales_resolved).toBe(1)
    expect(p.p_extra.sales_updated).toBe(3)
    expect(p.p_extra.atlas_errors).toBe(0)
  })

  it("names sales from our own sibling sales BEFORE the lookup, and reports how many", async () => {
    const order: string[] = []
    st.rpcImpl.pinnacle_sales_fill_render_from_siblings = async () => { order.push("siblings"); return { data: 7, error: null } }
    st.rpcImpl.pinnacle_sales_unresolved_render_nft_ids = async () => { order.push("read"); return { data: [] } }
    await drive()
    const p = logParams()
    expect(order).toEqual(["siblings", "read"])
    expect(p.p_extra.sales_from_siblings).toBe(7)
    expect(p.p_extra.sales_error).toBeNull()
    expect(p.p_ok).toBe(true)
  })

  it("a sibling fill that errors, or answers no count, fails the run — and the lookup still runs", async () => {
    let read = 0
    st.rpcImpl.pinnacle_sales_unresolved_render_nft_ids = async () => { read++; return { data: [] } }
    st.rpcImpl.pinnacle_sales_fill_render_from_siblings = async () => ({ data: null, error: { message: "lock timeout" } })
    await drive()
    let p = logParams()
    expect(p.p_ok).toBe(false)
    expect(p.p_extra.sales_error).toBe("sibling fill: lock timeout")
    expect(p.p_extra.sales_from_siblings).toBeNull()
    expect(read).toBe(1)

    rpc.mockClear()
    st.rpcImpl.pinnacle_sales_fill_render_from_siblings = async () => ({ data: null, error: null })
    await drive()
    p = logParams()
    expect(p.p_ok).toBe(false)
    expect(p.p_extra.sales_error).toBe("sibling fill: rpc returned no row count")
    expect(read).toBe(2)
  })

  it("an Atlas chunk failing (HTTP not-ok) → atlasErrors++ and final ok:false", async () => {
    st.selectResult = { data: [{ moment_id: "1" }], error: null }
    atlasMode = "notok"
    await drive()
    const p = logParams()
    expect(p.p_ok).toBe(false)
    expect(p.p_error).toContain("atlas chunk errors")
    // 2026-11-18 (#218): the error must carry the CAUSE — the HTTP status — so an
    // alerter that attributes upstream statuses can read it.
    expect(p.p_error).toContain("HTTP 400")
    expect(p.p_extra.atlas_first_error).toMatch(/^atlas GetNFTs HTTP 400/)
    expect(p.p_extra.resolved).toBe(0)
  })

  it("⚠ an Atlas body with no nfts array is a FAILED read, never 'none of these exist'", async () => {
    st.selectResult = { data: [{ moment_id: "1" }], error: null }
    atlasMode = "nobody"
    await drive()
    const p = logParams()
    expect(p.p_ok).toBe(false)
    expect(p.p_extra.atlas_errors).toBe(1)
    expect(p.p_extra.atlas_first_error).toMatch(/no nfts array/)
  })

  it("derive is skipped when nothing resolved (resolved===0 guard)", async () => {
    st.selectResult = { data: [{ moment_id: "7" }], error: null }
    atlasFixture["7"] = { serialNumber: null, renderId: null } // resolves nothing
    const deriveSpy = vi.fn(async () => ({ error: null }))
    st.rpcImpl.derive_pinnacle_wmc_from_catalog = deriveSpy
    await drive()
    expect(deriveSpy).not.toHaveBeenCalled()
    expect(logParams().p_extra.derived).toBe(0)
  })

  it("the sales drain failing never stops the wmc work — but it FAILS the run (inverted 2026-09-26)", async () => {
    st.selectResult = { data: [{ moment_id: "1" }], error: null }
    atlasFixture["1"] = { serialNumber: "1", renderId: "r1" }
    st.rpcImpl.pinnacle_sales_unresolved_render_nft_ids = async () => { throw new Error("sales rpc down") }
    await drive()
    const p = logParams()
    expect(p.p_extra.resolved).toBe(1) // the wmc side still ran and is still reported
    expect(p.p_extra.sales_resolved).toBe(0)
    expect(p.p_ok).toBe(false)
    expect(p.p_extra.sales_error).toContain("sales rpc down")
  })

  it("a sales read or write { error } fails the run and says which", async () => {
    st.rpcImpl.pinnacle_sales_unresolved_render_nft_ids = async () => ({ data: null, error: { message: "timeout" } })
    await drive()
    expect(logParams().p_ok).toBe(false)
    expect(logParams().p_extra.sales_error).toBe("read: timeout")

    rpc.mockClear()
    atlasFixture["9"] = { serialNumber: "2", renderId: "r9" }
    st.rpcImpl.pinnacle_sales_unresolved_render_nft_ids = async () => ({ data: ["9"], error: null })
    st.rpcImpl.pinnacle_sales_set_render_ids = async () => ({ data: null, error: { message: "deadlock" } })
    await drive()
    const p = logParams()
    expect(p.p_ok).toBe(false)
    expect(p.p_extra.sales_error).toBe("write: deadlock")
    expect(p.p_extra.sales_updated).toBe(0)
  })

  it("a wmc update { error } is not counted as resolved and fails the run", async () => {
    st.selectResult = { data: [{ moment_id: "1" }], error: null }
    atlasFixture["1"] = { serialNumber: "1", renderId: "r1" }
    st.updateResult = { data: null, error: { message: "permission denied" } }
    await drive()
    const p = logParams()
    expect(p.p_rows_written).toBe(0)
    expect(p.p_extra.resolved).toBe(0)
    expect(p.p_extra.write_errors).toBe(1)
    expect(p.p_ok).toBe(false)
    expect(p.p_error).toContain("permission denied")
  })

  it("an update that lands on NO row (a concurrent writer filled it) is not resolved", async () => {
    st.selectResult = { data: [{ moment_id: "1" }], error: null }
    atlasFixture["1"] = { serialNumber: "1", renderId: "r1" }
    st.updateResult = { data: [], error: null }
    await drive()
    const p = logParams()
    expect(p.p_ok).toBe(true)
    expect(p.p_extra.resolved).toBe(0)
    expect(p.p_rows_written).toBe(0)
  })

  it("derived is the derive RPC's own count, and its { error } fails the run", async () => {
    st.selectResult = { data: [{ moment_id: "1" }], error: null }
    atlasFixture["1"] = { serialNumber: "1", renderId: "r1" }
    st.rpcImpl.derive_pinnacle_wmc_from_catalog = async () => ({ data: 7, error: null })
    await drive()
    expect(logParams().p_extra.derived).toBe(7)

    rpc.mockClear()
    st.rpcImpl.derive_pinnacle_wmc_from_catalog = async () => ({ data: null, error: { message: "boom" } })
    await drive()
    const p = logParams()
    expect(p.p_extra.derived).toBe(0)
    expect(p.p_extra.derive_error).toBe("boom")
    expect(p.p_ok).toBe(false)
  })

  // ── 2026-12-04: the derive killed by statement_timeout is re-sent once ─────
  // postgres_logs 1:39:42 AM PT: 57014 at function line 85 (the drift arm), derived 0. Its read
  // is 3,440 disk reads cold (4.8 s on a quiet minute) and 25 ms straight after, so a killed call
  // leaves the pages cached and the re-send does the same work warm.
  const KILLED = { code: "57014", message: "canceling statement due to statement timeout" }
  const deriveCalls = () => rpc.mock.calls.filter((c) => c[0] === "derive_pinnacle_wmc_from_catalog").length
  function oneResolvedPin() {
    st.selectResult = { data: [{ moment_id: "1" }], error: null }
    atlasFixture["1"] = { serialNumber: "1", renderId: "r1" }
  }

  it("a derive killed once and then answering ends ok with the SECOND call's count, and says it took two", async () => {
    oneResolvedPin()
    let n = 0
    st.rpcImpl.derive_pinnacle_wmc_from_catalog = async () => (++n === 1 ? { data: null, error: KILLED } : { data: 1003, error: null })
    await drive()
    const p = logParams()
    expect(deriveCalls()).toBe(2)
    expect(p.p_ok).toBe(true)
    expect(p.p_error).toBeNull()
    expect(p.p_extra.derived).toBe(1003)
    expect(p.p_extra.derive_error).toBeNull()
    expect(p.p_extra.derive_attempts).toBe(2)
  })

  it("a derive killed on BOTH calls is a failed run with derived 0 — and is not sent a third time", async () => {
    oneResolvedPin()
    st.rpcImpl.derive_pinnacle_wmc_from_catalog = async () => ({ data: null, error: KILLED })
    await drive()
    const p = logParams()
    expect(deriveCalls()).toBe(2)
    expect(p.p_ok).toBe(false)
    expect(p.p_error).toBe("derive: canceling statement due to statement timeout")
    expect(p.p_extra.derived).toBe(0)
    expect(p.p_extra.derive_attempts).toBe(2)
  })

  it("no other derive error is re-sent (a lock timeout or a missing grant is not fixed by asking again)", async () => {
    oneResolvedPin()
    st.rpcImpl.derive_pinnacle_wmc_from_catalog = async () => ({ data: null, error: { code: "55P03", message: "canceling statement due to lock timeout" } })
    await drive()
    expect(deriveCalls()).toBe(1)
    const p = logParams()
    expect(p.p_ok).toBe(false)
    expect(p.p_extra.derive_error).toBe("canceling statement due to lock timeout")
    expect(p.p_extra.derive_attempts).toBe(1)
  })

  it("a kill that lands too late to fit another full call inside maxDuration is recorded, not re-sent", async () => {
    oneResolvedPin()
    const realNow = Date.now.bind(Date)
    let skewMs = 0
    const clock = vi.spyOn(Date, "now").mockImplementation(() => realNow() + skewMs)
    try {
      // The kill comes back 200 s into the run: 200 s + another 90 s call would cross the 300 s wall.
      st.rpcImpl.derive_pinnacle_wmc_from_catalog = async () => { skewMs = 200_000; return { data: null, error: KILLED } }
      await drive()
    } finally {
      clock.mockRestore()
    }
    expect(deriveCalls()).toBe(1)
    const p = logParams()
    expect(p.p_ok).toBe(false)
    expect(p.p_extra.derive_error).toBe("canceling statement due to statement timeout")
    expect(p.p_extra.derive_attempts).toBe(1)
  })

  // ── 2026-12-04, the 2:37 AM PT tick ───────────────────────────────────────
  // The database gateway refused requests for ~5 minutes; the reads before the derive took 264 s.
  // The derive then started, outlived the 300 s wall, and the run wrote no pipeline_runs row.
  it("a run already too far in does NOT start the derive: it is recorded as failed, the sales drain still runs", async () => {
    oneResolvedPin()
    const realNow = Date.now.bind(Date)
    let skewMs = 0
    const clock = vi.spyOn(Date, "now").mockImplementation(() => realNow() + skewMs)
    const begin = st.rpcImpl.atlas_disney_begin
    try {
      // The lookup before the derive is where the time goes.
      st.rpcImpl.atlas_disney_begin = async (params: any) => { skewMs = 264_000; return begin(params) }
      await drive()
    } finally {
      st.rpcImpl.atlas_disney_begin = begin
      clock.mockRestore()
    }
    expect(deriveCalls()).toBe(0)
    const p = logParams()
    expect(p.p_ok).toBe(false)
    expect(p.p_extra.resolved).toBe(1)
    expect(p.p_extra.derived).toBe(0)
    expect(p.p_extra.derive_attempts).toBe(0)
    expect(p.p_extra.derive_error).toMatch(/^not started: 264 s into a 300 s run/)
    expect(p.p_error).toContain("derive: not started")
    // The cheap leg after it is not skipped with it.
    expect(rpc.mock.calls.some((c) => c[0] === "pinnacle_sales_unresolved_render_nft_ids")).toBe(true)
  })

  it("derive_attempts is 0 when the derive was not called, 1 on the ordinary path", async () => {
    await drive()
    expect(logParams().p_extra.derive_attempts).toBe(0)
    rpc.mockClear()
    oneResolvedPin()
    await drive()
    expect(deriveCalls()).toBe(1)
    expect(logParams().p_extra.derive_attempts).toBe(1)
  })

  // ── 2026-11-08 (handoff pinnacle-wmc-render-gap) ──────────────────────────
  it("names pins from RPC's own mint records first — no Atlas call for them", async () => {
    st.selectResult = { data: [{ moment_id: "m1" }, { moment_id: "m2" }], error: null }
    st.mintResult = { data: [{ nft_id: "m1", render_id: "R-1" }, { nft_id: "m2", render_id: "R-2" }], error: null }
    await drive()
    const p = logParams()
    expect(p.p_ok).toBe(true)
    expect(p.p_extra.from_mint_records).toBe(2)
    expect(p.p_extra.from_atlas).toBe(0)
    expect(p.p_rows_written).toBe(2)
    // Atlas was asked for nothing on the wmc pass (sales drain was empty too)
    expect(atlasCalls()).toBe(0)
  })

  it("falls back to Atlas only for pins the mint records lack", async () => {
    st.selectResult = { data: [{ moment_id: "m1" }, { moment_id: "g1" }], error: null }
    st.mintResult = { data: [{ nft_id: "m1", render_id: "R-1" }], error: null }
    atlasFixture["g1"] = { serialNumber: "7", renderId: "R-G" }
    await drive()
    const p = logParams()
    expect(p.p_extra.from_mint_records).toBe(1)
    expect(p.p_extra.from_atlas).toBe(1)
    expect(atlasAsked).toEqual([["g1"]])
  })

  it("⚠ a BACKLOG that resolves nothing fails the run — never ok:true with 0 of N (the 972/0 case)", async () => {
    st.selectResult = { data: Array.from({ length: 60 }, (_, i) => ({ moment_id: "u" + i })), error: null }
    await drive()
    const p = logParams()
    expect(p.p_ok).toBe(false)
    expect(p.p_error).toMatch(/stuck: 60 unresolved pins, 0 named/)
    expect(p.p_extra.unresolvable).toBe(60)
    expect(p.p_extra.stuck).toBe(true)
  })

  it("a few unresolvable stragglers stay visible without failing the run", async () => {
    st.selectResult = { data: [{ moment_id: "u1" }, { moment_id: "u2" }], error: null }
    await drive()
    const p = logParams()
    expect(p.p_ok).toBe(true)
    expect(p.p_extra.unresolvable).toBe(2)
    expect(p.p_extra.unresolvable_sample).toEqual(["u1", "u2"])
  })

  it("⚠ a failed mint-records read is reported, and Atlas still names what it can", async () => {
    st.selectResult = { data: [{ moment_id: "g1" }], error: null }
    st.mintResult = { data: null, error: { message: "statement timeout" } }
    atlasFixture["g1"] = { serialNumber: null, renderId: "R-G" }
    await drive()
    const p = logParams()
    expect(p.p_ok).toBe(false)
    expect(p.p_error).toMatch(/mint records read: statement timeout/)
    expect(p.p_extra.from_atlas).toBe(1)
    expect(p.p_rows_written).toBe(1)
  })

  it("the sales drain uses the same lookup (mint records first)", async () => {
    st.rpcImpl.pinnacle_sales_unresolved_render_nft_ids = async () => ({ data: ["s1"] })
    let written: any = null
    st.rpcImpl.pinnacle_sales_set_render_ids = async (params: any) => { written = params.p_map; return { data: 1 } }
    st.mintResult = { data: [{ nft_id: "s1", render_id: "R-S" }], error: null }
    await drive()
    expect(written).toEqual({ s1: "R-S" })
    expect(logParams().p_extra.sales_from_mint_records).toBe(1)
  })
})
