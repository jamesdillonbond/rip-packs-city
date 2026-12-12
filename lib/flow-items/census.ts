// lib/flow-items/census.ts
//
// BALLERZ holder census (2026-12-06). Gaia has no public "who holds NFT n" read and no access
// node serves its 2021 mint history, so two things waited on Dune: who holds Ballerz, and which
// NFT id is which Baller (the catalog is keyed by template). Neither needs it:
//
//   1. Gaia.Collection.getIDs() is public. One script answers for 1,000 addresses in ~0.4 s
//      (measured 12-06), so every Flow wallet RPC knows (public.flow_wallet_candidates, ~74k)
//      is scanned in ~75 calls.
//   2. Each holder's collection then gives NFT id → (set, template) and the traits, through
//      the same holder read the sale ingest uses.
//
// ⚠ This is a census of the wallets RPC KNOWS, not of the chain. A Baller in a wallet RPC has
// never seen stays unlocated; every reader says "located", never "all holders".
//
// Honesty rules (CLAUDE.md, add-only refresh): a Baller is retired from a wallet only when THIS
// run read that wallet's id list and the id was not in it. A batch that failed to read retires
// nothing and fails the run; an unread NFT keeps whatever RPC knew before.

import { BALLERZ_COLLECTION_ID, BALLERZ_SET_IDS, GAIA_ADDRESS, SNEAKERZ_SET_ID, intTrait } from "@/lib/flow-items/registry"
import { CHUNK_SIZE, decodePayload, type FlowEventBlock, type HolderRead } from "@/lib/flow-items/chain"
import { flowItemImageUrl } from "@/lib/flow-items/media"
import type { FlowItemKind } from "@/lib/flow-items/registry"

export const GAIA_HOLDERS_SCRIPT = `import Gaia from ${GAIA_ADDRESS}
access(all) fun main(addrs: [Address]): {Address: [UInt64]} {
  let out: {Address: [UInt64]} = {}
  for a in addrs {
    if let c = getAccount(a).capabilities.borrow<&Gaia.Collection>(Gaia.CollectionPublicPath) {
      let ids = c.getIDs()
      if ids.length > 0 { out[a] = ids }
    }
  }
  return out
}`

export const SCAN_BATCH = 1000
export const READ_BATCH = 150

export interface CensusChain {
  runScript: (code: string, args: unknown[], timeoutMs?: number) => Promise<unknown>
  readFromHolders: (items: Array<{ holder: string; kind: FlowItemKind; id: string }>) => Promise<HolderRead[]>
}

async function pool<T>(jobs: T[], concurrency: number, fn: (job: T, index: number) => Promise<void>) {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
      while (next < jobs.length) {
        const k = next++
        await fn(jobs[k], k)
      }
    }),
  )
}

export interface ScanResult {
  /** holder → the Gaia NFT ids it holds now (only wallets holding at least one). */
  holdings: Map<string, string[]>
  /** Every address whose batch was READ (holding or not). An address outside this set is unknown. */
  scanned: Set<string>
  failedBatches: number
  firstError: string | null
}

export async function scanGaiaHolders(addresses: string[], chain: CensusChain, concurrency = 4): Promise<ScanResult> {
  const batches: string[][] = []
  for (let i = 0; i < addresses.length; i += SCAN_BATCH) batches.push(addresses.slice(i, i + SCAN_BATCH))
  const out: ScanResult = { holdings: new Map(), scanned: new Set(), failedBatches: 0, firstError: null }
  await pool(batches, concurrency, async (batch) => {
    try {
      const res = (await chain.runScript(GAIA_HOLDERS_SCRIPT, [{ type: "Array", value: batch.map((a) => ({ type: "Address", value: a })) }], 45_000)) as Record<string, unknown>
      if (!res || typeof res !== "object" || Array.isArray(res)) throw new Error("holder scan: not a dictionary")
      for (const [addr, ids] of Object.entries(res)) {
        if (Array.isArray(ids) && ids.length > 0) out.holdings.set(addr.toLowerCase(), ids.map(String))
      }
      for (const a of batch) out.scanned.add(a)
    } catch (e) {
      out.failedBatches++
      if (out.firstError === null) out.firstError = e instanceof Error ? e.message : String(e)
    }
  })
  return out
}

