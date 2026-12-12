import { describe, it, expect, vi, beforeEach } from "vitest"

// 2026-12-11: the four server-only readers added today (Panini / Candy / Top Shot set completion, Top Shot trade-in
// bid value on edition pages). Each wraps its read in withBoardBudget and NEVER throws: a thrown or timed-out read
// is null / "failed", never an empty answer. (Added for the unit-coverage ratchet, which these 0 %-covered wrappers
// had pushed under its floor.)

const state: { throwBudget: boolean } = { throwBudget: false }

vi.mock("@/lib/supabase", () => {
  const qb: any = {
    select: () => qb,
    eq: () => qb,
    maybeSingle: () => Promise.resolve({ data: { bid_value: "12.50", n_sales: 9, last_sale_at: null, computed_at: null }, error: null }),
  }
  return { supabaseAdmin: { from: () => qb }, supabase: {} }
})
vi.mock("@/lib/insights/board-page-fetch", () => ({
  withBoardBudget: async (p: Promise<unknown>) => {
    if (state.throwBudget) throw new Error("budget exceeded")
    return p
  },
}))
vi.mock("@/lib/candy/set-completers", () => ({ fetchCandySetCompletionForSet: async () => ({ rows: [], built: true }) }))
vi.mock("@/lib/insights/panini-set-completers", () => ({ fetchPaniniSetCompletionForSet: async () => ({ rows: [], built: true }) }))
vi.mock("@/lib/topshot/set-completers", () => ({ fetchTopShotSetCompletionForSet: async () => ({ rows: [], built: true }) }))

import { readCandySetCompletion } from "@/lib/candy/set-completion-server"
import { readPaniniSetCompletion } from "@/lib/insights/panini-set-completion-server"
import { readTopShotSetCompletion } from "@/lib/topshot/set-completion-server"
import { readEditionTradeInBid } from "@/lib/insights/trade-in-bid-edition"

beforeEach(() => {
  state.throwBudget = false
})

describe("server readers — pass through a good read", () => {
  it("set completion readers return the fetcher's answer", async () => {
    expect(await readCandySetCompletion(["x"])).toEqual({ rows: [], built: true })
    expect(await readPaniniSetCompletion(["x"], null)).toEqual({ rows: [], built: true })
    expect(await readTopShotSetCompletion(["x"])).toEqual({ rows: [], built: true })
  })
  it("the edition bid reader returns the value", async () => {
    expect(await readEditionTradeInBid("e1")).toMatchObject({ kind: "value", bid: 12.5, sales: 9 })
  })
})

describe("server readers — a budget timeout is null / failed, never an empty answer", () => {
  it("each returns its failure shape", async () => {
    state.throwBudget = true
    expect(await readCandySetCompletion(["x"])).toBeNull()
    expect(await readPaniniSetCompletion(["x"], null)).toBeNull()
    expect(await readTopShotSetCompletion(["x"])).toBeNull()
    expect(await readEditionTradeInBid("e1")).toEqual({ kind: "failed" })
  })
})
