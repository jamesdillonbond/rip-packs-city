// lib/flow-items/mfl-census.ts
//
// MFL squad census (2026-12-06): how many MFL Players, Clubs and Packs each wallet RPC knows
// holds. `flow_items.holder_address` is stamped only when RPC reads one item (a sale, a pull), so
// it cannot size a squad; MFL's collections expose getLength() / getIDs() publicly and one script answers
// for 1,000 addresses in ~3 s (measured 12-06: 0xa03b…5e5b → 588 / 17 / 27, the binder's own
// counts). The wallet list is the BALLERZ census's (public.flow_wallet_candidates).
//
// One row per wallet: counts, plus the wallet's Player ids (getIDs(), public) so "who holds this
// Player" is answerable (mfl_wallet_holdings.player_ids, GIN), and since 2026-12-24 its Club ids (club_ids), so a
// Club that never traded has an owner. Packs stay a count.
// ⚠ A census of the wallets RPC knows, not of the chain — every reader says "found".
//
// Honesty rules, the BALLERZ census's:
//   * a wallet's row is written only when ITS batch was read;
//   * a wallet that held MFL and now reads as empty is written as zeros (it left), but only when
//     its batch was read this run — a failed batch changes nothing and fails the run;
//   * ok is derived from what landed (rows written = rows offered, no failed batch).

import { MFL_ADDRESS } from "@/lib/flow-items/registry"
import { readCandidates, SCAN_BATCH, type CensusChain, type CensusReport } from "@/lib/flow-items/census"
import { errorKeepingCode } from "@/lib/error-keeping-code"

export const MFL_HOLDINGS_SCRIPT = `import MFLPlayer from ${MFL_ADDRESS}
import MFLClub from ${MFL_ADDRESS}
import MFLPack from ${MFL_ADDRESS}
access(all) fun main(addrs: [Address]): {Address: [[UInt64]]} {
  let out: {Address: [[UInt64]]} = {}
  for a in addrs {
    let acct = getAccount(a)
    var ids: [UInt64] = []
    var clubs: [UInt64] = []
    var k = 0
    if let col = acct.capabilities.borrow<&MFLPlayer.Collection>(MFLPlayer.CollectionPublicPath) { ids = col.getIDs() }
    if let col = acct.capabilities.borrow<&MFLClub.Collection>(MFLClub.CollectionPublicPath) { clubs = col.getIDs() }
    if let col = acct.capabilities.borrow<&MFLPack.Collection>(MFLPack.CollectionPublicPath) { k = col.getLength() }
    if ids.length + clubs.length + k > 0 { out[a] = [[UInt64(k)], ids, clubs] }
  }
  return out
}`

/** `playerIds` is every MFLPlayer id in the wallet, sorted (getIDs(), public — measured 12-06: the distributor's 91k ids in ~2 s). */
export interface MflCounts { players: number; clubs: number; packs: number; playerIds: number[]; clubIds: number[] }

export interface MflScan {
  /** wallet → what it holds now (only wallets holding at least one MFL item). */
  holdings: Map<string, MflCounts>
  /** Every address whose batch was READ. An address outside this set is unknown this run. */
  scanned: Set<string>
  failedBatches: number
  firstError: string | null
}

/**
 * Pure: one script answer `[[packs], playerIds, clubIds]` → counts + sorted ids, or null when the
 * shape is wrong or any value is not a non-negative whole number. (The ids are returned as their
 * own array: appending them to a counts row copies the list and the distributor's 91k ids then
 * exceed the script's computation limit — measured 12-06.)
 */
export function parseCounts(v: unknown): MflCounts | null {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(Array.isArray) || (v[0] as unknown[]).length !== 1) return null
  const [k, ids, clubIds] = (v as unknown[][]).map((l) => l.map((x) => (x === null || x === "" ? NaN : Number(x))))
  if ([...k, ...ids, ...clubIds].some((x) => !Number.isSafeInteger(x) || x < 0)) return null
  const asc = (l: number[]) => l.sort((a, b) => a - b)
  return { players: ids.length, clubs: clubIds.length, packs: k[0], playerIds: asc(ids), clubIds: asc(clubIds) }
}

async function pool<T>(jobs: T[], concurrency: number, fn: (job: T) => Promise<void>) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    while (next < jobs.length) await fn(jobs[next++])
  }))
}

/** Extra scripts one scan may spend splitting failed batches (a heavy wallet, a throttled call). */
export const MFL_SCAN_SPLIT_BUDGET = 60