export interface BallerItemRow {
  collection_id: string
  /** "sneaker" = Gaia set 7 (2026-12-11): the census keeps Sneakerz too, under the same collection. */
  kind: "baller" | "sneaker"
  nft_id: number
  name: string | null
  image_url: string | null
  traits: Record<string, unknown>
  template_id: number
  holder_address: string
  holder_checked_at: string
  traits_read_at: string
  updated_at: string
}

export interface ReadResult {
  ballerz: BallerItemRow[]
  /** Sneakerz (Gaia set 7), kept since 2026-12-11. */
  sneakers: BallerItemRow[]
  /** Gaia NFTs of another set (Shareef O'Neal, Bryson DeChambeau, rings…): read fine, neither Ballerz nor Sneakerz. */
  otherSets: number
  /** NFTs the scan listed that the read could not return (batch failed, or moved in between). */
  unread: number
  failedBatches: number
  firstError: string | null
}

export async function readGaiaNfts(holdings: Map<string, string[]>, chain: CensusChain, nowIso: string, concurrency = 4): Promise<ReadResult> {
  const all: Array<{ holder: string; kind: FlowItemKind; id: string }> = []
  for (const [holder, ids] of holdings) for (const id of ids) all.push({ holder, kind: "baller", id })
  const batches: Array<typeof all> = []
  for (let i = 0; i < all.length; i += READ_BATCH) batches.push(all.slice(i, i + READ_BATCH))
  const out: ReadResult = { ballerz: [], sneakers: [], otherSets: 0, unread: 0, failedBatches: 0, firstError: null }
  await pool(batches, concurrency, async (batch) => {
    let reads: HolderRead[]
    try {
      reads = await chain.readFromHolders(batch)
    } catch (e) {
      out.failedBatches++
      out.unread += batch.length
      if (out.firstError === null) out.firstError = e instanceof Error ? e.message : String(e)
      return
    }
    batch.forEach((b, k) => {
      const r = reads[k]
      if (!r || !r.found) {
        out.unread++
        return
      }
      const setId = intTrait(r.extra?.setID)
      const templateId = intTrait(r.extra?.templateID)
      if (setId === null || templateId === null) {
        out.unread++
        return
      }
      const isSneaker = setId === SNEAKERZ_SET_ID
      if (!BALLERZ_SET_IDS.has(setId) && !isSneaker) {
        out.otherSets++
        return
      }
      ;(isSneaker ? out.sneakers : out.ballerz).push({
        collection_id: BALLERZ_COLLECTION_ID,
        kind: isSneaker ? "sneaker" : "baller",
        nft_id: Number(b.id),
        name: r.name ?? null,
        image_url: flowItemImageUrl(r.img),
        traits: r.traits ?? {},
        template_id: templateId,
        holder_address: b.holder,
        holder_checked_at: nowIso,
        traits_read_at: nowIso,
        updated_at: nowIso,
      })
    })
  })
  return out
}

/**
 * Ballerz RPC had under a wallet that this run READ and that no longer lists them, and that
 * no scanned wallet lists now. `known` is what RPC stored before the run.
 */
