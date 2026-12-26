import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

// The Panini league / brand page (lib/panini/properties.ts) keeps its two reads
// since 2026-12-26. Before that the page was rendered on every request and each
// visit ran get_panini_property_page: 149,656 blocks and 13.4 s for NBA that
// night, against an 8 s limit. A visit that lost showed "Couldn't load this
// page" and nothing was logged.
//
// What must stay true:
//   - a kept answer is served with NO database read;
//   - a refresh that fails behind a request costs the visitor nothing;
//   - past PROPERTY_MAX_AGE_MS the request waits for a fresh read. If that
//     fails, the kept answer is shown ONLY when it was read no longer ago than
//     PROPERTY_LAST_ANSWER_MS, and it keeps its own `computed_at` (the page
//     prints "updated N ago" from it). Older than that: the read failed;
//   - "no such league" is an answer (a 404), is never logged as a failure and
//     is NEVER KEPT: the slug is the visitor's text. It is the answer even when
//     an older page for that league is kept: the last answer stands in for a
//     read that failed, not for one that said the league is gone;
//   - the teams section prints no time of its own, so it has NO last answer:
//     past PROPERTY_MAX_AGE_MS a failed fresh read leaves the section out;
//   - a failed read and an answer of the wrong shape are never kept, and a
//     failed read writes an error line that names the cause;
//   - one league's kept answer is never served for another.
//
// The fake does what `unstable_cache` does in a request that is not itself a
// cached render (next 16, unstable-cache.js): with something kept and past its
// time it hands the kept value back at once and runs the read behind the request.

const h = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  pastItsTime: false,
  behind: [] as Promise<unknown>[],
  rpc: vi.fn(),
  asked: [] as Array<{ key: string; revalidate: unknown }>,
}))

vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: (...a: unknown[]) => Promise<unknown>, keyParts: string[], options?: { revalidate?: unknown }) => {
      h.asked.push({ key: keyParts.join(","), revalidate: options?.revalidate })
      return async (...args: unknown[]) => {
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
      }
    },
}))

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: (...a: unknown[]) => h.rpc(...a) } }))

const COMPUTED = "2026-12-26T07:28:00Z"

const pageOf = (slug: string, name: string, computedAt: string = COMPUTED) => ({
  property: { slug, name, heading: "leagues", category: "sports", subject_word: "player", group_word: "team", team_league: slug },
  computed_at: computedAt,
  totals: { products: 1, editions: 40, priced_editions: 30, fmv_total_usd: 1234.5 },
  products: [{ slug: `${slug}-prizm`, name: "2024-25 Prizm", season: "2024-25", editions: 40, sets: 2 }],
  top_editions: [],
  top_sales_90d: [],
  top_subjects: [{ player_name: "A Player", editions: 3, priced_editions: 2, fmv_total_usd: 99 }],
})

const groupsOf = (first: string) => ({
  group_word: "team",
  editions_total: 40,
  editions_named: 38,
  groups_total: 2,
  groups: [
    { name: first, editions: 20, priced_editions: 10, fmv_total_usd: 50 },
    { name: "Other Team", editions: 18, priced_editions: 9, fmv_total_usd: 40 },
  ],
})

const ok = (data: unknown) => ({ data, error: null })
const failed = (message = "canceling statement due to statement timeout", code = "57014") => ({ data: null, error: { message, code } })

const T0 = Date.parse("2026-12-26T08:00:00Z")
const MIN = 60_000

async function load() {
  vi.resetModules()
  return await import("@/lib/panini/properties")
}

let errors: ReturnType<typeof vi.spyOn>

const errorLines = (): string[] => errors.mock.calls.map((c: unknown[]) => String(c[0]))

