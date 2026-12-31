// lib/insights/trophy-last-sales.ts
//
// The last sale of each 1-of-1 on the Trophy Room board. A 1-of-1's value is often an asking price; what the one copy
// actually sold for, and when, sits beside it (2026-12-24: LaMelo Ball Holo Icon read $9.0k; it last sold for $1,600
// in February).
//
// Only 1-of-1s: a sale of an edition with one copy is a sale of THAT copy, so no serial or printing question arises.
//
// ABSENCE IS NOT A CLAIM. A row with no sale here gets NULLs and the tile prints nothing; it never says "never sold".
// `ok:false` = the read failed or came back incomplete, and then NO row carries a sale.
//
// NOT HERE, ON PURPOSE: "still in a pack". Measured 2026-12-24 for Top Shot's 603 1-of-1s: 34 sit with Top Shot's own
// accounts in topshot_ownership, but every one of those rows dates from July and 13 of the 34 are on file in a wallet
// since; and 63 that a collector holds still carry a weight above 0 in a pack's pool. Neither source can say it.

import { startDeadline } from "@/lib/analytics/late-deadline"
import { supabaseAdmin } from "@/lib/supabase"
import { readPinnacleOneOfOnes } from "@/lib/insights/pinnacle-one-of-ones"
import { PINNACLE_TROPHY_COLLECTION } from "@/lib/insights/trophy-collections"

/** Collections whose sales reach `sales_market`. Pinnacle's are read by lib/insights/pinnacle-one-of-ones.ts; Panini and
 *  Candy keep theirs elsewhere or have none here. */
const SALE_COLLECTIONS: ReadonlySet<string> = new Set(["nba_top_shot", "nfl_all_day", "laliga_golazos", "ufc_strike"])

/** `sales` is partitioned by year. The earliest 1-of-1 sale on file is 2023-01-20, so older partitions are not read. */
const SINCE = "2023-01-01T00:00:00Z"
const CHUNK = 100
/** PostgREST returns at most this many rows; a full page may be missing an edition's newest sale. */
const PAGE = 1000
export const LAST_SALES_BUDGET_MS = 5000

type BoardRow = Record<string, unknown>
export type WithLastSale<T> = T & { last_sale_usd: number | null; last_sale_at: string | null; not_pulled: boolean | null }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

/**
 * ⚠ `collection` + `serial_number = 1` are what make this read cheap, not a narrowing: a 1-of-1's only copy is #1 (257 of
 * 257 sales on file, 2026-12-24), and together they match the small partial index idx_sales_<year>_serial1. By edition
 * alone the same read took ~7 s and missed its budget on every filtered view the first hour it was live; with them, 50 ms.
 */
async function readSales(db: Db, idsByCollection: Map<string, string[]>): Promise<Map<string, { usd: number; at: string }> | null> {
  const chunks: Array<{ collection: string; ids: string[] }> = []
  for (const [collection, ids] of idsByCollection)
    for (let i = 0; i < ids.length; i += CHUNK) chunks.push({ collection, ids: ids.slice(i, i + CHUNK) })
  const answers = await Promise.all(
    chunks.map((c) =>
      db
        .from("sales_market")
        .select("edition_id, price_usd, sold_at")
        .eq("collection", c.collection)
        .eq("serial_number", 1)
        .in("edition_id", c.ids)
        .gte("sold_at", SINCE)
        .gt("price_usd", 0)
        .order("sold_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(PAGE),
    ),
  )
  const last = new Map<string, { usd: number; at: string }>()
  for (const { data, error } of answers) {
    if (error || !Array.isArray(data) || data.length >= PAGE) {
      console.error("[insights/trophies] last sales", error?.message ?? `incomplete read (${data?.length ?? "no"} rows)`)
      return null
    }
    for (const s of data as Array<{ edition_id: string; price_usd: number | string; sold_at: string }>) {
      // Newest first, so the first sale seen for an edition is its last.
      if (!last.has(s.edition_id)) last.set(s.edition_id, { usd: Number(s.price_usd), at: s.sold_at })
    }
  }
  return last
}

/** Adds last_sale_usd / last_sale_at to every row. Never throws and never fails the board; it has its own time budget, so
 *  call it AFTER the board read, not inside the board's. */
export async function withLastSales<T extends BoardRow>(
  rows: T[],
  db: Db = supabaseAdmin,
  budgetMs: number = LAST_SALES_BUDGET_MS,
): Promise<{ rows: WithLastSale<T>[]; ok: boolean }> {
  const ids = new Map<string, string[]>()
  const pins: string[] = []
  for (const r of rows) {
    const c = String(r.collection)
    if (r.is_one_of_one === true && c === PINNACLE_TROPHY_COLLECTION && typeof r.edition_id === "string") pins.push(r.edition_id)
    if (r.is_one_of_one !== true || !SALE_COLLECTIONS.has(c) || typeof r.edition_id !== "string") continue
    const list = ids.get(c)
    if (list) list.push(r.edition_id)
    else ids.set(c, [r.edition_id])
  }
  const blank = () => rows.map((r) => ({ ...r, last_sale_usd: null, last_sale_at: null, not_pulled: null }))
  if (ids.size === 0 && pins.length === 0) return { rows: blank(), ok: true }
  let stopDeadline = () => {}
  try {
    const last = await Promise.race([
      Promise.all([readSales(db, ids), readPinnacleOneOfOnes(db, pins)]),
      new Promise<null>((resolve) => {
        stopDeadline = startDeadline(budgetMs, () => {
          console.error(`[insights/trophies] last sales over ${budgetMs} ms`)
          resolve(null)
        })
      }),
    ])
    if (!last || !last[0] || !last[1]) return { rows: blank(), ok: false }
    const [sold, pinnacle] = [last[0], last[1]]
    return {
      rows: rows.map((r) => {
        const pin = r.collection === PINNACLE_TROPHY_COLLECTION ? pinnacle.get(String(r.edition_id)) : undefined
        const s = pin ?? sold.get(String(r.edition_id))
        return { ...r, last_sale_usd: s?.usd ?? null, last_sale_at: s?.at ?? null, not_pulled: pin?.not_pulled ?? null }
      }),
      ok: true,
    }
  } catch (e) {
    console.error("[insights/trophies] last sales", e instanceof Error ? e.message : e)
    return { rows: blank(), ok: false }
  } finally {
    stopDeadline()
  }
}
