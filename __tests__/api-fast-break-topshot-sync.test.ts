import { describe, it, expect, beforeEach, vi } from "vitest"

// POST /api/fast-break/topshot-sync — the collector's own Top Shot Fast Break page, read in
// their browser. Pins: the user and wallet come from the SESSION, never the body; a failed
// wallet read or ingest is a named 500, never an "ok" sync.

const calls: { rpc: Array<{ name: string; args: any }> } = { rpc: [] }
let rpcResult: { data: any; error: any } = { data: { run: "Pro Run — Nov 16–29", nights_upserted: 13, cards: 79 }, error: null }
let rpcResultFn: null | (() => { data: any; error: any }) = null
vi.mock("@/lib/supabase", () => {
  const admin: any = {
    rpc: async (name: string, args: any) => {
      calls.rpc.push({ name, args })
      return rpcResultFn ? rpcResultFn() : rpcResult
    },
  }
  return { supabaseAdmin: admin, supabase: admin }
})

let signedIn = true
vi.mock("@/lib/auth/supabase-server", () => ({
  requireUser: async () => {
    if (!signedIn) throw new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 })
    return { id: "22222222-2222-4222-8222-222222222222" }
  },
}))

let pinned: { wallet: string | null; ok: boolean } = { wallet: "0xABCDEF0123456789", ok: true }
vi.mock("@/lib/wallet/pinned-wallet", () => ({ fetchPinnedWallet: async () => pinned }))

import { POST } from "@/app/api/fast-break/topshot-sync/route"

const req = (body: any, bad = false) =>
  ({ headers: new Headers(), json: async () => { if (bad) throw new Error("bad"); return body } }) as any

const PAYLOAD = {
  contest_id: "contest-run-nba-pro-2026-11-16",
  today: "2026-11-28",
  nights: [
    { date: "2026-11-27", objective: "Combine for 35 Rebounds", status: "won" },
    { date: "2026-11-28", objective: "Combine for 10 3-Pointers Made + 20 3-Pointers Attempted", status: "open" },
  ],
  players: [["Deni Avdija", 1, 2], { name: "Shaedon Sharpe", left: null, total: null }],
  // A body that tries to name another collector must be ignored.
  user_id: "99999999-9999-4999-8999-999999999999",
}

beforeEach(() => {
  calls.rpc = []
  signedIn = true
  pinned = { wallet: "0xABCDEF0123456789", ok: true }
  rpcResult = { data: { run: "Pro Run — Nov 16–29", nights_upserted: 13, cards: 79 }, error: null }
})

