// lib/topshot/set-completers.ts
//
// Top Shot "Closest to Completing" (2026-12-11) — the Top Shot twin of the Panini and Candy set-page sections, read
// from topshot_set_completers (migrations 20261212024248 + 20261212024405, rebuilt daily at 3:29 AM PT by pg_cron
// rpc-topshot-set-completers as cron_heavy).
//
// What a slot means: one BASE play in the on-chain set (parallels ignored) — Top Shot's own completion rule.
// Only sets the ownership index can answer are ranked: ≥ 5 base plays, every play census-indexed, ≥ 90 % of the
// circulation walked. Holders are collapsed per parent/child Dapper account and Dapper's system accounts are left
// out. Counts are FLOORS (a copy the walk has not read cannot add to a holder), and the copy says "at least".
//
// HONESTY: a failed read returns null (the section says "couldn't load", never "nobody holds it"); an empty read on a
// table that has never been built says nothing about the set; an empty read on a built table means the set is not
// ranked (not enough of it is indexed) and says that — never "nobody is completing it". A row missing a key or count
// is dropped, never rendered as zeros.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

export interface TopShotSetLeader {
  owner: string
  owned: number
  username: string | null
}

export interface TopShotSetCompleterRow {
  set_id_onchain: number
  set_name: string
  series: number | null
  plays: number
  holders: number
  completers: number
  one_away: number
  walked_share: number | null
  leaders: TopShotSetLeader[]
  computed_at: string | null
}

export interface TopShotSetCompletion {
  rows: TopShotSetCompleterRow[]
  /** false = the table has never been filled, so an empty `rows` says nothing about this set. */
  built: boolean
}

const SELECT = "set_id_onchain,set_name,series,plays,holders,completers,one_away,walked_share,leaders,computed_at"

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec => (v && typeof v === "object" ? (v as Rec) : {})

function int(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN
  return Number.isFinite(n) ? Math.trunc(n) : null
}
function dec(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}
function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null
}

export function parseTopShotLeaders(v: unknown): TopShotSetLeader[] {
  if (!Array.isArray(v)) return []
  const out: TopShotSetLeader[] = []
  for (const x of v) {
    const owner = str(rec(x).owner)
    const owned = int(rec(x).owned)
    if (owner && owned != null && owned > 0) out.push({ owner, owned, username: str(rec(x).username) })
  }
  return out
}

/** One DB row → a section row, or null when a key or count is missing (never coerced to 0). */
export function toTopShotSetCompleterRow(raw: unknown): TopShotSetCompleterRow | null {
  const r = rec(raw)
  const set_id_onchain = int(r.set_id_onchain)
  const set_name = str(r.set_name)
  const plays = int(r.plays)
  const holders = int(r.holders)
  const completers = int(r.completers)
  const one_away = int(r.one_away)
  if (set_id_onchain == null || !set_name || plays == null || holders == null || completers == null || one_away == null) return null
  return {
    set_id_onchain,
    set_name,
    series: int(r.series),
    plays,
    holders,
    completers,
    one_away,
    walked_share: dec(r.walked_share),
    leaders: parseTopShotLeaders(r.leaders),
    computed_at: str(r.computed_at),
  }
}

/** The completion row(s) for one Top Shot set page, by set name (a name can span series). Null on a failed read. */
export async function fetchTopShotSetCompletionForSet(db: Db, setNames: string[]): Promise<TopShotSetCompletion | null> {
  const names = [...new Set(setNames.filter((n) => typeof n === "string" && n.trim() !== ""))]
  if (names.length === 0) return { rows: [], built: true }
  try {
    const { data, error } = await db
      .from("topshot_set_completers")
      .select(SELECT)
      .in("set_name", names)
      .order("series", { ascending: false })
      .order("set_id_onchain", { ascending: false })
      .limit(20)
    if (error) {
      console.error("[topshot-set-completion]", error.message)
      return null
    }
    const rows = ((data ?? []) as unknown[]).map(toTopShotSetCompleterRow).filter((r): r is TopShotSetCompleterRow => r !== null)
    if (rows.length > 0) return { rows, built: true }
    const { count, error: cErr } = await db.from("topshot_set_completers").select("set_id_onchain", { count: "exact", head: true })
    if (cErr || typeof count !== "number") {
      console.error("[topshot-set-completion] built check", cErr?.message ?? "no count")
      return null
    }
    return { rows, built: count > 0 }
  } catch (e) {
    console.error("[topshot-set-completion] threw", e instanceof Error ? e.message : String(e))
    return null
  }
}
