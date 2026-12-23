import { describe, it, expect, vi, beforeEach } from "vitest"

// lib/emails/weekly-newly-priced.ts — the part of a member's weekly change that is editions which had no
// price a week ago (2026-12-23: a "+61.2 %" week that was one first-priced 1-of-1). Pinned here: what counts
// as a readable answer, when the line prints, when the part dominates, and that a failed read is never "none".

const h = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: h.rpc } }))

import { hasNewlyPriced, loadNewlyPriced, newlyPricedDominates, newlyPricedFrom, newlyPricedLine } from "@/lib/emails/weekly-newly-priced"

beforeEach(() => { h.rpc.mockReset() })

describe("newlyPricedFrom — a readable answer or null", () => {
  it("reads numbers and numeric strings (PostgREST sends numerics either way)", () => {
    expect(newlyPricedFrom({ usd: 3110.8, editions: 1, moments: 1 })).toEqual({ usd: 3110.8, editions: 1 })
    expect(newlyPricedFrom({ usd: "528.26", editions: "5" })).toEqual({ usd: 528.26, editions: 5 })
    expect(newlyPricedFrom({ usd: 0, editions: 0 })).toEqual({ usd: 0, editions: 0 })
  })

  it("null, an array, a missing field, a negative or a non-number is NOT an answer", () => {
    for (const bad of [null, undefined, [], "x", 3, {}, { usd: 5 }, { editions: 2 }, { usd: "abc", editions: 1 }, { usd: -1, editions: 1 }, { usd: 1, editions: -1 }, { usd: null, editions: 1 }]) {
      expect(newlyPricedFrom(bad)).toBeNull()
    }
  })
})

describe("loadNewlyPriced — a failed read is not 'none'", () => {
  it("passes the member's own comparison window to the reader", async () => {
    h.rpc.mockResolvedValue({ data: { usd: 10, editions: 1 }, error: null })
    const r = await loadNewlyPriced("u1", "2026-12-14", "2026-12-21")
    expect(r).toEqual({ ok: true, newlyPriced: { usd: 10, editions: 1 } })
    expect(h.rpc).toHaveBeenCalledWith("get_weekly_newly_priced_impact", { p_owner_key: "u1", p_prior_date: "2026-12-14", p_latest_date: "2026-12-21" })
  })

  it("an error twice, a throw twice, a null payload and a missing date are all { ok: false }", async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: "timeout" } })
    expect(await loadNewlyPriced("u1", "2026-12-14", "2026-12-21")).toEqual({ ok: false })
    expect(h.rpc).toHaveBeenCalledTimes(2) // one retry, then it gives up
    h.rpc.mockReset()
    h.rpc.mockRejectedValue(new Error("network"))
    expect(await loadNewlyPriced("u1", "2026-12-14", "2026-12-21")).toEqual({ ok: false })
    expect(h.rpc).toHaveBeenCalledTimes(2)
    h.rpc.mockReset()
    expect(await loadNewlyPriced("u1", null, "2026-12-21")).toEqual({ ok: false })
    expect(await loadNewlyPriced("u1", "2026-12-14", null)).toEqual({ ok: false })
    expect(h.rpc).not.toHaveBeenCalled() // a missing date never reaches the database
  })

  it("retries ONCE after an error (the first call of a run reads cold) and uses the second answer", async () => {
    h.rpc.mockResolvedValueOnce({ data: null, error: { message: "canceling statement due to statement timeout" } })
    h.rpc.mockResolvedValueOnce({ data: { usd: 3110.8, editions: 1 }, error: null })
    expect(await loadNewlyPriced("u1", "2026-12-14", "2026-12-21")).toEqual({ ok: true, newlyPriced: { usd: 3110.8, editions: 1 } })
    expect(h.rpc).toHaveBeenCalledTimes(2)
  })

  it("does NOT retry an unreadable answer: NULL is the database saying a snapshot row is missing", async () => {
    h.rpc.mockResolvedValue({ data: null, error: null })
    expect(await loadNewlyPriced("u1", "2026-12-14", "2026-12-21")).toEqual({ ok: false })
    expect(h.rpc).toHaveBeenCalledTimes(1)
  })
})

describe("the line and the dominance rule", () => {
  it("prints from one dollar and one edition up, singular and plural", () => {
    expect(newlyPricedLine({ usd: 3110.8, editions: 1 })).toBe("Includes about +$3,110.80 from 1 of your editions that had no price a week ago — not market moves.")
    expect(newlyPricedLine({ usd: 528.26, editions: 5 })).toBe("Includes about +$528.26 from 5 of your editions that had no price a week ago — not market moves.")
  })

  it("prints nothing for nothing: null, zero editions, or under a dollar", () => {
    expect(newlyPricedLine(null)).toBeNull()
    expect(newlyPricedLine({ usd: 0, editions: 0 })).toBeNull()
    expect(newlyPricedLine({ usd: 0.99, editions: 3 })).toBeNull()
    expect(hasNewlyPriced({ usd: 1, editions: 1 })).toBe(true)
  })

  it("dominates at half of the week's move, whichever way the week went", () => {
    expect(newlyPricedDominates({ usd: 3110.8, editions: 1 }, 3128.85)).toBe(true)
    expect(newlyPricedDominates({ usd: 528.26, editions: 5 }, 311.56)).toBe(true)
    expect(newlyPricedDominates({ usd: 600, editions: 2 }, -1000)).toBe(true) // a down week that would have been worse
    expect(newlyPricedDominates({ usd: 500, editions: 2 }, 1000)).toBe(true) // exactly half
    expect(newlyPricedDominates({ usd: 321, editions: 4 }, 1753.31)).toBe(false)
    expect(newlyPricedDominates(null, 0)).toBe(false)
    expect(newlyPricedDominates({ usd: 0.5, editions: 1 }, 0.6)).toBe(false) // under a dollar is not worth a rule
  })
})
