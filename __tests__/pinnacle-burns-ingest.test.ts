import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"

// 2026-12-24: pins destroyed on chain (the week The Forge was announced). The lane must never move its cursor past
// blocks it did not read, never start from the tip when its cursor is missing, and never log a failed write as ok.
vi.mock("@/lib/pipeline/heartbeat", () => ({ writeInvocationHeartbeat: vi.fn(async () => {}) }))
import { BURN_EVENT, OWED_IDS_PER_TICK, PURGE_BY_ID_BUDGET_MS, PURGE_CAP, PURGE_RECENT_MS, PURGE_WIDE_MS, eventFields, owedPurge, purgeSince, readBurns, removeBurnedFromCacheById, runPinnacleBurns, runPinnacleBurnsTick } from "@/lib/pinnacle/burns-ingest"
import { PINNACLE_COLLECTION_ID } from "@/lib/pinnacle/pinnacleTypes"

const b64 = (fields: Record<string, unknown>) =>
  Buffer.from(JSON.stringify({ value: { fields: Object.entries(fields).map(([name, value]) => ({ name, value })) } })).toString("base64")
const burnPayload = b64({ id: { type: "UInt64", value: "277076932281122" }, editionID: { type: "Int", value: "1828" }, serialNumber: { type: "Optional", value: null } })
const wdPayload = b64({ id: { type: "UInt64", value: "277076932281122" }, from: { type: "Optional", value: { type: "Address", value: "0xAB2092d281a9248b" } } })
const flow = (over: (type: string, from: number) => Response | null = () => null) =>
  vi.fn(async (url: string | URL | Request) => {
    const u = new URL(String(url))
    const type = u.searchParams.get("type")!
    const from = Number(u.searchParams.get("start_height"))
    const o = over(type, from)
    if (o) return o
    const hit = from === 1
    return Response.json([{ block_height: "7", block_timestamp: "2026-12-23T21:54:12.972Z", events: hit ? [{ transaction_id: "tx1", payload: type === BURN_EVENT ? burnPayload : wdPayload }] : [] }])
  }) as unknown as typeof fetch
type CacheRow = { id: string; wallet_address: string; collection_id: string; moment_id: string }
type CacheStub = { rows?: CacheRow[]; readError?: string; deleteError?: (keys: string[]) => string | null; noCount?: boolean; fill?: number }
const ALLDAY = "dee28451-5d62-409e-a1ad-a83f763ac070"
// The last clean run and the burns table, for what an earlier tick left unpurged. By default the last clean run ended
// exactly where this tick starts, which is every ordinary tick: nothing is owed and the burns table is not read.
type RunsStub = { clean?: number | string | null; cleanError?: string; firstBurnAt?: string | null; burnsError?: string; burnsNotRows?: boolean; owedIds?: string[]; idsError?: string; countError?: string; countMissing?: boolean; shortPage?: boolean }
const makeDb = (cursor: number | null, write: { data?: unknown; error?: { message: string } | null } = { data: 1 }, purge: { data?: unknown; error?: { message: string } } = { data: { refused: false, rows: 2, deleted: 2, wallets: 1 } }, cache: CacheStub = {}, runs: RunsStub = {}) => {
  const calls: [string, Record<string, unknown>][] = []
  // ONE list of everything sent to the database, in the order it was sent: rpc names, cache statements, owed reads.
  const order: string[] = []
  const runOps: Record<string, unknown>[] = []
  const burnOps: Record<string, unknown>[] = []
  const filterChain = (f: Record<string, unknown>, done: () => unknown) => {
    const chain: Record<string, unknown> = {
      select: (cols: string, o?: { count?: string; head?: boolean }) => ((f.select = cols), o && Object.assign(f, o), chain),
      range: (a: number, b: number) => ((f.range = `${a}-${b}`), chain),
      eq: (k: string, v: unknown) => ((f[k] = v), chain),
      gt: (k: string, v: unknown) => ((f[`${k}.gt`] = v), chain),
      lte: (k: string, v: unknown) => ((f[`${k}.lte`] = v), chain),
      order: (k: string, o: { ascending: boolean }) => ((f.order = `${k} ${o.ascending ? "asc" : "desc"}`), chain),
      limit: (n: number) => ((f.limit = n), chain),
      maybeSingle: async () => done(),
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(done()).then(ok, bad),
    }
    return chain
  }
  const runsTable = () => {
    const f: Record<string, unknown> = {}
    return filterChain(f, () => {
      runOps.push(f)
      order.push("read:pipeline_runs")
      if (runs.cleanError) return { data: null, error: { message: runs.cleanError } }
      const clean = runs.clean === undefined ? cursor : runs.clean
      return { data: clean === null ? null : { cursor_after: typeof clean === "number" ? String(clean) : clean }, error: null }
    })
  }
  const burnsTable = () => {
    const f: Record<string, unknown> = {}
    return filterChain(f, () => {
      burnOps.push(f)
      order.push("read:pinnacle_burn_events")
      if (f.select === "nft_id") {
        // The owed pins' ids: first how many, then rows by position in id order.
        const all = [...(runs.owedIds ?? [])].sort()
        if (f.head) return runs.countError ? { count: null, error: { message: runs.countError } } : { count: runs.countMissing ? null : all.length, data: null, error: null }
        if (runs.idsError) return { data: null, error: { message: runs.idsError } }
        const [a, b] = String(f.range).split("-").map(Number)
        return { data: all.slice(a, runs.shortPage ? b : b + 1).map((nft_id) => ({ nft_id })), error: null }
      }
      if (runs.burnsError) return { data: null, error: { message: runs.burnsError } }
      if (runs.burnsNotRows) return { data: null, error: null }
      return { data: runs.firstBurnAt == null ? [] : [{ burned_at: runs.firstBurnAt }], error: null }
    })
  }
  // The wallet cache: an in-memory table that applies whatever filters the code sent, and records them.
  const store: CacheRow[] = [...(cache.rows ?? [])]
  const cacheOps: { op: "select" | "delete"; f: Record<string, unknown> }[] = []
  const matches = (r: CacheRow, f: Record<string, unknown>) =>
    (f.wallet_address === undefined || f.wallet_address === r.wallet_address) &&
    (f.collection_id === undefined || f.collection_id === r.collection_id) &&
    (f["moment_id.in"] === undefined || (f["moment_id.in"] as string[]).includes(r.moment_id)) &&
    (f["id.in"] === undefined || (f["id.in"] as string[]).includes(r.id))
  const runCache = (op: "select" | "delete", f: Record<string, unknown>) => {
    if (op === "select") {
      if (cache.readError) return { data: null, error: { message: cache.readError } }
      const hit = store.filter((r) => matches(r, f)).map((r) => ({ id: r.id, wallet_address: r.wallet_address, moment_id: r.moment_id }))
      return { data: cache.fill ? Array.from({ length: cache.fill }, () => hit[0] ?? { id: "k0", wallet_address: "0xw", moment_id: "1" }) : hit, error: null }
    }
    const err = cache.deleteError?.((f["id.in"] as string[] | undefined) ?? []) ?? null
    if (err) return { error: { message: err }, count: null }
    const gone = store.filter((r) => matches(r, f))
    for (const r of gone) store.splice(store.indexOf(r), 1)
    return { error: null, count: cache.noCount ? null : gone.length }
  }
  const cacheChain = (op: "select" | "delete") => {
    const f: Record<string, unknown> = {}
    const chain = {
      eq: (k: string, v: unknown) => ((f[k] = v), chain),
      in: (k: string, v: unknown[]) => ((f[`${k}.in`] = v), chain),
      limit: (n: number) => ((f.limit = n), chain),
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => {
        cacheOps.push({ op, f })
        order.push(`cache:${op}`)
        return Promise.resolve(runCache(op, f)).then(ok, bad)
      },
    }
    return chain
  }
  return {
    calls,
    store,
    cacheOps,
    order,
    runOps,
    burnOps,
    from: (table: string) =>
      table === "wallet_moments_cache"
        ? { select: () => cacheChain("select"), delete: () => cacheChain("delete") }
        : table === "pipeline_runs"
          ? runsTable()
          : table === "pinnacle_burn_events"
            ? burnsTable()
            : { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: cursor == null ? null : { last_processed_height: cursor }, error: null }) }) }) },
    rpc: async (fn: string, args: Record<string, unknown> = {}) => {
      calls.push([fn, args])
      order.push(`rpc:${fn}`)
      if (fn === "ingest_pinnacle_burns") return { data: write.data ?? null, error: write.error ?? null }
      if (fn === "purge_burned_pinnacle_wmc") return { data: purge.data ?? null, error: purge.error ?? null }
      return { data: 3, error: null }
    },
  }
}

