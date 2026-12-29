// lib/wallet/arrivals.ts
//
// 2026-12-28 (Trevor: "Users want to be able to rip a pack, then come to RPC to see what it's worth a minute later").
// Opening a binder asks the CHAIN what the wallet holds right now, compares it with what the binder lists, and only when
// they differ sends that one collection's ordinary walk. The answer then names what is new and what it is worth.
//
// Why not faster background jobs: pack openings are collected every 15 minutes and wallets are walked every 12 h, and
// walking them all more often is the load behind the 5 PM slowdowns. A visit is the one moment somebody is waiting.
//
// COST. No change (nearly every visit): one public chain read (0.35 to 1 s) and one indexed read. A change: one walk,
// about 4 s for 4,400 Moments. Above LARGE_WALLET ids the full comparison is itself heavy (37,000 rows read cold), so a
// large wallet compares the chain's COUNT with the count its last clean walk observed; a one-in, one-out swap is missed
// there and left to the walk that follows a recorded trade. All Day always takes the full comparison: a locked Moment sits
// in Dapper's custody, so the chain's count for the wallet is not the count its walk stamps.
// A walk is sent at most once per 45 s and 20 times an hour per wallet and collection, so a list that can never agree
// cannot send one on every visit.
//
// HONESTY. `checked` says what happened: a failed or skipped check is never "nothing new". An empty id list is not acted
// on (a bad read looks the same as an empty wallet) unless the last clean walk found the wallet empty too.

import { fetchOnChainIds, CADENCE_PINNACLE, GET_GOLAZOS_IDS } from "@/lib/chains/flow/wallet-backfill-helpers"
import { GET_OWNED_MOMENT_IDS } from "@/lib/chains/flow/allday-cadence"
import { TRADE_WALK_PATH } from "@/lib/chains/flow/saved-wallet-trade-walks"

export const LARGE_WALLET = 8_000
/** how long one request waits for a walk before answering `pending`; the panel asks again */
export const WALK_WAIT_MS = 25_000
const POLL_MS = 800

const TOPSHOT_IDS = `
import TopShot from 0x0b2a3299cc857e29
access(all) fun main(address: Address): [UInt64] {
  let col = getAccount(address).capabilities.borrow<&{TopShot.MomentCollectionPublic}>(/public/MomentCollection)
  if col == nil { return [] }
  return col!.getIDs()
}
`.trim()

export interface ArrivalsCollection {
  dbSlug: string
  uuid: string
  idsCadence: string
}

/** URL slug → the collections a live check exists for. Candy, UFC, Panini, MFL and Ballerz have none. */
export const ARRIVALS_COLLECTIONS: Record<string, ArrivalsCollection> = {
  "nba-top-shot": { dbSlug: "nba_top_shot", uuid: "95f28a17-224a-4025-96ad-adf8a4c63bfd", idsCadence: TOPSHOT_IDS },
  "nfl-all-day": { dbSlug: "nfl_all_day", uuid: "dee28451-5d62-409e-a1ad-a83f763ac070", idsCadence: GET_OWNED_MOMENT_IDS },
  "laliga-golazos": { dbSlug: "laliga_golazos", uuid: "06248cc4-b85f-47cd-af67-1855d14acd75", idsCadence: GET_GOLAZOS_IDS },
  "disney-pinnacle": { dbSlug: "disney_pinnacle", uuid: "7dd9dd11-e8b6-45c4-ac99-71331f959714", idsCadence: CADENCE_PINNACLE },
}

export type CheckState =
  | "no_change" // the binder lists what the chain lists
  | "updated" // it did not, and has been re-read
  | "pending" // it did not; the walk is still running
  | "skipped" // not checked: over a cap, or an empty id list that cannot be told from a bad read
  | "failed" // the chain, the comparison or the walk could not be read

