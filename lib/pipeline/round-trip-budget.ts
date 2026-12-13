// lib/pipeline/round-trip-budget.ts
//
// How much child budget a sync round trip may ask for, given what is left of the CALLER's own
// invocation. Used by /api/wallet-backfill-multicollection (2026-12-13), whose sync loops used to
// size every round trip at the full 270 s regardless of its own 800 s maxDuration: a 4th round trip on
// a 39,826-pin Pinnacle wallet got the lambda killed mid-flight, with no COMPLETE row and the
// checkpoint lost.
//
// A round trip's worst-case wall time is its budget plus `slackMs` (the child overruns its soft
// deadline by up to one chunk + its post-pass: 276-298 s observed on a 270 s budget), so the budget is
// what is left minus that slack, capped at the normal per-round-trip budget. Below `minBudgetMs` a
// round trip would do too little to be worth its Cadence setup: the caller stops and records where it
// got to instead.

export interface RoundTripBudgetOptions {
  /** The normal per-round-trip child budget. */
  maxBudgetMs: number
  /** Worst-case overrun of a round trip past its budget. */
  slackMs: number
  /** The smallest budget worth starting a round trip for. */
  minBudgetMs: number
}

/** The child budget for the next round trip with `remainingMs` left, or null when none fits. */
export function roundTripBudgetMs(remainingMs: number, opts: RoundTripBudgetOptions): number | null {
  if (!Number.isFinite(remainingMs)) return null
  const budget = Math.min(opts.maxBudgetMs, remainingMs - opts.slackMs)
  return budget >= opts.minBudgetMs ? budget : null
}
