// lib/flow-items/mfl-listings-kept.ts
//
// The MFL Market's "Listed under what similar Players sold for" panel, kept
// between renders.
//
// WHY (2026-12-26). The panel is two database functions: get_mfl_listings_status
// (is there a recent complete read of MFL's marketplace) and, when there is,
// get_mfl_listing_board_v2 (the rows). /mfl/market ran both on EVERY render.
// pg_stat_statements, 08-11 to 10:54 PM PT 12-26: 21,952 and 21,834 calls,
// 7,118 and 43,282 blocks a call, the board 828 ms on average and 18.7 s at
// worst. The page is rendered about 280 times an hour (the Player list's call
// count went 18,739 -> 21,939 between 11:20 AM and 10:54 PM PT), nearly all by
// crawlers following the "Other CB Players rated 55" link that every Player page
// carries. That link sets the Player list's filters and none of this panel's, so
// those renders all ask this panel the SAME question and got it re-read each time.
//
// And the board was read only AFTER the Player list had answered. When that list
// ran past its 8 s limit (docs/pending-sql/20261226-mfl-player-catalog-rating-range.sql
// is the fix for the list itself; it waits for Trevor's word) the board started
// 8 s late on a database that was busy, ran past its own 8 s, and the visitor
// waited 16 s for two panels that both said "couldn't load": 4 such pairs in the
// 6 hours to 10:30 PM PT. The page now starts this panel alongside the list.
//
// WHAT CHANGES WHAT THE PANEL SAYS, and why keeping it is honest:
//   - a new complete read of MFL's marketplace: twice a day. The panel's foot
//     gives that read's time ("Read from MFL's marketplace 5h ago") and says a
//     listing can sell or be taken down before the next one;
//   - a listed Player selling: the function leaves sold listings out when it runs;
//   - the price ranges: sales of the last 30 days.
// So an answer read ten minutes ago differs from one read now by the listings
// sold in those ten minutes. The foot now also says when the list was read
// ("List read 7m ago"), so a kept one never passes as new.
//
// ONE ANSWER, NOT TWO. The status and the rows are kept TOGETHER, read in one
// go. Kept apart, a status refreshed after a new marketplace read could sit above
// rows from the read before it, and the foot would give the new read's time for
// the old read's rows.
//
// A CLOSED SET OF KEYS (lib/analytics/kept-read.ts, "KEYS"): the two age views
// the panel's own toggle offers, with no rating filter. Anything else (a rating
// range from the panel's form, another age typed into the address) is read
// directly, as before, and is not kept.
//
// WHAT A VISITOR GETS:
//   - an answer read in the last LISTINGS_MAX_AGE_MS: served at once. Past
//     LISTINGS_KEEP_SECONDS a fresh read starts behind the request for the next
//     visitor; if that read fails the kept answer stays;
//   - an older answer: the request waits for a fresh read. If that fails and the
//     kept answer is no older than LISTINGS_LAST_ANSWER_MS, the visitor gets the
//     kept answer with its own time and the failure is logged at error level;
//   - nothing kept, or only an older answer: "couldn't load", as before, and ONE
//     line that says so ("listings not shown"). Count that line, not the read's
//     own failure line, which is also written when a refresh fails behind a request.
//
// "IS THE MARKETPLACE READ RECENT" IS RE-DECIDED WHEN THE ANSWER IS SERVED. The
// function answers it against the clock at read time. A kept answer could
// otherwise call a 31-hour-old read recent for as long as it is kept.

import { keptReader } from "@/lib/analytics/kept-read"
import {
  LISTINGS_MAX_AGE_HOURS,
  LISTING_BOARD_DEFAULT_MAX_AGE,
  readListingBoard,
  readListingsStatus,
  type ListingBoardRow,
  type ListingsStatus,
  type Read,
} from "@/lib/flow-items/read"

// 2026-12-28: half an hour, was ten minutes. The board reads about 43,000 blocks, and refreshing it six times an
// hour logged 114 errors on /mfl/market in 23 hours while no visitor was refused ("listings not shown": 0). The
// marketplace itself is read twice a day, and the foot prints when the list was read.
export const LISTINGS_KEEP_SECONDS = 1800
export const LISTINGS_MAX_AGE_MS = 60 * 60_000
export const LISTINGS_LAST_ANSWER_MS = 6 * 60 * 60_000
/**
 * 2027-01-01: how long a kept read waits. It runs behind the request while a kept answer is served, twice an hour, and
 * finds its pages gone from memory: 12 calls in the 24 h to 2:30 PM PT took 8.3 to 12.1 s and DID answer, after
 * the page's own 8 s limit had thrown that answer away. A query outside the two kept views keeps the 8 s.
 */
