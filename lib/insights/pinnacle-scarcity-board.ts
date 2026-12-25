// lib/insights/pinnacle-scarcity-board.ts
//
// The single query behind the Pinnacle scarcity board, shared by BOTH
// consumers: `app/insights/pinnacle-scarcity/page.tsx` and
// `app/api/public/insights/pinnacle-scarcity/route.ts`.
//
// Same rationale as lib/insights/allday-scarcity-board.ts — see that file for
// the full "why". The page's copy lived in `app/**/page.tsx`, which NEITHER
// coverage gate measures.
//
// ⚠ DEFAULTS ARE NOT SHARED. The page pins `limit: 100`; the route defaults to
// 50 for a direct API caller.

import { supabaseAdmin } from "@/lib/supabase"

/** Columns both consumers select. Duplicating this list was the drift risk. */
export const PINNACLE_SCARCITY_COLS =
  "render_id, edition_id, character_name, franchise, studio, set_name, variant_type, mint_count, burned_count, copies_left, pct_burned, is_chaser, floor_ask, variant_avg_mint, scarcity_vs_variant_pct, fmv_usd, fmv_confidence, image_url"

/**
 * The board's studio buttons, as PostgREST or() filters. Until 2026-12-24 the buttons matched `franchise`, which holds
 * "Toy Story" or "Zootopia", not the studio: "Pixar" found 86 of 832 pins, "Walt Disney" 12 of 1,430, "Marvel" none
 * (it has never been minted on Pinnacle). A pin two studios made ("Walt Disney & Pixar") is under both.
 */
export const PINNACLE_STUDIOS: Record<string, string> = {
  "Walt Disney": "studio.ilike.*Walt Disney*",
  Pixar: "studio.ilike.*Pixar*",
  "Star Wars": "studio.ilike.*Lucasfilm*,franchise.ilike.*Star Wars*",
  "20th Century": "studio.ilike.20th Century*",
  "Other Disney": "studio.eq.Disney,studio.like.D23*",
}

export const PINNACLE_SCARCITY_SORTS = ["scarcity", "mint", "left", "burned", "fmv"] as const

export interface PinnacleScarcityBoardOptions {
  variant?: string | null
  franchise?: string | null
  /** A key of PINNACLE_STUDIOS; the route answers 400 to any other. */
  studio?: string | null
  /** Free words ("Merlin Ink and Paint"): every one must appear in the pin's name, finish or set. */
  words?: string | null
  maxMint?: number | null
  chasersOnly?: boolean
  sort?: string
  limit: number
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

/** The words that identify a pin. Letters, digits, ' and - only: anything else is PostgREST or() syntax. */
export function searchWords(text: string | null | undefined): string[] {
  const words = (text ?? "").toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []
  return [...new Set(words.filter((w) => !["the", "pin", "pins", "disney", "pinnacle", "a", "of"].includes(w)))].slice(0, 8)
}

/** Returns supabase-js's `{ data, error }` untouched so each caller keeps its
 * own failure policy (503-without-leak for the route, `ok:false` for the page). */
export async function fetchPinnacleScarcityBoard(
  opts: PinnacleScarcityBoardOptions,
  db: Db = supabaseAdmin,
): Promise<{ data: unknown[] | null; error: { message: string } | null }> {
  const { variant = null, franchise = null, studio = null, words = null, maxMint = null, chasersOnly = false, sort = "scarcity", limit } = opts

  let q = db.from("pinnacle_scarcity_supply").select(PINNACLE_SCARCITY_COLS)

  if (variant) q = q.ilike("variant_type", `%${variant}%`)
  if (franchise) q = q.ilike("franchise", `%${franchise}%`)
  if (studio) {
    const filter = PINNACLE_STUDIOS[studio]
    if (!filter) return { data: null, error: { message: `unknown studio ${studio}` } }
    q = q.or(filter)
  }
  for (const w of searchWords(words)) q = q.or(`character_name.ilike.*${w}*,variant_type.ilike.*${w}*,set_name.ilike.*${w}*`)
  if (maxMint != null && Number.isFinite(maxMint)) q = q.lte("mint_count", maxMint)
  if (chasersOnly) q = q.eq("is_chaser", true)

  if (sort === "scarcity") {
    q = q.order("scarcity_vs_variant_pct", { ascending: false, nullsFirst: false })
  } else if (sort === "mint") {
    q = q.order("mint_count", { ascending: true })
  } else if (sort === "left") {
    q = q.order("copies_left", { ascending: true, nullsFirst: false })
  } else if (sort === "burned") {
    // Ties (every fully comparable set burned alike) fall to the bigger mint, then the key, so pages are stable.
    q = q.order("pct_burned", { ascending: false, nullsFirst: false }).order("mint_count", { ascending: false }).order("render_id", { ascending: true })
  } else if (sort === "fmv") {
    q = q.order("fmv_usd", { ascending: false, nullsFirst: false })
  }

  return q.limit(limit)
}
