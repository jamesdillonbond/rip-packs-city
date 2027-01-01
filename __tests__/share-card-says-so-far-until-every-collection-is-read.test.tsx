// @vitest-environment jsdom
// 2027-01-01. /share/<wallet> called a Top Shot-only figure "Total Collection FMV": 61 of the 152 wallets viewed there
// in 30 days had never had All Day read, and 44 of 64 with an unread collection held something in one.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { render, screen, cleanup, act } from "@testing-library/react"
import { readFileSync } from "node:fs"
import { ACCOUNT_COLLECTIONS, allDayLockedUnread, readFinishedReads, unfinishedCollections, unreadNames } from "@/lib/wallet-search/account-read"
import { nameList } from "@/lib/share/name-list"
import { COLLECTIONS } from "@/lib/collections"

const refresh = vi.hoisted(() => vi.fn())
const router = vi.hoisted(() => ({ refresh }))
vi.mock("next/navigation", () => ({ useRouter: () => router }))
import ShareStillReading from "@/app/share/[wallet]/ShareStillReading"
import ShareLockedNote from "@/app/share/[wallet]/ShareLockedNote"
import { fetchTopNine } from "@/lib/share/top-nine"

const W = "0xbf625ec65e10f04c"
const ID = Object.fromEntries(ACCOUNT_COLLECTIONS.map((c) => [c.slug, c.id]))
type T = { data: unknown; error: unknown }
const db = (scans: T, walks: T = { data: [], error: null }, runs: T = { data: [], error: null }) => ({
  from: (t: string) => {
    const q = { eq: () => q, gte: () => q, lte: () => q, order: () => q, select: () => q, limit: async () => (t === "wallet_backfill_state" ? scans : t === "wmc_clean_walks" ? walks : t === "wallet_moments_cache" ? { data: [{ id: 1 }], error: null } : runs) }
    return q
  },
})
const scan = (slug: string, found: number) => ({ collection_id: ID[slug], last_found_count: found, last_scanned_at: "2027-01-01T00:00:00Z" })

