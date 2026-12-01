import { describe, it, expect } from "vitest"
import { ALLDAY_WALLET_DISPATCH_BUCKET, hashKey, releaseAnonRate } from "@/lib/abuse/anon-rate"

// 2026-11-30: releaseAnonRate gives back a PER-KEY slot (the All Day walk's one-per-wallet-per-24h
// dispatch) when the action failed for a reason that was not the caller's. It must hash the key the
// way bump_anon_action_rate stores it, never touch a global ("*") cap, and never throw.
function db(result: { data: unknown; error: unknown } | Error) {
  const calls: any[] = []
  return {
    calls,
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args })
      if (result instanceof Error) throw result
      return result
    },
  }
}

describe("releaseAnonRate", () => {
  it("deletes the HASHED per-key slot and reports whether one existed", async () => {
    const d = db({ data: true, error: null })
    expect(await releaseAnonRate(ALLDAY_WALLET_DISPATCH_BUCKET, "0xA0F6264C7CB917AA", d)).toBe(true)
    expect(d.calls).toEqual([
      { fn: "release_anon_action_rate", args: { p_bucket: "allday_backfill:wallet", p_key: hashKey("0xa0f6264c7cb917aa") } },
    ])
  })

  it("never releases a global cap", async () => {
    const d = db({ data: true, error: null })
    expect(await releaseAnonRate(ALLDAY_WALLET_DISPATCH_BUCKET, "*", d)).toBe(false)
    expect(await releaseAnonRate(ALLDAY_WALLET_DISPATCH_BUCKET, "", d)).toBe(false)
    expect(d.calls).toHaveLength(0)
  })

  it("is best-effort: an rpc error or a throw returns false, never throws", async () => {
    expect(await releaseAnonRate("b", "k", db({ data: null, error: { message: "down" } }))).toBe(false)
    expect(await releaseAnonRate("b", "k", db(new Error("boom")))).toBe(false)
  })
})
