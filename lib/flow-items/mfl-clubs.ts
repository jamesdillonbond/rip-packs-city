// lib/flow-items/mfl-clubs.ts
//
// MFL Club catalog (2026-12-24): every Club read from MFL's contract with NO holder.
//
// RPC learned a Club only when it traded, so it knew 3,556 of 11,537. The contract
// (0x8ebcbfd516b1da27 MFLClub, read 12-24) answers for any id through two public functions, as MFLPlayer does:
//   MFLClub.getClubData(id: UInt64): ClubData?
//   MFLClub.resolveViewFromData(_ view: Type, clubData: ClubData): AnyStruct?
// The Traits view is the one the holder read returned (city, country, division), so stored rows keep their shape.
//
// Measured 12-24: 500 ids a script ≈ 0.9 s. Ids run 1..~11,500 plus a block at 150,014..158,920; absent ids are not
// errors. The whole walk is ~50 scripts, so it reads EVERY id each day rather than a slice: at a season turn every
// promotion and relegation is then logged within a day (mfl_club_division_changes, written by the apply function).
//
// The ids asked are the ranges below (each stretched past the highest Club known in it), every Club RPC knows, and
// every Club the squad census found in a wallet, so a Club minted outside the ranges is read the day after it is
// first held. Coverage is checked against the contract's own totalSupply, never assumed.
//
// Honesty rules, the Player catalog's: a failed batch (script or write) changes nothing and fails the run, by count;
// ok is derived from rows that LANDED; an id the chain did not return is not written as anything.

import { MFL_ADDRESS, MFL_COLLECTION_ID, intTrait } from "@/lib/flow-items/registry"
import type { CensusChain, CensusReport } from "@/lib/flow-items/census"
import { recordSquadValues } from "@/lib/flow-items/mfl-squad-value"
import { errorKeepingCode } from "@/lib/error-keeping-code"

export const MFL_CLUB_BATCH = 500
/** Where Club ids have been seen, and how far past the last known one each walk looks. */
export const MFL_CLUB_RANGES = [{ from: 1, to: 12_000 }, { from: 150_001, to: 159_500 }] as const
export const MFL_CLUB_LOOKAHEAD = 1_000
/** A walk never asks for more ids than this (120 scripts): past it something is wrong with the id list. */
export const MFL_CLUB_MAX_IDS = 60_000

export const MFL_CLUB_DATA_SCRIPT = `import MetadataViews from 0x1d7e57aa55817448
import MFLClub from ${MFL_ADDRESS}
access(all) fun main(ids: [UInt64]): {UInt64: {String: AnyStruct}} {
  let out: {UInt64: {String: AnyStruct}} = {}
  for id in ids {
    if let d = MFLClub.getClubData(id: id) {
      let t: {String: AnyStruct} = {}
      let r: {String: AnyStruct} = {}
      if let v = MFLClub.resolveViewFromData(Type<MetadataViews.Traits>(), clubData: d) {
        if let tt = v as? MetadataViews.Traits { for x in tt.traits { t[x.name] = x.value } }
      }
      if let v = MFLClub.resolveViewFromData(Type<MetadataViews.Display>(), clubData: d) {
        if let dd = v as? MetadataViews.Display { r["name"] = dd.name; r["image"] = dd.thumbnail.uri() }
      }
      r["traits"] = t
      out[id] = r
    }
  }
  return out
}`

export const MFL_CLUB_SUPPLY_SCRIPT = `import MFLClub from ${MFL_ADDRESS}
access(all) fun main(): UInt64 { return MFLClub.totalSupply }`

export interface ClubRow {
  nft_id: number
  name: string | null
  image_url: string | null
  traits: Record<string, unknown>
  division: number | null
}

