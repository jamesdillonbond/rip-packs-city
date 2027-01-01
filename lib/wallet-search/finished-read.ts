// Does a FINISHED read stand behind what RPC holds for this wallet, and should a look-up queue one?
//
// Beside first-read.ts, which answers "is a read running now" from the job log. This asks wallet_backfill_state, the
// record a walk leaves only when it read the whole wallet.

import { readCollectionScanState } from "@/lib/insights/squeeze-check"
import { loggedBoundedRead } from "@/lib/api/logged-bounded-read"
import { isFirstReadInProgress } from "@/lib/wallet-search/first-read"

const GOLAZOS = "06248cc4-b85f-47cd-af67-1855d14acd75"
const PINNACLE = "7dd9dd11-e8b6-45c4-ac99-71331f959714"
const ALL_DAY = "dee28451-5d62-409e-a1ad-a83f763ac070"
const TOP_SHOT = "95f28a17-224a-4025-96ad-adf8a4c63bfd"

/**
 * No finished read stands behind what the cache holds (2027-01-01): a 0 is then "not read", and a count is a part.
 * Before this, a first read that failed, or that the hourly cap refused, left the binder settling on "$0 · 0 Pins".
 * The record is wallet_backfill_state, written only when a walk read the whole wallet; on 01-01 every one of 1,140
 * Golazos and Pinnacle wallets with rows had one, except the single wallet whose first read had failed.
 *   held 0: true unless a trusted scan found 0 (a scan that found some means the rows have since expired);
 *   held > 0: true only when no scan is on record. All Day is asked only at 0 (its look-up caches a page of a wallet
 *   nobody walked). Top Shot is never asked: its look-up brings the chain's own count.
 * A failed look answers false.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function isUnread(client: any, wallet: string, collectionId: string, held: number): Promise<boolean> {
  if (collectionId !== GOLAZOS && collectionId !== PINNACLE && !(collectionId === ALL_DAY && held === 0)) return false
  const scan = await readCollectionScanState(client, wallet, collectionId, "first-read").catch(() => null)
  if (!scan || scan.index_state === "unknown") return false
  return held === 0 ? scan.index_state !== "empty" : scan.last_scanned_at === null
}

/**
 * Top Shot and All Day: is far less stored than our last finished read found? A hint, never a verdict: a collector who
 * sold since looks the same, so the page holds its figures only until the look-up brings the chain's count (~2 s).
 * Without it a part-stored wallet still flashed "$61 · 153 Moments" for those seconds.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function isFarShortOfLastRead(client: any, wallet: string, collectionId: string, held: number): Promise<boolean> {
  if (held <= 0 || (collectionId !== TOP_SHOT && collectionId !== ALL_DAY)) return false
  try {
    const { data, error } = await loggedBoundedRead(
      client.from("wallet_backfill_state").select("last_found_count").eq("wallet_address", wallet).eq("collection_id", collectionId).maybeSingle(),
      "first-read/last_found_count",
    )
    return !error && held < Number((data as { last_found_count?: number | null } | null)?.last_found_count ?? 0) * 0.9
  } catch {
    return false
  }
}

/** Re-ask about a wallet our last scan found empty at most this often. */
const EMPTY_RESCAN_MS = 6 * 3600_000

/** Should a look-up that found `held` rows queue a read? Not while one is open, and not for a wallet known to be empty. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function shouldQueueRead(client: any, wallet: string, collectionId: string, held: number): Promise<boolean> {
  const scan = await readCollectionScanState(client, wallet, collectionId, "first-read").catch(() => null)
  if (!scan || scan.index_state === "unknown") return false
  if (held > 0 && scan.last_scanned_at !== null) return false
  if (scan.index_state === "empty" && Date.now() - Date.parse(scan.last_scanned_at ?? "") < EMPTY_RESCAN_MS) return false
  return !(await isFirstReadInProgress(client, wallet, collectionId))
}
