// lib/alerts/wallet-alerts.ts
//
// Shared pieces of whole-wallet alerts (2026-12-20) used by both the
// /api/alerts/wallet route and the /alerts page section. Pure.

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
