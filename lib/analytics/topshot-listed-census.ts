// Top Shot's whole-market listed count, and the rule for when it may be called
// a market total. (2026-12-18, migration 20261218215948)
//
// ── WHAT IT IS ──────────────────────────────────────────────────────────────
// `topshot_listed_census()` sums `topshot_atlas_edition_listed.num_listed` —
// Top Shot's own count of copies for sale per edition, kept from the
// SearchEditions page the catalogue walk already downloads — over the counts
// read in the last 6 hours, and publishes how much of the catalogue those
// counts cover. It is Top Shot's figure, not an RPC count.
//
// ── WHY THE COVERAGE TRAVELS WITH THE TOTAL ─────────────────────────────────
// The walk reaches every set about once every two hours. Partway through its
// first pass (or after a stall long enough for counts to age out) the sum is
// the listed copies of the editions READ SO FAR, which looks exactly like a
// market total and is not one — the #149 defect, a window read as a census.
// So the block is a total only while the fresh counts cover the catalogue, and
// that judgement is made HERE, from numbers the block publishes about itself,
// not from a date or a flag that could outlive its premise.
//
// ── THREE STATES ────────────────────────────────────────────────────────────
//   whole    — fresh counts cover the catalogue: publish the total.
//   partial  — the read is real but incomplete: say how far it has got, and
//              publish NO total.
//   unknown  — the block is absent or unreadable (the read failed): say
//              nothing about the market.

export interface TopshotListedCensus {
  /** Editions RPC has mapped to a Top Shot edition id. */
  editions_known: number
  /** Of those, how many have a count read in the last 6 hours. */
  editions_read: number
  /** Of those, how many have at least one copy listed. */
  editions_listed: number
  /** Copies listed, summed over every count read in the last 6 hours. */
  copies_listed: number
  oldest_seen_at: string | null
  newest_seen_at: string | null
  /** Age of the OLDEST count in the sum. Null when nothing was read. */
  age_hours: number | null
}

/**
 * Share of known editions that must carry a fresh count before the sum is
 * published as a total. Measured 2026-12-18: in every set the walk had finished,
 * every mapped edition had a count (5,611 of 5,611 outside three sets still
 * being paged), so a complete pass sits at ~100% and 98% leaves room for a
 * newly minted edition the map learns before the walk returns to its set.
 */
export const TOPSHOT_CENSUS_MIN_COVERAGE = 0.98

export type TopshotCensusState = "whole" | "partial" | "unknown"

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0

/** Validate the block. Anything that is not the full, numeric shape is `null` (unknown). */
export function parseTopshotCensus(raw: unknown): TopshotListedCensus | null {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  // PostgREST hands a jsonb bigint sum back as a number; a string would mean the
  // shape changed, and a changed shape is not a measurement.
  if (!isCount(r.editions_known) || !isCount(r.editions_read) || !isCount(r.editions_listed) || !isCount(r.copies_listed)) return null
  return {
    editions_known: r.editions_known,
    editions_read: r.editions_read,
    editions_listed: r.editions_listed,
    copies_listed: r.copies_listed,
    oldest_seen_at: typeof r.oldest_seen_at === "string" ? r.oldest_seen_at : null,
    newest_seen_at: typeof r.newest_seen_at === "string" ? r.newest_seen_at : null,
    age_hours: typeof r.age_hours === "number" && Number.isFinite(r.age_hours) ? r.age_hours : null,
  }
}

export function classifyTopshotCensus(census: TopshotListedCensus | null | undefined): TopshotCensusState {
  if (!census) return "unknown"
  // No catalogue to measure coverage against is not a market with nothing listed.
  if (census.editions_known <= 0) return "unknown"
  return census.editions_read >= census.editions_known * TOPSHOT_CENSUS_MIN_COVERAGE ? "whole" : "partial"
}

/** "2,104 of 15,554" style coverage for the partial state. */
export function topshotCensusCoverage(census: TopshotListedCensus): string {
  return `${census.editions_read.toLocaleString("en-US")} of ${census.editions_known.toLocaleString("en-US")}`
}

/** "in the last 2 hours" / "in the last hour" — from the block's own age, never a clock read in render. */
export function topshotCensusWindow(census: TopshotListedCensus): string {
  if (census.age_hours == null) return "recently"
  const h = Math.max(1, Math.ceil(census.age_hours))
  return h === 1 ? "in the last hour" : `in the last ${h} hours`
}

export const TOPSHOT_CENSUS_PARTIAL_LABEL = "Top Shot's listed count is being read."
export const TOPSHOT_CENSUS_UNKNOWN_LABEL = "Couldn't load Top Shot's listed count."
