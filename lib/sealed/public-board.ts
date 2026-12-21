/**
 * The PUBLIC sealed-product board (/sealed) — built 2026-12-20 (Trevor: "Yes do it all"),
 * switched OFF until he approves showing TCGplayer prices (via TCGCSV) publicly. Decision 1 in
 * docs/physical/product-ideas-2026-12-20.md. Off = the route answers 404; /admin/sealed shows the
 * same board as a preview.
 *
 * Differs from the admin board on purpose: no "net per unit" (that is Trevor's own flipping
 * math, fees and shipping included), only the market price, the MSRP where one is seeded and
 * sourced, the spread between them, and the 7/30-day change from our own nightly history.
 *
 * Honesty: a failed read is ok:false (the page says so, never "no products"); an unknown MSRP,
 * spread or change is null and renders "—", never 0.
 */
import { supabaseAdmin } from "@/lib/supabase"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { SEALED_GAMES, type SealedGame } from "@/lib/sealed/release-alert"
import { PUBLIC_PRODUCT_TYPES, shapeSealedRow, type SealedPublicRow, type SealedPublicBoard } from "@/lib/sealed/public-board-shape"
export { PUBLIC_PRODUCT_TYPES, PRODUCT_TYPE_LABEL, shapeSealedRow, type SealedPublicRow, type SealedPublicBoard } from "@/lib/sealed/public-board-shape"

/** The switch. Only the exact value "1" turns the public board on. */
export function isSealedBoardPublic(env: Record<string, string | undefined> = process.env): boolean {
  return env.SEALED_BOARD_PUBLIC === "1"
}


export function parseSealedGame(raw: string | null | undefined): SealedGame {
  return raw && (SEALED_GAMES as readonly string[]).includes(raw) ? (raw as SealedGame) : "pokemon"
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchSealedPublicBoard(game: SealedGame, db: any = supabaseAdmin): Promise<SealedPublicBoard> {
  try {
    const board = await withBoardBudget(
      Promise.resolve(db.rpc("get_sealed_spread_board", { p_game: game, p_min_market: 5, p_limit: 300 })) as Promise<{ data: unknown; error: { message: string } | null }>,
      "sealed_board",
      10_000,
      "sealed/",
    )
    if (board.error) {
      console.error("[sealed] board read", board.error.message)
      return { ok: false, game }
    }
    const raw = (Array.isArray(board.data) ? board.data : []) as Record<string, unknown>[]
    const kept = raw.filter((r) => (PUBLIC_PRODUCT_TYPES as readonly string[]).includes(String(r.product_type)))
    // Art is decoration: a failed image read keeps the board and drops the pictures.
    const images = new Map<string, string | null>()
    const ids = kept.map((r) => String(r.product_id)).filter(Boolean)
    if (ids.length) {
      const img = await db.from("sealed_products").select("id, image_url").in("id", ids)
      if (img.error) console.error("[sealed] image read", img.error.message)
      for (const r of (img.data ?? []) as { id: string; image_url: string | null }[]) images.set(r.id, r.image_url)
    }
    const rows = kept.map((r) => shapeSealedRow(r, images)).filter((r): r is SealedPublicRow => r !== null)
    const pricedOn = rows.reduce<string | null>((m, r) => (r.priced_on && (!m || r.priced_on > m) ? r.priced_on : m), null)
    return { ok: true, game, rows, pricedOn }
  } catch (e) {
    console.error("[sealed] board bound", e instanceof Error ? e.message : e)
    return { ok: false, game }
  }
}
