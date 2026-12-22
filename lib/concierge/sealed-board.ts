// lib/concierge/sealed-board.ts
//
// The concierge's read of the public sealed-product board (/sealed, public 2026-12-21; Trevor: "Keep going").
// Answers "what is a <game> booster box going for", "which boxes sell furthest above MSRP", "what dropped
// this month" from the same reader the page uses (fetchSealedPublicBoard → get_sealed_spread_board).
//
// ── HONESTY ────────────────────────────────────────────────────────────────
//   · Only games that clear the launch bar are read — the same gate as the page (fetchSealedLaunchStatus).
//     A game below it (Pokémon today) is REFUSED WITH THE REASON, never answered with an empty list that
//     reads as "no products".
//   · A failed read is an ERROR payload, never an empty board (both readers fail closed).
//   · msrp_usd comes from shapeSealedRow, which drops any MSRP whose source is not marked verified; a null
//     MSRP is "no launch price on file", never "no MSRP".
//   · Prices are TCGplayer's market price via TCGCSV, read nightly — never an RPC FMV, never advice.

import { fetchSealedLaunchStatus, fetchSealedPublicBoard, isSealedBoardPublic, PRODUCT_TYPE_LABEL, type SealedPublicRow } from "@/lib/sealed/public-board"
import { cleanSealedQuery, type SealedSort } from "@/lib/sealed/public-board-shape"
import { SEALED_GAMES, SEALED_GAME_LABEL, type SealedGame } from "@/lib/sealed/release-alert"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

export const SEALED_CONCIERGE_LISTS = ["above_msrp", "below_msrp", "most_valuable", "moving", "moved_this_week"] as const
export type SealedConciergeList = (typeof SEALED_CONCIERGE_LISTS)[number]

/** A game named in free text → its key; null when none is recognisable. PURE. */
export function parseSealedGame(raw: unknown): SealedGame | null {
  if (typeof raw !== "string") return null
  const s = raw.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/é/g, "e")
  if (!s) return null
  if (/pokemon/.test(s) && /(jp|japan)/.test(s)) return "pokemon_jp"
  if (/pokemon|ptcg/.test(s)) return "pokemon"
  if (/one ?piece|optcg/.test(s)) return "one_piece"
  if (/riftbound/.test(s)) return "riftbound"
  if (/lorcana/.test(s)) return "lorcana"
  if (/magic|mtg/.test(s)) return "magic"
  return (SEALED_GAMES as readonly string[]).includes(s) ? (s as SealedGame) : null
}

/** Rows for one list, already ordered. PURE. */
export function pickSealedRows(rows: readonly SealedPublicRow[], list: SealedConciergeList): SealedPublicRow[] {
  const withSpread = rows.filter((r) => r.spread_pct != null)
  switch (list) {
    case "above_msrp":
      return withSpread.filter((r) => (r.spread_pct as number) > 0).sort((a, b) => (b.spread_pct as number) - (a.spread_pct as number))
    case "below_msrp":
      return withSpread.filter((r) => (r.spread_pct as number) < 0).sort((a, b) => (a.spread_pct as number) - (b.spread_pct as number))
    case "most_valuable":
      return [...rows].sort((a, b) => b.market_usd - a.market_usd)
    case "moving":
      return rows.filter((r) => r.change_30d_pct != null).sort((a, b) => Math.abs(b.change_30d_pct as number) - Math.abs(a.change_30d_pct as number))
    case "moved_this_week":
      // The board's "Moved this week" view (2026-12-21): its rows already passed the listing-near-market rule.
      return rows.filter((r) => r.change_7d_pct != null && Math.abs(r.change_7d_pct) >= 5).sort((a, b) => Math.abs(b.change_7d_pct as number) - Math.abs(a.change_7d_pct as number))
  }
}

/** The board view that matches each list, so the link opens on the same rows. */
const LIST_SORT: Record<SealedConciergeList, string | null> = { above_msrp: null, below_msrp: "below", most_valuable: "market", moving: "change30", moved_this_week: "change7" }

