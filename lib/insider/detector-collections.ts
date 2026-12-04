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
