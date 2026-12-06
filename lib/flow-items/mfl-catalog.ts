// lib/flow-items/mfl-catalog.ts
//
// MFL Player catalog (2026-12-06): every minted Player's traits, read with NO holder.
//
// Until now RPC read a Player only from its holder's collection, at a sale or a pull, so it knew
// 149,836 of 421,335 Players. The deployed contract (0x8ebcbfd516b1da27 MFLPlayer, read 12-06)
// exposes two public functions that need no holder:
//   MFLPlayer.getPlayerData(id: UInt64): PlayerData?
//   MFLPlayer.resolveViewFromData(_ view: Type, playerData: PlayerData): AnyStruct?
// The Traits view built from them is the same one the holder read returns, so the stored
// `flow_items.traits` shape does not change.
//
// Measured 12-06 from the sandbox: 500 ids per script ≈ 4.3 s; 2,000 fails (computation limit —
// the cost is the lookup in MFL's player dictionary, not the answer's size). The id space is
// dense 1..~412k plus a block from 700,001 (max seen 709,581); absent ids are not errors.
//
// The walk is STATELESS: the daily call covers one seventh of the id space, chosen by the UTC
// day, so the whole catalog is re-read weekly with no cursor to corrupt. A backfill passes
// from/to. A rating that differs from the stored one is logged by mfl_player_catalog_apply.
//
// Honesty rules:
//   * a batch whose script or write failed changes nothing and fails the run, by count;
//   * ok is derived from rows that LANDED (written = offered, no failed batch);
//   * "found" is what the chain returned — an id it did not return is not written as anything.

import { MFL_ADDRESS, MFL_COLLECTION_ID, intTrait, parsePositions } from "@/lib/flow-items/registry"
import type { CensusChain, CensusReport } from "@/lib/flow-items/census"

/** Where Player ids live (measured 12-06). `supply_minus_known` in the run report is the check that these still cover the chain. */
export const MFL_PLAYER_ID_RANGES: ReadonlyArray<readonly [number, number]> = [[1, 430_000], [700_001, 720_000]]
export const MFL_PLAYER_BATCH = 500
export const MFL_CATALOG_SLICES = 7
/** MFLAdmin.imageHostUrl() on 12-06; the card URL is the contract's own Display thumbnail. */
export const MFL_IMAGE_HOST = "https://d13e14gtps4iwl.cloudfront.net"

export const MFL_PLAYER_DATA_SCRIPT = `import MetadataViews from 0x1d7e57aa55817448
import MFLPlayer from ${MFL_ADDRESS}
access(all) fun main(ids: [UInt64]): {UInt64: {String: AnyStruct}} {
  let out: {UInt64: {String: AnyStruct}} = {}
  for id in ids {
    if let d = MFLPlayer.getPlayerData(id: id) {
      let t: {String: AnyStruct} = {}
      if let v = MFLPlayer.resolveViewFromData(Type<MetadataViews.Traits>(), playerData: d) {
        if let tt = v as? MetadataViews.Traits { for x in tt.traits { t[x.name] = x.value } }
      }
      out[id] = t
    }
  }
  return out
}`

export const MFL_PLAYER_SUPPLY_SCRIPT = `import MFLPlayer from ${MFL_ADDRESS}
access(all) fun main(): UInt64 { return MFLPlayer.totalSupply }`

export interface CatalogRow {
  nft_id: number
  name: string | null
  image_url: string | null
  traits: Record<string, unknown>
  overall: number | null
  positions: string[] | null
}

/** Pure: one Player's traits → its catalog row, or null when the answer is not a traits object. */
export function catalogRow(id: number, traits: unknown): CatalogRow | null {
  if (!Number.isSafeInteger(id) || id < 1) return null
  if (!traits || typeof traits !== "object" || Array.isArray(traits)) return null
  const t = traits as Record<string, unknown>
  // An empty dictionary means the Traits view did not resolve: not a Player RPC can describe.
  if (Object.keys(t).length === 0) return null
  const overall = intTrait(t.overall)
  const name = typeof t.name === "string" && t.name.trim() !== "" ? t.name : null
  return {
    nft_id: id,
    name,
    // The contract builds the card URL from the id and the rating; without a rating there is no card.
    image_url: overall === null ? null : `${MFL_IMAGE_HOST}/players/v2/${id}/card.png?co=${overall}`,
    traits: t,
    overall,
    positions: parsePositions(t.positions),
  }
}

/** Pure: every id in [from, to] that lies inside a known id range. */
export function idsBetween(from: number, to: number): number[] {
  const out: number[] = []
  for (const [lo, hi] of MFL_PLAYER_ID_RANGES) {
    for (let i = Math.max(lo, from); i <= Math.min(hi, to); i++) out.push(i)
  }
  return out
}

/**
 * Pure: the ids of one daily slice. The id space is cut into BATCH-sized blocks and block b belongs
 * to slice b % slices, so each slice is spread over the whole space and the seven slices cover it
 * exactly once.
 */
export function sliceIds(slice: number, slices = MFL_CATALOG_SLICES): number[] {
  const all = idsBetween(1, Number.MAX_SAFE_INTEGER)
  const out: number[] = []
  for (let b = 0; b * MFL_PLAYER_BATCH < all.length; b++) {
    if (b % slices !== ((slice % slices) + slices) % slices) continue
    for (let i = b * MFL_PLAYER_BATCH; i < Math.min(all.length, (b + 1) * MFL_PLAYER_BATCH); i++) out.push(all[i])
  }
  return out
}

