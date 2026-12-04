// lib/market/edition-book.ts
//
// Does a collection have ANY open listing in cached_listings_v2 that carries an edition id?
//
// WHY (2026-12-04): get_relative_deals and get_tier_pricing_benchmarks rank asks from
// cached_listings_v2 joined to editions. Read on prod ~3:00 AM PT 12-04, only NFL All Day (31,677)
// and LaLiga Golazos (4,395) hold such rows. Top Shot, UFC Strike, Panini and Candy hold none, and
// Disney Pinnacle's 16,843 open rows have no edition id (a pin is a pinnacle_catalog row). For those
// five the routes answered `count: 0, deals: []` / `benchmarks: {}` — "nothing is a deal" from a
// function that had nothing to read. The sniper's fallback panel turns that into "No relative deals
// right now. Benchmark data may be too thin."
//
// The answer is read from the table, not from a list of slugs, so it does not go stale when a
// collection gains or loses a book. It is asked ONLY when the ranking came back empty.
//
// Three outcomes, never two: { ok: true, has: true } · { ok: true, has: false } · { ok: false, error }.

import type { SupabaseClient } from "@supabase/supabase-js"
import { boundedRead } from "@/lib/api/bounded-read"

export type EditionBookProbe = { ok: true; has: boolean } | { ok: false; error: unknown }

export async function hasOpenEditionBook(
  db: SupabaseClient,
  collectionId: string,
  label: string,
): Promise<EditionBookProbe> {
  const { data, error } = await boundedRead(
    db
      .from("cached_listings_v2")
      .select("edition_id")
      .eq("collection_id", collectionId)
      .is("completed_at", null)
      .not("edition_id", "is", null)
      .limit(1),
    `${label}/edition-book`,
  )
  if (error) return { ok: false, error }
  if (!Array.isArray(data)) return { ok: false, error: new Error("edition-book probe returned no row list") }
  return { ok: true, has: data.length > 0 }
}

/** The refusal both routes send when the ranking is empty because there is no book to rank. */
export const NO_EDITION_BOOK = {
  error: "unsupported_collection",
  message: "No open listings with edition ids are held for this collection, so asks cannot be ranked against a tier median.",
} as const
