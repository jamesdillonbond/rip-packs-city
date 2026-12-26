// lib/candy/stored-market-board.ts
//
// Which relation the Candy market board is read from (2026-12-11).
//
// `candy_market_board` is a view that builds every active listing before the
// route's sort can cut to 500 rows: ~63k buffers per request (one
// wallet_moments_cache probe per listing for its serial, the newest snapshot
// per edition, the median of every Candy sale). Warm that is under a second.
// COLD it is not: the first request after a quiet spell answered 503 at the
// 8 s bound on 12-10 10 PM PT and again on 12-11 7:24 AM PT.
//
// `mv_candy_market_board` is the SAME rows (`SELECT * FROM candy_market_board`),
// stored and refreshed hourly at :31 by pg_cron job
// `rpc-candy-market-board-stored`. Migrations 20261211152643 (the copy) and
// 20261211153708 (hourly: a refresh re-reads ~81k buffers, and the listing
// book underneath is swept 3-hourly, so a 15-minute copy outran its source).
//
// ⚠ A stored copy can go stale without failing — the refresh can stop while
// the rows keep answering. `mv_candy_market_board_stamp` is one row holding the
// time of the last refresh, moved in the same transaction as the board. The
// stored copy is used ONLY while that stamp is readable and under
// CANDY_STORED_BOARD_MAX_AGE_MS old. A missing, unreadable, malformed, old or
// future stamp all answer "live": the worst case is the view, as before — never
// a stale board served as the market.

// A stamp read that fails answers "live", the heavier read; until 2026-12-26 nothing recorded that it had
// (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead as boundedRead } from "@/lib/api/logged-bounded-read"

export const CANDY_LIVE_BOARD = "candy_market_board"
export const CANDY_STORED_BOARD = "mv_candy_market_board"
export const CANDY_STORED_BOARD_STAMP = "mv_candy_market_board_stamp"

/** One missed hourly refresh, plus the time a refresh takes. */
export const CANDY_STORED_BOARD_MAX_AGE_MS = 90 * 60_000
/** The stamp is one row; if it cannot answer in this long, do not wait for it. */
export const CANDY_STORED_BOARD_STAMP_TIMEOUT_MS = 2_000
/** Clock skew allowed between the database's now() and this server's. */
const FUTURE_TOLERANCE_MS = 60_000

/** True only for a parseable refresh time that is recent and not in the future. */
export function candyStoredBoardFresh(refreshedAt: unknown, nowMs: number): boolean {
  if (typeof refreshedAt !== "string" || refreshedAt.length === 0) return false
  const t = Date.parse(refreshedAt)
  if (!Number.isFinite(t)) return false
  const age = nowMs - t
  return age >= -FUTURE_TOLERANCE_MS && age < CANDY_STORED_BOARD_MAX_AGE_MS
}

export interface CandyBoardSource {
  /** Relation to read for the whole board. */
  table: typeof CANDY_LIVE_BOARD | typeof CANDY_STORED_BOARD
  /** Function to call for one brand's rows (`{ p_slug }`). */
  propertyRpc: "candy_market_board_for_property" | "candy_market_board_stored_for_property"
  /**
   * Relation the "# Listed" count per edition is read from. The view rebuilds the
   * newest snapshot of every Candy edition however few are asked for: 31,660
   * buffers per request, 3 to 4 s cold (measured 12-11 8 AM PT). Its stored copy
   * is refreshed in the same transaction as the board, so it shares the stamp.
   */
  listedCountTable: "candy_listing_floor" | "mv_candy_listing_floor"
  stored: boolean
}

export const CANDY_LIVE_SOURCE: CandyBoardSource = {
  table: CANDY_LIVE_BOARD,
  propertyRpc: "candy_market_board_for_property",
  listedCountTable: "candy_listing_floor",
  stored: false,
}
export const CANDY_STORED_SOURCE: CandyBoardSource = {
  table: CANDY_STORED_BOARD,
  propertyRpc: "candy_market_board_stored_for_property",
  listedCountTable: "mv_candy_listing_floor",
  stored: true,
}

/** Reads the stamp and answers which board to read. Never throws; any doubt is "live". */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function candyMarketBoardSource(db: any, nowMs: number = Date.now()): Promise<CandyBoardSource> {
  try {
    const { data, error } = await boundedRead(
      db.from(CANDY_STORED_BOARD_STAMP).select("refreshed_at").limit(1),
      "api/market/candy_board_stamp",
      CANDY_STORED_BOARD_STAMP_TIMEOUT_MS,
    )
    if (error) return CANDY_LIVE_SOURCE
    const row = Array.isArray(data) ? data[0] : null
    return candyStoredBoardFresh(row?.refreshed_at, nowMs) ? CANDY_STORED_SOURCE : CANDY_LIVE_SOURCE
  } catch {
    return CANDY_LIVE_SOURCE
  }
}
