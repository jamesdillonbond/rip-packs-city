// lib/insights/squeeze-collections.ts
//
// The Lock-Rate Squeeze Board's collections (NFL All Day joined 2026-10-27, Top Shot parity pass 6) and their tier
// vocabularies. PURE — no imports — because the client component reads it too, and lib/insights/squeeze-board.ts
// imports the service-role Supabase client, which must never reach a browser bundle.

export const SQUEEZE_COLLECTIONS = ["nba-top-shot", "nfl-all-day"] as const
export type SqueezeCollection = (typeof SQUEEZE_COLLECTIONS)[number]

export function isSqueezeCollection(v: string | null | undefined): v is SqueezeCollection {
  return v === "nba-top-shot" || v === "nfl-all-day"
}

export const SQUEEZE_LABEL: Record<SqueezeCollection, string> = {
  "nba-top-shot": "Top Shot",
  "nfl-all-day": "NFL All Day",
}

/**
 * Each collection's own squeeze-board pages (2026-10-27: All Day's moved off the `?collection=` toggle onto
 * /insights/allday-squeeze and /insights/allday-set-squeeze, which carry All Day's metadata and OG card).
 * Every link to a collection's board goes through these, so none points at the Top Shot page's toggle URL.
 */
export function squeezeBoardPath(collection: string): string {
  return collection === "nfl-all-day" ? "/insights/allday-squeeze" : "/insights/squeeze"
}
export function setSqueezeBoardPath(collection: string): string {
  return collection === "nfl-all-day" ? "/insights/allday-set-squeeze" : "/insights/set-squeeze"
}

/**
 * League vocabulary per collection (beta feedback 11682, webz_80, 2026-10-27; shipped 2026-10-30).
 * Top Shot's view derives NBA / WNBA from the edition's team label and set (migration
 * 20261031040755); All Day's `league` is the constant NFL, so the toggle is not offered there and
 * the route refuses a league param it cannot honour rather than answering the whole board under a
 * league heading (the substitution shape).
 */
export const SQUEEZE_LEAGUES: Record<SqueezeCollection, readonly string[]> = {
  "nba-top-shot": ["NBA", "WNBA"],
  "nfl-all-day": [],
}

/**
 * The mint floor the RANKING starts from (2026-12-29). A 1-of-1 is either locked or not, so its squeeze is
 * 0 % or 100 % by arithmetic, and 1-of-1s sort first at 100 %. Measured that day: 200 locked 1-of-1s filled
 * all 200 rows of Top Shot's default board, hiding the other 5,994 editions at 50 % or more.
 * The page, its share card and the concierge's ranking use it; a set or player lookup never does (it lists
 * every edition asked about), and the public API keeps no floor unless asked.
 */
export const SQUEEZE_RANKING_MIN_MINT = 2

/** Tier vocabularies differ: All Day has UNCOMMON and no FANDOM. */
export const SQUEEZE_TIERS: Record<SqueezeCollection, readonly string[]> = {
  "nba-top-shot": ["COMMON", "RARE", "LEGENDARY", "FANDOM", "ULTIMATE"],
  "nfl-all-day": ["COMMON", "UNCOMMON", "RARE", "LEGENDARY", "ULTIMATE"],
}