export function departedBallerz(known: Array<{ nft_id: number; holder_address: string | null }>, scan: ScanResult): number[] {
  const heldNow = new Set<string>()
  for (const ids of scan.holdings.values()) for (const id of ids) heldNow.add(id)
  const gone: number[] = []
  for (const k of known) {
    if (!k.holder_address) continue
    if (!scan.scanned.has(k.holder_address.toLowerCase())) continue // not read this run: unknown, keep
    if (heldNow.has(String(k.nft_id))) continue // still there, or now under another scanned wallet (upsert moves it)
    gone.push(k.nft_id)
  }
  return gone
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

interface Candidate { address: string; source: string; gaia_nft_count: number | null }

/** Every candidate address, keyset-paged. THROWS on a failed page — a partial list is not a census. */
export async function readCandidates(db: Db): Promise<Candidate[]> {
  const out: Candidate[] = []
  let after = ""
  for (let page = 0; page < 2000; page++) {
    const { data, error } = await db
      .from("flow_wallet_candidates")
      .select("address,source,gaia_nft_count")
      .gt("address", after)
      .order("address", { ascending: true })
      .limit(1000)
    if (error) throw new Error(`candidates read: ${error.message}`)
    if (!Array.isArray(data)) throw new Error("candidates read: no data")
    out.push(...(data as Candidate[]))
    if (data.length < 1000) return out
    after = (data[data.length - 1] as Candidate).address
  }
  throw new Error("candidates read: page limit reached")
}

async function readKnownBallerz(db: Db, kind: "baller" | "sneaker" = "baller"): Promise<Array<{ nft_id: number; holder_address: string | null }>> {
  const out: Array<{ nft_id: number; holder_address: string | null }> = []
  let after = -1
  for (let page = 0; page < 200; page++) {
    const { data, error } = await db
      .from("flow_items")
      .select("nft_id,holder_address")
      .eq("collection_id", BALLERZ_COLLECTION_ID)
      .eq("kind", kind)
      .gt("nft_id", after)
      .order("nft_id", { ascending: true })
      .limit(1000)
    if (error) throw new Error(`known ${kind} read: ${error.message}`)
    if (!Array.isArray(data)) throw new Error("known ballerz read: no data")
    for (const r of data as Array<{ nft_id: number | string; holder_address: string | null }>) out.push({ nft_id: Number(r.nft_id), holder_address: r.holder_address })
    if (data.length < 1000) return out
    after = Number((data[data.length - 1] as { nft_id: number | string }).nft_id)
  }
  throw new Error("known ballerz read: page limit reached")
}

export interface CensusReport {
  ok: boolean
  error: string | null
  counts: Record<string, number | string | null>
}

/** One full census. Never throws: a failure is reported in `error` with `ok: false`. */
export async function runBallerzCensus(db: Db, chain: CensusChain, nowIso: string): Promise<CensusReport> {
  const counts: Record<string, number | string | null> = {}
  try {
    // Top up the wallet list from the last days of activity. A failed top-up is reported, and the
    // census still runs on the list it has.
    const top = await db.rpc("refresh_flow_wallet_candidates", { p_days: 3 })
    counts.candidates_added = top.error ? null : Number(top.data)
    if (top.error) counts.candidates_added_error = String(top.error.message)

    const candidates = await readCandidates(db)
    counts.candidates = candidates.length
    const known = await readKnownBallerz(db)
    counts.known_before = known.length
    const knownSneakers = await readKnownBallerz(db, "sneaker")
    counts.sneakers_known_before = knownSneakers.length

    const scan = await scanGaiaHolders(candidates.map((c) => c.address), chain)
    counts.wallets_scanned = scan.scanned.size
    counts.scan_batches_failed = scan.failedBatches
    counts.gaia_holders = scan.holdings.size
    counts.gaia_nfts = [...scan.holdings.values()].reduce((n, ids) => n + ids.length, 0)

    const read = await readGaiaNfts(scan.holdings, chain, nowIso)
    counts.ballerz_read = read.ballerz.length
    counts.sneakers_read = read.sneakers.length
    counts.other_gaia_sets = read.otherSets
    counts.nfts_unread = read.unread
    counts.read_batches_failed = read.failedBatches

    let written = 0
    for (let i = 0; i < read.ballerz.length; i += 500) {
      const { data, error } = await db.from("flow_items").upsert(read.ballerz.slice(i, i + 500), { onConflict: "collection_id,kind,nft_id" }).select("nft_id")
      if (error) throw new Error(`flow_items write: ${error.message}`)
      written += Array.isArray(data) ? data.length : 0
    }
    counts.ballerz_written = written
    let sneakersWritten = 0
    for (let i = 0; i < read.sneakers.length; i += 500) {
      const { data, error } = await db.from("flow_items").upsert(read.sneakers.slice(i, i + 500), { onConflict: "collection_id,kind,nft_id" }).select("nft_id")
      if (error) throw new Error(`flow_items sneaker write: ${error.message}`)
      sneakersWritten += Array.isArray(data) ? data.length : 0
    }
    counts.sneakers_written = sneakersWritten

    const gone = departedBallerz(known, scan)
    let retired = 0
    for (let i = 0; i < gone.length; i += 200) {
      const { data, error } = await db
        .from("flow_items")
        .update({ holder_address: null, holder_checked_at: nowIso, updated_at: nowIso })
        .eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", "baller").in("nft_id", gone.slice(i, i + 200))
        .select("nft_id")
      if (error) throw new Error(`flow_items holder retire: ${error.message}`)
      retired += Array.isArray(data) ? data.length : 0
    }
    counts.holders_retired = retired
    const sneakersGone = departedBallerz(knownSneakers, scan)
    let sneakersRetired = 0
    for (let i = 0; i < sneakersGone.length; i += 200) {
      const { data, error } = await db
        .from("flow_items")
        .update({ holder_address: null, holder_checked_at: nowIso, updated_at: nowIso })
        .eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", "sneaker").in("nft_id", sneakersGone.slice(i, i + 200))
        .select("nft_id")
      if (error) throw new Error(`flow_items sneaker holder retire: ${error.message}`)
      sneakersRetired += Array.isArray(data) ? data.length : 0
    }
    counts.sneaker_holders_retired = sneakersRetired

    // Per-wallet result, only for wallets that hold Gaia NFTs now or did at the last census.
    const stamps = candidates
      .filter((c) => scan.scanned.has(c.address) && (scan.holdings.has(c.address) || (c.gaia_nft_count ?? 0) > 0))
      .map((c) => ({ address: c.address, source: c.source, gaia_scanned_at: nowIso, gaia_nft_count: scan.holdings.get(c.address)?.length ?? 0 }))
    let stamped = 0
    for (let i = 0; i < stamps.length; i += 500) {
      const { data, error } = await db.from("flow_wallet_candidates").upsert(stamps.slice(i, i + 500), { onConflict: "address" }).select("address")
      if (error) throw new Error(`candidates stamp: ${error.message}`)
      stamped += Array.isArray(data) ? data.length : 0
    }
    counts.wallets_stamped = stamped

    const problems: string[] = []
    if (scan.failedBatches > 0) problems.push(`${scan.failedBatches} wallet batch(es) failed to scan (${scan.firstError})`)
    if (read.failedBatches > 0) problems.push(`${read.failedBatches} NFT batch(es) failed to read (${read.firstError})`)
    if (written !== read.ballerz.length) problems.push(`flow_items wrote ${written} of ${read.ballerz.length}`)
    if (retired !== gone.length) problems.push(`retired ${retired} of ${gone.length}`)
    if (sneakersWritten !== read.sneakers.length) problems.push(`flow_items wrote ${sneakersWritten} of ${read.sneakers.length} Sneakerz`)
    if (sneakersRetired !== sneakersGone.length) problems.push(`retired ${sneakersRetired} of ${sneakersGone.length} Sneakerz`)
    if (stamped !== stamps.length) problems.push(`stamped ${stamped} of ${stamps.length}`)
    return { ok: problems.length === 0, error: problems.length ? problems.join("; ") : null, counts }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), counts }
  }
}