describe("readBurns", () => {
  it("names the pin's edition and the wallet that burned it", async () => {
    expect(await readBurns(1, 500, flow())).toEqual([{
      nft_id: "277076932281122", edition_id: "1828", serial_number: null, burned_by: "0xab2092d281a9248b", tx_hash: "tx1", block_height: 7, burned_at: "2026-12-23T21:54:12.972Z",
    }])
  })
  it("a chunk that cannot be read throws: a partial range is never returned", async () => {
    vi.useFakeTimers()
    const p = expect(readBurns(1, 500, flow((_, from) => (from === 251 ? new Response("x", { status: 500 }) : null)))).rejects.toThrow(/251-500: HTTP 500/)
    await vi.runAllTimersAsync()
    await p
    vi.useRealTimers()
  })
  it("a burn with no edition throws instead of being stored nameless", async () => {
    const bad = b64({ id: { type: "UInt64", value: "1" } })
    await expect(readBurns(1, 250, flow((t) => (t === BURN_EVENT ? Response.json([{ block_height: "1", block_timestamp: "x", events: [{ transaction_id: "t", payload: bad }] }]) : null)))).rejects.toThrow(/without id or editionID/)
  })
  it("opens a filled Optional", () => {
    expect(eventFields(b64({ serialNumber: { type: "Optional", value: { type: "UInt64", value: "162" } } }))).toEqual({ serialNumber: "162" })
  })
})

describe("runPinnacleBurns", () => {
  it("writes each window with its bounds, then names sales and clears burned pins from the wallet cache", async () => {
    const db = makeDb(0)
    const r = await runPinnacleBurns(db, 500, flow())
    expect(r).toMatchObject({ ok: true, found: 1, written: 1, cursorBefore: 0, cursorAfter: 500, extra: { blocks_behind: 0, sales_named: 3, cache_rows_removed: 2 } })
    expect(db.calls.map(([f]) => f)).toEqual(["ingest_pinnacle_burns", "pinnacle_sales_fill_render_from_burns", "purge_burned_pinnacle_wmc"])
    expect(db.calls[0][1]).toMatchObject({ p_from: 1, p_to: 500 })
  })
  it("a purge that errors, refuses or returns no count fails the run; the cursor keeps what was written", async () => {
    for (const [purge, error] of [
      [{ error: { message: "timeout" } }, /purge wallet cache: timeout/],
      [{ data: { refused: true, rows: 30000, deleted: 0 } }, /refused, 30000 rows/],
      [{ data: null }, /no count/],
    ] as const) {
      const r = await runPinnacleBurns(makeDb(0, { data: 1 }, purge), 500, flow())
      expect(r).toMatchObject({ ok: false, error: expect.stringMatching(error), cursorAfter: 500 })
    }
  })
  it("a missing cursor is a failure, never a start from the tip", async () => {
    const db = makeDb(null)
    expect(await runPinnacleBurns(db, 500, flow())).toMatchObject({ ok: false, error: expect.stringMatching(/no cursor row/), cursorAfter: null })
    expect(db.calls).toEqual([])
  })
  it("a failed or countless write fails the run and reports the cursor where it is", async () => {
    expect(await runPinnacleBurns(makeDb(0, { error: { message: "deadlock" } }), 500, flow())).toMatchObject({ ok: false, error: "write: deadlock", cursorAfter: 0 })
    expect(await runPinnacleBurns(makeDb(0, { data: null }), 500, flow())).toMatchObject({ ok: false, cursorAfter: 0 })
  })
})

