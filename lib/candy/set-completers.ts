// lib/candy/set-completers.ts
//
// Candy "Closest to Completing" (2026-12-11) — the Candy twin of Panini's set-page section, read from
// candy_set_completers (migration 20261212020044, rebuilt daily at 3:23 AM PT by pg_cron rpc-candy-set-completers
// as cron_heavy).
//
// What a slot means: one PLAYER in the set (editions.player_id) — a Rainbow or Gold printing of a player fills
// the same slot as the standard one, the rule /api/candy-set-progress uses. Only sets with ≥ 5 players and
// ≤ 10 % player-less editions are ranked (DC comics and the Play of the Day sets whose editions carry no player
// are left out, computed in SQL).
//
// Holders come from Candy's full on-chain census of every wallet, minus Candy's own wallets (sealed-pack
// treasury, unsold stock, ICON-buyback wallets) and Magic Eden's listing escrow (a listed card counts for its
// seller). So counts are exact as of the census's last lap, not floors.
//
// HONESTY: a failed read returns null (the section says "couldn't load", never "nobody holds it"); an empty
// read on a table that has never been built says nothing about the set; a row missing a key or count is
// dropped, never rendered as zeros.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

export interface CandySetLeader {
  owner: string
  owned: number
}

export interface CandySetCompleterRow {
  set_id: string
  set_name: string
  players: number
  holders: number
  completers: number
  one_away: number
  leaders: CandySetLeader[]
  computed_at: string | null
}

export interface CandySetCompletion {
  rows: CandySetCompleterRow[]
  /** false = the table has never been filled, so an empty `rows` says nothing about this set. */
  built: boolean
}

const SELECT = "set_id,set_name,players,holders,completers,one_away,leaders,computed_at"

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec => (v && typeof v === "object" ? (v as Rec) : {})

function int(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN
  return Number.isFinite(n) ? Math.trunc(n) : null
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null
}

export function parseCandyLeaders(v: unknown): CandySetLeader[] {
  if (!Array.isArray(v)) return []
  const out: CandySetLeader[] = []
  for (const x of v) {
    const owner = str(rec(x).owner)
    const owned = int(rec(x).owned)
    if (owner && owned != null && owned > 0) out.push({ owner, owned })
  }
  return out
}

/** One DB row → a section row, or null when a key or count is missing (never coerced to 0). */
export function toCandySetCompleterRow(raw: unknown): CandySetCompleterRow | null {
  const r = rec(raw)
  const set_id = str(r.set_id)
  const set_name = str(r.set_name)
  const players = int(r.players)
  const holders = int(r.holders)
  const completers = int(r.completers)
  const one_away = int(r.one_away)
  if (!set_id || !set_name || players == null || holders == null || completers == null || one_away == null) return null
  return { set_id, set_name, players, holders, completers, one_away, leaders: parseCandyLeaders(r.leaders), computed_at: str(r.computed_at) }
}

/** The completion row(s) for one Candy set page, by set name. Null on a failed read. */
export async function fetchCandySetCompletionForSet(db: Db, setNames: string[]): Promise<CandySetCompletion | null> {
  const names = [...new Set(setNames.filter((n) => typeof n === "string" && n.trim() !== ""))]
  if (names.length === 0) return { rows: [], built: true }
  try {
    const { data, error } = await db
      .from("candy_set_completers")
      .select(SELECT)
      .in("set_name", names)
      .order("holders", { ascending: false })
      .order("set_id", { ascending: true })
      .limit(20)
    if (error) {
      console.error("[candy-set-completion]", error.message)
      return null
    }
    const rows = ((data ?? []) as unknown[]).map(toCandySetCompleterRow).filter((r): r is CandySetCompleterRow => r !== null)
    if (rows.length > 0) return { rows, built: true }
    // No row for this set: a statement about the set only once the table has been built at all.
    const { count, error: cErr } = await db.from("candy_set_completers").select("set_id", { count: "exact", head: true })
    if (cErr || typeof count !== "number") {
      console.error("[candy-set-completion] built check", cErr?.message ?? "no count")
      return null
    }
    return { rows, built: count > 0 }
  } catch (e) {
    console.error("[candy-set-completion] threw", e instanceof Error ? e.message : String(e))
    return null
  }
}

// ── The board (/insights/candy-set-completers, 2026-12-11) ───────────────────────────────────────────────────

export const CANDY_SET_COMPLETERS_METHOD =
  "A set is one Candy set and a slot is one player in it: any printing of that player (Standard, Rainbow, Gold) fills it. A collector completes the set by holding a card of every player. Holders come from Candy's on-chain census of every wallet, minus Candy's own wallets (unsold stock, sealed packs, cards bought back) and Magic Eden's listing escrow (a listed card counts for its seller), so counts are exact as of the census, not estimates. Sets with fewer than 5 players, or whose cards mostly name no player, are left out. Rebuilt daily."

export interface CandySetCompletersPayload {
  rows: CandySetCompleterRow[]
  computedAt: string | null
}

export const EMPTY_CANDY_SET_COMPLETERS: CandySetCompletersPayload = { rows: [], computedAt: null }

/**
 * The Candy set page's slug for a set name — the same rule get_candy_property_board uses in SQL:
 * regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g').
 */
export function candySetSlug(setName: string): string {
  return setName.toLowerCase().replace(/[^a-z0-9]+/g, "-")
}

/** Every ranked Candy set (a few dozen), most completers first. Throws on a failed read. */
export async function fetchCandySetCompleters(db: Db): Promise<CandySetCompletersPayload> {
  const { data, error } = await db
    .from("candy_set_completers")
    .select(SELECT)
    .order("completers", { ascending: false })
    .order("one_away", { ascending: false })
    .order("holders", { ascending: false })
    .order("set_id", { ascending: true })
    .limit(500)
  if (error) throw new Error(`candy_set_completers: ${error.message}`)
  const rows = ((data ?? []) as unknown[]).map(toCandySetCompleterRow).filter((r): r is CandySetCompleterRow => r !== null)
  return { rows, computedAt: rows[0]?.computed_at ?? null }
}