// ── Gaia deposits between census runs (2026-12-06) ────────────────────────────────────────────
//
// The census runs once a day and knows only the wallets on RPC's list. Gaia.Deposit names the
// wallet a Gaia NFT just arrived in, so the 10-minute lane reads that event too: the Baller's
// holder is corrected within minutes, and a wallet RPC had never seen joins the list (the next
// census then reads everything else it holds). A window that fails to read is reported with its
// start, like the sale scan, so the caller holds its cursor below it.

export const GAIA_DEPOSIT_EVENT = `A.${GAIA_ADDRESS.replace(/^0x/, "")}.Gaia.Deposit`

export interface GaiaDeposit { id: string; to: string; height: number }

export async function scanGaiaDeposits(
  from: number,
  to: number,
  fetchRange: (type: string, start: number, end: number) => Promise<FlowEventBlock[]>,
  concurrency = 6,
): Promise<{ deposits: GaiaDeposit[]; windows: number; firstFailed: number | null; firstError: string | null }> {
  const jobs: Array<{ start: number; end: number }> = []
  for (let s = from; s <= to; s += CHUNK_SIZE) jobs.push({ start: s, end: Math.min(s + CHUNK_SIZE - 1, to) })
  const deposits: GaiaDeposit[] = []
  let firstFailed: number | null = null
  let firstError: string | null = null
  await pool(jobs, concurrency, async (j) => {
    let blocks: FlowEventBlock[] | undefined
    let lastErr: unknown = null
    for (let attempt = 0; attempt < 3 && blocks === undefined; attempt++) {
      try {
        blocks = await fetchRange(GAIA_DEPOSIT_EVENT, j.start, j.end)
      } catch (err) {
        lastErr = err
        await new Promise((r) => setTimeout(r, 300 * 2 ** attempt))
      }
    }
    if (blocks === undefined) {
      if (firstFailed === null || j.start < firstFailed) {
        firstFailed = j.start
        firstError = lastErr instanceof Error ? lastErr.message : String(lastErr)
      }
      return
    }
    for (const b of blocks) {
      for (const ev of b.events ?? []) {
        const p = decodePayload(ev.payload)
        const id = String(p?.id ?? "")
        const dest = typeof p?.to === "string" ? p.to.toLowerCase() : null
        // `to` is optional on chain (a deposit into a collection not in account storage): no wallet to record.
        if (!/^\d+$/.test(id) || !dest || !/^0x[0-9a-f]{16}$/.test(dest)) continue
        deposits.push({ id, to: dest, height: Number(b.block_height) })
      }
    }
  })
  return { deposits, windows: jobs.length, firstFailed: firstFailed as number | null, firstError: firstError as string | null }
}

