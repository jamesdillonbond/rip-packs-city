// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"

vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({}) }))

import PortfolioSummary from "@/components/collection/PortfolioSummary"
import { walletSummaryCacheControl } from "@/app/api/wallet-summary/route"
import { isFirstReadInProgress, openWalkStart } from "@/lib/wallet-search/first-read"
import { isFarShortOfLastRead, isUnread } from "@/lib/wallet-search/finished-read"

// 2026-12-31 — a collector posted "Ser….." over a binder reading "$0 · 0 Moments" for a wallet with
// 10,603 All Day Moments. RPC was 1 s into its first walk of it.
afterEach(cleanup)
const ALL_DAY = "dee28451-5d62-409e-a1ad-a83f763ac070"
const WALLET = "0x9a9e605a98ba8efd"
const START = new Date(Date.now() - 40_000).toISOString()

const totals = { totalFmv: 0, totalBestOffer: 0, lockedFmv: 0, unlockedFmv: 0, totalCount: 0, lockedCount: 0, unlockedCount: 0, spreadGap: 0, badgeCount: 0, confHigh: 0, confMedium: 0, confLow: 0, confNone: 0 }
function card(over: Record<string, unknown>) {
  const zero = { wallet_fmv: 0, unlocked_fmv: 0, unlocked_count: 0, locked_fmv: 0, locked_count: 0, cost_basis: 0, current_fmv: 0, pnl: 0, total_moments: 0 }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const props: any = { hasSearched: true, walletSummary: zero, walletTotalFmv: null, totals, paginatedTotal: 0, walletSummaryLoading: false, acquisitionStats: null, rows: [], costBasis: new Map(), nearCompleteSets: [], collectionSlug: "nfl-all-day", connectedWallet: null, ownerKey: "", input: "crypto_moon", ...over }
  return render(<PortfolioSummary {...props} />)
}

describe("the value card during a first read", () => {
  it("shows a dash and progress, not $0 and 0", () => {
    card({ firstRead: { total: 8945 } })
    expect(screen.getByTestId("binder-hero-value").textContent).toBe("—")
    expect(screen.getByTestId("binder-stat-count").textContent).not.toMatch(/0/)
    expect(screen.getByTestId("binder-stat-unlocked").textContent).not.toMatch(/\$0/)
    expect(screen.getByTestId("binder-hero").textContent).toMatch(/Loading 0 \/ 8,945 moments/)
  })
  it("shows no part-read value either", () => {
    card({ firstRead: { total: 8945 }, paginatedTotal: 5800, walletSummary: { wallet_fmv: 2345, unlocked_fmv: 0, unlocked_count: 0, locked_fmv: 0, locked_count: 0, cost_basis: 30, current_fmv: 28, pnl: -2, total_moments: 5800, stale_fmv: 86 } })
    expect(screen.getByTestId("binder-hero-value").textContent).toBe("—")
    expect(screen.getByTestId("binder-hero").textContent).toMatch(/Loading 5,800 \/ 8,945 moments·64%/)
  })
  it("control: a wallet that is known to be empty still reads $0", () => {
    card({ firstRead: null })
    expect(screen.getByTestId("binder-hero-value").textContent).toBe("$0")
  })
})

// 2027-01-01: past the hourly limit, or after a read that failed, the page settled on "$0 · 0 Pins".
describe("a wallet nobody has finished reading", () => {
  const PINNACLE = "7dd9dd11-e8b6-45c4-ac99-71331f959714"
  const TOP_SHOT = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
  const scan = (row: unknown, error: unknown = null) => {
    const b: Record<string, unknown> = { then: (res: (v: unknown) => unknown) => Promise.resolve({ data: row, error }).then(res) }
    for (const m of ["select", "eq", "maybeSingle"]) b[m] = () => b
    return { from: () => b }
  }
  const at = (found: number, when = new Date().toISOString()) => ({ last_scanned_at: when, last_found_count: found })

  it("the card shows dashes with no loading state and no zero", () => {
    card({ firstRead: { total: null, unread: true }, collectionSlug: "disney-pinnacle" })
    expect(screen.getByTestId("binder-hero-value").textContent).toBe("—")
    expect(screen.getByTestId("binder-hero").textContent).not.toMatch(/\$0|Loading/)
  })
  it("a 0 is real only when a trusted finished read found 0", async () => {
    expect(await isUnread(scan(null), WALLET, PINNACLE, 0)).toBe(true)
    expect(await isUnread(scan(at(21_063)), WALLET, PINNACLE, 0)).toBe(true) // its rows have expired
    expect(await isUnread(scan(at(0, "2026-09-01T00:00:00Z")), WALLET, PINNACLE, 0)).toBe(true) // failed walks were recorded as 0 then
    expect(await isUnread(scan(at(0)), WALLET, PINNACLE, 0)).toBe(false)
    expect(await isUnread(scan(null), WALLET, ALL_DAY, 0)).toBe(true)
  })
  it("rows are the whole wallet only with a finished read on record", async () => {
    expect(await isUnread(scan(null), WALLET, PINNACLE, 22_849)).toBe(true)
    expect(await isUnread(scan(at(25_609)), WALLET, PINNACLE, 25_000)).toBe(false)
  })
  it("controls: Top Shot and a part-cached All Day wallet are judged by the chain's count, and a failed look says nothing", async () => {
    expect(await isUnread(scan(null), WALLET, TOP_SHOT, 0)).toBe(false)
    expect(await isUnread(scan(null), WALLET, ALL_DAY, 50)).toBe(false)
    expect(await isUnread(scan(null, { message: "timeout" }), WALLET, PINNACLE, 0)).toBe(false)
    expect(await isUnread({}, WALLET, PINNACLE, 0)).toBe(false)
  })
})