beforeEach(() => {
  h.store.clear()
  h.pastItsTime = false
  h.behind = []
  h.asked = []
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

describe("the Panini league page read is kept", () => {
  it("the first visit reads the database once; the next is served the kept page with no read", async () => {
    h.rpc.mockResolvedValue(ok(pageOf("nba", "NBA")))
    const m = await load()

    const first = await m.readPaniniPropertyPage("nba")
    expect(first.ok && first.page?.name).toBe("NBA")
    expect(h.rpc).toHaveBeenCalledTimes(1)
    expect(h.rpc).toHaveBeenCalledWith("get_panini_property_page", { p_slug: "nba", p_limit: 12 })

    vi.setSystemTime(T0 + 20 * MIN)
    const second = await m.readPaniniPropertyPage("nba")
    expect(second.ok && second.page?.name).toBe("NBA")
    expect(h.rpc).toHaveBeenCalledTimes(1)
    expect(errorLines()).toEqual([])
  })

  it("a refresh that fails behind the request leaves the visitor with the kept page, and what is kept is unchanged", async () => {
    h.rpc.mockResolvedValueOnce(ok(pageOf("nba", "NBA")))
    const m = await load()
    await m.readPaniniPropertyPage("nba")

    vi.setSystemTime(T0 + 40 * MIN)
    h.pastItsTime = true
    h.rpc.mockResolvedValue(failed())
    const res = await m.readPaniniPropertyPage("nba")
    await Promise.all(h.behind)

    expect(res.ok && res.page?.name).toBe("NBA")
    expect(h.rpc).toHaveBeenCalledTimes(2)
    h.pastItsTime = false
    const again = await m.readPaniniPropertyPage("nba")
    expect(again.ok && again.page?.name).toBe("NBA")
    expect(h.rpc).toHaveBeenCalledTimes(2)
  })

  it("a refresh that works replaces the kept page", async () => {
    h.rpc.mockResolvedValueOnce(ok(pageOf("nba", "NBA")))
    const m = await load()
    await m.readPaniniPropertyPage("nba")

    vi.setSystemTime(T0 + 40 * MIN)
    h.pastItsTime = true
    h.rpc.mockResolvedValue(ok(pageOf("nba", "NBA (new)", "2026-12-26T08:28:00Z")))
    await m.readPaniniPropertyPage("nba")
    await Promise.all(h.behind)

    h.pastItsTime = false
    const next = await m.readPaniniPropertyPage("nba")
    expect(next.ok && next.page?.name).toBe("NBA (new)")
    expect(next.ok && next.page?.computed_at).toBe("2026-12-26T08:28:00Z")
  })

  it("past PROPERTY_MAX_AGE_MS a fresh read that works is the answer, in one read", async () => {
    h.rpc.mockResolvedValueOnce(ok(pageOf("nba", "NBA")))
    const m = await load()
    await m.readPaniniPropertyPage("nba")

    vi.setSystemTime(T0 + m.PROPERTY_MAX_AGE_MS + MIN)
    h.pastItsTime = true
    h.rpc.mockResolvedValue(ok(pageOf("nba", "NBA (new)")))
    const res = await m.readPaniniPropertyPage("nba")
    await Promise.all(h.behind)

    expect(res.ok && res.page?.name).toBe("NBA (new)")
    expect(h.rpc).toHaveBeenCalledTimes(2)
  })

  it("past PROPERTY_MAX_AGE_MS a fresh read that FAILS shows the page read earlier, with its own computed_at, and logs the failure", async () => {
    h.rpc.mockResolvedValueOnce(ok(pageOf("nba", "NBA")))
    const m = await load()
    await m.readPaniniPropertyPage("nba")

    vi.setSystemTime(T0 + 5 * 60 * MIN)
    h.pastItsTime = true
    h.rpc.mockResolvedValue(failed())
    const res = await m.readPaniniPropertyPage("nba")
    await Promise.all(h.behind)

    expect(res.ok && res.page?.name).toBe("NBA")
    // Never restamped: the page prints "updated N ago" from this.
    expect(res.ok && res.page?.computed_at).toBe(COMPUTED)
    expect(errorLines().some((l) => l.includes("[panini/property-page]") && l.includes("statement timeout") && l.includes("300 min ago"))).toBe(true)
  })

  it("exactly PROPERTY_LAST_ANSWER_MS old is still shown when the fresh read fails; one millisecond older is a failed read", async () => {
    for (const [extra, shown] of [
      [0, true],
      [1, false],
    ] as const) {
      h.store.clear()
      h.behind = []
      h.pastItsTime = false
      h.rpc.mockReset()
      vi.setSystemTime(T0)
      h.rpc.mockResolvedValueOnce(ok(pageOf("nba", "NBA")))
      const m = await load()
      await m.readPaniniPropertyPage("nba")

      vi.setSystemTime(T0 + m.PROPERTY_LAST_ANSWER_MS + extra)
      h.pastItsTime = true
      h.rpc.mockResolvedValue(failed())
      const res = await m.readPaniniPropertyPage("nba")
      await Promise.all(h.behind)

      if (shown) expect(res.ok && res.page?.name).toBe("NBA")
      else expect(res).toEqual({ ok: false, page: null })
    }
  })

  it("no such league is a 404 answer, not a failure: nothing is logged and NOTHING IS KEPT", async () => {
    h.rpc.mockResolvedValue(ok(null))
    const m = await load()

    expect(await m.readPaniniPropertyPage("made-up")).toEqual({ ok: true, page: null })
    expect(await m.readPaniniPropertyPage("made-up")).toEqual({ ok: true, page: null })
    // Asked again each time, because nothing was kept for a slug a visitor typed.
    expect(h.rpc).toHaveBeenCalledTimes(2)
    expect(h.store.size).toBe(0)
    expect(errorLines()).toEqual([])
  })

  it("a league that STOPS existing: its kept page is shown inside PROPERTY_MAX_AGE_MS, and past it the answer is the 404, never the old page", async () => {
    h.rpc.mockResolvedValueOnce(ok(pageOf("nba", "NBA")))
    const m = await load()
    await m.readPaniniPropertyPage("nba")

    // The league is gone from now on.
    h.rpc.mockResolvedValue(ok(null))
    h.pastItsTime = true
    vi.setSystemTime(T0 + 40 * MIN)
    const inside = await m.readPaniniPropertyPage("nba")
    await Promise.all(h.behind)
    expect(inside.ok && inside.page?.name).toBe("NBA")

    // Five hours on: well inside PROPERTY_LAST_ANSWER_MS, where a FAILED read would show the old page.
    vi.setSystemTime(T0 + 5 * 60 * MIN)
    const past = await m.readPaniniPropertyPage("nba")
    await Promise.all(h.behind)
    expect(past).toEqual({ ok: true, page: null })
    // Not a failed read, and not reported as one.
    expect(errorLines()).toEqual([])
  })

  it("a league with no product page yet (products: []) is the same 404 answer and is not kept", async () => {
    h.rpc.mockResolvedValue(ok({ ...pageOf("nba", "NBA"), products: [] }))
    const m = await load()
    expect(await m.readPaniniPropertyPage("nba")).toEqual({ ok: true, page: null })
    expect(h.store.size).toBe(0)
  })

  it("a failed first read is a failed read with the cause logged, and it is not kept: the next visit reads again", async () => {
    h.rpc.mockResolvedValueOnce(failed("read exceeded 8000ms", "RPC_READ_TIMEOUT"))
    const m = await load()

    expect(await m.readPaniniPropertyPage("nba")).toEqual({ ok: false, page: null })
    expect(h.store.size).toBe(0)
    const line = errorLines().find((l) => l.startsWith("[panini/property-page] read failed for"))
    expect(line).toContain('"nba"')
    expect(line).toContain("RPC_READ_TIMEOUT")
    expect(line).toContain("read exceeded 8000ms")

    h.rpc.mockResolvedValue(ok(pageOf("nba", "NBA")))
    const next = await m.readPaniniPropertyPage("nba")
    expect(next.ok && next.page?.name).toBe("NBA")
    expect(h.rpc).toHaveBeenCalledTimes(2)
  })

  it("an answer of the wrong shape is a failed read and is not kept", async () => {
    h.rpc.mockResolvedValue(ok({ property: {} }))
    const m = await load()
    expect(await m.readPaniniPropertyPage("nba")).toEqual({ ok: false, page: null })
    expect(h.store.size).toBe(0)
    expect(errorLines().some((l) => l.includes("not a property page"))).toBe(true)
  })

  it("a read that throws is a failed read", async () => {
    h.rpc.mockRejectedValue(new Error("socket hang up"))
    const m = await load()
    expect(await m.readPaniniPropertyPage("nba")).toEqual({ ok: false, page: null })
    expect(errorLines().some((l) => l.includes("socket hang up"))).toBe(true)
  })

  it("two leagues are kept apart: each is read once and each gets its own page", async () => {
    h.rpc.mockImplementation(async (_fn: string, args: { p_slug: string }) => ok(pageOf(args.p_slug, args.p_slug.toUpperCase())))
    const m = await load()

    const nba = await m.readPaniniPropertyPage("nba")
    const wwe = await m.readPaniniPropertyPage("wwe")
    const nbaAgain = await m.readPaniniPropertyPage("nba")
    expect(nba.ok && nba.page?.name).toBe("NBA")
    expect(wwe.ok && wwe.page?.name).toBe("WWE")
    expect(nbaAgain.ok && nbaAgain.page?.slug).toBe("nba")
    expect(h.rpc).toHaveBeenCalledTimes(2)
  })

  it("a read that answers with ANOTHER league's page is a failed read and is NOT KEPT under this league", async () => {
    h.rpc.mockResolvedValueOnce(ok(pageOf("wwe", "WWE")))
    const m = await load()
    expect(await m.readPaniniPropertyPage("nba")).toEqual({ ok: false, page: null })
    expect(errorLines().some((l) => l.includes("another league's page"))).toBe(true)
    expect(h.store.size).toBe(0)

    // ...so the next visit reads again instead of being told for 30 minutes that the page failed.
    h.rpc.mockResolvedValue(ok(pageOf("nba", "NBA")))
    const next = await m.readPaniniPropertyPage("nba")
    expect(next.ok && next.page?.name).toBe("NBA")
  })

  it("a kept copy that has come back from the store as another league's page is not shown for this one", async () => {
    h.rpc.mockResolvedValue(ok(pageOf("nba", "NBA")))
    const m = await load()
    await m.readPaniniPropertyPage("nba")
    expect(h.store.size).toBe(1)
    // The store hands back whatever it holds: what it holds is checked against the slug asked for.
    for (const k of [...h.store.keys()]) h.store.set(k, { page: pageOf("wwe", "WWE"), readAt: T0 })
    expect(await m.readPaniniPropertyPage("nba")).toEqual({ ok: false, page: null })
    expect(errorLines().some((l) => l.includes("not this league's page"))).toBe(true)
  })

  it("the slug in the log line is quoted and cut short, so a visitor's text cannot write a line of its own", async () => {
    h.rpc.mockResolvedValue(failed("boom", "XX000"))
    const m = await load()
    const slug = "x\n[panini/property-page] read ok " + "y".repeat(200)
    await m.readPaniniPropertyPage(slug)
    const line = errorLines().find((l) => l.startsWith("[panini/property-page] read failed for"))!
    expect(line).not.toContain("\n")
    expect(line.length).toBeLessThan(200)
  })

  it("a database handed in (a test, a script) is read directly and nothing is kept", async () => {
    const m = await load()
    const db = { rpc: vi.fn(async () => ok(pageOf("nba", "NBA"))) }
    await m.readPaniniPropertyPage("nba", db)
    await m.readPaniniPropertyPage("nba", db)
    expect(db.rpc).toHaveBeenCalledTimes(2)
    expect(h.store.size).toBe(0)
    expect(h.rpc).not.toHaveBeenCalled()
  })
})

describe("the teams section of the league page is kept on the same terms", () => {
  it("is read once and then served with no read", async () => {
    h.rpc.mockResolvedValue(ok(groupsOf("Lakers")))
    const m = await load()
    expect((await m.readPaniniPropertyGroups("nba"))?.groups[0].name).toBe("Lakers")
    expect((await m.readPaniniPropertyGroups("nba"))?.groups[0].name).toBe("Lakers")
    expect(h.rpc).toHaveBeenCalledTimes(1)
    expect(h.rpc).toHaveBeenCalledWith("get_panini_property_groups", { p_slug: "nba", p_limit: 12 })
  })

  it("a failed read leaves the section out AND says so in the log; it is not kept", async () => {
    h.rpc.mockResolvedValueOnce(failed())
    const m = await load()
    expect(await m.readPaniniPropertyGroups("nba")).toBeNull()
    expect(errorLines().some((l) => l.startsWith("[panini/property-groups] read failed for") && l.includes("statement timeout"))).toBe(true)
    expect(h.store.size).toBe(0)

    h.rpc.mockResolvedValue(ok(groupsOf("Lakers")))
    expect((await m.readPaniniPropertyGroups("nba"))?.groups_total).toBe(2)
  })

  it("an answer of the wrong shape leaves the section out, IS logged, and is not kept", async () => {
    h.rpc.mockResolvedValue(ok({ group_word: "team", groups: "none" }))
    const m = await load()
    expect(await m.readPaniniPropertyGroups("nba")).toBeNull()
    expect(errorLines().some((l) => l.startsWith("[panini/property-groups] read failed for") && l.includes("not a list of groups"))).toBe(true)
    expect(h.store.size).toBe(0)
  })

  it("a league with no named groups (groups: []) is an answer, and it is kept", async () => {
    h.rpc.mockResolvedValue(ok({ group_word: null, editions_total: 12, editions_named: 0, groups_total: 0, groups: [] }))
    const m = await load()
    expect((await m.readPaniniPropertyGroups("nba"))?.groups).toEqual([])
    expect((await m.readPaniniPropertyGroups("nba"))?.groups).toEqual([])
    expect(h.rpc).toHaveBeenCalledTimes(1)
    expect(errorLines()).toEqual([])
  })

  it("no such league is null with no error line, and is never kept", async () => {
    h.rpc.mockResolvedValue(ok(null))
    const m = await load()
    expect(await m.readPaniniPropertyGroups("made-up")).toBeNull()
    expect(await m.readPaniniPropertyGroups("made-up")).toBeNull()
    expect(h.rpc).toHaveBeenCalledTimes(2)
    expect(h.store.size).toBe(0)
    expect(errorLines()).toEqual([])
  })

  it("a failed refresh behind a request leaves the section read earlier in place, up to PROPERTY_MAX_AGE_MS", async () => {
    h.rpc.mockResolvedValueOnce(ok(groupsOf("Lakers")))
    const m = await load()
    await m.readPaniniPropertyGroups("nba")

    h.pastItsTime = true
    h.rpc.mockResolvedValue(failed())
    vi.setSystemTime(T0 + 40 * MIN)
    expect((await m.readPaniniPropertyGroups("nba"))?.groups[0].name).toBe("Lakers")
    await Promise.all(h.behind)
    vi.setSystemTime(T0 + m.PROPERTY_MAX_AGE_MS)
    expect((await m.readPaniniPropertyGroups("nba"))?.groups[0].name).toBe("Lakers")
    await Promise.all(h.behind)
  })

  it("has NO last answer: past PROPERTY_MAX_AGE_MS a failed fresh read leaves the section out, because the section shows no time of its own", async () => {
    h.rpc.mockResolvedValueOnce(ok(groupsOf("Lakers")))
    const m = await load()
    await m.readPaniniPropertyGroups("nba")

    h.pastItsTime = true
    h.rpc.mockResolvedValue(failed())
    // Five hours: the page read WOULD show its last answer here. The section must not.
    vi.setSystemTime(T0 + 5 * 60 * MIN)
    expect(await m.readPaniniPropertyGroups("nba")).toBeNull()
    await Promise.all(h.behind)
    expect(errorLines().some((l) => l.startsWith("[panini/property-groups] read failed for") && l.includes("statement timeout"))).toBe(true)
    expect(errorLines().some((l) => l.includes("serving the answer read"))).toBe(false)
  })

  it("past PROPERTY_MAX_AGE_MS a fresh read that works is the section", async () => {
    h.rpc.mockResolvedValueOnce(ok(groupsOf("Lakers")))
    const m = await load()
    await m.readPaniniPropertyGroups("nba")

    h.pastItsTime = true
    h.rpc.mockResolvedValue(ok(groupsOf("Celtics")))
    vi.setSystemTime(T0 + 5 * 60 * MIN)
    expect((await m.readPaniniPropertyGroups("nba"))?.groups[0].name).toBe("Celtics")
    await Promise.all(h.behind)
  })

  it("the page and its teams section are kept under different names", async () => {
    h.rpc.mockImplementation(async (fn: string) => ok(fn === "get_panini_property_page" ? pageOf("nba", "NBA") : groupsOf("Lakers")))
    const m = await load()
    const page = await m.readPaniniPropertyPage("nba")
    const groups = await m.readPaniniPropertyGroups("nba")
    expect(page.ok && page.page?.name).toBe("NBA")
    expect(groups?.groups[0].name).toBe("Lakers")
    expect(h.store.size).toBe(2)
  })
})

describe("the terms the keep stands on", () => {
  it("served-as-is is no longer than served-while-refreshing, which is no longer than shown-after-a-failure", async () => {
    const m = await load()
    expect(m.PROPERTY_KEEP_SECONDS * 1000).toBeLessThanOrEqual(m.PROPERTY_MAX_AGE_MS)
    expect(m.PROPERTY_MAX_AGE_MS).toBeLessThan(m.PROPERTY_LAST_ANSWER_MS)
    expect(m.PROPERTY_LAST_ANSWER_MS).toBeLessThanOrEqual(24 * 60 * MIN)
  })

  it("both kept copies are asked to refresh after PROPERTY_KEEP_SECONDS, a positive number (0 throws when the module loads)", async () => {
    const m = await load()
    expect(m.PROPERTY_KEEP_SECONDS).toBeGreaterThan(0)
    const mine = h.asked.filter((a) => a.key.startsWith("panini-property-"))
    expect(mine.map((a) => a.key).sort()).toEqual(["panini-property-groups-v1", "panini-property-page-v1"])
    for (const a of mine) expect(a.revalidate).toBe(m.PROPERTY_KEEP_SECONDS)
  })

  it("the PAGE read's header line prints the page answer's own time (the one read that may show a last answer)", () => {
    // lib/analytics/kept-read.ts allows `lastAnswerMs` only on a surface that shows the answer's time.
    // The teams section has no such line, which is why its reader has no last answer (tested above).
    const body = stripComments(readFileSync(join(process.cwd(), "components/entity/PaniniPropertyBody.tsx"), "utf8"))
    expect(body).toMatch(/updated \$\{relTime\(p\.computed_at\)\}/)
  })
})