describe("which collections an account total leaves out", () => {
  it("names the five collections the site's registry names, by the same ids", () => {
    for (const c of ACCOUNT_COLLECTIONS) {
      expect(COLLECTIONS.find((r) => r.supabaseCollectionId === c.id)?.label).toBe(c.name)
    }
  })

  it("a wallet with only Top Shot read is missing the other four", async () => {
    const reads = await readFinishedReads(db({ data: [scan("nba_top_shot", 1455)], error: null }), W)
    const un = unfinishedCollections(reads, [{ slug: "nba_top_shot", moments: 1455 }])
    expect(un.map((c) => c.name)).toEqual(["NFL All Day", "Disney Pinnacle", "LaLiga Golazos", "UFC Strike"])
    expect(un.every((c) => c.part === false)).toBe(true)
  })

  it("all five read is complete, a found-0 collection included; a clean walk counts as a read", async () => {
    const reads = await readFinishedReads(
      db(
        { data: [scan("nba_top_shot", 10), scan("nfl_all_day", 0), scan("disney_pinnacle", 0), scan("laliga_golazos", 0)], error: null },
        { data: [{ collection_id: ID.ufc_strike, observed_count: 0, last_clean_walk_at: "2027-01-01T00:00:00Z" }], error: null },
      ),
      W,
    )
    expect(unfinishedCollections(reads, [{ slug: "nba_top_shot", moments: 10 }])).toEqual([])
  })

  it("part-stored, mid-read and expired collections are all unfinished; 91 % of the last count is not", () => {
    const all = Object.fromEntries(ACCOUNT_COLLECTIONS.map((c) => [c.slug, { found: 100, at: "x" }]))
    delete (all as Record<string, unknown>).ufc_strike // mid-read: rows, no record
    const held = [
      { slug: "nba_top_shot", moments: 3 },
      { slug: "nfl_all_day", moments: 91 },
      { slug: "laliga_golazos", moments: 100 },
      { slug: "ufc_strike", moments: 7 },
    ]
    expect(unfinishedCollections(all, held).map((c) => [c.slug, c.part])).toEqual([
      ["nba_top_shot", true],
      ["disney_pinnacle", false],
      ["ufc_strike", true],
    ])
  })

  it("a failed look, or a wallet of another chain, says nothing — never 'unread'", async () => {
    expect(await readFinishedReads(db({ data: null, error: { message: "timeout" } }), W)).toBeNull()
    expect(await readFinishedReads(db({ data: [], error: null }, { data: null, error: { message: "timeout" } }), W)).toBeNull()
    expect(await readFinishedReads(db({ data: [], error: null }), "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU")).toBeNull()
    expect(unfinishedCollections(null, [])).toEqual([])
  })

  // Cloudflare challenges some of our requests to Dapper's custody index, and no finished read is recorded then. Without this their card said "Still reading NFL All Day" for 2.5 min on every visit.
  it("All Day read whole on chain with its locked Moments refused is settled, and flagged", async () => {
    const others = { data: [scan("nba_top_shot", 1), scan("disney_pinnacle", 0), scan("laliga_golazos", 0), scan("ufc_strike", 0)], error: null }
    const held = [{ slug: "nba_top_shot", moments: 1 }, { slug: "nfl_all_day", moments: 2263 }]
    const run = (extra: Record<string, unknown>, rows_found = 2263) => ({ data: [{ rows_found, finished_at: "x", extra }], error: null })
    const ask = (r: T) => readFinishedReads(db(others, undefined, r), W)

    const refused = await ask(run({ studio_ok: false, terminated_reason: "no_more_moments" }))
    expect(unfinishedCollections(refused, held)).toEqual([])
    expect(allDayLockedUnread(refused)).toBe(true)
    const nothingOnChain = await ask(run({ studio_ok: false, terminated_reason: "empty_scan_custody_unread" }, 0))
    expect(unfinishedCollections(nothingOnChain, held.slice(0, 1))).toEqual([])
    expect(allDayLockedUnread(nothingOnChain)).toBe(true)

    // still unfinished: no run, a failed run, one whose own record is about to land, a failed look
    for (const r of [{ data: [], error: null }, run({ studio_ok: false, terminated_reason: "error" }), run({ studio_ok: true, terminated_reason: "no_more_moments" }), { data: null, error: { message: "timeout" } }]) {
      const reads = await ask(r)
      expect(unfinishedCollections(reads, held).map((c) => c.slug)).toEqual(["nfl_all_day"])
      expect(allDayLockedUnread(reads)).toBe(false)
    }
    // a finished read on record wins
    const whole = await readFinishedReads(db({ data: [...others.data, scan("nfl_all_day", 2263)], error: null }, undefined, run({ studio_ok: false, terminated_reason: "no_more_moments" })), W)
    expect(allDayLockedUnread(whole)).toBe(false)
  })

  it("a record older than every stored row is about rows that are gone: unfinished until the new one lands", async () => {
    // rows expired, 2,400 of 2,552 back; the record is from the read before
    const scans = ACCOUNT_COLLECTIONS.map((c) => scan(c.slug, c.slug === "nba_top_shot" ? 2552 : 0))
    const held = [{ slug: "nba_top_shot", moments: 2400 }]
    const asked: string[] = []
    const client = (older: T) => ({
      from: (t: string) => {
        const res = t === "wallet_backfill_state" ? { data: scans, error: null } : t === "wallet_moments_cache" ? older : { data: [], error: null }
        const q = { eq: () => q, gte: () => q, order: () => q, select: () => q, lte: (_c: string, v: string) => { asked.push(v); return q }, limit: async () => res }
        return q
      },
    })
    const ask = async (older: T) => unfinishedCollections(await readFinishedReads(client(older), W), held).map((c) => [c.slug, c.part])
    expect(await ask({ data: [], error: null })).toEqual([["nba_top_shot", true]])
    expect(asked).toEqual(["2027-01-01T00:00:00Z"]) // against the record's own time, and only where something was found
    expect(await ask({ data: [{ id: 1 }], error: null })).toEqual([])
    expect(await ask({ data: null, error: { message: "timeout" } })).toEqual([]) // could not look: as before
  })

  it("an old All Day record whose rows are gone gives way to today's walk with its locked Moments refused", async () => {
    const scans = ACCOUNT_COLLECTIONS.map((c) => scan(c.slug, c.slug === "nfl_all_day" ? 120 : 0))
    const run = { rows_found: 120, finished_at: "2027-01-01T19:43:34Z", extra: { studio_ok: false, terminated_reason: "no_more_moments" } }
    const ask = async (runs: unknown[]) => {
      const client = {
        from: (t: string) => {
          const data = t === "wallet_backfill_state" ? scans : t === "pipeline_runs" ? runs : [] // no stored row is as old as the record
          const q = { eq: () => q, gte: () => q, lte: () => q, order: () => q, select: () => q, limit: async () => ({ data, error: null }) }
          return q
        },
      }
      const reads = await readFinishedReads(client, W)
      return [unfinishedCollections(reads, [{ slug: "nfl_all_day", moments: 120 }]).map((c) => c.slug), allDayLockedUnread(reads)]
    }
    expect(await ask([run])).toEqual([[], true])
    expect(await ask([])).toEqual([["nfl_all_day"], false])
  })

  it("names read as a list", () => {
    expect([nameList([]), nameList(["A"]), nameList(["A", "B"]), nameList(["A", "B", "C"])]).toEqual(["", "A", "A and B", "A, B and C"])
  })
})

