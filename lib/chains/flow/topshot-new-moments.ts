// lib/chains/flow/topshot-new-moments.ts
//
// 2026-12-30: a big wallet's new Moments within the minute, without reading the whole wallet.
//
// A walk lists every Moment and loads every cached row (29 s for 43,740 Moments), so claim_wallet_change_walks() spaces a
// wallet's walks: 6 minutes above 8,000 held, 20 above 20,000. The first pack of a session showed at once and the rest
// waited: five packs opened 8:48 to 8:53 PM PT on 12-30 reached that binder at 9:08. The chain events already name the
// Moments that arrived, so between walks only those are read.
//
// ⛔ An event is a reason to LOOK, never a binder row: a row is written only for a Moment the wallet's own collection hands
// back when asked for it by id. One that has left again is not written.
//
// It never deletes and never stamps a walk: the spaced walk still follows and is what retires what left.
// THE LOCK is the walk's own. A walk lists the chain first and its cached rows second, and deletes a cached row its list
// lacks, so a row written between the two would be deleted. Holding the lock means no walk of this wallet is running.

import fcl from "@/lib/chains/flow/flow"
import * as t from "@onflow/types"
import { newChunkTally, chunkFailureError, upsertWmcChunkWithRetry } from "@/lib/chains/flow/wmc-chunk-upsert"
import { claimPipelineLockDetailed, releasePipelineLock, walletBackfillLockKey } from "@/lib/wallet-backfill-lock"
import { refreshSavedCardsForWallet } from "@/lib/wallet/saved-card-refresh"

export const TOPSHOT_SLUG = "nba_top_shot"
export const TOPSHOT_UUID = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
/** More than this for one wallet in one minute is a bulk move: the walk's work. */
export const MAX_NEW_IDS = 60
const READ_CONCURRENCY = 5
/** How long to wait for a running walk. The largest took 93 s at 9:37 PM PT on 12-30 and a 35 s wait barely outlasted it. */
export const LOCK_WAIT_TOTAL_MS = 80_000
const LOCK_WAIT_MS = 5_000

/** One Moment, read from the wallet that holds it. Throws "no nft" when it does not. */
export async function readTopShotMoment(wallet: string, id: number | string): Promise<Record<string, string>> {
  const cadence = `
    import TopShot from 0x0b2a3299cc857e29
    import MetadataViews from 0x1d7e57aa55817448
    access(all)
    fun main(address: Address, id: UInt64): {String:String} {
      let acct = getAccount(address)
      let col = acct.capabilities.borrow<&{TopShot.MomentCollectionPublic}>(/public/MomentCollection)
        ?? panic("no collection")
      let nft = col.borrowMoment(id:id) ?? panic("no nft")
      let view = nft.resolveView(Type<TopShot.TopShotMomentMetadataView>()) ?? panic("no metadata")
      let data = view as! TopShot.TopShotMomentMetadataView
      return {
        "player": data.fullName ?? "",
        "team": data.teamAtMoment ?? "",
        "setName": data.setName ?? "",
        "series": data.seriesNumber?.toString() ?? "",
        "serial": data.serialNumber.toString(),
        "mint": data.numMomentsInEdition?.toString() ?? "",
        "playID": data.playID.toString(),
        "setID": data.setID.toString()
      }
    }
  `
  const result = await fcl.query({
    cadence,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    args: (arg: any) => [arg(wallet, t.Address), arg(String(id), t.UInt64)],
  })
  return result as Record<string, string>
}

/** The wallet_moments_cache row for one Moment as the chain describes it. */
export function topShotRow(wallet: string, id: number | string, meta: Record<string, string>, now: string): Record<string, unknown> {
  const setID = meta.setID ?? null
  const playID = meta.playID ?? null
  const serial = meta.serial ? parseInt(meta.serial, 10) : null
  const seriesNum = meta.series ? parseInt(meta.series, 10) : null
  return {
    wallet_address: wallet,
    collection_id: TOPSHOT_UUID,
    moment_id: String(id),
    edition_key: setID && playID ? `${setID}:${playID}` : "",
    serial_number: Number.isFinite(serial) ? serial : null,
    player_name: meta.player || null,
    set_name: meta.setName || null,
    tier: null,
    series_number: Number.isFinite(seriesNum) ? seriesNum : null,
    acquired_at: null,
    fmv_usd: null,
    last_seen_at: now,
  }
}

export interface NewMomentsResult {
  /** rows written */
  added: number
  /** asked for, and no longer in the wallet */
  gone: number
  /** a walk held the lock throughout: that walk, or the next, brings them */
  busy: boolean
  errors: string[]
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any
export interface NewMomentsDeps {
  read?: (wallet: string, id: string) => Promise<Record<string, string>>
  sleep?: (ms: number) => Promise<void>
  /** at most this long for a running walk; the caller subtracts what its own run has used */
  waitMs?: number
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))
const notHeld = (m: string) => /panic: no (nft|collection)/i.test(m)

export async function addNewTopShotMoments(db: Db, wallet: string, ids: string[], deps: NewMomentsDeps = {}): Promise<NewMomentsResult> {
  const out: NewMomentsResult = { added: 0, gone: 0, busy: false, errors: [] }
  const read = deps.read ?? readTopShotMoment
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const want = [...new Set(ids)]
  if (want.length === 0 || want.length > MAX_NEW_IDS) return out

  const key = walletBackfillLockKey(TOPSHOT_SLUG, wallet)
  let held = false
  const tries = 1 + Math.max(0, Math.floor((deps.waitMs ?? LOCK_WAIT_TOTAL_MS) / LOCK_WAIT_MS))
  for (let i = 0; i < tries && !held; i++) {
    if (i > 0) await sleep(LOCK_WAIT_MS)
    const claim = await claimPipelineLockDetailed(key)
    held = claim.claimed
    if (!held && claim.reason === "db_saturated") break
  }
  if (!held) return { ...out, busy: true }

  try {
    const rows: Array<Record<string, unknown>> = []
    let next = 0
    await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, want.length) }, async () => {
      while (next < want.length) {
        const id = want[next++]
        try {
          rows.push(topShotRow(wallet, id, await read(wallet, id), new Date().toISOString()))
        } catch (e) {
          if (notHeld(msg(e))) out.gone++
          else out.errors.push(`${id}: ${msg(e).slice(0, 120)}`)
        }
      }
    }))
    if (rows.length === 0) return out

    const tally = newChunkTally()
    out.added = await upsertWmcChunkWithRetry(rows, "wallet-changes", tally, "new")
    const lost = chunkFailureError(tally)
    if (lost) { out.errors.push(lost); return out }
    // Named and tiered from our catalogue, then listed as new. The walk that follows finds these rows already there, so
    // it would do neither.
    const { error: nameErr } = await db.rpc("backfill_wmc_metadata_from_editions", { p_wallet_address: wallet, p_collection_id: TOPSHOT_UUID })
    if (nameErr) out.errors.push(`names: ${nameErr.message}`)
    const { error: newErr } = await db.rpc("record_binder_arrivals", { p_wallet: wallet, p_collection_id: TOPSHOT_UUID, p_ids: rows.map((r) => r.moment_id) })
    if (newErr) out.errors.push(`arrivals: ${newErr.message}`)
    const cards = await refreshSavedCardsForWallet(wallet, out.added, db)
    if (cards.error) out.errors.push(`cards: ${cards.error}`)
    return out
  } finally {
    await releasePipelineLock(key)
  }
}
