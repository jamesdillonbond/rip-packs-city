// lib/candy/page-nouns.ts
//
// The word a Candy brand uses for its people, for a player page and its social card (2026-12-28).
// Candy sells more than baseball: 34 NASCAR drivers were headed "Player" while publisher_properties already said
// "driver" and the NASCAR brand page used it. The Candy twin of lib/panini/label-set.ts, with the same rule: the
// word is taken only when EVERY set the page shows belongs to ONE brand. Two brands, a set the registry does not
// hold, a failed read or a word the site cannot spell all keep "Player". It changes a heading word, never a figure,
// so a failure is logged and never thrown.

import { cache } from "react"
import { supabaseAdmin } from "@/lib/supabase"
import { subjectSingular } from "@/lib/property-words"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"

const CANDY_COLLECTION_ID = "209ade70-32c5-4470-bc7c-4793d660f713"
const READ_BUDGET_MS = 1500
const EDITION_LIMIT = 200

type Read = { data: unknown; error: { message: string } | null }
type SetRow = { name: string | null; display_name: string | null; property_slug: string | null }

/** The one brand all of `sets` belong to, or null. A set RPC renamed answers to its display name only. */
export function singleCandyBrand(sets: readonly string[], rows: readonly SetRow[]): string | null {
  if (sets.length === 0) return null
  const brands = new Set<string>()
  for (const s of sets) {
    const mine = rows.filter((r) => (r.display_name || r.name) === s)
    if (mine.length === 0) return null
    for (const r of mine) {
      if (!r.property_slug) return null
      brands.add(r.property_slug)
    }
  }
  return brands.size === 1 ? [...brands][0] : null
}

async function rows(q: unknown, label: string): Promise<unknown[] | null> {
  const { data, error } = (await withBoardBudget(Promise.resolve(q as PromiseLike<Read>), label, READ_BUDGET_MS, "candy/")) as Read
  if (error || !Array.isArray(data)) {
    console.warn(`[candy-page-nouns] ${label} failed:`, error?.message ?? "no rows array")
    return null
  }
  return data
}

async function readCandySubjectWord(playerName: string | null | undefined): Promise<string | null> {
  // Untrimmed on purpose: the column is matched exactly, and a few names carry a stray space.
  const n = String(playerName ?? "")
  if (!n.trim()) return null
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db: any = supabaseAdmin
    const eds = await rows(
      db.from("editions").select("set_name").eq("collection_id", CANDY_COLLECTION_ID).eq("player_name", n).limit(EDITION_LIMIT),
      "page-nouns/editions",
    )
    // A full page may hide a set of another brand, so it names no brand.
    if (!eds || eds.length >= EDITION_LIMIT) return null
    const names = (eds as Array<{ set_name: string | null }>).map((e) => e.set_name)
    if (names.some((s) => !s)) return null
    const sets = [...new Set(names as string[])]
    if (sets.length === 0) return null
    const by = (column: "name" | "display_name") =>
      rows(
        db.from("candy_collections").select("name,display_name,property_slug").in(column, sets).neq("kind", "test").limit(500),
        `page-nouns/sets-by-${column}`,
      )
    const [a, b] = await Promise.all([by("name"), by("display_name")])
    if (!a || !b) return null
    const slug = singleCandyBrand(sets, [...a, ...b] as SetRow[])
    if (!slug) return null
    const props = await rows(
      db.from("publisher_properties").select("subject_word").eq("publisher", "candy").eq("slug", slug).limit(1),
      "page-nouns/property",
    )
    if (!props) return null
    const word = String((props[0] as { subject_word?: unknown } | undefined)?.subject_word ?? "").toLowerCase()
    return word !== "player" && subjectSingular(word) ? word : null
  } catch (e) {
    console.warn("[candy-page-nouns] threw:", e instanceof Error ? e.message : String(e))
    return null
  }
}

/** React-`cache()`d: a page's metadata and its body share one set of reads. */
export const candySubjectWordFor = cache(readCandySubjectWord)