// 2026-12-25: the purge looked up every pin burned in three days (17,690) on every tick to find the handful burned
// since the last one, and passed the 30 s statement limit three times in an afternoon. An ordinary tick now looks
// back six hours; one hour a night keeps the three-day look.
describe("purgeSince: how far back a tick's purge looks", () => {
  const at = (iso: string) => Date.parse(iso)
  const NOON = at("2026-12-26T20:11:00.000Z") // 12:11 PM PT, an ordinary hour

  it("an ordinary tick with no new burn looks back six hours", () => {
    expect(purgeSince(NOON, null)).toBe("2026-12-26T14:11:00.000Z")
    expect(NOON - at(purgeSince(NOON, null))).toBe(PURGE_RECENT_MS)
  })
  it("a burn newer than six hours does not SHORTEN the look", () => {
    expect(purgeSince(NOON, at("2026-12-26T20:05:00.000Z"))).toBe("2026-12-26T14:11:00.000Z")
  })
  it("a catch-up tick that wrote an older burn looks back far enough to include that burn", () => {
    const since = purgeSince(NOON, at("2026-12-24T03:00:00.000Z"))
    expect(since).toBe("2026-12-24T02:59:00.000Z")
    // The function's filter is `burned_at >= p_since`: the oldest burn itself must be inside it.
    expect(at(since)).toBeLessThan(at("2026-12-24T03:00:00.000Z"))
  })
  it("every tick of hour 8 UTC, and only that hour, takes the three-day look", () => {
    for (const t of ["2026-12-26T08:00:00.000Z", "2026-12-26T08:04:00.000Z", "2026-12-26T08:49:00.000Z", "2026-12-26T08:59:59.999Z", "2027-01-01T08:19:00.000Z"]) {
      expect(at(t) - at(purgeSince(at(t), null)), t).toBe(PURGE_WIDE_MS)
      expect(at(t) - at(purgeSince(at(t), at(t) - 1000)), t).toBe(PURGE_WIDE_MS)
    }
    for (const t of ["2026-12-26T07:59:59.999Z", "2026-12-26T09:00:00.000Z", "2026-12-26T20:04:00.000Z", "2026-12-26T00:04:00.000Z"]) {
      expect(at(t) - at(purgeSince(at(t), null)), t).toBe(PURGE_RECENT_MS)
    }
  })
  // Second review: the function's own default is three days before the moment it is CALLED, minutes after the tick
  // started on a catch-up, so "send nothing" was a little narrower than three days before the tick's start.
  it("the look is always a time, measured from the tick's start: never left to the function's default", () => {
    for (const [now, owed, wide] of [[NOON, null, false], [NOON, null, true], [NOON, Number.NaN, false], [at("2026-12-26T08:19:00.000Z"), null, false], [at("2026-12-26T08:19:00.000Z"), at("2026-12-26T08:00:00.000Z"), true]] as [number, number | null, boolean][]) {
      const since = purgeSince(now, owed, wide)
      expect(typeof since).toBe("string")
      expect(Number.isFinite(at(since))).toBe(true)
    }
  })
  it("a burn whose time cannot be read takes the wide look, never a guessed window", () => {
    expect(purgeSince(NOON, Number.NaN)).toBe("2026-12-23T20:11:00.000Z")
    expect(purgeSince(NOON, Number.NaN, true)).toBe("2026-12-23T20:11:00.000Z")
  })
  // Found by review before this shipped: hour 8 returned "the function's default" before it looked at the oldest burn.
  it("the wide look is never NARROWER than the oldest burn owed: four days old in hour 8 asks from before that burn", () => {
    const HOUR8 = at("2026-12-26T08:19:00.000Z")
    const fourDays = at("2026-12-22T07:00:00.000Z")
    expect(HOUR8 - fourDays).toBeGreaterThan(PURGE_WIDE_MS)
    expect(purgeSince(HOUR8, fourDays)).toBe("2026-12-22T06:59:00.000Z")
    // A burn inside three days does not shorten the wide look.
    expect(purgeSince(HOUR8, HOUR8 - PURGE_WIDE_MS + 120_000)).toBe("2026-12-23T08:19:00.000Z")
    // One exactly three days old is itself inside the window that is sent (the minute of slack).
    expect(at(purgeSince(HOUR8, HOUR8 - PURGE_WIDE_MS))).toBeLessThan(HOUR8 - PURGE_WIDE_MS)
  })
  it("a tick that cannot tell what it owes takes the three-day look at any hour, and wider when its own burn is older", () => {
    expect(purgeSince(NOON, null, true)).toBe("2026-12-23T20:11:00.000Z")
    expect(purgeSince(NOON, NOON - 1000, true)).toBe("2026-12-23T20:11:00.000Z")
    expect(purgeSince(NOON, at("2026-12-20T03:00:00.000Z"), true)).toBe("2026-12-20T02:59:00.000Z")
    // ...and the same tick, able to tell, asks for six hours.
    expect(purgeSince(NOON, null, false)).toBe("2026-12-26T14:11:00.000Z")
  })
})

