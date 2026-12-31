import { describe, it, expect, afterEach, vi } from "vitest"
import { startDeadline, LATE_BY_MS, LATE_GRACE_MS } from "@/lib/analytics/late-deadline"
import { rpcWithRetry, withQueryDeadline, RPC_TIMEOUT_CODE } from "@/lib/analytics/rpc-with-retry"
import { withBoardBudget, withPagedBoardBudget } from "@/lib/insights/board-page-fetch"
import { snapshotWithin } from "@/lib/share/snapshot-within"
import { boundedRead, RPC_READ_TIMEOUT_CODE } from "@/lib/api/bounded-read"

/**
 * A paused server is not a slow read (2026-12-30). The database answered in 50 ms, the instance was asleep, and the
 * deadline ran first on waking. The pause is played by moving the clock before the timer runs; the answer that was
 * waiting on the socket is played by a timer due just after it.
 */
afterEach(() => vi.useRealTimers())

/** A read whose answer lands `ms` from now unless it is aborted first, as the real client's fetch behaves. */
function read(ms: number) {
  let settle: (v: unknown) => void = () => {}
  const p = new Promise((r) => (settle = r))
  setTimeout(() => settle({ data: "answer", error: null }), ms)
  return Object.assign(p, {
    abortSignal(signal: AbortSignal) {
      signal.addEventListener("abort", () => settle({ data: null, error: { name: signal.reason?.name, message: String(signal.reason) } }))
      return p
    },
  })
}
/** The process sleeps for `ms`: the wall clock moves, no timer runs. */
const sleepProcess = (ms: number) => vi.setSystemTime(Date.now() + ms)

const LANES: [string, (r: any) => Promise<any>, string][] = [
  ["withQueryDeadline", (r) => withQueryDeadline(r, "t", 8_000), RPC_TIMEOUT_CODE],
  ["rpcWithRetry", (r) => rpcWithRetry({ rpc: () => r } as never, "t", {}, { timeoutMs: 8_000, attempts: 1 }), RPC_TIMEOUT_CODE],
  ["boundedRead", (r) => boundedRead(r, "t", 8_000), RPC_READ_TIMEOUT_CODE],
  // 2026-12-30: the Candy collection index logged "read exceeded 8000ms" 3.5 minutes after a 470 ms answer.
  ["withBoardBudget", (r) => withBoardBudget(r, "t", 8_000).catch((error) => ({ data: null, error })), RPC_READ_TIMEOUT_CODE],
]

describe.each(LANES)("%s", (_name, run, code) => {
  it("returns an answer that was waiting when a paused server woke, not a timeout", async () => {
    vi.useFakeTimers()
    const out = run(read(8_050))
    sleepProcess(30_000)
    await vi.advanceTimersByTimeAsync(8_100)
    expect(await out).toMatchObject({ data: "answer", error: null })
  })

  it("control: with no pause, the same answer 50 ms past the deadline is a timeout at the deadline", async () => {
    vi.useFakeTimers()
    let settled: any
    void run(read(8_050)).then((v) => (settled = v))
    await vi.advanceTimersByTimeAsync(7_999)
    expect(settled).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(settled).toMatchObject({ data: null, error: { code } })
  })

  it("a read still unanswered after the pause times out once the short extra wait is over", async () => {
    vi.useFakeTimers()
    let settled: any
    void run(read(60_000)).then((v) => (settled = v))
    sleepProcess(30_000)
    await vi.advanceTimersByTimeAsync(8_000 + LATE_GRACE_MS - 1)
    expect(settled).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(settled).toMatchObject({ data: null, error: { code } })
  })
})

describe("the bounds that answer in their own shape", () => {
  const after = <T>(v: T, ms: number) => new Promise<T>((r) => setTimeout(() => r(v), ms))
  it.each([
    ["withPagedBoardBudget", () => withPagedBoardBudget(after({ rows: [1], error: null as string | null }, 8_050), "t", 8_000), { rows: [1], error: null }],
    ["snapshotWithin", () => snapshotWithin(after({ data: 1, ok: true }, 8_050), 8_000), { data: 1, ok: true }],
  ])("%s returns an answer that was waiting when a paused server woke", async (_n, run, want) => {
    vi.useFakeTimers()
    const out = (run as () => Promise<unknown>)()
    sleepProcess(30_000)
    await vi.advanceTimersByTimeAsync(8_100)
    expect(await out).toEqual(want)
  })
})

describe("startDeadline", () => {
  it("a timer only a little late is final at once", async () => {
    vi.useFakeTimers()
    const hit = vi.fn()
    startDeadline(100, hit)
    sleepProcess(LATE_BY_MS)
    await vi.advanceTimersByTimeAsync(100)
    expect(hit).toHaveBeenCalledTimes(1)
  })

  it("cancelling during the extra wait stops it, and leaves no timer behind", async () => {
    vi.useFakeTimers()
    const hit = vi.fn()
    const stop = startDeadline(100, hit)
    sleepProcess(30_000)
    await vi.advanceTimersByTimeAsync(100)
    expect(vi.getTimerCount()).toBe(1)
    stop()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(LATE_GRACE_MS * 2)
    expect(hit).not.toHaveBeenCalled()
  })
})
