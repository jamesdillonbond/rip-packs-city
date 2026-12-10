// lib/wallet/seeded-stats-gate.ts
//
// Should a finished wallet walk call refresh_seeded_wallet_stats?
//
// That RPC runs holdings_summary() (every collection the wallet holds) and then writes ONE thing:
// an UPDATE of the wallet's seeded_wallets row. Two walkers call it at the end of every walk
// (app/api/wallet-backfill/route.ts and lib/chains/flow/wallet-backfill-helpers.ts), so the rule
// lives here once.
//
// 2026-12-10: 163 of 245 Top Shot walks in 13 h were for wallets with NO seeded_wallets row
// (searched or signed-in wallets), so the RPC computed the summary and updated nothing. On a
// big wallet that is the whole 30 s statement timeout, thrown away: 0x4e966af2… (18,785 Moments,
// not seeded, no savers) spent 30.1 s and 30.2 s there on two passes, which is what carried
// deadline-cut walks toward the 300 s function limit (`extra.phase_ms.stamp`).
//
// The rule:
//   - the row read fails or throws      → true  (fail open: more work, never a skipped refresh);
//   - the read succeeds with NO row     → false (the RPC has nothing to write);
//   - the walk changed nothing          → true only when the stats are older than maxAgeMs
//                                         (FMV drifts on its own; see the walkers' comments);
//   - otherwise                         → true.

export async function shouldRefreshSeededStats(
  // deno-lint-ignore no-explicit-any
  db: any,
  wallet: string,
  changedRows: number | undefined,
  maxAgeMs: number,
  nowMs: number = Date.now(),
): Promise<boolean> {
  try {
    const { data, error } = await db
      .from("seeded_wallets")
      .select("last_refreshed_at")
      .eq("wallet_address", wallet)
      .limit(1)
    // A failed read proves nothing about the row: refresh.
    if (error || !Array.isArray(data)) return true
    if (data.length === 0) return false
    if (changedRows !== 0) return true
    const raw = data[0]?.last_refreshed_at
    const lastMs = raw ? Date.parse(String(raw)) : NaN
    // An unparseable/absent timestamp means "never refreshed".
    return !Number.isFinite(lastMs) || nowMs - lastMs > maxAgeMs
  } catch {
    return true
  }
}