function rowOut(r: SealedPublicRow) {
  return {
    product: r.name,
    set: r.set,
    type: PRODUCT_TYPE_LABEL[r.product_type as keyof typeof PRODUCT_TYPE_LABEL] ?? r.product_type,
    market_usd: r.market_usd,
    msrp_usd: r.msrp_usd,
    msrp_is_store_standard: r.msrp_standard === true,
    vs_msrp_pct: r.spread_pct,
    change_7d_pct: r.change_7d_pct,
    change_30d_pct: r.change_30d_pct,
    priced_on: r.priced_on,
    released_on: r.released_on,
    preorder: r.preorder,
    tcgplayer_url: r.tcgplayer_url,
    product_page: `/sealed/${r.product_id}`,
  }
}

const HOW_TO_READ =
  "market_usd is TCGplayer's market price (via TCGCSV), read nightly — say 'TCGplayer market price', never RPC FMV. msrp_usd is the launch price, shown only where RPC holds a sourced one; null means none on file, never 'no MSRP'. vs_msrp_pct = market vs that launch price. change_7d_pct / change_30d_pct compare with RPC's own read 7–10 / 30–37 days earlier; null = no read in that window, never 'no change'. The 'moved_this_week' list (moves of 5%+ either way) and the 'moving' list keep only products with a listing within 1.5x their market price (a thin product's market price can jump on one sale). msrp_is_store_standard=true means that MSRP is the Pokémon Center's standard $59.99 ETB price, not read for this product — say so if you quote it. preorder=true means the set is not out yet (released_on): its market_usd is a pre-order price — say so, and never call it above or below MSRP. Report facts only — no buy, sell or 'good deal' call. Link the board page (page_url) for the full list, and a product's own page (product_page: its price history) when one product is the subject."

export async function readSealedForConcierge(
  db: Db,
  opts: { game?: unknown; list?: unknown; limit: number; query?: unknown },
): Promise<string> {
  if (!isSealedBoardPublic()) {
    return JSON.stringify({ status: "unavailable", message: "The sealed-product board is not public right now. Do not quote sealed prices." })
  }
  const limit = Math.min(Math.max(Math.trunc(opts.limit) || 10, 1), 30)
  const list: SealedConciergeList = (SEALED_CONCIERGE_LISTS as readonly string[]).includes(String(opts.list)) ? (opts.list as SealedConciergeList) : "above_msrp"

  const status = await fetchSealedLaunchStatus(db)
  if (!status.ok) return JSON.stringify({ status: "error", message: "The sealed board's game list could not be read. Say it is unavailable right now; quote no prices." })
  const launched = status.launched
  const launchedNames = launched.map((g) => SEALED_GAME_LABEL[g])

  const requested = parseSealedGame(opts.game)
  if (opts.game != null && String(opts.game).trim() && !requested) {
    return JSON.stringify({ status: "unknown_game", message: `RPC's sealed board covers ${launchedNames.join(", ")}. Ask which of these the question means.`, games_on_board: launchedNames })
  }
  if (requested && !launched.includes(requested)) {
    const cov = status.byGame[requested]
    return JSON.stringify({
      status: "not_on_board",
      game: SEALED_GAME_LABEL[requested],
      message: `${SEALED_GAME_LABEL[requested]} is not on RPC's sealed board yet: a game is shown only once RPC holds a sourced launch price (MSRP) for at least 75% of its booster boxes, Elite Trainer Boxes and bundles from the last two years${cov?.share != null ? ` (${SEALED_GAME_LABEL[requested]} is at ${Math.round(cov.share * 100)}%)` : ""}. Say so; do not estimate prices for it.`,
      games_on_board: launchedNames,
    })
  }

  const games = requested ? [requested] : launched
  const perGame = requested ? limit : Math.min(limit, 5)
  const out = []
  for (const g of games) {
    const board = await fetchSealedPublicBoard(g, db, { view: (LIST_SORT[list] ?? "spread") as SealedSort, limit: 100, query: cleanSealedQuery(opts.query) })
    if (!board.ok) return JSON.stringify({ status: "error", message: `The ${SEALED_GAME_LABEL[g]} sealed board could not be read. Say it is unavailable right now; quote no prices.` })
    out.push({
      game: SEALED_GAME_LABEL[g],
      page_url: `/sealed?game=${g}${LIST_SORT[list] ? `&sort=${LIST_SORT[list]}` : ""}`,
      priced_on: board.pricedOn,
      list,
      rows: pickSealedRows(board.rows, list).slice(0, perGame).map(rowOut),
    })
  }
  return JSON.stringify({ status: "ok", boards: out, games_on_board: launchedNames, how_to_read: HOW_TO_READ })
}