describe("the notice under the card's figure", () => {
  let reads: Record<string, unknown> | null
  let calls: string[]
  const ua = (v: string) => vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(v)
  beforeEach(() => {
    vi.useFakeTimers()
    refresh.mockClear()
    calls = []
    reads = { nba_top_shot: { found: 5, at: "a" } }
    ua("Mozilla/5.0 (iPhone; CPU iPhone OS 20_0 like Mac OS X) Safari/604.1")
    vi.stubGlobal("fetch", vi.fn(async (u: string, o?: RequestInit) => {
      calls.push(`${o?.method ?? "GET"} ${u}`)
      return { ok: true, json: async () => ({ reads }) } as Response
    }))
  })
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
  const show = async () => { await act(async () => { render(<ShareStillReading wallet={W} names={["NFL All Day", "UFC Strike"]} />) }) }

  it("names what is missing, queues ONE read, and refreshes only when another collection finishes", async () => {
    await show()
    expect(screen.getByTestId("share-still-reading").textContent).toContain("Still reading NFL All Day and UFC Strike.")
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(refresh).not.toHaveBeenCalled()
    reads = { ...reads, nfl_all_day: { found: 2263, at: "b" } }
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    expect(refresh).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(calls.filter((c) => c.startsWith("POST"))).toEqual(["POST /api/public/queue-wallet"])
  })

  it("a long read says so and keeps going; when the time runs out it says the total may be short, and stops asking", async () => {
    await show()
    expect(screen.getByTestId("share-still-reading").textContent).not.toMatch(/10 minutes/)
    await act(async () => { await vi.advanceTimersByTimeAsync(540_000) }) // 9 minutes, as measured
    expect(screen.getByTestId("share-still-reading").textContent).toMatch(/Still reading NFL All Day and UFC Strike\. A big collection can take 10 minutes/)
    await act(async () => { await vi.advanceTimersByTimeAsync(300_000) })
    expect(screen.getByTestId("share-still-reading").textContent).toMatch(/couldn’t finish reading NFL All Day and UFC Strike/)
    const n = calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(calls.length).toBe(n)
  })

  it("the locked-Moments note asks for one more read and waits for nothing; a crawler's view asks for none", async () => {
    await act(async () => { render(<ShareLockedNote wallet={W} />) })
    expect(screen.getByTestId("share-locked-note").textContent).toMatch(/Locked NFL All Day Moments couldn’t be checked/)
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(calls).toEqual(["POST /api/public/queue-wallet"])
    expect(refresh).not.toHaveBeenCalled()
    cleanup()
    calls = []
    ua("Mozilla/5.0 (compatible; Googlebot/2.1)")
    await act(async () => { render(<ShareLockedNote wallet={W} />) })
    expect(calls).toEqual([])
  })

  it("a crawler queues nothing", async () => {
    ua("Mozilla/5.0 (compatible; Googlebot/2.1)")
    await show()
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(calls).toEqual([])
  })
})

describe("the Top 9", () => {
  const withRpc = (scans: T) => ({ ...db(scans), rpc: async () => ({ data: [], error: null }) })
  it("names the collections its nine were not chosen from; none when all are read, or when it could not tell", async () => {
    const all = ACCOUNT_COLLECTIONS.map((c) => scan(c.slug, 0))
    expect(await fetchTopNine(W, withRpc({ data: [scan("nba_top_shot", 5)], error: null }))).toEqual({
      ok: true, items: [], unread: ["NFL All Day", "Disney Pinnacle", "LaLiga Golazos", "UFC Strike"],
    })
    expect(await fetchTopNine(W, withRpc({ data: all, error: null }))).toMatchObject({ unread: [] })
    expect(await fetchTopNine(W, withRpc({ data: null, error: { message: "timeout" } }))).toMatchObject({ unread: [] })
    expect(unreadNames(null)).toEqual([])
  })
  it("the page re-renders per request, or it could not follow a read", () => {
    const src = readFileSync("app/share/[wallet]/top9/page.tsx", "utf8")
    expect(src).toMatch(/export const dynamic = "force-dynamic"/)
    expect(src).not.toMatch(/^export const revalidate/m)
  })
})

describe("the surfaces that print the account total", () => {
  it("the page never calls a short figure the total", () => {
    const src = readFileSync("app/share/[wallet]/page.tsx", "utf8")
    expect(src).toMatch(/unfinished\.length > 0 \? "Collection FMV so far" : lockedNote \? "Collection FMV" : "Total Collection FMV"/)
    expect(src).toMatch(/unfinished\.length === 0 && lockedNote \? <ShareLockedNote/)
    expect(src.match(/Total Collection FMV/g)).toHaveLength(1)
    expect(src).toMatch(/intel && !topShotUnfinished/)
  })
  it("the concierge is told what its totals leave out, and an unread collection is null, not 0", () => {
    const src = readFileSync("app/api/support-chat/route.ts", "utf8")
    expect(src).toMatch(/not_fully_read: unfinished\.map/)
    expect(src).toMatch(/total_moments: dbSlug && !\(unread && !unread\.part\)/)
  })
})