export const LISTINGS_KEPT_READ_MS = 15_000
/** The rows the Market asks for, kept or not. */
export const LISTINGS_ROWS = 50

const LABEL = "flow-items/mfl-listings"

/** The two views the panel's age toggle offers. Nothing else is kept. */
export type ListingsKey = "default-age" | "every-age"
const maxAgeOf = (key: ListingsKey): number | null => (key === "every-age" ? null : LISTING_BOARD_DEFAULT_MAX_AGE)

export interface MflListingsQuery {
  minOverall: number | null
  maxOverall: number | null
  /** null = every age. */
  maxAge: number | null
}

export interface MflListings {
  status: Read<ListingsStatus>
  /** null when there is no recent marketplace read to list from (the status says which). */
  board: Read<{ rows: ListingBoardRow[]; matched: number }> | null
  /** When a kept answer was read; null for one read for this request alone. */
  readAt: string | null
}

/** The kept key for a query, or null when the query is not one of the two kept views. */
export function listingsKeyFor(q: MflListingsQuery): ListingsKey | null {
  if (q.minOverall !== null || q.maxOverall !== null) return null
  if (q.maxAge === null) return "every-age"
  return q.maxAge === LISTING_BOARD_DEFAULT_MAX_AGE ? "default-age" : null
}

interface KeptListings {
  status: ListingsStatus
  board: { rows: ListingBoardRow[]; matched: number } | null
  readAt: number
}

/** `key` only ever comes from listingsKeyFor: one of the two views. */
async function readListingsOrThrow(key: string): Promise<KeptListings> {
  const st = await readListingsStatus(LISTINGS_KEPT_READ_MS)
  if (!st.ok) throw new Error(st.error)
  if (!st.value.walkIsRecent) return { status: st.value, board: null, readAt: Date.now() }
  const b = await readListingBoard({ minOverall: null, maxOverall: null, maxAge: maxAgeOf(key as ListingsKey), limit: LISTINGS_ROWS }, LISTINGS_KEPT_READ_MS)
  if (!b.ok) throw new Error(b.error)
  return { status: st.value, board: b.value, readAt: Date.now() }
}

const keptListings = keptReader<KeptListings>({
  // Bump when ListingsStatus or ListingBoardRow changes shape: nothing else retires a kept copy.
  cacheKey: "mfl-listings-v1",
  label: LABEL,
  keepSeconds: LISTINGS_KEEP_SECONDS,
  maxAgeMs: LISTINGS_MAX_AGE_MS,
  lastAnswerMs: LISTINGS_LAST_ANSWER_MS,
  read: readListingsOrThrow,
  readAtMs: (v) => (v && typeof v.readAt === "number" && Number.isFinite(v.readAt) ? v.readAt : null),
})

/** The status as it stands NOW: a marketplace read that has aged past the limit since the answer was kept is not recent. */
export function statusAsOf(st: ListingsStatus, nowMs: number): ListingsStatus {
  if (!st.walkIsRecent) return st
  const finished = st.walkFinishedAt ? Date.parse(st.walkFinishedAt) : NaN
  if (Number.isFinite(finished) && nowMs - finished <= LISTINGS_MAX_AGE_HOURS * 3_600_000) return st
  return { walkFinishedAt: st.walkFinishedAt, walkIsRecent: false, open: null, openWithAge: null }
}

/**
 * The Market's listings panel: the marketplace-read status and, when that read is recent, the rows.
 * One of the two kept views is served from the keep; any other query is read for this request alone.
 */
export async function readMflListings(q: MflListingsQuery): Promise<MflListings> {
  const key = listingsKeyFor(q)
  if (key === null) {
    const status = await readListingsStatus()
    // The board is read only when there is a current census to read it from.
    const board = status.ok && status.value.walkIsRecent
      ? await readListingBoard({ minOverall: q.minOverall, maxOverall: q.maxOverall, maxAge: q.maxAge, limit: LISTINGS_ROWS })
      : null
    return { status, board, readAt: null }
  }
  try {
    const k = await keptListings(key)
    const status = statusAsOf(k.status, Date.now())
    return {
      status: { ok: true, value: status },
      board: status.walkIsRecent && k.board ? { ok: true, value: k.board } : null,
      readAt: new Date(k.readAt).toISOString(),
    }
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    // The ONE line that means a visitor was shown "couldn't load" for this panel.
    console.error(`[${LABEL}] listings not shown (${key}): no answer kept within ${LISTINGS_LAST_ANSWER_MS / 3_600_000} h (${error})`)
    return { status: { ok: false, error }, board: null, readAt: null }
  }
}
