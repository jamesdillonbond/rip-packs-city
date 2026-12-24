// lib/panini/catalogue-read.ts — the one server read behind the Panini browse sheet, gallery and "more like this"
// links (2026-12-24): the hourly product rollup joined to the league board. Both are small precomputed reads.
//
// HONESTY: null = the product read failed (callers say so or leave the section out, never "no products"). A failed
// league board alone still returns products, ungrouped, exactly as the products index has behaved since 11-26.

import { cache } from "react"
import { listPaniniProducts } from "@/lib/panini/product"
import { fetchPaniniPropertyBoard } from "@/lib/panini/properties"
import { buildCatalogue, type PaniniCatalogue } from "@/lib/panini/catalogue"

export interface PaniniCatalogueRead {
  catalogue: PaniniCatalogue
  /** False when the league board could not be read (products are then ungrouped). */
  leaguesOk: boolean
}

export const fetchPaniniCatalogue = cache(async (): Promise<PaniniCatalogueRead | null> => {
  const [rows, board] = await Promise.all([listPaniniProducts().catch(() => null), fetchPaniniPropertyBoard()])
  if (!rows) return null
  return { catalogue: buildCatalogue(rows, board.ok ? board.board : null), leaguesOk: board.ok }
})
