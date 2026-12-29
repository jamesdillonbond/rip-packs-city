// lib/entity/team-squeeze-rank.ts
//
// A pure filter over rows get_team_squeeze returned; the callers do their own bounded reads.

import { SQUEEZE_RANKING_MIN_MINT } from "@/lib/insights/squeeze-collections"

/** get_team_squeeze returns at most this many rows. */
export const TEAM_SQUEEZE_READ_ROWS = 50
/**
 * A team's squeeze ranking with 1-of-1s left out, for the same reason (7 of the Lakers' 12 rows were 1-of-1s on
 * 2026-12-29). The function has no mint floor, so callers read TEAM_SQUEEZE_READ_ROWS and keep the first `limit`.
 * A row with no known circulation is kept: unknown is not one.
 */
export function rankedTeamSqueeze<T extends { circulation?: number | null }>(rows: T[], limit: number): T[] {
  return rows.filter((r) => r.circulation == null || Number(r.circulation) >= SQUEEZE_RANKING_MIN_MINT).slice(0, limit)
}