/**
 * `solo` addresses are each read in a script of their own (MFL's distributor holds ~91k Players:
 * alone it reads in ~2 s, inside a 1,000-wallet batch the script fails). Any other failed batch is
 * split in half and re-read, within MFL_SCAN_SPLIT_BUDGET extra scripts, so one heavy wallet RPC
 * did not know about cannot fail the 999 beside it; what still fails is counted, never guessed.
 */
export async function scanMflHoldings(addresses: string[], chain: Pick<CensusChain, "runScript">, concurrency = 4, solo: readonly string[] = []): Promise<MflScan> {
  const alone = new Set(solo.map((a) => a.toLowerCase()))
  const rest = addresses.filter((a) => !alone.has(a.toLowerCase()))
  const batches: string[][] = addresses.filter((a) => alone.has(a.toLowerCase())).map((a) => [a])
  for (let i = 0; i < rest.length; i += SCAN_BATCH) batches.push(rest.slice(i, i + SCAN_BATCH))
  const out: MflScan = { holdings: new Map(), scanned: new Set(), failedBatches: 0, firstError: null }
  let budget = MFL_SCAN_SPLIT_BUDGET
  const read = async (batch: string[]): Promise<void> => {
    try {
      const res = (await chain.runScript(MFL_HOLDINGS_SCRIPT, [{ type: "Array", value: batch.map((a) => ({ type: "Address", value: a })) }], 45_000)) as Record<string, unknown>
      if (!res || typeof res !== "object" || Array.isArray(res)) throw new Error("mfl holdings scan: not a dictionary")
      const parsed: Array<[string, MflCounts]> = []
      for (const [addr, v] of Object.entries(res)) {
        const c = parseCounts(v)
        // One unreadable value fails the whole batch: a half-read batch must not retire anyone.
        if (!c) throw new Error(`mfl holdings scan: unreadable holdings for ${addr}`)
        parsed.push([addr.toLowerCase(), c])
      }
      for (const [a, c] of parsed) out.holdings.set(a, c)
      for (const a of batch) out.scanned.add(a.toLowerCase())
    } catch (e) {
      if (batch.length > 1 && budget >= 2) {
        budget -= 2
        const mid = Math.ceil(batch.length / 2)
        await read(batch.slice(0, mid))
        await read(batch.slice(mid))
        return
      }
      out.failedBatches++
      if (out.firstError === null) out.firstError = e instanceof Error ? e.message : String(e)
    }
  }
  await pool(batches, concurrency, read)
  return out
}

export interface HoldingRow { address: string; players: number; clubs: number; packs: number; player_ids: number[]; club_ids: number[]; checked_at: string }

/**
 * Pure: the rows this run may write. A wallet holding now → its counts. A wallet that held at
 * the last census and reads empty now → zeros, ONLY if its batch was read. Everything else: no row.
 */
export function holdingRows(scan: MflScan, knownHolders: string[], nowIso: string): HoldingRow[] {
  const rows: HoldingRow[] = []
  for (const [address, c] of scan.holdings) rows.push({ address, players: c.players, clubs: c.clubs, packs: c.packs, player_ids: c.playerIds, club_ids: c.clubIds, checked_at: nowIso })
  for (const address of knownHolders) {
    if (scan.holdings.has(address) || !scan.scanned.has(address)) continue
    rows.push({ address, players: 0, clubs: 0, packs: 0, player_ids: [], club_ids: [], checked_at: nowIso })
  }
  return rows
}

/** MFL's pack distributor and publisher (get_mfl_squad_board reports them as system-held). */
export const MFL_SYSTEM_ADDRESSES = ["0xff8d2bbed8164db0", "0x15e71a9f7fe7d53d"] as const

