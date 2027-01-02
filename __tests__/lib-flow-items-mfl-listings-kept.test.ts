// The MFL Market's listings panel is kept between renders (lib/flow-items/mfl-listings-kept.ts, 2026-12-26).
//
// Before: /mfl/market ran get_mfl_listings_status and get_mfl_listing_board_v2 on
// every render (21,952 and 21,834 calls since 08-11; 7,118 and 43,282 blocks a
// call), about 280 renders an hour, nearly all asking the panel the same
// unfiltered question, and the board only started once the Player list had
// answered or run to its 8 s limit.
//
// What is pinned here:
//   - the panel's two unfiltered views (age 28 and under, every age) are each kept,
//     status and rows TOGETHER, and served with THE TIME THEY WERE READ;
//   - any other query (a rating range, another age) is read for that request and
//     never kept: the kept keys are a closed set of two;
//   - a refresh that fails behind a request, and a fresh read that fails in front
//     of one, leave the visitor with the kept answer while it is young enough;
//   - past the last-answer limit a failed read is a failed read;
//   - "is the marketplace read recent" is decided again when a kept answer is
//     served, so a kept answer cannot call a 31-hour-old read recent;
//   - no page reads the panel's two functions around the keep.
//
// The fake below does what `unstable_cache` does on a page rendered per request
// (see __tests__/lib-flow-items-ballerz-team.test.ts for the reading of its source).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"

const h = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  pastItsTime: false,
  behind: [] as Promise<unknown>[],
  rpc: vi.fn(),
}))

vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: (...a: unknown[]) => Promise<unknown>, keyParts: string[]) =>
    async (...args: unknown[]) => {
      const k = `${fn.toString()}-${keyParts.join(",")}-${JSON.stringify(args)}`
      if (!h.store.has(k)) {
        const v = await fn(...args)
        h.store.set(k, v)
        return v
      }
      const keptValue = h.store.get(k)
      if (h.pastItsTime) {
        h.behind.push(
          fn(...args).then(
            (v) => {
              h.store.set(k, v)
            },
            () => {}
          )
        )
      }
      return keptValue
    },
}))

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: (...a: unknown[]) => h.rpc(...a) } }))

const T0 = Date.parse("2026-12-27T07:00:00Z")
const MIN = 60_000
const HOUR = 60 * MIN
const TIMEOUT = { data: null, error: { message: "canceling statement due to statement timeout" } }

const walkAt = (ms: number) => new Date(ms).toISOString()
const statusRow = (walkMs: number, open = 4120, recent = true) => ({ data: { walk_finished_at: walkAt(walkMs), walk_is_recent: recent, open, open_with_age: open - 20 }, error: null })
const boardRow = (listing_id: number, price = 90) => ({
  listing_id, player_id: 257943, name: "Philipp Hoffmann", image_url: null, overall: 83, positions: ["ST"], position_group: "FWD", age: 24, fresh: true,
  price_usd: price, listed_at: null, comp_sales: 12, comp_p25_usd: 150, comp_p75_usd: 260, comp_basis: "rating_and_position", age_multiplier: null, matched: 73,
})

/** What the database answers, by function. Each value is the next answer for that function. */
function db(answers: { status?: unknown; board?: unknown }) {
  h.rpc.mockImplementation(async (fn: string) => {
    if (fn === "get_mfl_listings_status") return answers.status
    if (fn === "get_mfl_listing_board_v2") return answers.board
    throw new Error(`unexpected function ${fn}`)
  })
}
const calls = (fn: string) => h.rpc.mock.calls.filter((c) => c[0] === fn)
const UNFILTERED = { minOverall: null, maxOverall: null, maxAge: 28 }
const EVERY_AGE = { minOverall: null, maxOverall: null, maxAge: null }

async function load() {
  vi.resetModules()
  return await import("@/lib/flow-items/mfl-listings-kept")
}

let errors: ReturnType<typeof vi.spyOn>
/** How many times a visitor was left with no panel, by the one log line that says so. */
const shownFailed = () => errors.mock.calls.filter((c: unknown[]) => String(c[0]).includes("[flow-items/mfl-listings] listings not shown")).length

