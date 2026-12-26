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
// The daily walk is STATELESS and owns no id range (the first full walk, 12-06, missed 4,880
// Players minted outside the two ranges it had been given):
//   REFRESH   the ids RPC already knows, one seventh a day (get_mfl_catalog_slice): the seventh whose
//             stored reads are OLDEST (stalestSlice), so the catalog is re-read weekly with no cursor to
//             corrupt and a day that never ran is caught up the next morning. Until 2026-12-24 the UTC day
//             chose it, and the missed 12-19 run left 60,266 Players on 12-12 ratings for a second week;
//   DISCOVER  ids the squad census found in a wallet that flow_items lacks
//             (get_mfl_uncataloged_held_ids) — a newly minted Player sits in MFL's distribution
//             account first, so it is found the day after it is minted, wherever its id is.
// A backfill passes from/to and walks every id in that range. A rating that differs from the
// stored one is logged by mfl_player_catalog_apply.
//
// Honesty rules:
//   * a batch whose script or write failed changes nothing and fails the run, by count;
//   * ok is derived from rows that LANDED (written = offered, no failed batch);
//   * "found" is what the chain returned — an id it did not return is not written as anything.

import { MFL_ADDRESS, MFL_COLLECTION_ID, intTrait, parsePositions } from "@/lib/flow-items/registry"
import type { CensusChain, CensusReport } from "@/lib/flow-items/census"
import { errorKeepingCode } from "@/lib/error-keeping-code"

/** A backfill never asks for more ids than this in one call (40 scripts). */
export const MFL_BACKFILL_MAX_IDS = 20_000
/** Held-but-uncataloged ids one daily run will read. */
export const MFL_DISCOVER_MAX_IDS = 20_000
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

/** The slice a UTC day reads: only the fallback when the stored read times cannot be read. */
export function sliceForDay(nowIso: string): number {
  return Math.floor(Date.parse(nowIso) / 86_400_000) % MFL_CATALOG_SLICES
}

/** Blocks of 500 ids sampled per slice, one Player each, spread over the dense id range (1..~412k). */
const SAMPLE_BLOCKS = 15
/** Fewer readable Players than this and a slice's age is not known. */
const SAMPLE_MIN = 8

/** Pure: the Players whose read times stand for each slice (get_mfl_catalog_slice: floor(id / 500) % slices). */
export function sliceSampleIds(): number[] {
  const out: number[] = []
  for (let s = 0; s < MFL_CATALOG_SLICES; s++) {
    for (let k = 0; k < SAMPLE_BLOCKS; k++) out.push((s + MFL_CATALOG_SLICES * (k * 7 + 3)) * MFL_PLAYER_BATCH + 250)
  }
  return out
}

/**
 * Pure: the slice read longest ago, by the MEDIAN read time of its sample. The median, not the oldest: one
 * Player the chain no longer returns keeps its old read for ever and would pin the walk to its slice.
 * A slice with a failed batch still moves on (most of it was read) and the failed run says so.
 * Throws when any slice has too few Players to say.
 */
export function stalestSlice(rows: Array<{ nft_id: unknown; traits_read_at: unknown }>): number {
  const times: number[][] = Array.from({ length: MFL_CATALOG_SLICES }, () => [])
  for (const r of rows) {
    const id = Number(r.nft_id)
    if (!Number.isSafeInteger(id) || id < 1) throw new Error("slice ages: an id is not a whole number")
    // Never read = older than anything read.
    const t = r.traits_read_at === null || r.traits_read_at === undefined ? 0 : Date.parse(String(r.traits_read_at))
    if (!Number.isFinite(t)) throw new Error("slice ages: an unreadable time")
    times[Math.floor(id / MFL_PLAYER_BATCH) % MFL_CATALOG_SLICES].push(t)
  }
  const medians = times.map((t, s) => {
    if (t.length < SAMPLE_MIN) throw new Error(`slice ages: ${t.length} Players read for slice ${s}`)
    return t.sort((a, b) => a - b)[Math.floor((t.length - 1) / 2)]
  })
  return medians.indexOf(Math.min(...medians))
}