// 2026-12-25, from review before the six-hour look shipped. A tick that writes burns and then fails (or is killed)
// has moved the cursor past burns no purge looked at. The last CLEAN run's cursor says where the purge got to.
describe("owedPurge: what an earlier tick wrote and never saw purged", () => {
  const NONE = { oldestMs: null, ids: [], idsNote: null, unknown: null, failed: false }
  const pad = (n: number) => String(n).padStart(6, "0")

  it("the last clean run ended where this tick starts: nothing owed, and the burns table is not read", async () => {
    const db = makeDb(900)
    expect(await owedPurge(db, 900)).toEqual(NONE)
    expect(db.burnOps).toEqual([])
  })
  it("asks for the newest run of THIS pipeline that was ok", async () => {
    const db = makeDb(900)
    await owedPurge(db, 900)
    expect(db.runOps).toEqual([{ select: "cursor_after", pipeline: "pinnacle-burns", ok: true, order: "started_at desc", limit: 1 }])
  })
  it("the cursor moved past the last clean run: the first burn in between is the oldest one owed, and their ids come with it", async () => {
    const db = makeDb(900, undefined, undefined, undefined, { clean: 400, firstBurnAt: "2026-12-21T05:00:00.123456789Z", owedIds: ["812", "77"] })
    expect(await owedPurge(db, 900)).toEqual({ ...NONE, oldestMs: Date.parse("2026-12-21T05:00:00.123Z"), ids: ["77", "812"] })
    // Only the blocks between the two cursors, lowest first: a block's time rises with its height.
    expect(db.burnOps[0]).toEqual({ select: "burned_at", "block_height.gt": 400, "block_height.lte": 900, order: "block_height asc", limit: 1 })
    // The ids: the same two bounds, counted, then read by position in id order.
    expect(db.burnOps[1]).toEqual({ select: "nft_id", count: "exact", head: true, "block_height.gt": 400, "block_height.lte": 900 })
    expect(db.burnOps[2]).toEqual({ select: "nft_id", "block_height.gt": 400, "block_height.lte": 900, order: "nft_id asc", range: "0-1" })
    expect(db.burnOps).toHaveLength(3)
  })
  it("the cursor moved but no burn was written in between: nothing owed", async () => {
    const db = makeDb(900, undefined, undefined, undefined, { clean: 400, firstBurnAt: null, owedIds: ["77"] })
    expect(await owedPurge(db, 900)).toEqual(NONE)
    expect(db.burnOps).toHaveLength(1) // the ids are not asked for
  })
  it("more owed ids than one page: every one is read once, a thousand at a time", async () => {
    const owedIds = Array.from({ length: 2300 }, (_, i) => pad(i))
    const db = makeDb(900, undefined, undefined, undefined, { clean: 400, firstBurnAt: "2026-12-21T05:00:00.000Z", owedIds })
    const r = await owedPurge(db, 900)
    expect(r.ids).toEqual(owedIds)
    expect(r.idsNote).toBeNull()
    expect(db.burnOps.slice(2).map((f) => f.range)).toEqual(["0-999", "1000-1999", "2000-2299"])
  })
  // Third review: a read that always started at the lowest id handed the same first part to every tick.
  it("more owed than one tick takes: each tick takes one part, and the parts together are every id exactly once", async () => {
    const total = OWED_IDS_PER_TICK * 2 + 5_000
    const owedIds = Array.from({ length: total }, (_, i) => pad(i))
    const seen: string[] = []
    for (const [roll, part] of [[0, 1], [0.34, 2], [0.99, 3]] as [number, number][]) {
      const db = makeDb(900, undefined, undefined, undefined, { clean: 400, firstBurnAt: "2026-12-21T05:00:00.000Z", owedIds })
      const r = await owedPurge(db, 900, () => roll)
      expect(r.ids.length).toBeLessThanOrEqual(OWED_IDS_PER_TICK)
      expect(r).toMatchObject({ oldestMs: Date.parse("2026-12-21T05:00:00.000Z"), unknown: null, failed: false })
      expect(r.idsNote).toContain(`${total} burns are owed: this tick removes part ${part} of 3`)
      seen.push(...r.ids)
    }
    expect(seen).toEqual(owedIds)
  })
  it("the part is picked, not fixed: two ticks with different rolls take different parts, whatever the time of day", async () => {
    const owedIds = Array.from({ length: OWED_IDS_PER_TICK * 2 }, (_, i) => pad(i))
    const stub = { clean: 400, firstBurnAt: "2026-12-21T05:00:00.000Z", owedIds }
    const a = await owedPurge(makeDb(900, undefined, undefined, undefined, stub), 900, () => 0.1)
    const b = await owedPurge(makeDb(900, undefined, undefined, undefined, stub), 900, () => 0.9)
    expect(a.ids[0]).toBe(pad(0))
    expect(b.ids[0]).toBe(pad(OWED_IDS_PER_TICK))
    // A roll of exactly 1 (never returned by Math.random, but a stub can) still names a real part.
    const edge = await owedPurge(makeDb(900, undefined, undefined, undefined, stub), 900, () => 1)
    expect(edge.ids[0]).toBe(pad(OWED_IDS_PER_TICK))
    // ...and by default the roll is Math.random.
    const spy = vi.spyOn(Math, "random").mockReturnValue(0.75)
    try {
      const c = await owedPurge(makeDb(900, undefined, undefined, undefined, stub), 900)
      expect(c.ids[0]).toBe(pad(OWED_IDS_PER_TICK))
      expect(spy).toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })
  it.each([
    ["the id read failing", { owedIds: ["77"], idsError: "canceling statement" }, "owed pin ids: canceling statement"],
    ["the count failing", { countError: "upstream timeout" }, "owed pin ids: upstream timeout"],
    ["no count coming back", { countMissing: true }, "owed pin ids: no count returned"],
    ["a page shorter than counted", { owedIds: ["1", "2", "3"], shortPage: true }, "owed pin ids: rows 0 to 2 came back 2 long"],
  ] as [string, RunsStub, string][])("%s is a note, not a failed tick: the oldest burn is still returned, so the window covers them", async (_name, stub, note) => {
    const db = makeDb(900, undefined, undefined, undefined, { clean: 400, firstBurnAt: "2026-12-21T05:00:00.000Z", ...stub })
    const r = await owedPurge(db, 900)
    expect(r).toMatchObject({ oldestMs: Date.parse("2026-12-21T05:00:00.000Z"), idsNote: note, unknown: null, failed: false })
  })
  it("an owed burn with an unreadable time: NaN (the wide look), and its id is still returned", async () => {
    const db = makeDb(900, undefined, undefined, undefined, { clean: 400, firstBurnAt: "not a time", owedIds: ["77"] })
    const r = await owedPurge(db, 900)
    expect(Number.isNaN(r.oldestMs)).toBe(true)
    expect(r).toMatchObject({ ids: ["77"], unknown: null, failed: false })
  })
  // NO RECORD: the tick takes the wide look and is still ok, because a missing record does not come back.
  it.each([
    ["no clean run on record (the table keeps about 73 hours)", { clean: null }, /no clean run/],
    ["a clean run with no cursor", { clean: "" }, /recorded no cursor/],
    ["a clean run whose cursor is not a number", { clean: "abc" }, /recorded no cursor/],
    ["a cursor moved BACK behind the last clean run", { clean: 5000 }, /cursor \(900\) is behind the last clean run \(5000\)/],
  ] as [string, RunsStub, RegExp][])("%s is UNKNOWN, never 'nothing owed', and not a failed read", async (_name, stub, why) => {
    const db = makeDb(900, undefined, undefined, undefined, stub)
    const r = await owedPurge(db, 900)
    expect(r).toMatchObject({ oldestMs: null, ids: [], failed: false })
    expect(r.unknown).toMatch(why)
    expect(db.burnOps).toEqual([])
  })
  // A FAILED READ: unknown AND failed, so the run that follows does not become the next clean run.
  it.each([
    ["the run read failing", { cleanError: "upstream timeout" }, /last clean run: upstream timeout/],
    ["the burn read failing", { clean: 400, burnsError: "canceling statement" }, /first burn after block 400: canceling statement/],
    ["the burn read returning no rows object", { clean: 400, burnsNotRows: true }, /no rows returned/],
  ] as [string, RunsStub, RegExp][])("%s is UNKNOWN and FAILED, never 'nothing owed'", async (_name, stub, why) => {
    const r = await owedPurge(makeDb(900, undefined, undefined, undefined, stub), 900)
    expect(r).toMatchObject({ oldestMs: null, ids: [], failed: true })
    expect(r.unknown).toMatch(why)
  })
})

describe("runPinnacleBurns: the purge is called with that window", () => {
  const purgeArgs = (db: ReturnType<typeof makeDb>) => db.calls.find(([f]) => f === "purge_burned_pinnacle_wmc")![1]
  const atTime = async <T,>(iso: string, run: () => Promise<T>): Promise<T> => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(iso))
    try {
      return await run()
    } finally {
      vi.useRealTimers()
    }
  }

  it("a tick with no new burn asks for six hours and says so in the run's record", async () => {
    const db = makeDb(500) // the fixture's one burn is in blocks 1 to 250, so this tick reads none
    const r = await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(db, 1000, flow()))
    expect(r).toMatchObject({ ok: true, found: 0 })
    expect(purgeArgs(db)).toEqual({ p_since: "2026-12-26T14:11:00.000Z", p_max_rows: PURGE_CAP })
    expect(r.extra.purge_since).toBe("2026-12-26T14:11:00.000Z")
  })
  it("a tick that wrote a burn from three days ago asks from just before that burn", async () => {
    const db = makeDb(0)
    const r = await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(db, 500, flow()))
    expect(r).toMatchObject({ ok: true, found: 1 })
    // The fixture's burn is at 2026-12-23T21:54:12.972Z.
    expect(purgeArgs(db)).toEqual({ p_since: "2026-12-23T21:53:12.972Z", p_max_rows: PURGE_CAP })
  })
  it("a tick in hour 8 UTC asks for three days, counted from the tick's start", async () => {
    const db = makeDb(500)
    const r = await atTime("2026-12-26T08:49:00.000Z", () => runPinnacleBurns(db, 1000, flow()))
    expect(purgeArgs(db)).toEqual({ p_since: "2026-12-23T08:49:00.000Z", p_max_rows: PURGE_CAP })
    expect(r.extra.purge_since).toBe("2026-12-23T08:49:00.000Z")
  })
  it("a burn with an unreadable time asks for three days too", async () => {
    const db = makeDb(0)
    const bad = flow((type, from) => (from === 1 ? Response.json([{ block_height: "7", block_timestamp: "not a time", events: [{ transaction_id: "tx1", payload: type === BURN_EVENT ? burnPayload : wdPayload }] }]) : null))
    await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(db, 500, bad))
    expect(purgeArgs(db)).toEqual({ p_since: "2026-12-23T20:11:00.000Z", p_max_rows: PURGE_CAP })
  })
  it("an earlier tick left burns unpurged: this tick asks from just before the oldest of them, and says so", async () => {
    // The cursor is at 500; the last clean run ended at 100. A burn written in between is five days old.
    const db = makeDb(500, { data: 1 }, undefined, {}, { clean: 100, firstBurnAt: "2026-12-21T05:00:00.000Z" })
    const r = await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(db, 1000, flow()))
    expect(r).toMatchObject({ ok: true, found: 0 })
    expect(purgeArgs(db)).toEqual({ p_since: "2026-12-21T04:59:00.000Z", p_max_rows: PURGE_CAP })
    expect(String(r.extra.purge_owed)).toContain("2026-12-21T05:00:00.000Z")
    // The owed read is bounded by the cursor this tick STARTED on, not where it ended.
    expect(db.burnOps[0]).toMatchObject({ "block_height.gt": 100, "block_height.lte": 500 })
  })
  it("the older of the two wins: this tick's own burn against the one an earlier tick left", async () => {
    const mine = makeDb(0, { data: 1 }, undefined, {}, { clean: -50, firstBurnAt: "2026-12-25T05:00:00.000Z" })
    await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(mine, 500, flow()))
    expect(purgeArgs(mine).p_since).toBe("2026-12-23T21:53:12.972Z") // the fixture's burn, read by this tick
    const theirs = makeDb(0, { data: 1 }, undefined, {}, { clean: -50, firstBurnAt: "2026-12-20T05:00:00.000Z" })
    await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(theirs, 500, flow()))
    expect(purgeArgs(theirs).p_since).toBe("2026-12-20T04:59:00.000Z")
  })
  it("an ordinary tick records nothing as owed", async () => {
    const db = makeDb(500)
    const r = await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(db, 1000, flow()))
    expect(r.extra).not.toHaveProperty("purge_owed")
    expect(db.burnOps).toEqual([])
  })
  it("no record of what is owed: the three-day look, the reason on the run's record, and the run is still ok", async () => {
    const db = makeDb(500, { data: 1 }, undefined, {}, { clean: null })
    const r = await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(db, 1000, flow()))
    expect(r).toMatchObject({ ok: true, error: null })
    expect(purgeArgs(db)).toEqual({ p_since: "2026-12-23T20:11:00.000Z", p_max_rows: PURGE_CAP })
    expect(String(r.extra.purge_owed)).toMatch(/unknown.*no clean run on record/)
  })
  // Second review: an ok run here became the next clean run and cleared the record of a debt it never looked at.
  it("a FAILED read of what is owed: the three-day look still runs, and the run is NOT ok, so it is not the next clean run", async () => {
    const db = makeDb(500, { data: 1 }, undefined, {}, { cleanError: "upstream timeout" })
    const r = await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(db, 1000, flow()))
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/not counted as clean.*upstream timeout/)
    // The purge ran first, with the wide look, and its count is on the record.
    expect(purgeArgs(db)).toEqual({ p_since: "2026-12-23T20:11:00.000Z", p_max_rows: PURGE_CAP })
    expect(r.extra.cache_rows_removed).toBe(2)
    expect(String(r.extra.purge_owed)).toMatch(/unknown.*upstream timeout/)
  })
  // Second review: handing owed burns to the function alone repeats whatever failed the tick that left them.
  it("owed pins are removed by id, with this tick's own, before the function runs", async () => {
    const rows = [
      { id: "k-owed-1", wallet_address: "0xaaa", collection_id: PINNACLE_COLLECTION_ID, moment_id: "812" },
      { id: "k-owed-2", wallet_address: "0xbbb", collection_id: PINNACLE_COLLECTION_ID, moment_id: "813" },
      { id: "k-keep", wallet_address: "0xaaa", collection_id: PINNACLE_COLLECTION_ID, moment_id: "999" },
    ]
    const db = makeDb(500, { data: 1 }, { data: { refused: false, rows: 0, deleted: 0, wallets: 0 } }, { rows }, { clean: 100, firstBurnAt: "2026-12-21T05:00:00.000Z", owedIds: ["812", "813"] })
    const r = await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(db, 1000, flow()))
    expect(r).toMatchObject({ ok: true, found: 0 })
    expect(db.store.map((x) => x.id)).toEqual(["k-keep"])
    expect(r.extra.cache_rows_removed_by_id).toBe(2)
    expect(String(r.extra.purge_owed)).toContain("2 pin ids")
    expect(db.order.indexOf("cache:delete")).toBeGreaterThan(-1)
    expect(db.order.lastIndexOf("cache:delete")).toBeLessThan(db.order.indexOf("rpc:purge_burned_pinnacle_wmc"))
  })
  // Third review: the test above reads no burn of its own, so owed-first and the shared dedupe went unasserted.
  it("owed ids and this tick's own go in ONE by-id pass: owed first, and an id in both is asked once", async () => {
    const BURNED_NOW = "277076932281122" // the fixture's burn, read by this tick
    const db = makeDb(0, { data: 1 }, undefined, {}, { clean: -50, firstBurnAt: "2026-12-25T05:00:00.000Z", owedIds: ["812", "813", BURNED_NOW] })
    const r = await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(db, 500, flow()))
    expect(r).toMatchObject({ ok: true, found: 1 })
    const asked = db.cacheOps.filter((o) => o.op === "select").map((o) => o.f["moment_id.in"])
    expect(asked).toEqual([[BURNED_NOW, "812", "813"]]) // the owed three in id order; this tick's own is already among them
    const own = makeDb(0, { data: 1 }, undefined, {}, { clean: -50, firstBurnAt: "2026-12-25T05:00:00.000Z", owedIds: ["812", "813"] })
    await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(own, 500, flow()))
    expect(own.cacheOps.filter((o) => o.op === "select").map((o) => o.f["moment_id.in"])).toEqual([["812", "813", BURNED_NOW]])
  })
  it("an unreadable time beside an OLDER readable one does not hide it: the window still starts before the older burn", async () => {
    // This tick's own burn has no readable time; an earlier tick left one from six days ago.
    const db = makeDb(0, { data: 1 }, undefined, {}, { clean: -50, firstBurnAt: "2026-12-20T05:00:00.000Z" })
    const bad = flow((type, from) => (from === 1 ? Response.json([{ block_height: "7", block_timestamp: "not a time", events: [{ transaction_id: "tx1", payload: type === BURN_EVENT ? burnPayload : wdPayload }] }]) : null))
    await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(db, 500, bad))
    expect(purgeArgs(db).p_since).toBe("2026-12-20T04:59:00.000Z")
    // The other way round: the OWED burn has no readable time, and this tick's own is readable and nearly four days old.
    const owedBad = makeDb(0, { data: 1 }, undefined, {}, { clean: -50, firstBurnAt: "not a time", owedIds: ["812"] })
    await atTime("2026-12-27T20:11:00.000Z", () => runPinnacleBurns(owedBad, 500, flow()))
    expect(purgeArgs(owedBad).p_since).toBe("2026-12-23T21:53:12.972Z") // the fixture's burn, less the minute
    // The same when both are this tick's own: two burns in one window, the older readable, the newer not.
    const two = makeDb(0, { data: 1 })
    const pair = flow((type, from) =>
      from === 1
        ? Response.json([
            { block_height: "5", block_timestamp: "2026-12-19T05:00:00.000Z", events: [{ transaction_id: "tx0", payload: type === BURN_EVENT ? burnPayload : wdPayload }] },
            { block_height: "7", block_timestamp: "not a time", events: [{ transaction_id: "tx1", payload: type === BURN_EVENT ? burnPayload : wdPayload }] },
          ])
        : null,
    )
    await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(two, 500, pair))
    expect(purgeArgs(two).p_since).toBe("2026-12-19T04:59:00.000Z")
    // ...and with nothing older beside it, the wide look.
    const alone = makeDb(0, { data: 1 }, undefined, {}, { clean: -50, firstBurnAt: "2026-12-26T19:00:00.000Z" })
    await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(alone, 500, bad))
    expect(purgeArgs(alone).p_since).toBe("2026-12-23T20:11:00.000Z")
  })
  it("the owed ids could not be read: noted on the run, the window still covers them, and the run is ok", async () => {
    const db = makeDb(500, { data: 1 }, undefined, {}, { clean: 100, firstBurnAt: "2026-12-21T05:00:00.000Z", owedIds: ["812"], idsError: "canceling statement" })
    const r = await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(db, 1000, flow()))
    expect(r.ok).toBe(true)
    expect(r.extra.purge_owed_ids).toBe("owed pin ids: canceling statement")
    expect(purgeArgs(db).p_since).toBe("2026-12-21T04:59:00.000Z")
  })
  it("an owed burn with no readable time: the three-day look, said in words, and the run does not throw", async () => {
    const db = makeDb(500, { data: 1 }, undefined, {}, { clean: 100, firstBurnAt: "not a time", owedIds: ["812"] })
    const r = await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(db, 1000, flow()))
    expect(r).toMatchObject({ ok: true, error: null })
    expect(purgeArgs(db).p_since).toBe("2026-12-23T20:11:00.000Z")
    expect(String(r.extra.purge_owed)).toMatch(/no readable time.*1 pin ids/)
  })
  it("a purge that fails still records which window it was asked for", async () => {
    const db = makeDb(500, { data: 1 }, { error: { message: "canceling statement due to statement timeout" } })
    const r = await atTime("2026-12-26T20:11:00.000Z", () => runPinnacleBurns(db, 1000, flow()))
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/purge wallet cache: canceling statement/) })
    expect(r.extra.purge_since).toBe("2026-12-26T14:11:00.000Z")
    expect(r.extra).not.toHaveProperty("cache_rows_removed")
  })
})

