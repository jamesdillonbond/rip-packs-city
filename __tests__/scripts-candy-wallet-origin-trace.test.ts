// __tests__/scripts-candy-wallet-origin-trace.test.ts
//
// scripts/candy-wallet-origin-trace.mjs feeds an unattended verdict since 2026-12-23
// (scripts/candy-wallet-auto-review.mjs). Two control runs that day found 3 of 19 wallets with exactly one
// unreadable transaction of 48, so trace() now tries such a transaction once more. What is pinned: the second
// try happens, a transaction that still cannot be read stays counted as a fetch error (never dropped, never a
// pass), and a clean trace reads nothing twice.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const W = "HVYyDNCJnsbBtsnMMsPzufEPuWkaeEddBNpBVmXpAhfY"
const FEE = "2K9BZnuiNb5Vr1LRqXz6FUrJqu2P5CWviNUm3e1uF7UU"
const N = 30

const mintTx = {
  meta: { logMessages: ["Program log: Instruction: CreateV2"], err: null },
  transaction: { message: { accountKeys: [{ pubkey: FEE, signer: true }, { pubkey: W, signer: false }] } },
}

/** `nullReads[sig]` = how many getTransaction calls for that signature answer null before one answers. */
function stubFetch(nullReads: Record<string, number>) {
  const txCalls: Record<string, number> = {}
  const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
    const { method, params } = JSON.parse(init.body)
    let result: unknown = null
    if (method === "getSignaturesForAddress") {
      result = Array.from({ length: N }, (_, i) => ({ signature: `sig${i}`, blockTime: 1798000000 + i }))
    } else if (method === "getTransaction") {
      const sig = params[0] as string
      txCalls[sig] = (txCalls[sig] ?? 0) + 1
      result = txCalls[sig] <= (nullReads[sig] ?? 0) ? null : mintTx
    }
    return { status: 200, json: async () => ({ result }) }
  })
  vi.stubGlobal("fetch", fetchMock)
  return txCalls
}

async function loadTrace() {
  vi.resetModules()
  const mod = await import("../scripts/candy-wallet-origin-trace.mjs")
  return mod.trace as (wallet: string, sample?: number) => Promise<Record<string, any>>
}

describe("trace() — a transaction no node served gets one more try", () => {
  beforeEach(() => {
    process.env.TRACE_PACE_MS = "0"
  })
  afterEach(() => {
    delete process.env.TRACE_PACE_MS
    vi.unstubAllGlobals()
  })

  it("a clean trace reads every sampled transaction once and retries nothing", async () => {
    const calls = stubFetch({})
    const t = await (await loadTrace())(W, N)
    expect(t).toMatchObject({ signatures: N, listing_complete: true, sampled: N, fetch_errors: 0, fetch_retried: 0, create_txs: N, transfer_txs: 0, wallet_signed_txs: 0 })
    expect(t.fee_payers).toEqual({ [FEE]: N })
    expect(Object.values(calls).every((c) => c === 1)).toBe(true)
  })

  it("a transaction both nodes refuse once is read on the second try and counts in the sample", async () => {
    // Two nodes, so the first try is two null answers.
    stubFetch({ sig7: 2 })
    const t = await (await loadTrace())(W, N)
    expect(t).toMatchObject({ sampled: N, fetch_errors: 0, fetch_retried: 1, create_txs: N })
  })

  it("a transaction that still cannot be read stays a fetch error: counted, not dropped, not a mint", async () => {
    stubFetch({ sig7: Number.POSITIVE_INFINITY })
    const t = await (await loadTrace())(W, N)
    expect(t).toMatchObject({ sampled: N - 1, fetch_errors: 1, fetch_retried: 1, create_txs: N - 1 })
    expect(t.fee_payers).toEqual({ [FEE]: N - 1 })
  })

  it("the default sample is still a hand trace's 24", async () => {
    const calls = stubFetch({})
    const t = await (await loadTrace())(W)
    expect(t.sampled).toBe(24)
    expect(Object.keys(calls)).toHaveLength(24)
  })
})
