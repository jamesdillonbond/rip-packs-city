// lib/insights/panini-set-completers.ts
//
// Panini Set Completers (2026-12-11) — the Panini twin of Top Shot's /insights/set-completers, read from
// panini_set_completers (migration 20261212002349, rebuilt daily at 3:11 AM PT by pg_cron
// rpc-panini-set-completers as cron_heavy).
//
// What a "set" and a "card" mean here: a Panini set page is one (product, set name) pair, and the set name
// already carries the parallel ("Phenomenon Prizms Orange"), so a card in a set is one PLAYER in it. A
// collector completes the set by holding at least one card of every player. Owners are Panini usernames
// read from Panini's own serial pages (panini_card_serials) — the census the Top Fans tables use.
//
// HONESTY
//   · Every count is a FLOOR: a serial the walk has not read cannot add to a holder's count, so the UI says
//     "at least" and never "only N collectors".
//   · A failed read THROWS (the page turns it into "couldn't load", never an empty board); a row missing its
//     keys is dropped, never rendered as zeros.
//   · Sets with fewer than 5 players are not ranked (computed in SQL).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

export const PANINI_SET_COMPLETERS_LIMIT = 300

export const PANINI_SET_COMPLETERS_METHOD =
  "A set is one product's set name (the name carries the parallel), and a card is one player in it. A collector completes the set by holding at least one card of every player. Holders are Panini usernames read from Panini's own serial pages, so every count is at least what is shown. Sets with fewer than 5 players are left out. Rebuilt daily."

export interface PaniniSetLeader {
  owner: string
  owned: number
}

export interface PaniniSetCompleterRow {
  product_set_id: number
  set_name: string
  set_slug: string | null
  product_name: string | null
  sport: string | null
  cards: number
  holders: number
  completers: number
  one_away: number
  leaders: PaniniSetLeader[]
}

export interface PaniniSetCompletersPayload {
  rows: PaniniSetCompleterRow[]
  computedAt: string | null
  /** Sets on the full table (the board shows the top PANINI_SET_COMPLETERS_LIMIT). */
  setsTotal: number | null
}

export const EMPTY_PANINI_SET_COMPLETERS: PaniniSetCompletersPayload = { rows: [], computedAt: null, setsTotal: null }

const SELECT = "product_set_id,set_name,set_slug,product_name,sport,cards,holders,completers,one_away,leaders,computed_at"

function int(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN
  return Number.isFinite(n) ? Math.trunc(n) : null
}

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec => (v && typeof v === "object" ? (v as Rec) : {})

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null
}

export function parseLeaders(v: unknown): PaniniSetLeader[] {
  if (!Array.isArray(v)) return []
  const out: PaniniSetLeader[] = []
  for (const x of v) {
    const owner = str(rec(x).owner)
    const owned = int(rec(x).owned)
    if (owner && owned != null && owned > 0) out.push({ owner, owned })
  }
  return out
}

/** One DB row → a board row, or null when a key or count is missing (never coerced to 0). */
export function toPaniniSetCompleterRow(raw: unknown): PaniniSetCompleterRow | null {
  const r = rec(raw)
  const product_set_id = int(r.product_set_id)
  const set_name = str(r.set_name)
  const cards = int(r.cards)
  const holders = int(r.holders)
  const completers = int(r.completers)
  const one_away = int(r.one_away)
  if (product_set_id == null || !set_name || cards == null || holders == null || completers == null || one_away == null) return null
  return {
    product_set_id,
    set_name,
    set_slug: str(r.set_slug),
    product_name: str(r.product_name),
    sport: str(r.sport),
    cards,
    holders,
    completers,
    one_away,
    leaders: parseLeaders(r.leaders),
  }
}

