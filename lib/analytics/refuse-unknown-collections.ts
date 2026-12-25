// lib/analytics/refuse-unknown-collections.ts
//
// 2026-12-24. Every /api/analytics route that takes `?collections=` passes the keys
// to an RPC that matches them against a column. A key no collection has matches no
// row, and the route answered 200 with an empty board: "no sales", "no loans",
// "0 packs" out of a typo. `unknownAnalyticsCollections` (lib/analytics/window.ts)
// has named the fix since 2026-11-14, and its comment said "callers refuse unknown
// keys"; on 12-24 one route of twenty-five did. This is the refusal, in one place.
// Guard: __tests__/analytics-routes-refuse-unknown-collection-keys.test.ts.
//
// A key is "known" when it is a registry collection's short key ("topshot") or its
// database slug ("nba_top_shot"). `parseCollections` folds the second to the first
// before any RPC sees it, because the RPCs agree only on the short spelling.

import { NextResponse } from "next/server"
import { ALLOWED_WINDOWS, isKnownWindow, unknownAnalyticsCollections } from "@/lib/analytics/window"

/**
 * The flowty_* tables file a loan, an offer or a listing they cannot attribute to a
 * collection under this value. It is a real bucket there, not a typo, so the routes
 * those tables feed (loans, listings, pulse) accept it.
 */
export const FLOWTY_UNATTRIBUTED = "unknown"

/** At most this many unknown keys are echoed back, each cut to 64 characters. */
const ECHO_LIMIT = 10

/**
 * A 400 naming the keys no collection has, or null when every key is known (or none
 * was sent, which means all collections).
 */
export function refuseUnknownCollections(
  collections: string[] | null,
  opts: { alsoKnown?: readonly string[] } = {},
): NextResponse | null {
  const also = new Set(opts.alsoKnown ?? [])
  const unknown = unknownAnalyticsCollections(collections).filter((k) => !also.has(k))
  if (unknown.length === 0) return null
  return NextResponse.json(
    { error: "invalid_collection", code: "bad_request", retryable: false, unknown: unknown.slice(0, ECHO_LIMIT).map((k) => k.slice(0, 64)) },
    { status: 400, headers: { "Cache-Control": "no-store" } },
  )
}

/**
 * A 400 for a `?window=` that names no window, or null when it is absent or known.
 * Without this a mistyped window ("l31", "30d") was read as "all": all-time numbers
 * answered under the caller's label, on the slowest read each of these routes has.
 */
export function refuseUnknownWindow(raw: string | null | undefined): NextResponse | null {
  if (isKnownWindow(raw)) return null
  return NextResponse.json(
    { error: "invalid_window", code: "bad_request", retryable: false, allowed: [...ALLOWED_WINDOWS] },
    { status: 400, headers: { "Cache-Control": "no-store" } },
  )
}