describe("far less stored than the last full read found", () => {
  const TS = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
  const last = (found: number | null, error: unknown = null) => {
    const b: Record<string, unknown> = { then: (res: (v: unknown) => unknown) => Promise.resolve({ data: found === null ? null : { last_found_count: found }, error }).then(res) }
    for (const m of ["select", "eq", "maybeSingle"]) b[m] = () => b
    return { from: () => b }
  }
  it("is a hint on Top Shot and All Day, where the chain's count follows", async () => {
    expect(await isFarShortOfLastRead(last(5444), WALLET, TS, 153)).toBe(true)
    expect(await isFarShortOfLastRead(last(5444), WALLET, ALL_DAY, 153)).toBe(true)
  })
  it("control: nearly whole, never read, nothing held, a failed look, and a collection with no chain count", async () => {
    expect(await isFarShortOfLastRead(last(5444), WALLET, TS, 5000)).toBe(false)
    expect(await isFarShortOfLastRead(last(null), WALLET, TS, 153)).toBe(false)
    expect(await isFarShortOfLastRead(last(5444), WALLET, TS, 0)).toBe(false)
    expect(await isFarShortOfLastRead(last(5444, { message: "timeout" }), WALLET, TS, 153)).toBe(false)
    expect(await isFarShortOfLastRead({}, WALLET, TS, 153)).toBe(false)
    expect(await isFarShortOfLastRead(last(5444), WALLET, "7dd9dd11-e8b6-45c4-ac99-71331f959714", 153)).toBe(false)
  })
})

describe("a part-read summary is never stored at the edge", () => {
  it("no-store while the first read runs, cached otherwise", () => {
    expect(walletSummaryCacheControl({ total_moments: 6200, first_read: true })).toBe("no-store")
    expect(walletSummaryCacheControl({ total_moments: 22849, unread: true })).toBe("no-store")
    expect(walletSummaryCacheControl({ total_moments: 153, maybe_part: true })).toBe("no-store")
    expect(walletSummaryCacheControl({ total_moments: 10603 })).toMatch(/s-maxage=300/)
  })
})

describe("isFirstReadInProgress", () => {
  function client(runs: unknown, before: unknown, seen: string[] = []) {
    const q = (answer: unknown) => {
      const b: Record<string, unknown> = { then: (res: (v: unknown) => unknown) => Promise.resolve(answer).then(res) }
      for (const m of ["select", "in", "gte", "eq", "order", "limit", "lt"]) b[m] = () => b
      return b
    }
    return { from: (t: string) => { seen.push(t); return q(t === "pipeline_runs" ? runs : before) } }
  }
  const beat = { pipeline: "wallet-backfill-allday-heartbeat", started_at: START }
  const done = { pipeline: "wallet-backfill-allday", started_at: START }
  const none = { data: [], error: null }

  it("true: a walk is open and nothing was cached before it", async () => {
    expect(await isFirstReadInProgress(client({ data: [beat], error: null }, none), WALLET, ALL_DAY)).toBe(true)
  })
  it("false once the walk's terminal row lands", async () => {
    expect(await isFirstReadInProgress(client({ data: [beat, done], error: null }, none), WALLET, ALL_DAY)).toBe(false)
  })
  it("false for a routine re-walk of a wallet already held", async () => {
    expect(await isFirstReadInProgress(client({ data: [beat], error: null }, { data: [{ id: "x" }], error: null }), WALLET, ALL_DAY)).toBe(false)
  })
  it("false, never an error, when the look fails or the collection has no such walk", async () => {
    expect(await isFirstReadInProgress(client({ data: null, error: { message: "x" } }, none), WALLET, ALL_DAY)).toBe(false)
    expect(await isFirstReadInProgress({}, WALLET, ALL_DAY)).toBe(false)
    const seen: string[] = []
    expect(await isFirstReadInProgress(client(none, none, seen), WALLET, "constructor")).toBe(false)
    expect(seen).toEqual([])
  })
  it("matches starts by instant, not by text", () => {
    const t = "2027-01-01T02:02:25.045"
    expect(openWalkStart([{ pipeline: "w-heartbeat", started_at: t + "Z" }, { pipeline: "w", started_at: t + "+00:00" }], "w")).toBeNull()
  })
})

describe("every walk a look-up can queue is one the first-read check knows", () => {
  it("names the pipeline each walk route logs under", async () => {
    const { readFileSync } = await import("node:fs")
    const { WALK_PIPELINE_BY_COLLECTION } = await import("@/lib/wallet-search/first-read")
    const search = readFileSync("app/api/wallet-search/route.ts", "utf8")
    const queued = [...search.matchAll(/\/api\/(wallet-backfill[a-z-]*)`/g)].map((m) => m[1]).sort()
    expect(queued.length).toBeGreaterThan(0)
    // Each name the check waits on is written by exactly one of the queued routes, and every queued route has one.
    const sources = queued.map((name) => readFileSync(`app/api/${name}/route.ts`, "utf8"))
    const names = Object.values(WALK_PIPELINE_BY_COLLECTION)
    expect(names).toHaveLength(queued.length)
    for (const src of sources) expect(names.filter((n) => src.includes(`"${n}"`))).toHaveLength(1)
  })
})
