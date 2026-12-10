// lib/candy/magic-eden-card-ask-chain.ts — the one-sided rule that decides whether a Magic Eden card
// ask can be filled (2026-12-09). Only a DECODED Core asset is evidence either way.
import { describe, expect, it } from "vitest"
import { judgeMagicEdenCardAsksOnChain } from "@/lib/candy/magic-eden-card-ask-chain"

const ESCROW = "1BWutmTvYPwDtmw9abTkS4Ssr8no61spGAvW1X6NDix"
const asset = (id: string, owner: string) => ({ id, owner, collection: "C", name: "n", uri: "" })

function reader(answers: Record<string, ReturnType<typeof asset> | null>, calls: string[][] = []) {
  return async (ids: string[]) => {
    calls.push(ids)
    return new Map(ids.map((id) => [id, answers[id] ?? null]))
  }
}

describe("judgeMagicEdenCardAsksOnChain", () => {
  it("escrow-held → live; held by any other wallet → dead; no decodable asset → unknown (never dead)", async () => {
    const v = await judgeMagicEdenCardAsksOnChain(
      ["A", "B", "C"],
      reader({ A: asset("A", ESCROW), B: asset("B", "SomeCollectorWallet"), C: null }) as never,
    )
    expect([...v.live]).toEqual(["A"])
    expect([...v.dead]).toEqual(["B"])
    expect(v.unknown).toBe(1)
    expect(v.error).toBeNull()
  })

  it("asks at most 100 ids a call and de-duplicates", async () => {
    const calls: string[][] = []
    const ids = Array.from({ length: 205 }, (_, i) => `M${i}`)
    const v = await judgeMagicEdenCardAsksOnChain([...ids, "M0", "M1"], reader({}, calls) as never)
    expect(calls.map((c) => c.length)).toEqual([100, 100, 5])
    expect(v.calls).toBe(3)
    expect(v.unknown).toBe(205)
  })

  it("makes no call for no mints", async () => {
    const calls: string[][] = []
    const v = await judgeMagicEdenCardAsksOnChain([], reader({}, calls) as never)
    expect(calls).toEqual([])
    expect(v).toMatchObject({ calls: 0, unknown: 0, error: null })
  })

  it("a failed read concludes NOTHING: live and dead come back empty, even for slices read before the failure", async () => {
    let n = 0
    const v = await judgeMagicEdenCardAsksOnChain(
      Array.from({ length: 150 }, (_, i) => `M${i}`),
      (async (ids: string[]) => {
        n++
        if (n === 2) throw new Error("chain getMultipleAccounts HTTP 429")
        return new Map(ids.map((id) => [id, asset(id, "Elsewhere")]))
      }) as never,
    )
    expect(v.dead.size).toBe(0)
    expect(v.live.size).toBe(0)
    expect(v.error).toMatch(/^card asks chain read: chain getMultipleAccounts HTTP 429/)
  })
})
