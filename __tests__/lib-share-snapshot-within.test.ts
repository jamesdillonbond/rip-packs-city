// The share page's head waits a bounded time for the collection snapshot
// (2026-12-11, lib/share/snapshot-within.ts). The property: a read that has not
// answered is reported as NOT ANSWERED (`ok: false`), never as an empty wallet,
// and a read that answers in time passes through untouched.
import { describe, it, expect } from "vitest"
import { SHARE_METADATA_SNAPSHOT_BOUND_MS, snapshotWithin } from "@/lib/share/snapshot-within"

const later = <T,>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms))

describe("snapshotWithin", () => {
  it("passes an in-time read through, empty or not", async () => {
    expect(await snapshotWithin(later(5, { data: { totalMoments: 12 }, ok: true }), 200)).toEqual({ data: { totalMoments: 12 }, ok: true })
    expect(await snapshotWithin(later(5, { data: null, ok: true }), 200)).toEqual({ data: null, ok: true })
    expect(await snapshotWithin(later(5, { data: null, ok: false }), 200)).toEqual({ data: null, ok: false })
  })
  it("a read slower than the bound is 'did not answer', not 'empty'", async () => {
    const t0 = Date.now()
    const r = await snapshotWithin(later(400, { data: { totalMoments: 0 }, ok: true }), 30)
    expect(r).toEqual({ data: null, ok: false })
    expect(Date.now() - t0).toBeLessThan(300)
  })
  it("a rejected read is 'did not answer' and never throws", async () => {
    expect(await snapshotWithin(Promise.reject(new Error("x")), 200)).toEqual({ data: null, ok: false })
  })
  it("the default bound is short enough for a link-preview fetcher", () => {
    expect(SHARE_METADATA_SNAPSHOT_BOUND_MS).toBeGreaterThanOrEqual(1_000)
    expect(SHARE_METADATA_SNAPSHOT_BOUND_MS).toBeLessThanOrEqual(3_000)
  })
})