// 2026-12-25: the purge function deletes one wallet at a time by reading every pin that wallet holds. Five wallets
// with 26,537 pins between them took it past 30 s twice in a row, and 168 burned pins stayed in collections. The tick
// knows which pins it just wrote as burned, so it removes those by id first; the function stays as the net.
describe("removeBurnedFromCacheById", () => {
  const P = PINNACLE_COLLECTION_ID
  const rows = (): CacheRow[] => [
    { id: "k1", wallet_address: "0xaaa", collection_id: P, moment_id: "11" },
    { id: "k2", wallet_address: "0xaaa", collection_id: P, moment_id: "12" },
    { id: "k3", wallet_address: "0xaaa", collection_id: P, moment_id: "99" }, // not burned
    { id: "k4", wallet_address: "0xbbb", collection_id: P, moment_id: "13" },
    { id: "k5", wallet_address: "0xbbb", collection_id: ALLDAY, moment_id: "11" }, // another collection's 11
  ]

  it("removes exactly the burned pins, and reports the count the database gave", async () => {
    const db = makeDb(0, undefined, undefined, { rows: rows() })
    expect(await removeBurnedFromCacheById(db, ["11", "12", "13", "14"])).toEqual({ removed: 3, error: null, notReached: 0 })
    expect(db.store.map((r) => r.id)).toEqual(["k3", "k5"])
  })
  it("every statement names the Pinnacle collection and an explicit list", async () => {
    const db = makeDb(0, undefined, undefined, { rows: rows() })
    await removeBurnedFromCacheById(db, ["11", "12", "13"])
    expect(db.cacheOps.map((o) => o.op).sort()).toEqual(["delete", "delete", "select"])
    for (const { op, f } of db.cacheOps) {
      expect(f.collection_id).toBe(P)
      const list = f[op === "select" ? "moment_id.in" : "id.in"]
      expect(Array.isArray(list) && (list as string[]).length > 0).toBe(true)
    }
  })
  it("a delete is keyed on primary keys, one wallet's rows a statement, with no wallet in its filter", async () => {
    // The wallet is left out so Postgres cannot answer by reading the whole wallet (see the file's comment), and one
    // wallet's rows go in a statement so the delete guard on this table counts one wallet.
    const db = makeDb(0, undefined, undefined, { rows: rows() })
    await removeBurnedFromCacheById(db, ["11", "12", "13"])
    const deletes = db.cacheOps.filter((o) => o.op === "delete").map((o) => o.f)
    expect(deletes.map((f) => f["id.in"])).toEqual([["k1", "k2"], ["k4"]])
    for (const f of deletes) expect(Object.keys(f).sort()).toEqual(["collection_id", "id.in"])
  })
  it("no cached row for the burned pins: reads, deletes nothing", async () => {
    const db = makeDb(0, undefined, undefined, { rows: rows() })
    expect(await removeBurnedFromCacheById(db, ["500", "501"])).toEqual({ removed: 0, error: null, notReached: 0 })
    expect(db.cacheOps.filter((o) => o.op === "delete")).toEqual([])
    expect(db.store).toHaveLength(5)
  })
  it("pin ids are read in hundreds, a repeated id is asked once, and keys are deleted in fifties", async () => {
    const many: CacheRow[] = Array.from({ length: 120 }, (_, i) => ({ id: `k${i}`, wallet_address: "0xaaa", collection_id: P, moment_id: String(i) }))
    const db = makeDb(0, undefined, undefined, { rows: many })
    const ids = Array.from({ length: 250 }, (_, i) => String(i))
    expect(await removeBurnedFromCacheById(db, [...ids, ...ids])).toEqual({ removed: 120, error: null, notReached: 0 })
    expect(db.cacheOps.filter((o) => o.op === "select").map((o) => (o.f["moment_id.in"] as string[]).length)).toEqual([100, 100, 50])
    expect(db.cacheOps.filter((o) => o.op === "delete").map((o) => (o.f["id.in"] as string[]).length)).toEqual([50, 50, 20])
  })
  it("a failed read removes nothing and says why", async () => {
    const db = makeDb(0, undefined, undefined, { rows: rows(), readError: "upstream timeout" })
    expect(await removeBurnedFromCacheById(db, ["11"])).toEqual({ removed: 0, error: "read: upstream timeout", notReached: 0 })
    expect(db.store).toHaveLength(5)
  })
  it("a read that fills the row limit is treated as cut short: nothing is deleted from it", async () => {
    const db = makeDb(0, undefined, undefined, { rows: rows(), fill: 1000 })
    const r = await removeBurnedFromCacheById(db, ["11"])
    expect(r.removed).toBe(0)
    expect(r.error).toMatch(/may be cut short/)
    expect(db.cacheOps.filter((o) => o.op === "delete")).toEqual([])
  })
  it("a delete that fails part-way reports what was removed before it, and the error", async () => {
    const db = makeDb(0, undefined, undefined, { rows: rows(), deleteError: (keys) => (keys.includes("k4") ? "deadlock detected" : null) })
    expect(await removeBurnedFromCacheById(db, ["11", "12", "13"])).toEqual({ removed: 2, error: "delete: deadlock detected", notReached: 0 })
  })
  it("each hundred is read and then deleted before the next hundred is read", async () => {
    const many: CacheRow[] = Array.from({ length: 150 }, (_, i) => ({ id: `k${i}`, wallet_address: "0xaaa", collection_id: P, moment_id: String(i) }))
    const db = makeDb(0, undefined, undefined, { rows: many })
    await removeBurnedFromCacheById(db, Array.from({ length: 150 }, (_, i) => String(i)))
    expect(db.order).toEqual(["cache:select", "cache:delete", "cache:delete", "cache:select", "cache:delete"])
  })
  it("out of time: it starts no new statement, keeps what it removed, and says how many ids it did not reach", async () => {
    const many: CacheRow[] = Array.from({ length: 250 }, (_, i) => ({ id: `k${i}`, wallet_address: "0xaaa", collection_id: P, moment_id: String(i) }))
    const db = makeDb(0, undefined, undefined, { rows: many })
    // The clock is read once at the start and once before each hundred: 0, 0 (first hundred runs), then past the budget.
    const ticks = [0, 0, 5_000]
    const r = await removeBurnedFromCacheById(db, Array.from({ length: 250 }, (_, i) => String(i)), 5_000, () => ticks.shift() ?? 5_000)
    expect(r).toEqual({ removed: 100, error: null, notReached: 150 })
    expect(db.cacheOps.filter((o) => o.op === "select")).toHaveLength(1)
    expect(db.store).toHaveLength(150)
  })
  it("inside its time it reaches every id", async () => {
    const many: CacheRow[] = Array.from({ length: 250 }, (_, i) => ({ id: `k${i}`, wallet_address: "0xaaa", collection_id: P, moment_id: String(i) }))
    const db = makeDb(0, undefined, undefined, { rows: many })
    const r = await removeBurnedFromCacheById(db, Array.from({ length: 250 }, (_, i) => String(i)), 5_000, () => 4_999)
    expect(r).toEqual({ removed: 250, error: null, notReached: 0 })
    expect(PURGE_BY_ID_BUDGET_MS).toBeGreaterThanOrEqual(30_000)
    expect(PURGE_BY_ID_BUDGET_MS).toBeLessThanOrEqual(90_000) // 150 s of windows + this + a 30 s function call, inside 300 s
  })
  it("a delete that returns no count is an error, never a guessed count", async () => {
    const db = makeDb(0, undefined, undefined, { rows: rows(), noCount: true })
    expect(await removeBurnedFromCacheById(db, ["11"])).toEqual({ removed: 0, error: "delete: returned no count", notReached: 0 })
  })
})

