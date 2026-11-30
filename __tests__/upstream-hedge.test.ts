import { describe, it, expect, vi } from "vitest"
import { hedged } from "@/lib/upstream/hedge"

// 2026-11-30: wallet search's on-chain reads hedge a stalled call with a second identical one.
const wait = <T>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms))
const fail = (ms: number, msg: string) => new Promise<never>((_, rej) => setTimeout(() => rej(new Error(msg)), ms))

describe("hedged()", () => {
  it("a fast answer returns with one attempt and starts no hedge", async () => {
    const attempt = vi.fn(() => wait(5, "a"))
    await expect(hedged(attempt, 50)).resolves.toBe("a")
    await wait(80, null)
    expect(attempt).toHaveBeenCalledTimes(1)
  })

  it("a stalled first attempt is overtaken by the hedge", async () => {
    let n = 0
    const attempt = vi.fn(() => (++n === 1 ? wait(400, "slow") : wait(10, "fast")))
    const t0 = Date.now()
    await expect(hedged(attempt, 30)).resolves.toBe("fast")
    expect(Date.now() - t0).toBeLessThan(300)
    expect(attempt).toHaveBeenCalledTimes(2)
  })

  it("a stalled first attempt that answers before the hedge still wins", async () => {
    let n = 0
    const attempt = vi.fn(() => (++n === 1 ? wait(60, "first") : wait(400, "second")))
    await expect(hedged(attempt, 30)).resolves.toBe("first")
  })

  it("a fast failure is returned at once and never hedged", async () => {
    const attempt = vi.fn(() => fail(5, "cadence error"))
    const t0 = Date.now()
    await expect(hedged(attempt, 200)).rejects.toThrow("cadence error")
    expect(Date.now() - t0).toBeLessThan(150)
    await wait(250, null)
    expect(attempt).toHaveBeenCalledTimes(1)
  })

  it("a synchronous throw is a fast failure too", async () => {
    const attempt = vi.fn(() => { throw new Error("boom") })
    await expect(hedged(attempt as never, 50)).rejects.toThrow("boom")
  })

  it("if the first attempt fails after the hedge started, the hedge's answer wins", async () => {
    let n = 0
    const attempt = vi.fn(() => (++n === 1 ? fail(80, "reset") : wait(120, "second")))
    await expect(hedged(attempt, 30)).resolves.toBe("second")
  })

  it("if both attempts fail, the earliest error is surfaced, after both have answered", async () => {
    let n = 0
    // hedge starts at 30 ms and fails at 50 ms; the first attempt fails at 80 ms
    const attempt = vi.fn(() => (++n === 1 ? fail(80, "first") : fail(20, "second")))
    const t0 = Date.now()
    await expect(hedged(attempt, 30)).rejects.toThrow("second")
    expect(Date.now() - t0).toBeGreaterThanOrEqual(75)
    expect(attempt).toHaveBeenCalledTimes(2)
  })

  it("never starts more than two attempts", async () => {
    const attempt = vi.fn(() => wait(200, "x"))
    await hedged(attempt, 20)
    expect(attempt).toHaveBeenCalledTimes(2)
  })

  it("onHedge fires once when the second attempt starts, and never for a fast answer", async () => {
    const fast = vi.fn()
    await hedged(() => wait(5, "a"), 50, fast)
    await wait(80, null)
    expect(fast).not.toHaveBeenCalled()
    const slow = vi.fn()
    let n = 0
    await hedged(() => (++n === 1 ? wait(300, "s") : wait(10, "f")), 30, slow)
    expect(slow).toHaveBeenCalledTimes(1)
  })
})