beforeEach(() => {
  h.store.clear()
  h.pastItsTime = false
  h.behind = []
  h.rpc.mockReset()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(T0)
  errors = vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("the Market's unfiltered listings panel is kept between renders", () => {
  it("the first render reads the status and the rows once; the next is served both from the keep, with the time they were read", async () => {
    db({ status: statusRow(T0 - 3 * HOUR), board: { data: [boardRow(9)], error: null } })
    const m = await load()

    const first = await m.readMflListings(UNFILTERED)
    expect(first.status).toEqual({ ok: true, value: { walkFinishedAt: walkAt(T0 - 3 * HOUR), walkIsRecent: true, open: 4120, openWithAge: 4100 } })
    expect(first.board?.ok && first.board.value.matched).toBe(73)
    expect(first.board?.ok && first.board.value.rows.map((r) => r.listing_id)).toEqual([9])
    expect(first.readAt).toBe(new Date(T0).toISOString())
    expect(h.rpc).toHaveBeenCalledTimes(2)

    vi.setSystemTime(T0 + 7 * MIN)
    const second = await m.readMflListings(UNFILTERED)
    expect(second.board?.ok && second.board.value.rows.map((r) => r.listing_id)).toEqual([9])
    // Seven minutes later it still says when it was read, not when it was served.
    expect(second.readAt).toBe(new Date(T0).toISOString())
    expect(h.rpc).toHaveBeenCalledTimes(2)
  })

  it("the rows are asked for with no rating bounds, the view's age ceiling and 50 rows", async () => {
    db({ status: statusRow(T0 - HOUR), board: { data: [], error: null } })
    const m = await load()
    await m.readMflListings(UNFILTERED)
    await m.readMflListings(EVERY_AGE)
    expect(calls("get_mfl_listing_board_v2").map((c) => c[1])).toEqual([
      { p_min_overall: null, p_max_overall: null, p_max_age: 28, p_min_comps: 10, p_limit: 50, p_max_age_hours: 30 },
      { p_min_overall: null, p_max_overall: null, p_max_age: null, p_min_comps: 10, p_limit: 50, p_max_age_hours: 30 },
    ])
  })

  it("the kept read waits for an answer the page's own 8 s would have thrown away; an unkept query does not", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    const slow = <V,>(v: V, ms: number) => new Promise<V>((r) => setTimeout(() => r(v), ms))
    h.rpc.mockImplementation((fn: string) => (fn === "get_mfl_listings_status" ? Promise.resolve(statusRow(T0 - HOUR)) : slow({ data: [boardRow(9)], error: null }, 12_000)))
    const m = await load()
    const kept = m.readMflListings(UNFILTERED)
    await vi.advanceTimersByTimeAsync(12_100)
    expect((await kept).board?.ok).toBe(true)

    const filtered = m.readMflListings({ minOverall: 80, maxOverall: null, maxAge: 28 })
    await vi.advanceTimersByTimeAsync(12_100)
    expect((await filtered).board?.ok).toBe(false)
  })

  it("each of the two views has its own kept answer", async () => {
    h.rpc.mockImplementation(async (fn: string, a: { p_max_age: number | null }) =>
      fn === "get_mfl_listings_status" ? statusRow(T0 - HOUR) : { data: [boardRow(a.p_max_age === null ? 2 : 1)], error: null })
    const m = await load()
    const young = await m.readMflListings(UNFILTERED)
    const all = await m.readMflListings(EVERY_AGE)
    expect(young.board?.ok && young.board.value.rows[0].listing_id).toBe(1)
    expect(all.board?.ok && all.board.value.rows[0].listing_id).toBe(2)
    expect(h.store.size).toBe(2)
    // Served again: neither is read again, and neither is handed the other's rows.
    const again = await m.readMflListings(EVERY_AGE)
    expect(again.board?.ok && again.board.value.rows[0].listing_id).toBe(2)
    expect(h.rpc).toHaveBeenCalledTimes(4)
  })

  it("the status and the rows are one answer: a refresh replaces both together, for the NEXT render", async () => {
    db({ status: statusRow(T0 - 11 * HOUR, 4000), board: { data: [boardRow(1)], error: null } })
    const m = await load()
    await m.readMflListings(UNFILTERED)

    // 12 minutes on a new marketplace read has finished; the refresh behind this render sees it.
    vi.setSystemTime(T0 + 12 * MIN)
    h.pastItsTime = true
    db({ status: statusRow(T0 + 10 * MIN, 4300), board: { data: [boardRow(2)], error: null } })
    const during = await m.readMflListings(UNFILTERED)
    await Promise.all(h.behind)
    // This render: the old status with the old rows.
    expect(during.status.ok && during.status.value.open).toBe(4000)
    expect(during.board?.ok && during.board.value.rows[0].listing_id).toBe(1)
    expect(during.readAt).toBe(new Date(T0).toISOString())

    h.pastItsTime = false
    const next = await m.readMflListings(UNFILTERED)
    // The next: the new status with the new rows. Never one read's status over another's rows.
    expect(next.status.ok && next.status.value.open).toBe(4300)
    expect(next.board?.ok && next.board.value.rows[0].listing_id).toBe(2)
    expect(next.readAt).toBe(new Date(T0 + 12 * MIN).toISOString())
  })

  it("a refresh that fails behind the request leaves the visitor with the kept panel, not a failure", async () => {
    db({ status: statusRow(T0 - HOUR), board: { data: [boardRow(9)], error: null } })
    const m = await load()
    await m.readMflListings(UNFILTERED)

    vi.setSystemTime(T0 + 12 * MIN)
    h.pastItsTime = true
    db({ status: statusRow(T0 - HOUR), board: TIMEOUT })
    const res = await m.readMflListings(UNFILTERED)
    await Promise.all(h.behind)
    expect(res.board?.ok && res.board.value.rows[0].listing_id).toBe(9)
    expect(res.readAt).toBe(new Date(T0).toISOString())
    expect(shownFailed()).toBe(0)
    // ...and the failed refresh did not replace what is kept.
    h.pastItsTime = false
    const again = await m.readMflListings(UNFILTERED)
    expect(again.board?.ok && again.board.value.rows[0].listing_id).toBe(9)
  })

  it("past an hour the render waits for a fresh read and gets it", async () => {
    db({ status: statusRow(T0 - HOUR), board: { data: [boardRow(9)], error: null } })
    const m = await load()
    expect(m.LISTINGS_KEEP_SECONDS).toBe(1800)
    expect(m.LISTINGS_MAX_AGE_MS).toBe(HOUR)
    await m.readMflListings(UNFILTERED)

    vi.setSystemTime(T0 + 61 * MIN)
    h.pastItsTime = true
    db({ status: statusRow(T0 - HOUR), board: { data: [boardRow(10)], error: null } })
    const res = await m.readMflListings(UNFILTERED)
    await Promise.all(h.behind)
    expect(res.board?.ok && res.board.value.rows[0].listing_id).toBe(10)
    expect(res.readAt).toBe(new Date(T0 + 61 * MIN).toISOString())
  })

  it("past an hour, a fresh read that FAILS: the visitor gets the last answer with its own time, and the failure is logged", async () => {
    db({ status: statusRow(T0 - HOUR), board: { data: [boardRow(9)], error: null } })
    const m = await load()
    await m.readMflListings(UNFILTERED)

    vi.setSystemTime(T0 + 2 * HOUR)
    h.pastItsTime = true
    db({ status: TIMEOUT, board: TIMEOUT })
    const res = await m.readMflListings(UNFILTERED)
    await Promise.all(h.behind)
    expect(res.status.ok).toBe(true)
    expect(res.board?.ok && res.board.value.rows[0].listing_id).toBe(9)
    // Two hours old and it says so.
    expect(res.readAt).toBe(new Date(T0).toISOString())
    const lines = errors.mock.calls.map((c: unknown[]) => String(c[0]))
    expect(lines.some((l: string) => l.includes("[flow-items/mfl-listings] fresh read for default-age failed") && l.includes("serving the answer read 120 min ago"))).toBe(true)
    expect(shownFailed()).toBe(0)
  })

  it("past six hours, a fresh read that fails is a failed read: no old answer stands in, and one line says the panel was not shown", async () => {
    db({ status: statusRow(T0 - HOUR), board: { data: [boardRow(9)], error: null } })
    const m = await load()
    expect(m.LISTINGS_LAST_ANSWER_MS).toBe(6 * HOUR)
    await m.readMflListings(UNFILTERED)

    vi.setSystemTime(T0 + 7 * HOUR)
    h.pastItsTime = true
    db({ status: TIMEOUT, board: TIMEOUT })
    const res = await m.readMflListings(UNFILTERED)
    await Promise.all(h.behind)
    expect(res).toEqual({ status: { ok: false, error: "canceling statement due to statement timeout" }, board: null, readAt: null })
    expect(shownFailed()).toBe(1)
    expect(errors.mock.calls.some((c: unknown[]) => String(c[0]).includes("listings not shown (default-age): no answer kept within 6 h"))).toBe(true)
  })

  it("nothing kept and the status read fails: a failed panel, the rows are not asked for, and nothing is kept", async () => {
    db({ status: TIMEOUT, board: { data: [boardRow(9)], error: null } })
    const m = await load()
    expect(await m.readMflListings(UNFILTERED)).toEqual({ status: { ok: false, error: "canceling statement due to statement timeout" }, board: null, readAt: null })
    expect(calls("get_mfl_listing_board_v2")).toHaveLength(0)
    expect(h.store.size).toBe(0)
    expect(shownFailed()).toBe(1)
  })

  it("nothing kept and the rows fail: a failed panel, never a status kept with no rows under it", async () => {
    db({ status: statusRow(T0 - HOUR), board: TIMEOUT })
    const m = await load()
    const res = await m.readMflListings(UNFILTERED)
    expect(res.status.ok).toBe(false)
    expect(res.board).toBeNull()
    expect(h.store.size).toBe(0)

    db({ status: statusRow(T0 - HOUR), board: { data: [boardRow(9)], error: null } })
    const next = await m.readMflListings(UNFILTERED)
    expect(next.board?.ok && next.board.value.rows[0].listing_id).toBe(9)
  })

  it("rows of the wrong shape are a failed read and never kept", async () => {
    db({ status: statusRow(T0 - HOUR), board: { data: { not: "an array" }, error: null } })
    const m = await load()
    const res = await m.readMflListings(UNFILTERED)
    expect(res.status.ok).toBe(false)
    expect(h.store.size).toBe(0)
  })
})

describe("no recent marketplace read", () => {
  it("a marketplace read that is too old is kept as that: the status says so and the rows are never asked for", async () => {
    db({ status: { data: { walk_finished_at: walkAt(T0 - 50 * HOUR), walk_is_recent: false, open: null, open_with_age: null }, error: null }, board: { data: [boardRow(9)], error: null } })
    const m = await load()
    const res = await m.readMflListings(UNFILTERED)
    expect(res.status).toEqual({ ok: true, value: { walkFinishedAt: walkAt(T0 - 50 * HOUR), walkIsRecent: false, open: null, openWithAge: null } })
    expect(res.board).toBeNull()
    expect(calls("get_mfl_listing_board_v2")).toHaveLength(0)
    await m.readMflListings(UNFILTERED)
    expect(h.rpc).toHaveBeenCalledTimes(1)
  })

  it("no marketplace read ever: kept as that, with no rows", async () => {
    db({ status: { data: { walk_finished_at: null, walk_is_recent: false, open: null, open_with_age: null }, error: null }, board: { data: [], error: null } })
    const m = await load()
    const res = await m.readMflListings(UNFILTERED)
    expect(res.status.ok && res.status.value.walkFinishedAt).toBeNull()
    expect(res.board).toBeNull()
  })

  it("a kept answer whose marketplace read passes 30 hours while it is kept is served as too old, with no rows and no count", async () => {
    // Read when the marketplace read was 29 h 40 min old: recent then.
    db({ status: statusRow(T0 - 29 * HOUR - 40 * MIN), board: { data: [boardRow(9)], error: null } })
    const m = await load()
    const then = await m.readMflListings(UNFILTERED)
    expect(then.status.ok && then.status.value.walkIsRecent).toBe(true)
    expect(then.board?.ok).toBe(true)

    // 30 minutes later the kept answer is still young, but the marketplace read is 30 h 10 min old.
    vi.setSystemTime(T0 + 30 * MIN)
    const now = await m.readMflListings(UNFILTERED)
    expect(now.status).toEqual({ ok: true, value: { walkFinishedAt: walkAt(T0 - 29 * HOUR - 40 * MIN), walkIsRecent: false, open: null, openWithAge: null } })
    expect(now.board).toBeNull()
    expect(h.rpc).toHaveBeenCalledTimes(2)
  })

  it("statusAsOf leaves a recent read alone up to the limit and turns it at the limit's far side", async () => {
    const m = await load()
    const st = { walkFinishedAt: walkAt(T0), walkIsRecent: true, open: 5, openWithAge: 4 }
    expect(m.statusAsOf(st, T0 + 30 * HOUR)).toBe(st)
    expect(m.statusAsOf(st, T0 + 30 * HOUR + 1)).toEqual({ walkFinishedAt: walkAt(T0), walkIsRecent: false, open: null, openWithAge: null })
    // A status that says recent with no time it can be checked against is not taken at its word.
    expect(m.statusAsOf({ walkFinishedAt: null, walkIsRecent: true, open: 5, openWithAge: 4 }, T0).walkIsRecent).toBe(false)
    expect(m.statusAsOf({ walkFinishedAt: "not a time", walkIsRecent: true, open: 5, openWithAge: 4 }, T0).walkIsRecent).toBe(false)
    // One that is already not recent is returned as it is.
    const old = { walkFinishedAt: walkAt(T0 - 50 * HOUR), walkIsRecent: false, open: null, openWithAge: null }
    expect(m.statusAsOf(old, T0)).toBe(old)
  })
})

describe("only the two unfiltered views are kept", () => {
  it("listingsKeyFor names the two views and nothing else", async () => {
    const m = await load()
    expect(m.listingsKeyFor(UNFILTERED)).toBe("default-age")
    expect(m.listingsKeyFor(EVERY_AGE)).toBe("every-age")
    const others = [
      { minOverall: 80, maxOverall: null, maxAge: 28 },
      { minOverall: null, maxOverall: 84, maxAge: 28 },
      { minOverall: 80, maxOverall: 84, maxAge: null },
      { minOverall: 0, maxOverall: null, maxAge: 28 },
      { minOverall: null, maxOverall: null, maxAge: 27 },
      { minOverall: null, maxOverall: null, maxAge: 0 },
      { minOverall: null, maxOverall: null, maxAge: 99 },
    ]
    for (const q of others) expect(m.listingsKeyFor(q)).toBeNull()
  })

  it("a rating range is read for that request each time, with its bounds, and nothing is kept", async () => {
    db({ status: statusRow(T0 - HOUR), board: { data: [boardRow(9)], error: null } })
    const m = await load()
    const q = { minOverall: 80, maxOverall: 84, maxAge: 28 }
    const a = await m.readMflListings(q)
    const b = await m.readMflListings(q)
    expect(a.readAt).toBeNull()
    expect(b.readAt).toBeNull()
    expect(a.board?.ok && a.board.value.rows[0].listing_id).toBe(9)
    expect(h.rpc).toHaveBeenCalledTimes(4)
    expect(calls("get_mfl_listing_board_v2")[0][1]).toMatchObject({ p_min_overall: 80, p_max_overall: 84, p_max_age: 28, p_limit: 50 })
    expect(h.store.size).toBe(0)
  })

  it("another age typed into the address is read for that request and nothing is kept", async () => {
    db({ status: statusRow(T0 - HOUR), board: { data: [], error: null } })
    const m = await load()
    await m.readMflListings({ minOverall: null, maxOverall: null, maxAge: 25 })
    await m.readMflListings({ minOverall: null, maxOverall: null, maxAge: 25 })
    expect(calls("get_mfl_listing_board_v2").map((c) => (c[1] as { p_max_age: number }).p_max_age)).toEqual([25, 25])
    expect(h.store.size).toBe(0)
  })

  it("a filtered request that fails says so as before: the status's failure, or the rows' failure under a good status", async () => {
    const m = await load()
    db({ status: TIMEOUT, board: { data: [], error: null } })
    const noStatus = await m.readMflListings({ minOverall: 80, maxOverall: null, maxAge: 28 })
    expect(noStatus.status.ok).toBe(false)
    expect(noStatus.board).toBeNull()
    db({ status: statusRow(T0 - HOUR), board: TIMEOUT })
    const noRows = await m.readMflListings({ minOverall: 80, maxOverall: null, maxAge: 28 })
    expect(noRows.status.ok).toBe(true)
    expect(noRows.board).toEqual({ ok: false, error: "canceling statement due to statement timeout" })
    // The "not shown" line counts kept views only; a filtered read has its own failure line.
    expect(shownFailed()).toBe(0)
  })

  it("a filtered request with no recent marketplace read does not ask for rows", async () => {
    db({ status: { data: { walk_finished_at: walkAt(T0 - 50 * HOUR), walk_is_recent: false, open: null, open_with_age: null }, error: null }, board: { data: [boardRow(9)], error: null } })
    const m = await load()
    const res = await m.readMflListings({ minOverall: 80, maxOverall: null, maxAge: 28 })
    expect(res.status.ok && res.status.value.walkIsRecent).toBe(false)
    expect(res.board).toBeNull()
    expect(calls("get_mfl_listing_board_v2")).toHaveLength(0)
  })

  it("a filtered request never touches, and is never served, the kept answer", async () => {
    db({ status: statusRow(T0 - HOUR), board: { data: [boardRow(1)], error: null } })
    const m = await load()
    await m.readMflListings(UNFILTERED)
    db({ status: statusRow(T0 - HOUR), board: { data: [boardRow(2)], error: null } })
    const filtered = await m.readMflListings({ minOverall: 80, maxOverall: null, maxAge: 28 })
    expect(filtered.board?.ok && filtered.board.value.rows[0].listing_id).toBe(2)
    const kept = await m.readMflListings(UNFILTERED)
    expect(kept.board?.ok && kept.board.value.rows[0].listing_id).toBe(1)
  })
})

// ── No page reads the panel around the keep ──────────────────────────────────────────────────

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* walk(p)
    else if (/\.(ts|tsx)$/.test(name)) yield p
  }
}