/** Pure: one Club's answer → its row, or null when it is not a Club RPC can describe. */
export function clubRow(id: number, v: unknown): ClubRow | null {
  if (!Number.isSafeInteger(id) || id < 1 || !v || typeof v !== "object" || Array.isArray(v)) return null
  const r = v as Record<string, unknown>
  if (!r.traits || typeof r.traits !== "object" || Array.isArray(r.traits)) return null
  const traits = r.traits as Record<string, unknown>
  // An empty dictionary means the Traits view did not resolve.
  if (Object.keys(traits).length === 0) return null
  const text = (x: unknown) => (typeof x === "string" && x.trim() !== "" ? x.trim() : null)
  return { nft_id: id, name: text(r.name), image_url: text(r.image), traits, division: intTrait(traits.division) }
}

/** Pure: every id one walk asks for, sorted, once each. */
export function clubIdsToAsk(known: number[], held: number[]): number[] {
  const ids = new Set<number>()
  for (const r of MFL_CLUB_RANGES) {
    const seen = known.filter((id) => id >= r.from && id < r.to + 50_000)
    const to = Math.max(r.to, seen.reduce((m, id) => Math.max(m, id), 0) + MFL_CLUB_LOOKAHEAD)
    for (let id = r.from; id <= to; id++) ids.add(id)
  }
  for (const id of [...known, ...held]) if (Number.isSafeInteger(id) && id > 0) ids.add(id)
  return [...ids].sort((a, b) => a - b)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

/** Every Club id RPC has stored. Throws on a failed page: a partial list must not pass for the whole. */
async function readKnownClubIds(db: Db): Promise<number[]> {
  const out: number[] = []
  let after = 0
  for (let page = 0; page < 60; page++) {
    const { data, error } = await db.from("flow_items").select("nft_id").eq("collection_id", MFL_COLLECTION_ID).eq("kind", "club").gt("nft_id", after).order("nft_id", { ascending: true }).limit(1000)
    if (error || !Array.isArray(data)) throw new Error(`known Clubs read: ${error?.message ?? "no data"}`)
    for (const r of data as Array<{ nft_id: number | string }>) out.push(Number(r.nft_id))
    if (data.length < 1000) return out
    after = out[out.length - 1]
  }
  throw new Error("known Clubs read: page limit reached")
}

/** Every Club id the squad census found in a wallet. */
async function readHeldClubIds(db: Db): Promise<number[]> {
  const out: number[] = []
  let after = ""
  for (let page = 0; page < 200; page++) {
    const { data, error } = await db.from("mfl_wallet_holdings").select("address,club_ids").gt("clubs", 0).gt("address", after).order("address", { ascending: true }).limit(1000)
    if (error || !Array.isArray(data)) throw new Error(`held Clubs read: ${error?.message ?? "no data"}`)
    for (const r of data as Array<{ address: string; club_ids: Array<number | string> | null }>) for (const id of r.club_ids ?? []) out.push(Number(id))
    if (data.length < 1000) return out
    after = (data[data.length - 1] as { address: string }).address
  }
  throw new Error("held Clubs read: page limit reached")
}

/** One full Club walk, then the Pack type numbers and each squad's value for the day. Never throws: a failure is reported in `error` with `ok: false`. */
export async function runMflClubWalk(db: Db, chain: Pick<CensusChain, "runScript">, nowIso: string, concurrency = 4): Promise<CensusReport> {
  const counts: Record<string, number | string | null> = {}
  const problems: string[] = []
  try {
    const known = await readKnownClubIds(db)
    const held = await readHeldClubIds(db)
    counts.clubs_known_before = known.length
    const ids = clubIdsToAsk(known, held)
    counts.ids_asked = ids.length
    if (ids.length > MFL_CLUB_MAX_IDS) throw new Error(`${ids.length} ids to ask is past the ${MFL_CLUB_MAX_IDS} limit`)

    let offered = 0, landed = 0, inserted = 0, updated = 0, changes = 0, failed = 0
    let firstError: string | null = null
    const batches: number[][] = []
    for (let i = 0; i < ids.length; i += MFL_CLUB_BATCH) batches.push(ids.slice(i, i + MFL_CLUB_BATCH))
    let next = 0
    await Promise.all(Array.from({ length: Math.min(concurrency, batches.length) }, async () => {
      while (next < batches.length) {
        const batch = batches[next++]
        try {
          const res = (await chain.runScript(MFL_CLUB_DATA_SCRIPT, [{ type: "Array", value: batch.map((i) => ({ type: "UInt64", value: String(i) })) }], 45_000)) as Record<string, unknown>
          if (!res || typeof res !== "object" || Array.isArray(res)) throw new Error("mfl club read: not a dictionary")
          const rows: ClubRow[] = []
          for (const [id, v] of Object.entries(res)) {
            const row = clubRow(Number(id), v)
            // One unreadable Club fails its batch: a half-read batch is not a read.
            if (!row) throw new Error(`mfl club read: unreadable Club ${id}`)
            rows.push(row)
          }
          if (rows.length === 0) continue
          offered += rows.length
          const { data, error } = await db.rpc("mfl_club_catalog_apply", { p_rows: rows, p_now: nowIso })
          if (error) throw new Error(`mfl club write: ${error.message}`)
          const d = (data ?? {}) as Record<string, unknown>
          if (Number(d.offered) !== rows.length) throw new Error(`mfl club write: took ${String(d.offered)} of ${rows.length}`)
          landed += rows.length
          inserted += Number(d.inserted) || 0
          updated += Number(d.updated) || 0
          changes += Number(d.division_changes) || 0
        } catch (e) {
          failed++
          if (firstError === null) firstError = e instanceof Error ? e.message : String(e)
        }
      }
    }))
    Object.assign(counts, { rows_offered: offered, rows_written: landed, clubs_inserted: inserted, clubs_updated: updated, division_changes: changes, batches_failed: failed })
    if (failed > 0) problems.push(`${failed} batch(es) failed (${firstError})`)
    if (offered === 0) problems.push("the contract returned no Club")

    // Coverage, its own failure flag: never a fabricated 0. Clubs the contract counts and the walk did not find
    // are reported, not failed: MFL can hold ids RPC has never seen.
    try {
      const supply = Number(await chain.runScript(MFL_CLUB_SUPPLY_SCRIPT, [], 20_000))
      if (!Number.isSafeInteger(supply) || supply <= 0) throw new Error("supply unreadable")
      counts.chain_supply = supply
      counts.supply_minus_found = supply - offered
    } catch (e) {
      counts.coverage_error = e instanceof Error ? e.message : String(e)
    }
  } catch (e) {
    problems.push(e instanceof Error ? e.message : String(e))
  }

  // What each Pack type pulled (mfl_pack_type_stats), rebuilt once a day here. Its own failure flag, and it fails
  // the run; the Clubs above landed either way.
  try {
    const { data, error } = await db.rpc("refresh_mfl_pack_type_stats")
    if (error) throw errorKeepingCode(error)
    if (!Number.isInteger(Number(data)) || Number(data) <= 0) throw new Error("no Pack type")
    counts.pack_types = Number(data)
  } catch (e) {
    counts.pack_types_error = e instanceof Error ? e.message : String(e)
    problems.push(`Pack type refresh failed (${counts.pack_types_error})`)
  }

  // Each squad's value for the day (mfl_squad_value_daily), after the morning's census and Player catalog. Same rule.
  try {
    const v = await recordSquadValues(db, nowIso)
    Object.assign(counts, { squad_value_day: v.day, squads_valued: v.squads, squad_players: v.players, squad_players_priced: v.priced })
  } catch (e) {
    counts.squad_values_error = e instanceof Error ? e.message : String(e)
    problems.push(`squad values not recorded (${counts.squad_values_error})`)
  }
  return { ok: problems.length === 0, error: problems.length ? problems.join("; ") : null, counts }
}