/** The LAST wallet each NFT was deposited to in the range (an NFT can move twice in ten minutes). */
export function latestDeposits(deposits: GaiaDeposit[]): Map<string, string[]> {
  const last = new Map<string, GaiaDeposit>()
  for (const d of deposits) {
    const prev = last.get(d.id)
    if (!prev || d.height >= prev.height) last.set(d.id, d)
  }
  const byWallet = new Map<string, string[]>()
  for (const d of last.values()) byWallet.set(d.to, [...(byWallet.get(d.to) ?? []), d.id])
  return byWallet
}

/**
 * Stores what the deposits show: new wallets on the candidate list, and each deposited Baller
 * with the wallet it is in now. THROWS on a write error (the caller records it). An NFT the
 * wallet no longer holds by read time is left for the next deposit or the daily census.
 */
export async function applyGaiaDeposits(db: Db, chain: CensusChain, deposits: GaiaDeposit[], nowIso: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = { deposits: deposits.length, wallets: 0, wallets_added: 0, ballerz_read: 0, ballerz_written: 0, sneakers_read: 0, sneakers_written: 0, other_gaia_sets: 0, nfts_unread: 0, read_batches_failed: 0 }
  if (deposits.length === 0) return counts
  const byWallet = latestDeposits(deposits)
  counts.wallets = byWallet.size
  const wallets = [...byWallet.keys()].map((address) => ({ address, source: "gaia_deposit" }))
  for (let i = 0; i < wallets.length; i += 500) {
    const { data, error } = await db.from("flow_wallet_candidates").upsert(wallets.slice(i, i + 500), { onConflict: "address", ignoreDuplicates: true }).select("address")
    if (error) throw new Error(`candidates add: ${error.message}`)
    counts.wallets_added += Array.isArray(data) ? data.length : 0
  }
  const read = await readGaiaNfts(byWallet, chain, nowIso)
  counts.ballerz_read = read.ballerz.length
  counts.sneakers_read = read.sneakers.length
  counts.other_gaia_sets = read.otherSets
  counts.nfts_unread = read.unread
  counts.read_batches_failed = read.failedBatches
  for (let i = 0; i < read.sneakers.length; i += 500) {
    const { data, error } = await db.from("flow_items").upsert(read.sneakers.slice(i, i + 500), { onConflict: "collection_id,kind,nft_id" }).select("nft_id")
    if (error) throw new Error(`flow_items sneaker write: ${error.message}`)
    counts.sneakers_written += Array.isArray(data) ? data.length : 0
  }
  if (counts.sneakers_written !== read.sneakers.length) throw new Error(`flow_items wrote ${counts.sneakers_written} of ${read.sneakers.length} Sneakerz`)
  for (let i = 0; i < read.ballerz.length; i += 500) {
    const { data, error } = await db.from("flow_items").upsert(read.ballerz.slice(i, i + 500), { onConflict: "collection_id,kind,nft_id" }).select("nft_id")
    if (error) throw new Error(`flow_items write: ${error.message}`)
    counts.ballerz_written += Array.isArray(data) ? data.length : 0
  }
  if (counts.ballerz_written !== read.ballerz.length) throw new Error(`flow_items wrote ${counts.ballerz_written} of ${read.ballerz.length}`)
  return counts
}