/** The slice a UTC day reads. */
export function sliceForDay(nowIso: string): number {
  return Math.floor(Date.parse(nowIso) / 86_400_000) % MFL_CATALOG_SLICES
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

async function pool<T>(jobs: T[], concurrency: number, fn: (job: T) => Promise<void>) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    while (next < jobs.length) await fn(jobs[next++])
  }))
}

export interface CatalogWalk {
  idsAsked: number
  found: number
  offered: number
  written: number
  inserted: number
  ratingChanges: number
  failedBatches: number
  firstError: string | null
}

/** Reads `ids` from the chain and writes what it finds. A failed batch (script OR write) is counted, never half-applied. */
export async function walkMflPlayers(db: Db, chain: Pick<CensusChain, "runScript">, ids: number[], nowIso: string, concurrency = 4): Promise<CatalogWalk> {
  const batches: number[][] = []
  for (let i = 0; i < ids.length; i += MFL_PLAYER_BATCH) batches.push(ids.slice(i, i + MFL_PLAYER_BATCH))
  const w: CatalogWalk = { idsAsked: ids.length, found: 0, offered: 0, written: 0, inserted: 0, ratingChanges: 0, failedBatches: 0, firstError: null }
  await pool(batches, concurrency, async (batch) => {
    try {
      const res = (await chain.runScript(MFL_PLAYER_DATA_SCRIPT, [{ type: "Array", value: batch.map((i) => ({ type: "UInt64", value: String(i) })) }], 45_000)) as Record<string, unknown>
      if (!res || typeof res !== "object" || Array.isArray(res)) throw new Error("mfl player read: not a dictionary")
      const rows: CatalogRow[] = []
      for (const [id, traits] of Object.entries(res)) {
        const row = catalogRow(Number(id), traits)
        // One unreadable Player fails its batch: a half-read batch is not a read.
        if (!row) throw new Error(`mfl player read: unreadable traits for ${id}`)
        rows.push(row)
      }
      if (rows.length === 0) return
      const { data, error } = await db.rpc("mfl_player_catalog_apply", { p_rows: rows, p_now: nowIso })
      if (error) throw new Error(`mfl player write: ${error.message}`)
      const d = (data ?? {}) as Record<string, unknown>
      const written = Number(d.written)
      if (!Number.isInteger(written) || written !== rows.length) throw new Error(`mfl player write: wrote ${String(d.written)} of ${rows.length}`)
      w.found += rows.length
      w.offered += rows.length
      w.written += written
      w.inserted += Number(d.inserted) || 0
      w.ratingChanges += Number(d.rating_changes) || 0
    } catch (e) {
      w.failedBatches++
      if (w.firstError === null) w.firstError = e instanceof Error ? e.message : String(e)
    }
  })
  return w
}

/**
 * One catalog walk: `from`/`to` for a backfill range, otherwise today's slice. Never throws.
 * Also reports the chain's totalSupply beside the Players RPC now knows — the check that
 * MFL_PLAYER_ID_RANGES still covers the chain (a read failure there is reported, not zeroed).
 */
export async function runMflCatalogWalk(db: Db, chain: Pick<CensusChain, "runScript">, opts: { from?: number | null; to?: number | null }, nowIso: string): Promise<CensusReport> {
  const counts: Record<string, number | string | null> = {}
  try {
    const ranged = opts.from != null && opts.to != null
    if (ranged && (!Number.isSafeInteger(opts.from) || !Number.isSafeInteger(opts.to) || (opts.from as number) < 1 || (opts.to as number) < (opts.from as number))) {
      return { ok: false, error: "from/to must be whole numbers with 1 <= from <= to", counts }
    }
    const slice = ranged ? null : sliceForDay(nowIso)
    const ids = ranged ? idsBetween(opts.from as number, opts.to as number) : sliceIds(slice as number)
    counts.mode = ranged ? `range ${opts.from}-${opts.to}` : `slice ${slice} of ${MFL_CATALOG_SLICES}`
    const w = await walkMflPlayers(db, chain, ids, nowIso)
    counts.ids_asked = w.idsAsked
    counts.players_found = w.found
    counts.rows_offered = w.offered
    counts.rows_written = w.written
    counts.players_new = w.inserted
    counts.rating_changes = w.ratingChanges
    counts.batches_failed = w.failedBatches

    const problems: string[] = []
    if (ids.length === 0) problems.push("no ids in range")
    if (w.failedBatches > 0) problems.push(`${w.failedBatches} batch(es) failed (${w.firstError})`)
    if (w.written !== w.offered) problems.push(`wrote ${w.written} of ${w.offered}`)

    // Coverage check, its own failure flag: never a fabricated 0.
    try {
      const supply = Number(await chain.runScript(MFL_PLAYER_SUPPLY_SCRIPT, [], 20_000))
      const { count, error } = await db.from("flow_items").select("nft_id", { count: "exact", head: true }).eq("collection_id", MFL_COLLECTION_ID).eq("kind", "player")
      if (!Number.isSafeInteger(supply) || error || typeof count !== "number") throw new Error(error?.message ?? "supply or count unreadable")
      counts.chain_supply = supply
      counts.players_known = count
      counts.supply_minus_known = supply - count
    } catch (e) {
      counts.coverage_error = e instanceof Error ? e.message : String(e)
    }
    return { ok: problems.length === 0, error: problems.length ? problems.join("; ") : null, counts }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), counts }
  }
}
