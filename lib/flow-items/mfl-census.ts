// lib/flow-items/mfl-census.ts
//
// MFL squad census (2026-12-06): how many MFL Players, Clubs and Packs each wallet RPC knows
// holds. `flow_items.holder_address` is stamped only when RPC reads one item (a sale, a pull), so
// it cannot size a squad; MFL's collections expose getLength() publicly and one script answers
// for 1,000 addresses in ~0.4 s (measured 12-06: 0xa03b…5e5b → 588 / 17 / 27, the binder's own
// counts). The wallet list is the BALLERZ census's (public.flow_wallet_candidates).
//
// COUNTS per wallet, never a row per NFT (~420k Players).
// ⚠ A census of the wallets RPC knows, not of the chain — every reader says "found".
//
// Honesty rules, the BALLERZ census's:
//   * a wallet's row is written only when ITS batch was read;
//   * a wallet that held MFL and now reads as empty is written as zeros (it left), but only when
//     its batch was read this run — a failed batch changes nothing and fails the run;
//   * ok is derived from what landed (rows written = rows offered, no failed batch).

import { MFL_ADDRESS } from "@/lib/flow-items/registry"
import { readCandidates, SCAN_BATCH, type CensusChain, type CensusReport } from "@/lib/flow-items/census"

export const MFL_HOLDINGS_SCRIPT = `import MFLPlayer from ${MFL_ADDRESS}
import MFLClub from ${MFL_ADDRESS}
import MFLPack from ${MFL_ADDRESS}
access(all) fun main(addrs: [Address]): {Address: [Int]} {
  let out: {Address: [Int]} = {}
  for a in addrs {
    let acct = getAccount(a)
    var p = 0
    var c = 0
    var k = 0
    if let col = acct.capabilities.borrow<&MFLPlayer.Collection>(MFLPlayer.CollectionPublicPath) { p = col.getLength() }
    if let col = acct.capabilities.borrow<&MFLClub.Collection>(MFLClub.CollectionPublicPath) { c = col.getLength() }
    if let col = acct.capabilities.borrow<&MFLPack.Collection>(MFLPack.CollectionPublicPath) { k = col.getLength() }
    if p + c + k > 0 { out[a] = [p, c, k] }
  }
  return out
}`

export interface MflCounts { players: number; clubs: number; packs: number }

export interface MflScan {
  /** wallet → what it holds now (only wallets holding at least one MFL item). */
  holdings: Map<string, MflCounts>
  /** Every address whose batch was READ. An address outside this set is unknown this run. */
  scanned: Set<string>
  failedBatches: number
  firstError: string | null
}

/** Pure: one script answer → counts, or null when a value is not three non-negative whole numbers. */
export function parseCounts(v: unknown): MflCounts | null {
  if (!Array.isArray(v) || v.length !== 3) return null
  const n = v.map((x) => Number(x))
  if (n.some((x) => !Number.isInteger(x) || x < 0)) return null
  return { players: n[0], clubs: n[1], packs: n[2] }
}

async function pool<T>(jobs: T[], concurrency: number, fn: (job: T) => Promise<void>) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    while (next < jobs.length) await fn(jobs[next++])
  }))
}

export async function scanMflHoldings(addresses: string[], chain: Pick<CensusChain, "runScript">, concurrency = 4): Promise<MflScan> {
  const batches: string[][] = []
  for (let i = 0; i < addresses.length; i += SCAN_BATCH) batches.push(addresses.slice(i, i + SCAN_BATCH))
  const out: MflScan = { holdings: new Map(), scanned: new Set(), failedBatches: 0, firstError: null }
  await pool(batches, concurrency, async (batch) => {
    try {
      const res = (await chain.runScript(MFL_HOLDINGS_SCRIPT, [{ type: "Array", value: batch.map((a) => ({ type: "Address", value: a })) }], 45_000)) as Record<string, unknown>
      if (!res || typeof res !== "object" || Array.isArray(res)) throw new Error("mfl holdings scan: not a dictionary")
      const parsed: Array<[string, MflCounts]> = []
      for (const [addr, v] of Object.entries(res)) {
        const c = parseCounts(v)
        // One unreadable value fails the whole batch: a half-read batch must not retire anyone.
        if (!c) throw new Error(`mfl holdings scan: unreadable counts for ${addr}`)
        parsed.push([addr.toLowerCase(), c])
      }
      for (const [a, c] of parsed) out.holdings.set(a, c)
      for (const a of batch) out.scanned.add(a.toLowerCase())
    } catch (e) {
      out.failedBatches++
      if (out.firstError === null) out.firstError = e instanceof Error ? e.message : String(e)
    }
  })
  return out
}

export interface HoldingRow { address: string; players: number; clubs: number; packs: number; checked_at: string }

/**
 * Pure: the rows this run may write. A wallet holding now → its counts. A wallet that held at
 * the last census and reads empty now → zeros, ONLY if its batch was read. Everything else: no row.
 */
export function holdingRows(scan: MflScan, knownHolders: string[], nowIso: string): HoldingRow[] {
  const rows: HoldingRow[] = []
  for (const [address, c] of scan.holdings) rows.push({ address, ...c, checked_at: nowIso })
  for (const address of knownHolders) {
    if (scan.holdings.has(address) || !scan.scanned.has(address)) continue
    rows.push({ address, players: 0, clubs: 0, packs: 0, checked_at: nowIso })
  }
  return rows
}

/** MFL's pack distributor and publisher (get_mfl_squad_board reports them as system-held). */
export const MFL_SYSTEM_ADDRESSES = ["0xff8d2bbed8164db0", "0x15e71a9f7fe7d53d"] as const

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
    const scan = await scanMflHoldings(addresses, chain)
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
    let written = 0
    for (let i = 0; i < rows.length; i += 500) {
      const { data, error } = await db.from("mfl_wallet_holdings").upsert(rows.slice(i, i + 500), { onConflict: "address" }).select("address")
      if (error) throw new Error(`mfl_wallet_holdings write: ${error.message}`)
      written += Array.isArray(data) ? data.length : 0
    }
    counts.rows_written = written

    const problems: string[] = []
    if (candidates.length === 0) problems.push("no candidate wallets to scan")
    if (scan.failedBatches > 0) problems.push(`${scan.failedBatches} wallet batch(es) failed to scan (${scan.firstError})`)
    if (written !== rows.length) problems.push(`mfl_wallet_holdings wrote ${written} of ${rows.length}`)
    return { ok: problems.length === 0, error: problems.length ? problems.join("; ") : null, counts }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), counts }
  }
}
