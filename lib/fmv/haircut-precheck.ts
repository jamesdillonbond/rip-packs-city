// Can the thin-sale haircut touch anything in this collection?
//
// fmv_apply_thin_sale_haircut() only ever examines a row whose latest snapshot
// is LOW or ASK_ONLY AND carries a floor price (its FMV must equal that floor).
// To find those rows it streams every snapshot the collection has, twice.
//
// 2026-12-11: Panini's price lane records no floor price on any thin row
// (0 of 35,193 LOW / ASK_ONLY rows in edition_fmv_current), so its leg can
// examine nothing. It still streamed for 37 to 125 s a day, and on 12-10 it
// timed out ahead of Top Shot and the deadline skipped Top Shot's leg. This is
// the cheap question asked first, against the one-row-per-edition table.
//
// THREE answers, never two:
//   true   there is at least one thin row with a floor: run the leg
//   false  the read succeeded and there are none: the leg has nothing to do
//   null   the read failed, answered no number, or the table holds no row for
//          this collection at all: UNKNOWN, so run the leg. A failed read, or a
//          table that does not cover the collection, must never read as
//          "nothing to do".
//
// edition_fmv_current can trail the newest snapshot by its refresh interval.
// A collection that gains its first floor-priced thin row is picked up on the
// run after that refresh; the haircut is idempotent, so nothing is lost.

type CountResult = { count: number | null; error: { message?: string } | null }

type EqBuilder = PromiseLike<CountResult> & {
  in: (col: string, vals: string[]) => {
    not: (col: string, op: string, val: null) => PromiseLike<CountResult>
  }
}

type Db = {
  from: (table: string) => {
    select: (cols: string, opts: { count: "exact"; head: true }) => {
      eq: (col: string, val: string) => EqBuilder
    }
  }
}

import { startDeadline } from "@/lib/analytics/late-deadline"

export const HAIRCUT_THIN_CONFIDENCES = ["LOW", "ASK_ONLY"] as const

/** A successful, finite count, or null. Never a defaulted zero. */
function readCount(r: CountResult | null | undefined): number | null {
  if (!r || r.error) return null
  return typeof r.count === "number" && Number.isFinite(r.count) ? r.count : null
}

/**
 * The whole precheck gets this long. It runs before every leg of a job with a
 * fixed wall, so a hung read here would spend the time it exists to save. Past
 * the bound the answer is UNKNOWN and the leg runs.
 */
export const HAIRCUT_PRECHECK_BOUND_MS = 5_000

export async function hasFloorPricedThinRows(
  db: unknown,
  collectionId: string,
  boundMs: number = HAIRCUT_PRECHECK_BOUND_MS,
): Promise<boolean | null> {
  let stopDeadline = () => {}
  const bound = new Promise<null>((resolve) => {
    stopDeadline = startDeadline(boundMs, () => resolve(null))
  })
  try {
    return await Promise.race([readPrecheck(db, collectionId), bound])
  } finally {
    stopDeadline()
  }
}

async function readPrecheck(db: unknown, collectionId: string): Promise<boolean | null> {
  try {
    const table = () => (db as Db).from("edition_fmv_current").select("edition_id", { count: "exact", head: true })
    // COVERAGE FIRST. edition_fmv_current holds no row at all for some
    // collections (Pinnacle, MFL, Ballerz on 12-11). Zero thin rows in a table
    // that does not cover the collection says nothing about its snapshots, so
    // that is UNKNOWN, not "nothing to do".
    const total = readCount(await table().eq("collection_id", collectionId))
    if (total === null || total === 0) return null
    const thin = readCount(
      await table()
        .eq("collection_id", collectionId)
        .in("confidence", [...HAIRCUT_THIN_CONFIDENCES])
        .not("floor_price_usd", "is", null),
    )
    if (thin === null) return null
    return thin > 0
  } catch {
    return null
  }
}
