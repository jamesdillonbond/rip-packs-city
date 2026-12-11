// Is this wallet's pack read still under way?
//
// 2026-12-11. /api/wallet/pack-history answers with what we hold NOW and asks
// Dapper's pack index for the wallet's holdings in the background
// (request_wallet_pack_sync). That background read takes 11 to 71 minutes on
// the five wallets measured (162 to 2,589 packs). The response has carried
// `identity_sync` since 09-18, but the page ignored it, so a member who opened
// Pack History a minute after saving a wallet was shown "No pack activity for
// this filter." (or a partial list with no word that more was coming) while the
// first read was still running. Three of six new members that week opened this
// page second; one opened it three times in ninety seconds.
//
// A read in flight is not an answer. This names the three states the payload
// can tell apart, and claims nothing it cannot:
//   - "in_flight": a read was requested, has not completed, and is under two
//     hours old (the same rule request_wallet_pack_sync uses for "in flight";
//     older than that is a lost request, not a running one).
//   - "never": the payload says, with an explicit null, that this wallet has no
//     sync row. Only for a Flow address: no pack read exists for other chains,
//     so a null there is not "pending".
//   - "settled": completed, lost, or unknown (an older payload with no
//     `identity_sync` key at all). No claim is made.
//
// `nowMs` is the payload's own `computed_at` (the database's clock, the one
// that wrote requested_at), never a wall-clock read in the component.

import { isCadenceAddress } from "@/lib/address"

export interface PackIdentitySync {
  requested_at?: string | null
  completed_at?: string | null
  pages?: number | null
  packs?: number | null
  last_error?: string | null
  last_clean_sync_at?: string | null
}

export type PackSyncState = "in_flight" | "never" | "settled"

/** Mirrors request_wallet_pack_sync: a request older than this is treated as lost. */
export const PACK_SYNC_IN_FLIGHT_MS = 2 * 60 * 60 * 1000

export function packSyncState(
  sync: PackIdentitySync | null | undefined,
  wallet: string | null | undefined,
  nowMs: number,
): PackSyncState {
  // `undefined` = the key is absent (older payload): unknown, so no claim.
  if (sync === undefined) return "settled"
  if (!wallet || !isCadenceAddress(wallet)) return "settled"
  if (sync === null) return "never"
  if (sync.completed_at) return "settled"
  if (!sync.requested_at) return "settled"
  // No usable "now" (a payload without its stamp): the two-hour rule cannot be applied.
  if (!Number.isFinite(nowMs)) return "settled"
  const requested = Date.parse(sync.requested_at)
  if (!Number.isFinite(requested)) return "settled"
  const age = nowMs - requested
  if (age < 0 || age >= PACK_SYNC_IN_FLIGHT_MS) return "settled"
  return "in_flight"
}

/** The one line shown above the pack table while a read is under way, or null. */
export function packSyncNotice(
  sync: PackIdentitySync | null | undefined,
  wallet: string | null | undefined,
  nowMs: number,
): string | null {
  const state = packSyncState(sync, wallet, nowMs)
  if (state === "settled") return null
  if (state === "never") {
    return "This wallet's packs have not been read yet. The first read can take up to an hour for a large collection, so check back in a few minutes."
  }
  const found = typeof sync?.packs === "number" && sync.packs > 0 ? sync.packs : null
  const mins = Math.max(0, Math.floor((nowMs - Date.parse(sync!.requested_at!)) / 60000))
  const started = mins < 1 ? "started under a minute ago" : mins === 1 ? "started 1 minute ago" : `started ${mins} minutes ago`
  const soFar = found != null ? `${found.toLocaleString("en-US")} found so far, ` : ""
  return `Still reading this wallet's packs (${soFar}${started}). A large collection can take up to an hour; what is below is what has arrived.`
}

/** What the empty table says. "No pack activity" is a conclusion; do not draw it mid-read. */
export function packEmptyCopy(state: PackSyncState): string {
  return state === "settled" ? "No pack activity for this filter." : "No packs to show yet."
}