export interface CheckResult {
  checked: CheckState
  /** ids the chain lists and the binder did not; null when not counted (failed, or a large wallet) */
  newCount: number | null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

export interface CheckDeps {
  readIds?: (cadence: string, wallet: string) => Promise<string[]>
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  waitMs?: number
  /** spends the walk cap; false = one was sent for this wallet moments ago */
  allowWalk?: () => Promise<boolean>
  /** true when an arrival is listed but not yet identified: every id is known, yet only a walk reads what it is */
  unread?: () => Promise<boolean>
}

/** The last clean walk's stamp and count. `undefined` = the read failed; null = never walked. */
async function lastWalk(db: Db, wallet: string, uuid: string): Promise<{ at: number; count: number | null } | null | undefined> {
  const { data, error } = await db
    .from("wmc_clean_walks")
    .select("last_clean_walk_at, observed_count")
    .eq("wallet_address", wallet)
    .eq("collection_id", uuid)
    .maybeSingle()
  if (error) return undefined
  if (!data?.last_clean_walk_at) return null
  return { at: Date.parse(data.last_clean_walk_at), count: typeof data.observed_count === "number" ? data.observed_count : null }
}

export async function checkBinder(db: Db, origin: string, wallet: string, c: ArrivalsCollection, deps: CheckDeps = {}): Promise<CheckResult> {
  const readIds = deps.readIds ?? fetchOnChainIds
  const doFetch = deps.fetchImpl ?? fetch
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = deps.now ?? Date.now
  const waitMs = deps.waitMs ?? WALK_WAIT_MS
  const failed: CheckResult = { checked: "failed", newCount: null }

  const token = process.env.INGEST_SECRET_TOKEN
  const path = TRADE_WALK_PATH[c.dbSlug]
  if (!token || !path) return failed

  let ids: string[]
  try {
    ids = await readIds(c.idsCadence, wallet)
  } catch (err) {
    console.warn(`[arrivals] chain read failed ${c.dbSlug}: ${(err instanceof Error ? err.message : String(err)).slice(0, 200)}`)
    return failed
  }

  const before = await lastWalk(db, wallet, c.uuid)
  if (before === undefined) return failed

  if (ids.length === 0) return { checked: before?.count === 0 ? "no_change" : "skipped", newCount: null }

  let newCount: number | null = null
  if (ids.length > LARGE_WALLET && c.dbSlug !== "nfl_all_day") {
    if (before?.count === ids.length && !(await deps.unread?.())) return { checked: "no_change", newCount: null }
  } else {
    const { data, error } = await db.rpc("binder_check", { p_wallet: wallet, p_collection_id: c.uuid, p_ids: ids })
    if (error || typeof data?.missing_count !== "number" || typeof data?.gone_count !== "number") {
      console.warn(`[arrivals] comparison failed ${c.dbSlug}: ${error?.message ?? "unexpected shape"}`)
      return failed
    }
    if (data.missing_count === 0 && data.gone_count === 0 && !(await deps.unread?.())) return { checked: "no_change", newCount: 0 }
    newCount = data.missing_count
  }

  if (deps.allowWalk && !(await deps.allowWalk())) return { checked: "pending", newCount }

  // The routes answer in two ways: Top Shot and Golazos accept at once and walk after, All Day and Pinnacle answer when the
  // walk ends. Neither answer says it was CLEAN; the stamp does, and only a clean walk writes it.
  const deadline = now() + waitMs
  const sentAt = now()
  const sent = doFetch(`${origin}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ wallet, skip_cached: true }),
    signal: AbortSignal.timeout(waitMs),
  }).then(
    (r) => (r.ok ? "sent" : `HTTP ${r.status}`),
    (e: unknown) => (e instanceof Error && e.name === "TimeoutError" ? "sent" : String(e instanceof Error ? e.message : e)),
  )
  let outcome: string | null = null
  void sent.then((o) => { outcome = o })
  while (now() < deadline) {
    await sleep(POLL_MS)
    if (outcome !== null && outcome !== "sent") {
      console.warn(`[arrivals] walk not started ${c.dbSlug}: ${outcome}`)
      return { checked: "failed", newCount }
    }
    const after = await lastWalk(db, wallet, c.uuid)
    // 5 s of slack: the stamp is the database's clock, sentAt is this lambda's.
    if (after && after.at > (before?.at ?? 0) && after.at > sentAt - 5_000) return { checked: "updated", newCount }
  }
  return { checked: "pending", newCount }
}

export interface ArrivalItem {
  moment_id: string
  edition_key: string | null
  render_id: string | null
  serial_number: number | null
  name: string | null
  set_name: string | null
  tier: string | null
  image_url: string | null
  fmv_usd: number | null
  paid_usd: number | null
  method: string | null
  found_at: string
}

export interface Arrivals {
  count: number
  total_fmv_usd: number | null
  unpriced: number
  settling: number
  items: ArrivalItem[]
}

/** null = the read failed. Never an empty list in its place. */
export async function readArrivals(db: Db, wallet: string, uuid: string): Promise<Arrivals | null> {
  const { data, error } = await db.rpc("get_binder_arrivals", { p_wallet: wallet, p_collection_id: uuid, p_hours: 24 })
  if (error || !data || !Array.isArray(data.items)) {
    console.warn(`[arrivals] read failed: ${error?.message ?? "unexpected shape"}`)
    return null
  }
  return data as Arrivals
}

/** Name how the new items got here (a purchase, a pack this wallet opened) from our own tables. Best-effort. */
export async function proveArrivals(db: Db, wallet: string, uuid: string, a: Arrivals): Promise<boolean> {
  const ids = a.items.filter((i) => !i.method).map((i) => i.moment_id)
  if (ids.length === 0) return false
  const { data, error } = await db.rpc("fill_acquisitions_for_moments", { p_wallet: wallet, p_collection_id: uuid, p_nft_ids: ids })
  if (error) {
    console.warn(`[arrivals] acquisition fill failed: ${error.message}`)
    return false
  }
  return Array.isArray(data?.filled_ids) && data.filled_ids.length > 0
}
