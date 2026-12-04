// lib/insider/detector-collections.ts
//
// The collections the hourly insider-signal detectors READ — one list, three readers:
//   • app/api/cron/run-insider-detectors  runs the detectors for exactly these DB slugs;
//   • app/api/insider-signals             refuses any other collection;
//   • the collection overview             draws the Insider Signals panel only for these.
//
// WHY (2026-12-04 ~2:10 AM PT). The cron had its own list (Top Shot, All Day, UFC Strike) and the
// overview had a different rule ("any Flow collection with an open market"). Where the two disagreed —
// LaLiga Golazos and Disney Pinnacle — the page drew "Insider Signals · Anomalies in the last 24h ·
// No active insider signals — check back later" for a market no detector has ever read:
// topshot_insider_alerts holds 6,768 rows, every one nba_top_shot or nfl_all_day. And the API
// answered `{ ok: true, alerts: [] }` for ANY string, a made-up collection included.
// An empty list from a detector that did not run is not "no signals".
//
// To watch another collection, add its DB slug HERE — the cron picks it up and the panel appears.
// Check first that all four detectors read that collection's grain correctly (a Disney Pinnacle pin
// is a pinnacle_catalog row, not an `editions` row: docs/reference/schema-truth.md).
//
// DECIDED 2026-12-04 ~10:50 AM PT (Trevor: "make decisions on these yourself"), on that morning's data:
//   • LaLiga Golazos stays OFF. 403 sales in 90 days, on 14 of them; 3 edition-days with 5 or more sales;
//     0 candidates for the concentration-buy detector in 90 days; last sale 11-24 with the indexer healthy.
//     The panel would have read "no signals" on every one of those 90 days. Turn it on when the market
//     holds volume: about 20 or more sales a day for two weeks is enough for the detectors to have a subject.
//   • Disney Pinnacle stays OFF. Its sales are not in `sales` (0 rows) and a pin is not an `editions` row,
//     so the four detectors have nothing to read. It needs detectors written for the pin grain, not this line.
//   • UFC Strike stays ON. The detectors read `sales`, which holds its Aptos sales, and the market has been
//     open on Aptos since 11-26. "No signals" there is a reading of a quiet market (0 sales in 30 days).

import { toDbSlug } from "@/lib/collections"

/** DB slugs (`collections.slug`) the detector cron runs against. */
export const INSIDER_DETECTOR_DB_SLUGS: readonly string[] = ["nba_top_shot", "nfl_all_day", "ufc_strike"]

/** True when the detectors read this DB slug. */
export function insiderDetectorsReadDbSlug(dbSlug: string): boolean {
  return INSIDER_DETECTOR_DB_SLUGS.includes(dbSlug)
}

/**
 * The DB slug the detectors read for a collection named either way (registry id "nba-top-shot" or
 * DB slug "nba_top_shot"), or null when no detector reads it. A string that names no collection is null.
 */
export function insiderDetectorDbSlug(collection: string): string | null {
  const dbSlug = toDbSlug(collection) ?? collection
  return insiderDetectorsReadDbSlug(dbSlug) ? dbSlug : null
}
