// The gate in front of refresh_seeded_wallet_stats (lib/wallet/seeded-stats-gate.ts).
// The RPC's only write is an UPDATE of the wallet's seeded_wallets row, so a wallet with no row
// must not pay for it; a FAILED read must still refresh (fail open).
import { describe, it, expect } from "vitest"
import { shouldRefreshSeededStats } from "@/lib/wallet/seeded-stats-gate"

const HOUR = 60 * 60 * 1000
const NOW = Date.parse("2026-12-10T20:00:00Z")

function db(result: unknown, opts: { throws?: boolean } = {}) {
  const calls: string[] = []
  return {
    calls,
    from(table: string) {
      calls.push(table)
      return {
        select: () => ({
          eq: () => ({
            limit: async () => {
              if (opts.throws) throw new Error("boom")
              return result
            },
          }),
        }),
      }
    },
  }
}

describe("shouldRefreshSeededStats", () => {
  it("skips the refresh for a wallet with no seeded_wallets row, whatever the walk changed", async () => {
    for (const changed of [0, 5, undefined]) {
      expect(await shouldRefreshSeededStats(db({ data: [], error: null }), "0xabc", changed, 6 * HOUR, NOW)).toBe(false)
    }
  })

  it("refreshes a seeded wallet whose walk changed rows, however fresh its stats", async () => {
    const fresh = new Date(NOW - 60_000).toISOString()
    expect(await shouldRefreshSeededStats(db({ data: [{ last_refreshed_at: fresh }], error: null }), "0xabc", 3, 6 * HOUR, NOW)).toBe(true)
    expect(await shouldRefreshSeededStats(db({ data: [{ last_refreshed_at: fresh }], error: null }), "0xabc", undefined, 6 * HOUR, NOW)).toBe(true)
  })

  it("age-gates a seeded wallet whose walk changed nothing", async () => {
    const fresh = new Date(NOW - 1 * HOUR).toISOString()
    const stale = new Date(NOW - 7 * HOUR).toISOString()
    expect(await shouldRefreshSeededStats(db({ data: [{ last_refreshed_at: fresh }], error: null }), "0xabc", 0, 6 * HOUR, NOW)).toBe(false)
    expect(await shouldRefreshSeededStats(db({ data: [{ last_refreshed_at: stale }], error: null }), "0xabc", 0, 6 * HOUR, NOW)).toBe(true)
    expect(await shouldRefreshSeededStats(db({ data: [{ last_refreshed_at: null }], error: null }), "0xabc", 0, 6 * HOUR, NOW)).toBe(true)
  })

  it("fails open: a returned error, an unreadable answer or a throw all refresh — never read as 'no row'", async () => {
    expect(await shouldRefreshSeededStats(db({ data: null, error: { message: "timeout" } }), "0xabc", 5, 6 * HOUR, NOW)).toBe(true)
    // An error beside an empty array is still a failed read, not an absent row.
    expect(await shouldRefreshSeededStats(db({ data: [], error: { message: "timeout" } }), "0xabc", 5, 6 * HOUR, NOW)).toBe(true)
    expect(await shouldRefreshSeededStats(db({ data: undefined, error: null }), "0xabc", 0, 6 * HOUR, NOW)).toBe(true)
    expect(await shouldRefreshSeededStats(db(null, { throws: true }), "0xabc", 0, 6 * HOUR, NOW)).toBe(true)
  })

  it("reads seeded_wallets and nothing else", async () => {
    const d = db({ data: [], error: null })
    await shouldRefreshSeededStats(d, "0xabc", 1, 6 * HOUR, NOW)
    expect(d.calls).toEqual(["seeded_wallets"])
  })
})
