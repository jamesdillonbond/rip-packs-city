// lib/insights/underpriced-serials-scope.ts
//
// The population the Underpriced #1s board can see (2026-12-05).
//
// The board's listings come from `topshot_active_listings`, which the GitHub-Actions
// ingest (scripts/ingest-topshot-active-listings.mjs, every 3 h) fills by walking only
// the editions whose #1 serial is estimated at this many dollars or more
// (`topshot_serial_board_targets(p_min_no1_estimate)`, ~260 editions on 12-05). A
// cheaper edition's #1 or perfect mint listed below its estimate is never fetched, so
// it can never appear on the board. The copy said "For every Top Shot headline serial
// currently listed" and its empty state concluded "nothing's listed below value" —
// a claim about the whole market from a walk of one slice of it.
//
// One number, four places: the workflow input default, the script's FLOOR default,
// the ingest route's DEFAULT_FLOOR (imports this) and the board copy (imports this).
// __tests__/underpriced-serials-scope-matches-the-ingest-floor.test.ts reds when the
// workflow or script default drifts from this value.
export const UNDERPRICED_SERIALS_TARGET_FLOOR_USD = 100
