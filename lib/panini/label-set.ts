// lib/panini/label-set.ts
//
// Which naming a Panini entity page uses (2026-11-08). Panini is ONE collection
// mixing sports products with Entertainment lines (The Rolling Stones, Bad Egg
// Co., Moonbirds); a team / player / set page resolves its product from the
// editions it shows — a Panini edition id embeds its product
// (`packcard-<set_id>_…`) — and reads that product's label set from the registry:
//   panini_products.label_set, else "entertainment" when its grid sport is
//   "Entertainment", else "sports".
// The same rule decides, in sync_panini_products_bridge, that an entertainment
// figure is never minted as a players row.
//
// A failed read falls back to the sports nouns (it only changes a heading word,
// never a figure) and is logged — it must not fail the page.
//
// 2026-12-24 — the league's own word. A sports product is not always about
// "players": its league (panini_products.property_slug → publisher_properties)
// says driver for Racing and superstar for WWE, and the league's own page already
// used it while 137 driver pages and 326 superstar pages were headed "Player".
// When every product a page shows sits under ONE league, the page takes that
// league's subject_word; a page spanning leagues, a product with no league, a
// failed read or a word the site does not know keeps "Player".

import { cache } from "react"
import { supabaseAdmin } from "@/lib/supabase"
import type { PaniniLabelSet } from "@/lib/entity-labels"
import { subjectSingular } from "@/lib/property-words"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"

const PANINI_COLLECTION_ID = "d1a0a7f5-609a-49f4-a1a7-4eaac55b020b"
// A heading word must never hold a page: each read is bounded and a timeout is the
// same sports fallback as a failed read.
const LABEL_READ_BUDGET_MS = 1500

export type ProductLabelRow = { label_set: string | null; last_grid_sport: string | null; property_slug?: string | null }

/** What a Panini page calls things: its label set, and its league's word for its people (null = "player"). */
export type PaniniPageNouns = { labelSet: PaniniLabelSet; subjectWord: string | null }

const SPORTS_NOUNS: PaniniPageNouns = { labelSet: "sports", subjectWord: null }

/** The registry rule, shared with the products bridge (see its 2026-11-08 splice). */
export function effectiveLabelSet(row: ProductLabelRow | null | undefined): PaniniLabelSet {
  const ls = row?.label_set
  if (ls === "sports" || ls === "entertainment" || ls === "music") return ls
  return row?.last_grid_sport === "Entertainment" ? "entertainment" : "sports"
}

/** `packcard-2130_415500_32` → 2130. Null for an id that names no product. */
export function productSetIdOf(externalId: string | null | undefined): number | null {
  const m = /^packcard-(\d+)_/.exec(String(externalId ?? ""))
  return m ? Number(m[1]) : null
}

/**
 * One label set for a page whose editions span these products: the set they
 * all share, else "sports" (a mixed page keeps the general nouns).
 */
export function labelSetForProducts(rows: ProductLabelRow[]): PaniniLabelSet {
  const sets = new Set(rows.map(effectiveLabelSet))
  return sets.size === 1 ? [...sets][0] : "sports"
}

/**
 * The one league every one of these products sits under, else null: a product
 * with no league, or products under two leagues, name no single word.
 */
export function singlePropertySlug(rows: ProductLabelRow[]): string | null {
  if (rows.length === 0) return null
  const slugs = new Set<string>()
  for (const r of rows) {
    if (typeof r.property_slug !== "string" || !r.property_slug) return null
    slugs.add(r.property_slug)
  }
  return slugs.size === 1 ? [...slugs][0] : null
}

type Column = "team_name" | "player_name" | "set_name"

/**
 * The nouns for a Panini page about `name` in `column` (a team / player / set
 * page). Reads ≤ 50 of its editions, then their products, then (for a sports page
 * whose products share one league) that league's word. Never throws.
 */
async function readPaniniPageNouns(column: Column, name: string | null | undefined): Promise<PaniniPageNouns> {
  const n = String(name ?? "").trim()
  if (!n) return SPORTS_NOUNS
  try {
    const db: any = supabaseAdmin
    const { data: eds, error: edErr } = await withBoardBudget(
      Promise.resolve(db.from("editions").select("external_id").eq("collection_id", PANINI_COLLECTION_ID).eq(column, n).limit(50)),
      "label-set/editions", LABEL_READ_BUDGET_MS, "panini/",
    ) as { data: unknown; error: { message: string } | null }
    if (edErr || !Array.isArray(eds)) {
      if (edErr) console.warn("[panini-label-set] editions read failed:", edErr.message)
      return SPORTS_NOUNS
    }
    const ids = [...new Set((eds as Array<{ external_id: string }>).map((e) => productSetIdOf(e.external_id)).filter((x): x is number => x != null))]
    if (ids.length === 0) return SPORTS_NOUNS
    const { data: prods, error: prErr } = await withBoardBudget(
      Promise.resolve(db.from("panini_products").select("label_set, last_grid_sport, property_slug").in("set_id", ids).limit(50)),
      "label-set/products", LABEL_READ_BUDGET_MS, "panini/",
    ) as { data: unknown; error: { message: string } | null }
    if (prErr || !Array.isArray(prods) || prods.length === 0) {
      if (prErr) console.warn("[panini-label-set] products read failed:", prErr.message)
      return SPORTS_NOUNS
    }
    const labelSet = labelSetForProducts(prods as ProductLabelRow[])
    // The label set already names an entertainment or music line's people.
    if (labelSet !== "sports") return { labelSet, subjectWord: null }
    // ⚠ Every product the page shows must be among the rows read: a product the
    // registry does not hold yet has no league, so the page keeps "Player".
    const slug = prods.length === ids.length ? singlePropertySlug(prods as ProductLabelRow[]) : null
    if (!slug) return { labelSet, subjectWord: null }
    const { data: props, error: ppErr } = await withBoardBudget(
      Promise.resolve(db.from("publisher_properties").select("subject_word").eq("publisher", "panini").eq("slug", slug).limit(1)),
      "label-set/property", LABEL_READ_BUDGET_MS, "panini/",
    ) as { data: unknown; error: { message: string } | null }
    if (ppErr || !Array.isArray(props)) {
      if (ppErr) console.warn("[panini-label-set] property read failed:", ppErr.message)
      return { labelSet, subjectWord: null }
    }
    const word = String((props[0] as { subject_word?: unknown } | undefined)?.subject_word ?? "").toLowerCase()
    // A word lib/property-words.ts cannot spell is not printed; "player" is the default already.
    return { labelSet, subjectWord: word !== "player" && subjectSingular(word) ? word : null }
  } catch (e) {
    console.warn("[panini-label-set] threw:", e instanceof Error ? e.message : String(e))
    return SPORTS_NOUNS
  }
}

/**
 * React-`cache()`d (2026-12-24): a page's `generateMetadata` and its render both
 * need the nouns, and this makes them share ONE set of reads per request (the
 * same arrangement as `fetchEntityDetailRaw`, lib/entity-detail-gate.ts).
 */
export const paniniPageNounsFor = cache(readPaniniPageNouns)

/** The label set alone, for a caller that prints no people noun (team pages, the team card). Same cached reads. */
export async function paniniLabelSetFor(column: Column, name: string | null | undefined): Promise<PaniniLabelSet> {
  return (await paniniPageNounsFor(column, name)).labelSet
}
