import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readFileSync } from "node:fs"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

// INVERTED 2026-12-26 (was entity-section-last-good.test.ts, 2026-12-07, #266). Section reads
// kept a last-good copy in Next's data cache; Vercel bills every copy written, one per entity
// and function, and 11.3% of lookups found one. Trevor approved dropping them ("Ship all three").
// Pinned now:
//   - nothing is written to or read from a stored copy, by any route back in
//   - every request asks the database, so a section is never older than its page
//   - a failed read SAYS it failed: ok:false for a decorative section, a throw for a structural
//     one, and never an empty list that reads as "none"

const rpcMock = vi.fn()
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    get rpc() {
      return rpcMock
    },
  },
}))

const store = vi.hoisted(() => ({ calls: 0 }))
vi.mock("next/cache", () => ({
  unstable_cache: (cb: (...a: unknown[]) => Promise<unknown>) => (...args: unknown[]) => {
    store.calls++
    return cb(...args)
  },
}))

import { sectionRowsResult, sectionRowResult } from "@/lib/entity-section-rpc"

const ok = (data: unknown) => ({ data, error: null })
// A 42xxx error is not retried, which keeps each failing call to exactly one rpc attempt.
const fail = () => ({ data: null, error: { code: "42P01", message: "canceling statement due to statement timeout" } })
const ARGS = { p_set: "s1" }

beforeEach(() => {
  rpcMock.mockReset()
  store.calls = 0
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe("entity sections keep no copy", () => {
  it("the module has no stored-copy path: no unstable_cache, no \"use cache\", no force-cache fetch", () => {
    const src = stripComments(readFileSync("lib/entity-section-rpc.ts", "utf8"))
    expect(src).not.toMatch(/unstable_cache|next\/cache|["']use cache|force-cache|cacheTag|cacheLife/)
  })

  it("asks the database on every request, and carries no copy's age", async () => {
    rpcMock.mockResolvedValueOnce(ok([{ id: 1 }])).mockResolvedValueOnce(ok([{ id: 2 }]))
    expect(await sectionRowsResult("set", "get_set_activity", ARGS)).toEqual({ rows: [{ id: 1 }], ok: true })
    expect(await sectionRowsResult("set", "get_set_activity", ARGS)).toEqual({ rows: [{ id: 2 }], ok: true })
    expect(rpcMock).toHaveBeenCalledTimes(2)
    expect(store.calls).toBe(0)
  })

  it("a failed read after a good one is a failed read, not the earlier answer", async () => {
    rpcMock.mockResolvedValueOnce(ok([{ id: "earlier" }])).mockResolvedValue(fail())
    await sectionRowsResult("set", "get_set_activity", ARGS)
    const r = await sectionRowsResult("set", "get_set_activity", ARGS)
    expect(r).toMatchObject({ rows: [], ok: false })
    expect(r.error).toContain("statement timeout")
    const row = await sectionRowResult("team", "get_team_squeeze", { p_team: "t" })
    expect(row).toMatchObject({ row: null, ok: false })
  })

  it("a structural section still throws", async () => {
    rpcMock.mockResolvedValue(fail())
    await expect(sectionRowsResult("set", "get_set_activity", ARGS, { structural: true })).rejects.toThrow(/unavailable/)
  })
})
