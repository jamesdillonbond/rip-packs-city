// lib/candy/set-ranks.ts
//
// Where a Candy wallet stands in each ranked set: players held and its place among every census holder
// (2026-12-11, Panini parity — get_panini_set_ranks shipped the same evening). Reads get_candy_set_ranks
// (migration audit_20261211_candy_set_owner_counts_and_ranks), which counts from candy_set_owner_counts — the
// same daily snapshot that builds candy_set_completers, so a rank and the set page's leaderboard never disagree.
//
// ⛔ The wallet is passed VERBATIM: a base58 key is case-sensitive (lib/address.ts).
// ⛔ A failed read is not "unranked": readCandySetRanks returns { ok: false } and the caller withholds ranks
//    and says so; it never renders "—" as if the wallet held nothing ranked.

export interface CandySetRank {
  setId: string
  setName: string
  players: number
  ownedPlayers: number
  rank: number
  holders: number
  countedAt: string
}

function int(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN
  return Number.isFinite(n) && Number.isInteger(n) && n >= 0 ? n : null
}

export function parseCandySetRank(raw: unknown): CandySetRank | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  const setId = typeof r.set_id === "string" && r.set_id ? r.set_id : null
  const setName = typeof r.set_name === "string" && r.set_name.trim() ? r.set_name.trim() : null
  const players = int(r.players)
  const ownedPlayers = int(r.owned_players)
  const rank = int(r.rank)
  const holders = int(r.holders)
  const countedAt = typeof r.counted_at === "string" && !Number.isNaN(Date.parse(r.counted_at)) ? r.counted_at : null
  if (!setId || !setName || players === null || ownedPlayers === null || rank === null || holders === null || !countedAt) return null
  // A rank outside 1..holders, or more players held than the set has, is a broken row — not a rank to show.
  if (rank < 1 || rank > holders || ownedPlayers > players || ownedPlayers < 1) return null
  return { setId, setName, players, ownedPlayers, rank, holders, countedAt }
}

export type CandySetRanksRead = { ok: true; ranks: Map<string, CandySetRank> } | { ok: false }

/** PostgREST clamps at 1,000 rows; Candy has ~44 ranked sets, so a full page means something is wrong. */
const ROW_CLAMP = 1000

export async function readCandySetRanks(
  db: { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }> },
  wallet: string,
): Promise<CandySetRanksRead> {
  try {
    const { data, error } = await db.rpc("get_candy_set_ranks", { p_wallet: wallet })
    if (error || !Array.isArray(data) || data.length >= ROW_CLAMP) return { ok: false }
    const ranks = new Map<string, CandySetRank>()
    for (const raw of data) {
      const r = parseCandySetRank(raw)
      if (!r) return { ok: false }
      ranks.set(r.setId, r)
    }
    return { ok: true, ranks }
  } catch {
    return { ok: false }
  }
}