/** The board: sets ranked by completers, then collectors one card away, then holders. Throws on a failed read. */
export async function fetchPaniniSetCompleters(
  db: Db,
  limit = PANINI_SET_COMPLETERS_LIMIT,
  filters: { set?: string | null; sport?: string | null } = {},
): Promise<PaniniSetCompletersPayload> {
  let q = db.from("panini_set_completers").select(SELECT, { count: "exact" })
  // 2026-12-11 evening: optional filters (concierge + JSON twin). A set filter matches the set name OR the product name,
  // partial and case-insensitive; characters that are wildcards or `or()` syntax are dropped from the input.
  const set = (filters.set ?? "").replace(/[%_,()"\\*]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80)
  if (set) q = q.or(`set_name.ilike.%${set}%,product_name.ilike.%${set}%`)
  const sport = filters.sport?.trim().slice(0, 40)
  if (sport) q = q.eq("sport", sport)
  const { data, error, count } = await q
    .order("completers", { ascending: false })
    .order("one_away", { ascending: false })
    .order("holders", { ascending: false })
    .order("product_set_id", { ascending: true })
    .order("set_name", { ascending: true })
    .limit(Math.min(Math.max(1, limit), 1000))
  if (error) throw new Error(`panini_set_completers: ${error.message}`)
  const raw = (data ?? []) as unknown[]
  const rows = raw.map(toPaniniSetCompleterRow).filter((r): r is PaniniSetCompleterRow => r !== null)
  const computedAt = raw.length > 0 ? str(rec(raw[0]).computed_at) : null
  return { rows, computedAt, setsTotal: typeof count === "number" ? count : null }
}

/**
 * The completion rows for one set page: one row per product carrying these set names. A product's own set page
 * passes its product name (the `sets` row is keyed by uuid, the table by Panini's product id, and the product
 * name is what both carry), so only that product's rows come back. Returns null on a failed read — the section
 * says "couldn't load", never "nobody holds this set".
 */
export interface PaniniSetCompletion {
  rows: PaniniSetCompleterRow[]
  /** false = the table has never been filled, so an empty `rows` says nothing about this set. */
  built: boolean
}

export async function fetchPaniniSetCompletionForSet(
  db: Db,
  setNames: string[],
  productName: string | null,
): Promise<PaniniSetCompletion | null> {
  const names = [...new Set(setNames.filter((n) => typeof n === "string" && n.trim() !== ""))]
  if (names.length === 0) return { rows: [], built: true }
  try {
    let q = db.from("panini_set_completers").select(SELECT).in("set_name", names)
    if (productName) q = q.eq("product_name", productName)
    const { data, error } = await q.order("holders", { ascending: false }).order("product_set_id", { ascending: true }).limit(50)
    if (error) {
      console.error("[panini-set-completion]", error.message)
      return null
    }
    const rows = ((data ?? []) as unknown[]).map(toPaniniSetCompleterRow).filter((r): r is PaniniSetCompleterRow => r !== null)
    if (rows.length > 0) return { rows, built: true }
    // No row for this set: only a statement about the set once the table has been built at all.
    const { count, error: cErr } = await db.from("panini_set_completers").select("product_set_id", { count: "exact", head: true })
    if (cErr || typeof count !== "number") {
      console.error("[panini-set-completion] built check", cErr?.message ?? "no count")
      return null
    }
    return { rows, built: count > 0 }
  } catch (e) {
    console.error("[panini-set-completion] threw", e instanceof Error ? e.message : String(e))
    return null
  }
}

/** A collector's Panini Collection tab, by username. */
/** A product's set-completion summary (product pages, 2026-12-11 evening). */
export interface PaniniProductSetCompletion {
  /** The product's most-completed sets (completers, then holders), up to the limit. */
  rows: PaniniSetCompleterRow[]
  /** Sets of this product that are ranked (5+ players with a holder). */
  setsRanked: number
  /** Of those, sets with at least one completer. */
  setsWithCompleter: number
  /** false = the table has never been filled, so zeros say nothing about this product. */
  built: boolean
}

/**
 * The product page's "Set Completion" summary. Three reads on a ~2k-row table. null = a read failed (the section says
 * so, never "no sets completed").
 */
export async function fetchPaniniSetCompletionForProduct(db: Db, productName: string, limit = 6): Promise<PaniniProductSetCompletion | null> {
  if (!productName.trim()) return { rows: [], setsRanked: 0, setsWithCompleter: 0, built: true }
  try {
    const [rowsRes, rankedRes, withRes] = await Promise.all([
      db.from("panini_set_completers").select(SELECT).eq("product_name", productName)
        .order("completers", { ascending: false }).order("holders", { ascending: false }).order("set_name", { ascending: true }).limit(limit),
      db.from("panini_set_completers").select("product_set_id", { count: "exact", head: true }).eq("product_name", productName),
      db.from("panini_set_completers").select("product_set_id", { count: "exact", head: true }).eq("product_name", productName).gt("completers", 0),
    ])
    const err = rowsRes.error || rankedRes.error || withRes.error
    if (err || typeof rankedRes.count !== "number" || typeof withRes.count !== "number") {
      console.error("[panini-product-set-completion]", err?.message ?? "no count")
      return null
    }
    const rows = ((rowsRes.data ?? []) as unknown[]).map(toPaniniSetCompleterRow).filter((r): r is PaniniSetCompleterRow => r !== null)
    if (rankedRes.count > 0) return { rows, setsRanked: rankedRes.count, setsWithCompleter: withRes.count, built: true }
    const { count, error: cErr } = await db.from("panini_set_completers").select("product_set_id", { count: "exact", head: true })
    if (cErr || typeof count !== "number") {
      console.error("[panini-product-set-completion] built check", cErr?.message ?? "no count")
      return null
    }
    return { rows: [], setsRanked: 0, setsWithCompleter: 0, built: count > 0 }
  } catch (e) {
    console.error("[panini-product-set-completion] threw", e instanceof Error ? e.message : String(e))
    return null
  }
}

export { paniniCollectorHref } from "@/lib/insights/panini-collector-href"
