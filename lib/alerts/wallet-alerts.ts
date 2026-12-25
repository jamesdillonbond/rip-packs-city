// lib/alerts/wallet-alerts.ts
//
// Shared pieces of whole-wallet alerts (2026-12-20) used by both the
// /api/alerts/wallet route and the /alerts page section, and (2026-12-24) by the MFL
// squad alerts at /api/alerts/mfl-squad. Pure.

// The steps the page offers; the wallet_move_alerts CHECK allows 5–90.
export const WALLET_MOVE_STEPS = [10, 20, 30, 50] as const

export interface SavedWalletNames {
  nickname: string | null
  username: string | null
  display_name: string | null
}

/** The name a saved wallet goes by: the reader's nickname, else the username, else the display name. */
export function savedWalletLabel(w: SavedWalletNames): string | null {
  for (const v of [w.nickname, w.username, w.display_name]) {
    const t = (v ?? "").trim()
    if (t) return t
  }
  return null
}

export interface SavedWalletRow extends SavedWalletNames {
  wallet_addr: string
  cached_moment_count: number | null
}

// The reader's own nickname beats a username, which beats a display name, whichever row carries it.
function labelRank(w: SavedWalletNames): number {
  if ((w.nickname ?? "").trim()) return 0
  if ((w.username ?? "").trim()) return 1
  if ((w.display_name ?? "").trim()) return 2
  return 3
}

/** One row per address: a wallet can be saved once per collection. */
export function dedupeWallets(rows: SavedWalletRow[]): Array<{ wallet_addr: string; label: string | null; moments: number | null }> {
  const byAddr = new Map<string, { wallet_addr: string; label: string | null; moments: number | null; rank: number }>()
  for (const r of rows) {
    if (!r.wallet_addr) continue
    const cur = byAddr.get(r.wallet_addr)
    const rank = labelRank(r)
    const moments = typeof r.cached_moment_count === "number" ? r.cached_moment_count : null
    if (!cur) {
      byAddr.set(r.wallet_addr, { wallet_addr: r.wallet_addr, label: savedWalletLabel(r), moments, rank })
      continue
    }
    if (rank < cur.rank) { cur.label = savedWalletLabel(r); cur.rank = rank }
    if (moments !== null && (cur.moments === null || moments > cur.moments)) cur.moments = moments
  }
  return [...byAddr.values()].map(({ rank: _rank, ...w }) => w)
}
