// All Day read whole on chain, locked Moments refused: the walk log is the only place that says so. Its own file because
// it reads the run log, which a route that merely imports account-read.ts does not write.

import { loggedBoundedRead } from "@/lib/api/logged-bounded-read"
import type { FinishedRead } from "@/lib/wallet-search/account-read"

/**
 * A walk that read All Day whole on chain but leaves no finished-read record, because Dapper's custody index (the only
 * place a LOCKED All Day Moment shows) refused it. That is settled, not "still reading": of 92 refused wallets read
 * again within 72 h, 88 were refused again. `studio_ok: true` is left out because its record follows within a second.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readAllDayWithoutLocked(client: any, addr: string): Promise<FinishedRead | null> {
  const { data, error } = await loggedBoundedRead(
    client
      .from("pipeline_runs")
      .select("rows_found, finished_at, extra")
      .eq("pipeline", "wallet-backfill-allday")
      .eq("extra->>wallet", addr)
      .gte("started_at", new Date(Date.now() - 72 * 3600_000).toISOString())
      .order("started_at", { ascending: false })
      .limit(5),
    "account-read/allday-without-locked",
  )
  if (error || !Array.isArray(data)) return null
  const run = (data as Array<{ rows_found: number | null; finished_at: string | null; extra: Record<string, unknown> | null }>).find(
    (r) => r.extra?.studio_ok !== true && (r.extra?.terminated_reason === "no_more_moments" || r.extra?.terminated_reason === "empty_scan_custody_unread"),
  )
  return run ? { found: Number(run.rows_found ?? 0) || 0, at: run.finished_at, lockedUnread: true } : null
}