/** Pure: rows grouped so no write carries more than `maxRows` wallets or (beyond its first row) `maxIds` ids. */
export function writeChunks(rows: HoldingRow[], maxRows = 500, maxIds = 25_000): HoldingRow[][] {
  const out: HoldingRow[][] = []
  let cur: HoldingRow[] = []
  let ids = 0
  for (const r of rows) {
    if (cur.length > 0 && (cur.length >= maxRows || ids + r.player_ids.length > maxIds)) {
      out.push(cur)
      cur = []
      ids = 0
    }
    cur.push(r)
    ids += r.player_ids.length
  }
  if (cur.length) out.push(cur)
  return out
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

async function readKnownHolders(db: Db): Promise<string[]> {
  const out: string[] = []
  let after = ""
  for (let page = 0; page < 500; page++) {
    const { data, error } = await db.from("mfl_wallet_holdings").select("address,players,clubs,packs").gt("address", after).order("address", { ascending: true }).limit(1000)
    if (error) throw new Error(`known holders read: ${error.message}`)
    if (!Array.isArray(data)) throw new Error("known holders read: no data")
    for (const r of data as Array<{ address: string; players: number; clubs: number; packs: number }>) {
      if (Number(r.players) + Number(r.clubs) + Number(r.packs) > 0) out.push(r.address)
    }
    if (data.length < 1000) return out
    after = (data[data.length - 1] as { address: string }).address
  }
  throw new Error("known holders read: page limit reached")
}

/** One full MFL squad census. Never throws: a failure is reported in `error` with `ok: false`. */
export async function runMflSquadCensus(db: Db, chain: Pick<CensusChain, "runScript">, nowIso: string): Promise<CensusReport> {
  const counts: Record<string, number | string | null> = {}
  try {
    const candidates = await readCandidates(db)
    counts.candidates = candidates.length
    const known = await readKnownHolders(db)
    counts.known_holders_before = known.length

    // MFL's own accounts are scanned whether or not the wallet list knows them: the pack
    // distributor never trades, so no RPC table had it and its ~91k Players went uncounted (first run).
    const addresses = [...new Set([...candidates.map((c) => c.address.toLowerCase()), ...MFL_SYSTEM_ADDRESSES])]
    const scan = await scanMflHoldings(addresses, chain, 4, MFL_SYSTEM_ADDRESSES)
    counts.wallets_scanned = scan.scanned.size
    counts.scan_batches_failed = scan.failedBatches
    counts.holders = scan.holdings.size
    let players = 0, clubs = 0, packs = 0
    for (const c of scan.holdings.values()) { players += c.players; clubs += c.clubs; packs += c.packs }
    counts.players = players
    counts.clubs = clubs
    counts.packs = packs

    const rows = holdingRows(scan, known, nowIso)
    counts.rows_offered = rows.length
    counts.wallets_emptied = rows.length - scan.holdings.size
    // mfl_wallet_holdings_apply rewrites player_ids only where they changed. A call carries at most
    // 500 wallets or ~25k ids (the distributor's 91k ids travel alone).
    let written = 0
    for (const chunk of writeChunks(rows)) {
      const { data, error } = await db.rpc("mfl_wallet_holdings_apply", { p_rows: chunk.map((r) => ({ address: r.address, players: r.players, clubs: r.clubs, packs: r.packs, player_ids: r.player_ids, club_ids: r.club_ids })), p_checked_at: nowIso })
      if (error) throw new Error(`mfl_wallet_holdings write: ${error.message}`)
      written += Number.isInteger(Number(data)) ? Number(data) : 0
    }
    counts.rows_written = written

    // Squad strength (best Player, best-11 average) and the unpulled pool are derived from the
    // ids just written. Its own failure flag: the holdings above landed either way, but a run
    // whose derived numbers did not refresh is not a clean run.
    let statsError: string | null = null
    try {
      const { data, error } = await db.rpc("mfl_refresh_squad_stats")
      if (error) throw errorKeepingCode(error)
      const d = (data ?? {}) as Record<string, unknown>
      counts.squads_rated = Number.isInteger(Number(d.squads_rated)) ? Number(d.squads_rated) : null
      counts.pool_players = Number.isInteger(Number(d.pool_players)) ? Number(d.pool_players) : null
      counts.pool_unread = Number.isInteger(Number(d.pool_unread)) ? Number(d.pool_unread) : null
    } catch (e) {
      statsError = e instanceof Error ? e.message : String(e)
      counts.stats_error = statsError
    }

    const problems: string[] = []
    if (statsError) problems.push(`squad stats refresh failed (${statsError})`)
    if (candidates.length === 0) problems.push("no candidate wallets to scan")
    if (scan.failedBatches > 0) problems.push(`${scan.failedBatches} wallet batch(es) failed to scan (${scan.firstError})`)
    if (written !== rows.length) problems.push(`mfl_wallet_holdings wrote ${written} of ${rows.length}`)
    return { ok: problems.length === 0, error: problems.length ? problems.join("; ") : null, counts }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), counts }
  }
}
