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
import { dropStalePrices, todayPt, PUBLIC_PRODUCT_TYPES, SEALED_CORE_TYPES, SEALED_LAUNCH_WINDOW_DAYS, launchCoverageByGame, shapeSealedRow, isVerifiedMsrpSource, type SealedCatalogueRow, type SealedLaunchCoverage, type SealedRowMeta, type SealedPublicRow, type SealedPublicBoard } from "@/lib/sealed/public-board-shape"
export { PUBLIC_PRODUCT_TYPES, PRODUCT_TYPE_LABEL, shapeSealedRow, isVerifiedMsrpSource, type SealedPublicRow, type SealedPublicBoard } from "@/lib/sealed/public-board-shape"

/** The switch. Only the exact value "1" turns the public board on. */
export function isSealedBoardPublic(env: Record<string, string | undefined> = process.env): boolean {
  return env.SEALED_BOARD_PUBLIC === "1"
}


export type SealedLaunchStatus = { ok: true; byGame: Record<SealedGame, SealedLaunchCoverage>; launched: SealedGame[] } | { ok: false }

/**
 * Which games clear the launch bar (lib/sealed/public-board-shape.ts). One read of the catalogue's core
 * products released in the window. Fails CLOSED: a failed read, or a result at the 1,000-row cap that
 * may be clamped, is ok:false and no game is shown publicly.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchSealedLaunchStatus(db: any = supabaseAdmin, now: Date = new Date()): Promise<SealedLaunchStatus> {
  const CAP = 1000
  try {
    const cutoff = new Date(now.getTime() - SEALED_LAUNCH_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10)
    const res = (await withBoardBudget(
      Promise.resolve(
        db.from("sealed_products").select("game, product_type, msrp_usd, msrp_source").in("product_type", [...SEALED_CORE_TYPES]).gte("group_published_on", cutoff).limit(CAP),
      ) as Promise<{ data: unknown; error: { message: string } | null }>,
      "sealed_launch",
      10_000,
      "sealed/",
    )) as { data: unknown; error: { message: string } | null }
    if (res.error) {
      console.error("[sealed] launch coverage read", res.error.message)
      return { ok: false }
    }
    const rows = (Array.isArray(res.data) ? res.data : []) as SealedCatalogueRow[]
    if (rows.length >= CAP) {
      console.error("[sealed] launch coverage read hit the row cap; treating as incomplete")
      return { ok: false }
    }
    const byGame = launchCoverageByGame(rows)
    return { ok: true, byGame, launched: SEALED_GAMES.filter((g) => byGame[g].meetsBar) }
  } catch (e) {
    console.error("[sealed] launch coverage bound", e instanceof Error ? e.message : e)
    return { ok: false }
  }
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
    // Art and the MSRP's source. A failed read keeps the board but drops the pictures AND every
    // MSRP (an MSRP is shown only when its source is verified, and that is unknown here).
    const meta = new Map<string, SealedRowMeta>()
    const ids = kept.map((r) => String(r.product_id)).filter(Boolean)
    if (ids.length) {
      const m = await db.from("sealed_products").select("id, image_url, msrp_source, group_published_on").in("id", ids)
      if (m.error) console.error("[sealed] product meta read", m.error.message)
      for (const r of (m.data ?? []) as { id: string; image_url: string | null; msrp_source: string | null; group_published_on?: string | null }[]) {
        meta.set(r.id, { image_url: r.image_url, msrp_verified: isVerifiedMsrpSource(r.msrp_source), released_on: r.group_published_on ?? null })
      }
    }
    const today = todayPt()
    const shaped = kept.map((r) => shapeSealedRow(r, meta, today)).filter((r): r is SealedPublicRow => r !== null)
    const { rows, pricedOn } = dropStalePrices(shaped)
    return { ok: true, game, rows, pricedOn }
  } catch (e) {
    console.error("[sealed] board bound", e instanceof Error ? e.message : e)
    return { ok: false, game }
  }
}