async function readStalestSlice(db: Db): Promise<number> {
  const { data, error } = await db.from("flow_items").select("nft_id,traits_read_at").eq("collection_id", MFL_COLLECTION_ID).eq("kind", "player").in("nft_id", sliceSampleIds())
  if (error || !Array.isArray(data)) throw new Error(`slice ages: ${error?.message ?? "no data"}`)
  return stalestSlice(data)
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

async function idList(db: Db, fn: string, args: Record<string, unknown>): Promise<number[]> {
  const { data, error } = await db.rpc(fn, args)
  if (error) throw new Error(`${fn}: ${error.message}`)
  if (!Array.isArray(data)) throw new Error(`${fn}: not a list`)
  const ids = data.map((x) => Number(x))
  if (ids.some((x) => !Number.isSafeInteger(x) || x < 1)) throw new Error(`${fn}: an id is not a whole number`)
  return ids
}

/**
 * One catalog walk: `from`/`to` for a backfill range, otherwise the slice read longest ago. Never throws.
 * Also reports the chain's totalSupply beside the Players RPC now knows (a read failure there is
 * reported, not zeroed): the gap is Players in wallets RPC has never seen.
 */
export async function runMflCatalogWalk(db: Db, chain: Pick<CensusChain, "runScript">, opts: { from?: number | null; to?: number | null }, nowIso: string): Promise<CensusReport> {
  const counts: Record<string, number | string | null> = {}
  try {
    const ranged = opts.from != null && opts.to != null
    if (ranged && (!Number.isSafeInteger(opts.from) || !Number.isSafeInteger(opts.to) || (opts.from as number) < 1 || (opts.to as number) < (opts.from as number))) {
      return { ok: false, error: "from/to must be whole numbers with 1 <= from <= to", counts }
    }
    if (ranged && (opts.to as number) - (opts.from as number) + 1 > MFL_BACKFILL_MAX_IDS) {
      return { ok: false, error: `a range may hold at most ${MFL_BACKFILL_MAX_IDS} ids`, counts }
    }
    const problems: string[] = []
    let slice: number | null = null
    if (!ranged) {
      // Unknown ages still refresh the day's slice, and fail the run: a silent fallback would never catch a missed day up.
      try {
        slice = await readStalestSlice(db)
      } catch (e) {
        slice = sliceForDay(nowIso)
        counts.slice_pick_error = e instanceof Error ? e.message : String(e)
        problems.push(`chose the slice by the calendar (${counts.slice_pick_error})`)
      }
    }
    let ids: number[]
    if (ranged) {
      ids = Array.from({ length: (opts.to as number) - (opts.from as number) + 1 }, (_, i) => (opts.from as number) + i)
    } else {
      // Both lists must be READ: a failed read is a failed run, never an empty walk reported as ok.
      const known = await idList(db, "get_mfl_catalog_slice", { p_slice: slice, p_slices: MFL_CATALOG_SLICES })
      const fresh = await idList(db, "get_mfl_uncataloged_held_ids", { p_limit: MFL_DISCOVER_MAX_IDS })
      counts.refresh_ids = known.length
      counts.discovered_ids = fresh.length
      ids = [...new Set([...known, ...fresh])]
    }
    counts.mode = ranged ? `range ${opts.from}-${opts.to}` : `slice ${slice} of ${MFL_CATALOG_SLICES}`
    const w = await walkMflPlayers(db, chain, ids, nowIso)
    counts.ids_asked = w.idsAsked
    counts.players_found = w.found
    counts.rows_offered = w.offered
    counts.rows_written = w.written
    counts.players_new = w.inserted
    counts.rating_changes = w.ratingChanges
    counts.batches_failed = w.failedBatches

    // An empty daily list means the catalog itself read as empty: that is a failure, not a quiet day.
    if (!ranged && ids.length === 0) problems.push("no known Player ids to refresh")
    if (w.failedBatches > 0) problems.push(`${w.failedBatches} batch(es) failed (${w.firstError})`)
    if (w.written !== w.offered) problems.push(`wrote ${w.written} of ${w.offered}`)

    // The rating histogram behind every Player page's scarcity line (mfl_rating_counts) is rebuilt
    // after the daily walk — not after each backfill call. Its own failure flag, and it fails the run:
    // a walk whose derived counts did not refresh is not a clean walk.
    if (!ranged) {
      try {
        const { data, error } = await db.rpc("mfl_refresh_rating_counts")
        if (error) throw errorKeepingCode(error)
        const d = (data ?? {}) as Record<string, unknown>
        if (!Number.isInteger(Number(d.players)) || Number(d.players) <= 0) throw new Error("the histogram counted no Players")
        counts.histogram_players = Number(d.players)
      } catch (e) {
        counts.histogram_error = e instanceof Error ? e.message : String(e)
        problems.push(`rating histogram refresh failed (${counts.histogram_error})`)
      }
      // The narrow table the catalog browser filters (mfl_player_facets) follows flow_items once a day.
      try {
        const { data, error } = await db.rpc("mfl_refresh_player_facets")
        if (error) throw errorKeepingCode(error)
        const d = (data ?? {}) as Record<string, unknown>
        if (!Number.isInteger(Number(d.facets)) || Number(d.facets) <= 0 || Number(d.facets) !== Number(d.players)) throw new Error(`facets ${String(d.facets)} of ${String(d.players)} Players`)
        counts.facets = Number(d.facets)
      } catch (e) {
        counts.facets_error = e instanceof Error ? e.message : String(e)
        problems.push(`catalog browser refresh failed (${counts.facets_error})`)
      }
      // Age multipliers (mfl_age_multipliers) are re-fit from the last 75 days of sales each day.
      // Zero sales to learn from is a failure to report, not a table to leave silently stale.
      try {
        const { data, error } = await db.rpc("mfl_refresh_age_multipliers")
        if (error) throw errorKeepingCode(error)
        const d = (data ?? {}) as Record<string, unknown>
        if (!Number.isInteger(Number(d.sales)) || Number(d.sales) <= 0) throw new Error("no sale with a known age to learn from")
        counts.age_multiplier_sales = Number(d.sales)
      } catch (e) {
        counts.age_multiplier_error = e instanceof Error ? e.message : String(e)
        problems.push(`age multiplier refresh failed (${counts.age_multiplier_error})`)
      }
    }

    // Coverage check, its own failure flag: never a fabricated 0.
    try {
      const supply = Number(await chain.runScript(MFL_PLAYER_SUPPLY_SCRIPT, [], 20_000))
      const { count, error } = await db.from("flow_items").select("nft_id", { count: "exact", head: true }).eq("collection_id", MFL_COLLECTION_ID).eq("kind", "player")
      if (!Number.isSafeInteger(supply) || error || typeof count !== "number") throw errorKeepingCode(error, "supply or count unreadable")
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