describe("POST /api/fast-break/topshot-sync", () => {
  it("401s a signed-out caller", async () => {
    signedIn = false
    expect((await POST(req(PAYLOAD))).status).toBe(401)
    expect(calls.rpc).toHaveLength(0)
  })

  it("400s malformed JSON and a payload that is not a Top Shot contest", async () => {
    expect((await POST(req(null, true))).status).toBe(400)
    const res = await POST(req({ ...PAYLOAD, contest_id: "contest-run-nfl-classic-2026-11-16" }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("invalid_payload")
    expect(calls.rpc).toHaveLength(0)
  })

  it("500s when the pinned-wallet read fails instead of syncing without the wallet", async () => {
    pinned = { wallet: null, ok: false }
    const res = await POST(req(PAYLOAD))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe("wallet_lookup_failed")
    expect(calls.rpc).toHaveLength(0)
  })

  it("500s when the ingest fails — never reports a sync that did not land", async () => {
    rpcResult = { data: null, error: { message: "boom" } }
    const res = await POST(req(PAYLOAD))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe("ingest_failed")
    expect(body.ok).toBeUndefined()
  })

  it("ingests with the session's user and lower-cased wallet, not the body's", async () => {
    const res = await POST(req(PAYLOAD))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ ok: true, walletPinned: true })
    expect(calls.rpc).toHaveLength(1)
    const p = calls.rpc[0].args.p
    expect(calls.rpc[0].name).toBe("fast_break_ingest_topshot")
    expect(p.user_id).toBe("22222222-2222-4222-8222-222222222222")
    expect(p.wallet).toBe("0xabcdef0123456789")
    expect(p.players).toEqual([
      { name: "Deni Avdija", left: 1, total: 2 },
      { name: "Shaedon Sharpe", left: null, total: null },
    ])
  })

  it("still records the run with no pinned wallet, and says the wallet is missing", async () => {
    pinned = { wallet: null, ok: true }
    const body = await (await POST(req(PAYLOAD))).json()
    expect(body.walletPinned).toBe(false)
    expect(calls.rpc[0].args.p.wallet).toBeNull()
  })

  it("passes each night's own result through, and rejects a status Top Shot does not show", async () => {
    await POST(req(PAYLOAD))
    expect(calls.rpc[0].args.p.nights.map((n: any) => n.status)).toEqual(["won", "open"])
    const bad = await POST(req({ ...PAYLOAD, nights: [{ date: "2026-11-27", objective: "Combine for 35 Rebounds", status: "champion" }] }))
    expect(bad.status).toBe(400)
  })

  it("keeps a night whose chip would not open — its result counts, its objective is null", async () => {
    const res = await POST(req({ ...PAYLOAD, nights: [...PAYLOAD.nights, { date: "2026-11-20", objective: null, status: "won" }] }))
    expect(res.status).toBe(200)
    expect(calls.rpc[0].args.p.nights).toContainEqual({ date: "2026-11-20", objective: null, status: "won" })
  })

  it("ships a reader that parses as JavaScript", async () => {
    const { TOPSHOT_READER_SOURCE } = await import("@/lib/fast-break/topshot-sync")
    expect(() => new Function(`return ${TOPSHOT_READER_SOURCE}`)).not.toThrow()
    expect(TOPSHOT_READER_SOURCE).toContain("labelDate")
  })

  it("passes the next night's cards through, normalized", async () => {
    await POST(req({ ...PAYLOAD, next_night: { date: "2026-11-29", players: [["Deni Avdija", 0, 2]] } }))
    expect(calls.rpc[0].args.p.next_night).toEqual({ date: "2026-11-29", players: [{ name: "Deni Avdija", left: 0, total: 2 }] })
  })

  it("routes a Historic sync to its own ingest, keyed to the SESSION user, with no wallet read", async () => {
    const pool = Array.from({ length: 6 }, (_, i) => [`Legend Number${i}`, 60 + i, 20, 5, 4, 1, 1, 0])
    const res = await POST(req({ kind: "historic", contest_id: "run-fb-historic-2026-11-16-v2-d12", today: "2026-11-28", pool, user_id: "99999999-9999-4999-8999-999999999999" }))
    expect(res.status).toBe(200)
    expect((await res.json()).kind).toBe("historic")
    expect(calls.rpc[0].name).toBe("fast_break_ingest_historic")
    expect(calls.rpc[0].args.p.user_id).toBe("22222222-2222-4222-8222-222222222222")
    expect(calls.rpc[0].args.p.pool).toHaveLength(6)
  })

  it("rejects a Historic sync whose contest is not a Historic run, and 500s a failed ingest", async () => {
    const pool = Array.from({ length: 6 }, (_, i) => [`Legend Number${i}`, 60, 20, 5, 4, 1, 1, 0])
    expect((await POST(req({ kind: "historic", contest_id: "contest-run-nba-pro-2026-11-16", today: "2026-11-28", pool }))).status).toBe(400)
    rpcResult = { data: null, error: { message: "boom" } }
    const res = await POST(req({ kind: "historic", contest_id: "run-fb-historic-2026-11-16-v2-d12", today: "2026-11-28", pool }))
    expect(res.status).toBe(500)
    expect((await res.json()).ok).not.toBe(true)
  })

  it("accepts the 11-slot Historic tuple (base RP, discount, started) alongside the old 8-slot one", async () => {
    const pool = [
      ["Hakeem Olajuwon", 89, 21.8, 11.1, 2.5, 1.7, 3.1, 0, 99, 10, 0],
      ["Elvin Hayes", 76, 21, 12.5, 1.8, 1, 2, 0, 84, 10, 1],
      ["Allen Iverson", 84, 26.7, 3.7, 6.2, null, null, 1, null, null, null],
      ...Array.from({ length: 3 }, (_, i) => [`Legend Number${i}`, 60, 20, 5, 4, 1, 1, 0]),
    ]
    const res = await POST(req({ kind: "historic", contest_id: "run-fb-historic-2026-11-16-v2-d12", today: "2026-11-28", pool }))
    expect(res.status).toBe(200)
    expect(calls.rpc[0].args.p.pool[1]).toEqual(["Elvin Hayes", 76, 21, 12.5, 1.8, 1, 2, 0, 84, 10, 1])
  })

  it("stores the saved lineup as its own write and reports its failure without erasing the sync", async () => {
    const lineup = [{ name: "Trae Young", slot: null, bench: false, locked: true }, { name: "Josh Giddey", slot: 1, bench: false, locked: false }]
    let res = await POST(req({ ...PAYLOAD, lineup }))
    let body = await res.json()
    expect(calls.rpc.map(c => c.name)).toEqual(["fast_break_ingest_topshot", "fast_break_ingest_saved_lineup"])
    expect(calls.rpc[1].args.p.lineup).toEqual(lineup)
    expect(calls.rpc[1].args.p.user_id).toBe("22222222-2222-4222-8222-222222222222")
    expect(body.lineupFailed).toBe(false)
    calls.rpc = []
    let n = 0
    const ok = rpcResult
    rpcResultFn = () => (n++ === 0 ? ok : { data: null, error: { message: "boom" } })
    res = await POST(req({ ...PAYLOAD, lineup }))
    body = await res.json()
    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.lineupFailed).toBe(true)
    rpcResultFn = null
  })

  it("writes nights' lineup requirements as their own call and reports a failure without failing the sync", async () => {
    const nights = [{ date: "2026-11-28", objective: "Combine for 10 3-Pointers Made", status: "live", requirement_count: 1, requirement: "Only Moments with the Rookie Year badge can be fielded." },
      { date: "2026-11-27", objective: "Combine for 32 Assists", status: "won" }]
    calls.rpc = []
    let res = await POST(req({ ...PAYLOAD, nights }))
    let body = await res.json()
    const rq = calls.rpc.find(c => c.name === "fast_break_ingest_night_requirements")!
    // Only nights the reader read: a night without requirement_count is not sent (not "none").
    expect(rq.args.p.nights).toEqual([{ date: "2026-11-28", requirement_count: 1, requirement: "Only Moments with the Rookie Year badge can be fielded." }])
    expect(body.requirementsFailed).toBe(false)
    calls.rpc = []
    rpcResultFn = () => (calls.rpc.length === 1 ? rpcResult : { data: null, error: { message: "boom" } })
    res = await POST(req({ ...PAYLOAD, nights }))
    body = await res.json()
    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.requirementsFailed).toBe(true)
    rpcResultFn = null
  })

  it("Historic: a results-only sync (the night is FINAL, no cards) writes results and not an empty pool", async () => {
    calls.rpc = []
    const res0 = { contest_id: "run-fb-historic-2026-11-16-v2-d12", date: "2026-11-28", rank: 310, points: 197.5, winner_points: 266, best_possible: 269.5, legends: [{ name: "Artis Gilmore", points: 51 }], top_performers: [] }
    rpcResult = { data: { nights: 1 }, error: null }
    const res = await POST(req({ kind: "historic", contest_id: "run-fb-historic-2026-11-16-v2-d12", today: "2026-11-28", pool: [], results: [res0] }))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(calls.rpc.map(c => c.name)).toEqual(["fast_break_ingest_historic_results"])
    expect(body).toMatchObject({ ok: true, poolWritten: false, resultsWritten: 1, resultsFailed: false })
    // Neither cards nor results → refused, never an empty write.
    calls.rpc = []
    const bad = await POST(req({ kind: "historic", contest_id: "run-fb-historic-2026-11-16-v2-d12", today: "2026-11-28", pool: [] }))
    expect(bad.status).toBe(400)
    expect(calls.rpc).toEqual([])
  })

  it("Historic: stores Top Shot's date strip as its own write, and reports its failure without failing the sync", async () => {
    // 2026-12-05: "FINAL Thu, Dec 3" then "OPEN Sun, Dec 6" — no slate tonight; the strip says so.
    const res0 = { contest_id: "run-fb-historic-2026-11-30-v2-d4", date: "2026-12-03", rank: 141, points: 223, winner_points: 267, best_possible: 276.5, legends: [{ name: "Artis Gilmore", points: 69 }], top_performers: [] }
    const schedule = [["2026-12-03", "FINAL"], ["2026-12-06", "OPEN"]]
    calls.rpc = []
    rpcResult = { data: { nights: 1, written: 2 }, error: null }
    let res = await POST(req({ kind: "historic", contest_id: "run-fb-historic-2026-11-30-v2-d4", today: "2026-12-05", pool: [], results: [res0], schedule }))
    let body = await res.json()
    expect(res.status).toBe(200)
    expect(calls.rpc.map(c => c.name)).toEqual(["fast_break_ingest_historic_results", "fast_break_ingest_historic_schedule"])
    expect(calls.rpc[1].args.p.schedule).toEqual(schedule)
    expect(body).toMatchObject({ ok: true, scheduleWritten: 2, scheduleFailed: false })
    calls.rpc = []
    rpcResultFn = () => (calls.rpc.length === 1 ? { data: { nights: 1 }, error: null } : { data: null, error: { message: "boom" } })
    res = await POST(req({ kind: "historic", contest_id: "run-fb-historic-2026-11-30-v2-d4", today: "2026-12-05", pool: [], results: [res0], schedule }))
    body = await res.json()
    expect(res.status).toBe(200)
    expect(body).toMatchObject({ ok: true, resultsWritten: 1, scheduleWritten: null, scheduleFailed: true })
    rpcResultFn = null
    // A status Top Shot does not print is refused.
    expect((await POST(req({ kind: "historic", contest_id: "run-fb-historic-2026-11-30-v2-d4", today: "2026-12-05", pool: [], results: [res0], schedule: [["2026-12-06", "open; drop"]] }))).status).toBe(400)
  })

  it("writes finished nights' results as their own call and reports a failure without failing the sync", async () => {
    const results = [{ date: "2026-11-28", status: "lost", rank: 580, points: 31, totals: { Assists: 31 },
      players: [{ name: "Shai Gilgeous-Alexander", bench: false, stats: { value: 8 }, sub_for: "Josh Giddey", not_needed: false },
        ...["Trae Young", "Andrew Nembhard", "Alperen Şengün", "Fred VanVleet"].map(name => ({ name, bench: false, stats: { value: 5 }, sub_for: null, not_needed: false }))] }]
    calls.rpc = []
    let res = await POST(req({ ...PAYLOAD, results }))
    let body = await res.json()
    const call = calls.rpc.find(c => c.name === "fast_break_ingest_user_results")!
    expect(call.args.p.results).toEqual(results)
    expect(call.args.p.user_id).toBe("22222222-2222-4222-8222-222222222222")
    expect(body.resultsFailed).toBe(false)
    calls.rpc = []
    rpcResultFn = () => (calls.rpc.at(-1)?.name === "fast_break_ingest_user_results" ? { data: null, error: { message: "boom" } } : rpcResult)
    res = await POST(req({ ...PAYLOAD, results }))
    body = await res.json()
    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.resultsFailed).toBe(true)
    rpcResultFn = null
  })

  // 12-13: the reader pushed a finished night's result once per retry, so the payload named
  // 2026-12-12 twice; the upsert refused the whole batch ("cannot affect row a second time") and no
  // night landed. The write must carry each date at most once — the LAST read of it.
  it("sends each finished night once even when the reader read it twice, keeping the last read", async () => {
    const five = (v: number) => ["Giannis Antetokounmpo", "Jalen Brunson", "Franz Wagner", "Anthony Davis", "Nikola Jokić"]
      .map(name => ({ name, bench: false, stats: { value: v }, sub_for: null, not_needed: false }))
    const first = { date: "2026-12-12", status: "lost", rank: 1662, points: 121, totals: { Points: 121 }, players: five(1) }
    const second = { ...first, players: five(2) }
    const other = { date: "2026-12-11", status: "won", rank: 273, points: 48, totals: { Rebounds: 48 }, players: five(3) }
    calls.rpc = []
    const res = await POST(req({ ...PAYLOAD, results: [other, first, second] }))
    const body = await res.json()
    const sent = calls.rpc.find(c => c.name === "fast_break_ingest_user_results")!.args.p.results as { date: string }[]
    expect(sent.map(r => r.date).sort()).toEqual(["2026-12-11", "2026-12-12"])
    expect(sent.find(r => r.date === "2026-12-12")).toEqual(second)
    expect(body.resultsIncomplete).toBe(0)
  })

  // 12-12: Top Shot relabelled a finished night's rank line and the reader read every result as null;
  // for a day each sync answered ok with resultsWritten null — indistinguishable from "nothing to save".
  it("reports finished nights Top Shot showed but the reader did not send, and only those", async () => {
    const five = ["A A", "B B", "C C", "D D", "E E"].map(name => ({ name, bench: false, stats: { value: 5 }, sub_for: null, not_needed: false }))
    const nights = ["2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"].map((date, i) => ({ date, objective: "Combine for 35 Rebounds", status: i % 2 ? "won" : "lost" }))
      .concat([{ date: "2026-11-28", objective: "Combine for 35 Rebounds", status: "open" }])
    // Four finished nights, no results: the reader owes its newest three, so three are unread.
    let body = await (await POST(req({ ...PAYLOAD, nights }))).json()
    expect(body.ok).toBe(true)
    expect(body.resultsUnread).toBe(3)
    // One of three read: two unread.
    body = await (await POST(req({ ...PAYLOAD, nights, results: [{ date: "2026-11-27", status: "won", rank: 1, points: 40, totals: {}, players: five }] }))).json()
    expect(body.resultsUnread).toBe(2)
    // No finished night on the page: nothing is owed (a population of zero passes).
    body = await (await POST(req({ ...PAYLOAD, nights: [nights[4]] }))).json()
    expect(body.resultsUnread).toBe(0)
  })

  it("does not store a finished night whose counted lineup read short — it would overwrite a complete row", async () => {
    const five = ["A A", "B B", "C C", "D D", "E E"].map(name => ({ name, bench: false, stats: { value: 5 }, sub_for: null, not_needed: false }))
    const full = { date: "2026-11-27", status: "lost", rank: 664, points: 50, totals: { Assists: 25 }, players: five }
    const short = { date: "2026-11-28", status: "won", rank: 369, points: 46, totals: { "3-Pointers Made": 11 }, players: [five[0]] }
    calls.rpc = []
    const body = await (await POST(req({ ...PAYLOAD, results: [full, short] }))).json()
    const call = calls.rpc.find(c => c.name === "fast_break_ingest_user_results")!
    expect(call.args.p.results).toEqual([full])
    expect(body.resultsIncomplete).toBe(1)
    calls.rpc = []
    const only = await (await POST(req({ ...PAYLOAD, results: [short] }))).json()
    expect(calls.rpc.find(c => c.name === "fast_break_ingest_user_results")).toBeUndefined()
    expect(only.resultsIncomplete).toBe(1)
  })

  it("writes each card's Top Shot eligibility for tonight and the next night, and reports a failed write", async () => {
    calls.rpc = []
    const players = [["Deni Avdija", 1, 2, "ELIGIBLE"], ["Shaedon Sharpe", 2, 2, "REQUIREMENT_NOT_MET"], ["Jerami Grant", 1, 2]]
    let body = await (await POST(req({ ...PAYLOAD, players, next_night: { date: "2026-11-30", players: [["Deni Avdija", 0, 2, "PLAYER_OUT"]] } }))).json()
    const call = calls.rpc.find(c => c.name === "fast_break_ingest_card_eligibility")!
    expect(call.args.p.days).toEqual([
      { date: PAYLOAD.today, cards: [["Deni Avdija", "ELIGIBLE"], ["Shaedon Sharpe", "REQUIREMENT_NOT_MET"]] },
      { date: "2026-11-30", cards: [["Deni Avdija", "PLAYER_OUT"]] },
    ])
    expect(call.args.p.user_id).toBe("22222222-2222-4222-8222-222222222222")
    expect(body.eligibilityFailed).toBe(false)
    // A reader without eligibility sends 3-tuples: no write at all, never a wipe.
    calls.rpc = []
    await POST(req(PAYLOAD))
    expect(calls.rpc.find(c => c.name === "fast_break_ingest_card_eligibility")).toBeUndefined()
    calls.rpc = []
    rpcResultFn = () => (calls.rpc.at(-1)?.name === "fast_break_ingest_card_eligibility" ? { data: null, error: { message: "boom" } } : rpcResult)
    const res = await POST(req({ ...PAYLOAD, players }))
    body = await res.json()
    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.eligibilityFailed).toBe(true)
    rpcResultFn = null
  })
})