describe("runPinnacleBurns: this tick's burned pins leave the cache by id, the function is the net", () => {
  const P = PINNACLE_COLLECTION_ID
  const BURNED = "277076932281122" // the fixture's burned pin
  const nothingLeft = { data: { refused: false, rows: 0, deleted: 0, wallets: 0 } }

  it("removes the pin it just read as burned before the function runs, and adds both counts", async () => {
    const db = makeDb(0, { data: 1 }, { data: { refused: false, rows: 4, deleted: 4, wallets: 1 } }, { rows: [{ id: "k1", wallet_address: "0xab2092d281a9248b", collection_id: P, moment_id: BURNED }, { id: "k2", wallet_address: "0xab2092d281a9248b", collection_id: P, moment_id: "5" }] })
    const r = await runPinnacleBurns(db, 500, flow())
    expect(r).toMatchObject({ ok: true, extra: { cache_rows_removed_by_id: 1, cache_rows_removed: 5 } })
    expect(r.extra).not.toHaveProperty("purge_by_id_error")
    expect(db.store.map((r) => r.id)).toEqual(["k2"])
    // The function is still called, and AFTER the by-id pass: one list of everything sent, in the order it was sent.
    expect(db.order).toEqual([
      "rpc:ingest_pinnacle_burns",
      "rpc:pinnacle_sales_fill_render_from_burns",
      "read:pipeline_runs",
      "cache:select",
      "cache:delete",
      "rpc:purge_burned_pinnacle_wmc",
    ])
  })
  it("a tick with no new burn does not touch the wallet cache table at all", async () => {
    const db = makeDb(500, { data: 1 }, nothingLeft)
    const r = await runPinnacleBurns(db, 1000, flow())
    expect(db.cacheOps).toEqual([])
    expect(r.extra).not.toHaveProperty("cache_rows_removed_by_id")
    expect(r.extra.cache_rows_removed).toBe(0)
  })
  it("a by-id pass that fails is recorded and does not fail the run when the function then succeeds", async () => {
    const db = makeDb(0, { data: 1 }, { data: { refused: false, rows: 1, deleted: 1, wallets: 1 } }, { readError: "upstream timeout" })
    const r = await runPinnacleBurns(db, 500, flow())
    expect(r).toMatchObject({ ok: true, error: null, extra: { purge_by_id_error: "read: upstream timeout", cache_rows_removed_by_id: 0, cache_rows_removed: 1 } })
  })
  it("a by-id pass that worked does not hide a function that failed: the run fails and claims no total", async () => {
    const db = makeDb(0, { data: 1 }, { error: { message: "canceling statement due to statement timeout" } }, { rows: [{ id: "k1", wallet_address: "0xw", collection_id: P, moment_id: BURNED }] })
    const r = await runPinnacleBurns(db, 500, flow())
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/purge wallet cache: canceling statement/) })
    expect(r.extra.cache_rows_removed_by_id).toBe(1)
    expect(r.extra).not.toHaveProperty("cache_rows_removed")
  })
  it("a by-id pass that ran out of time is recorded on the run, and the function still covers the burns it did not reach", async () => {
    const N = 250
    const many = Array.from({ length: N }, (_, i) => ({ transaction_id: `t${i}`, payload: b64({ id: { type: "UInt64", value: String(i + 1) }, editionID: { type: "Int", value: "7" } }) }))
    const big = flow((type, from) => (from === 1 ? Response.json([{ block_height: "7", block_timestamp: "2026-12-23T21:54:12.972Z", events: type === BURN_EVENT ? many : [] }]) : null))
    const db = makeDb(0, { data: N }, nothingLeft)
    // The clock jumps two minutes as soon as the first hundred has been looked up.
    const real = Date.parse("2026-12-26T20:11:00.000Z") // a fixed, ordinary hour: the run's own clock is this mock
    const clock = vi.spyOn(Date, "now").mockImplementation(() => real + (db.order.includes("cache:select") ? 120_000 : 0))
    try {
      const r = await runPinnacleBurns(db, 500, big)
      expect(r.ok).toBe(true)
      expect(r.extra.purge_by_id_not_reached).toBe(150)
      expect(db.cacheOps.filter((o) => o.op === "select")).toHaveLength(1)
      // The function's window starts before the tick's oldest burn, so the 150 are inside it.
      const args = db.calls.find(([f]) => f === "purge_burned_pinnacle_wmc")![1]
      expect(Date.parse(String(args.p_since))).toBeLessThan(Date.parse("2026-12-23T21:54:12.972Z"))
    } finally {
      clock.mockRestore()
    }
  })
  it("a catch-up tick with thousands of burns still goes through the by-id pass; nothing is skipped for its size", async () => {
    const N = 5_001 // the first version skipped the pass above 5,000 and left the largest ticks to the function alone
    const many = Array.from({ length: N }, (_, i) => ({ transaction_id: `t${i}`, payload: b64({ id: { type: "UInt64", value: String(i + 1) }, editionID: { type: "Int", value: "7" } }) }))
    const big = flow((type, from) => (from === 1 ? Response.json([{ block_height: "7", block_timestamp: "2026-12-23T21:54:12.972Z", events: type === BURN_EVENT ? many : [] }]) : null))
    const held: CacheRow[] = [1, 2500, 5001].map((n) => ({ id: `k${n}`, wallet_address: "0xw", collection_id: P, moment_id: String(n) }))
    const db = makeDb(0, { data: N }, nothingLeft, { rows: held })
    const r = await runPinnacleBurns(db, 500, big)
    expect(r.found).toBe(N)
    expect(db.cacheOps.filter((o) => o.op === "select")).toHaveLength(51)
    expect(r.extra.cache_rows_removed_by_id).toBe(3)
    expect(r.extra).not.toHaveProperty("purge_by_id_skipped")
    expect(r.extra).not.toHaveProperty("purge_by_id_not_reached")
    expect(db.store).toEqual([])
    expect(db.calls.map(([f]) => f)).toContain("purge_burned_pinnacle_wmc")
  })
})

describe("runPinnacleBurnsTick", () => {
  it("logs its own pipeline, and an unread chain height as a failure", async () => {
    const good = makeDb(0)
    await runPinnacleBurnsTick(good, async () => 500, flow())
    expect(good.calls.at(-1)).toMatchObject(["log_pipeline_run", { p_pipeline: "pinnacle-burns", p_ok: true, p_cursor_after: "500" }])
    const bad = makeDb(0)
    await runPinnacleBurnsTick(bad, async () => { throw new Error("node down") })
    expect(bad.calls.at(-1)).toMatchObject(["log_pipeline_run", { p_ok: false, p_error: "sealed height: node down" }])
  })
  it("the events route starts it in its own after()", () => {
    expect(readFileSync("app/api/cron/pinnacle-events-ingest/route.ts", "utf8")).toContain("after(() => runPinnacleBurnsTick(supabaseAdmin, getLatestSealedHeight))")
  })
})
