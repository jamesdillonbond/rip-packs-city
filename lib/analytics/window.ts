import { COLLECTIONS, toDbSlug } from "@/lib/collections"
import { shortSlug } from "@/lib/analytics/format"
// Time-window helpers for the analytics endpoints (loans + sales).
//
// Was lib/analytics/loans-window.ts — renamed because the Sales RPCs use
// the same window vocabulary, and there's no value in duplicating the
// shared parser. The aliases (parseWindow, windowRange, parseCollections,
// LoanWindow) keep their old names so existing call sites stay valid.
//
// All RPCs take p_start_at and p_end_at as timestamptz (or NULL for
// lifetime). We accept both lowercase shorthand ("l7", "y2026") and the
// legacy uppercase forms ("L7", "2026") so existing query strings keep
// working.
import { ownLookup } from "@/lib/safe-lookup"

export type LoanWindow =
  | "l7"
  | "l30"
  | "l90"
  | "ytd"
  | "y2026"
  | "y2025"
  | "all"

// Generic alias — Sales code reads this name; Loans still uses LoanWindow.
export type AnalyticsWindow = LoanWindow

export const ALLOWED_WINDOWS: readonly LoanWindow[] = [
  "l7",
  "l30",
  "l90",
  "ytd",
  "y2026",
  "y2025",
  "all",
] as const

const ALIASES: Record<string, LoanWindow> = {
  l7: "l7",
  l30: "l30",
  l90: "l90",
  ytd: "ytd",
  y2026: "y2026",
  y2025: "y2025",
  all: "all",
  "2026": "y2026",
  "2025": "y2025",
}

export function parseWindow(raw: string | null | undefined): LoanWindow {
  if (!raw) return "all"
  const lower = raw.toLowerCase()
  return ownLookup(ALIASES, lower) ?? "all"
}

/**
 * True when `raw` is absent (the route's default applies) or names a window.
 * `parseWindow` turns anything else into "all", the widest and most expensive read,
 * under whatever label the caller typed; a route that answers a person refuses it
 * first (lib/analytics/refuse-unknown-collections.ts → refuseUnknownWindow).
 */
export function isKnownWindow(raw: string | null | undefined): boolean {
  if (!raw) return true
  return ownLookup(ALIASES, raw.toLowerCase()) != null
}

export interface WindowRange {
  startISO: string | null
  endISO: string | null
}

const DAY_MS = 24 * 60 * 60 * 1000

function iso(d: Date): string {
  return d.toISOString()
}

export function windowRange(window: LoanWindow, now: Date = new Date()): WindowRange {
  if (window === "all") {
    return { startISO: null, endISO: null }
  }
  if (window === "y2025") {
    return {
      startISO: "2025-01-01T00:00:00.000Z",
      endISO: "2026-01-01T00:00:00.000Z",
    }
  }
  if (window === "y2026") {
    return {
      startISO: "2026-01-01T00:00:00.000Z",
      endISO: "2027-01-01T00:00:00.000Z",
    }
  }
  if (window === "ytd") {
    const year = now.getUTCFullYear()
    const start = new Date(Date.UTC(year, 0, 1))
    return { startISO: iso(start), endISO: iso(now) }
  }
  const days = window === "l7" ? 7 : window === "l30" ? 30 : 90
  const start = new Date(now.getTime() - days * DAY_MS)
  return { startISO: iso(start), endISO: iso(now) }
}

/**
 * 2026-12-24: the earliest sale `analytics_sales_summary` reads from `sales`. The
 * function clamps every read of that table to its own `c_floor` constant (read
 * live on prod 2026-12-24: '2025-01-01 00:00:00+00'; `analytics_sales_timeseries`
 * carries the same one, migration 20260920163600) so a wide window does not walk
 * six years of partitions. `pinnacle_sales` is NOT clamped.
 *
 * This is a MIRROR of a database constant, and nothing can diff the two (the
 * summary's body is in no migration file). If the floor moves or the summary is
 * rebuilt on a rollup, change or delete this in the same change.
 */
export const SALES_SUMMARY_FLOOR_ISO = "2025-01-01T00:00:00.000Z"

/**
 * True when the comparison period the summary RPC derives for [startISO, endISO)
 * (the equal-length window ending at startISO) begins before the floor above.
 *
 * Why it matters: the RPC clamps that earlier period too, so it counts `sales`
 * from the floor only and `pinnacle_sales` in full. For WINDOW = 2025 the earlier
 * period is 2024, which came back as ~1.9k Pinnacle sales against 2.49M, and the
 * dashboard published "+129,999.7% sale count" (read live 2026-12-24). A period
 * the function did not read is not a baseline. Callers drop the comparison.
 */
export function priorPeriodPredatesSalesFloor(startISO: string | null, endISO: string | null): boolean {
  if (!startISO || !endISO) return false
  const start = Date.parse(startISO)
  const end = Date.parse(endISO)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return false
  return start - (end - start) < Date.parse(SALES_SUMMARY_FLOOR_ISO)
}

export function parseCollections(raw: string | null | undefined): string[] | null {
  if (!raw) return null
  const seen = new Set<string>()
  for (const part of raw.split(",")) {
    const key = part.trim().toLowerCase()
    if (key) seen.add(shortKeyForDbSlug(key) ?? key)
  }
  return seen.size > 0 ? [...seen] : null
}

/**
 * 2026-12-24: a registry collection's DATABASE slug ("nba_top_shot") folded to its
 * short key ("topshot"); null for anything else. DERIVED from lib/collections.
 *
 * Why: the analytics_* RPCs do not agree on the long spelling. Read on production
 * 12-24: `analytics_sales_leaderboard` passes it through and matches;
 * `analytics_sales_summary` maps it to NULL and matches nothing; the pack, FMV, sets,
 * pulse and liquidity functions compare a short-key column and match nothing. Every
 * one of them matches the short key, which is what each dashboard sends. So the
 * parser hands every RPC the one spelling all of them read, and
 * `?collections=nba_top_shot` stops answering "no data" on most routes.
 */
export function shortKeyForDbSlug(key: string): string | null {
  for (const c of COLLECTIONS) {
    if (toDbSlug(c.id) === key) return shortSlug(c.id)
  }
  return null
}

/**
 * 2026-11-14: the collection keys an analytics_* RPC can match — each registry
 * collection's short key (shortSlug: "topshot", …) and its DB slug ("nba_top_shot",
 * which the RPCs pass through). DERIVED from lib/collections, never a list, so a
 * new collection is accepted with no edit here.
 *
 * Why: the RPCs map known short keys and pass ANYTHING ELSE through unmapped, so
 * `?collections=topshoot` matched zero rows and answered 200 with an empty
 * leaderboard — "no buyers" out of a typo. Callers refuse unknown keys instead.
 */
export function unknownAnalyticsCollections(list: string[] | null): string[] {
  if (!list) return []
  const known = new Set<string>()
  for (const c of COLLECTIONS) {
    known.add(shortSlug(c.id))
    const db = toDbSlug(c.id)
    if (db) known.add(db)
  }
  return list.filter((k) => !known.has(k))
}