/** Files that name either of the panel's two live readers (an import, a call, a pass-through). */
function liveReaderUsers(files: Array<{ path: string; text: string }>): string[] {
  return files.filter((f) => /\breadListingsStatus\b|\breadListingBoard\b/.test(f.text)).map((f) => f.path).sort()
}

describe("pages read the listings panel through the keep", () => {
  it("the reader of this guard sees the live names and not the kept one", () => {
    expect(liveReaderUsers([{ path: "a.tsx", text: 'import { readListingsStatus } from "@/lib/flow-items/read"' }])).toEqual(["a.tsx"])
    expect(liveReaderUsers([{ path: "b.tsx", text: "const board = await readListingBoard({ limit: 50 })" }])).toEqual(["b.tsx"])
    expect(liveReaderUsers([{ path: "c.tsx", text: 'import { readMflListings } from "@/lib/flow-items/mfl-listings-kept"\nreadMflListings(q)' }])).toEqual([])
  })

  it("under app/ and components/ only the concierge route names the live readers, and only the Market reads through the keep", () => {
    const root = process.cwd()
    const files = [...walk(join(root, "app")), ...walk(join(root, "components"))].map((path) => ({ path: path.slice(root.length + 1), text: readFileSync(path, "utf8") }))
    // The walk must have seen the tree: a guard that inspected nothing passes everything.
    expect(files.length).toBeGreaterThan(1300)
    // The concierge asks with a rating of its own for one question at a time (lib/concierge/item-collection-tool.ts);
    // it is handed the live readers by its route and is not a page render.
    expect(liveReaderUsers(files)).toEqual(["app/api/support-chat/route.ts"])
    expect(files.filter((f) => f.text.includes("readMflListings(")).map((f) => f.path).sort()).toEqual(["components/item-collection/ItemViews.tsx"])
  })

  it("the Market starts the panel in the same Promise.all as the Player list", () => {
    const text = readFileSync(join(process.cwd(), "components/item-collection/ItemViews.tsx"), "utf8")
    const all = text.match(/await Promise\.all\(\[[^\]]*readMflListings\([^\]]*\]\)/)
    expect(all).not.toBeNull()
    expect(all![0]).toContain("readMflPlayerCatalog(")
  })
})
