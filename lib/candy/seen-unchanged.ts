// lib/candy/seen-unchanged.ts
//
// Cards a walk can mark as SEEN without fetching their metadata (2026-12-11).
//
// The Candy registry walk (app/api/ingest/candy-editions) meets the same ~266
// 2024 Team Ball cards on every run without their off-chain JSON, fetches each
// from public gateways, and fails the whole run when more than 10 % of those
// fetches fail (0, 19, 47 and 79 failed on four consecutive runs; 2 of 5 runs
// failed in three days). Every one of those cards is already stored, under the
// same owner, with a complete edition. Nothing about it needs writing.
//
// This is the NO-CHANGE subset of the collections census's REUSE path
// (lib/candy/collections-census.ts), and deliberately only that subset: a card
// qualifies when its stored holding already says what a fresh read would write.
// So this module never writes an edition key, a label, a serial or an owner. It
// names the cards, and the caller marks their rows seen. Anything it is not
// sure of goes to the metadata fetch exactly as before:
//
//   - no stored row for the CURRENT owner (a transfer, or a card held in a
//     marketplace escrow, whose row sits under its seller);
//   - the stored edition is not complete (no thumbnail);
//   - the stored key is a split key (#259: it merges different cards);
//   - the stored key is an alias (#247: the card belongs on its canonical key);
//   - a 1-of-1 edition that is not keyed by this card's own id (a name-keyed
//     1/1 merged different cards);
//   - a burnt card, a card without an id or an owner;
//   - ANY read error here: nothing is reused and every card is fetched.
//
// Solana addresses are case-sensitive: owners are compared exactly.

import type { DasAsset } from "@/lib/chains/solana/das"
import { CANDY_MLB_UUID, isBurnt } from "@/lib/chains/solana/normalize"
import { isUnhydrated } from "@/lib/chains/solana/hydrate"
import { isSplitEditionKey } from "@/lib/chains/solana/candy-split-editions"

const READ_CHUNK = 150
const WRITE_CHUNK = 500

export interface SeenUnchanged {
  id: string
  wallet: string
  edition_key: string
}

export interface StoredHolding {
  wallet: string
  edition_key: string
}

export interface StoredEdition {
  circulation_count: number | null
  thumbnail_url: string | null
}

/** Pure decision. `editions` holds every stored edition the rows name; `aliasKeys` the keys that are aliases. */
export function pickSeenUnchanged(
  assets: DasAsset[],
  rows: Map<string, StoredHolding[]>,
  editions: Map<string, StoredEdition>,
  aliasKeys: Set<string>,
): SeenUnchanged[] {
  const out: SeenUnchanged[] = []
  for (const a of assets) {
    const id = a.id
    const owner = a.ownership?.owner
    if (!id || !owner) continue
    if (!isUnhydrated(a) || isBurnt(a)) continue
    const row = (rows.get(id) ?? []).find((r) => r.wallet === owner)
    if (!row || !row.edition_key) continue
    const ed = editions.get(row.edition_key)
    if (!ed || !ed.thumbnail_url) continue
    if (isSplitEditionKey(row.edition_key)) continue
    if (aliasKeys.has(row.edition_key)) continue
    if (ed.circulation_count === 1 && !row.edition_key.endsWith(`-${id.slice(0, 12)}`)) continue
    out.push({ id, wallet: owner, edition_key: row.edition_key })
  }
  return out
}

/** Reads what is stored for the page's unhydrated cards and names the unchanged ones. Never throws. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function findSeenUnchanged(db: any, assets: DasAsset[]): Promise<{ seen: SeenUnchanged[]; error: string | null }> {
  try {
    const cand = assets.filter((a) => a.id && a.ownership?.owner && isUnhydrated(a) && !isBurnt(a))
    if (cand.length === 0) return { seen: [], error: null }
    const ids = [...new Set(cand.map((a) => a.id))]
    const rows = new Map<string, StoredHolding[]>()
    for (let i = 0; i < ids.length; i += READ_CHUNK) {
      const { data, error } = await db.from("wallet_moments_cache")
        .select("moment_id,wallet_address,edition_key")
        .eq("collection_id", CANDY_MLB_UUID)
        .in("moment_id", ids.slice(i, i + READ_CHUNK))
        .order("moment_id", { ascending: true })
        .order("wallet_address", { ascending: true })
      if (error) return { seen: [], error: `holdings read: ${error.message}` }
      for (const r of (data ?? []) as Array<{ moment_id: string; wallet_address: string; edition_key: string | null }>) {
        if (!r.edition_key) continue
        const list = rows.get(r.moment_id) ?? []
        list.push({ wallet: r.wallet_address, edition_key: r.edition_key })
        rows.set(r.moment_id, list)
      }
    }
    const keys = [...new Set([...rows.values()].flat().map((r) => r.edition_key))]
    const editions = new Map<string, StoredEdition>()
    const aliasKeys = new Set<string>()
    for (let i = 0; i < keys.length; i += READ_CHUNK) {
      const chunk = keys.slice(i, i + READ_CHUNK)
      const ed = await db.from("editions")
        .select("external_id,circulation_count,thumbnail_url")
        .eq("collection_id", CANDY_MLB_UUID)
        .in("external_id", chunk)
      if (ed.error) return { seen: [], error: `editions read: ${ed.error.message}` }
      for (const e of (ed.data ?? []) as Array<{ external_id: string; circulation_count: number | null; thumbnail_url: string | null }>) {
        editions.set(e.external_id, { circulation_count: e.circulation_count, thumbnail_url: e.thumbnail_url })
      }
      const al = await db.from("candy_edition_key_aliases").select("alias_key").in("alias_key", chunk)
      if (al.error) return { seen: [], error: `aliases read: ${al.error.message}` }
      for (const r of (al.data ?? []) as Array<{ alias_key: string }>) aliasKeys.add(r.alias_key)
    }
    return { seen: pickSeenUnchanged(cand, rows, editions, aliasKeys), error: null }
  } catch (e) {
    return { seen: [], error: e instanceof Error ? e.message : String(e) }
  }
}

/**
 * Marks the rows seen (candy_touch_wmc_seen: only a row not seen for 3 days is
 * written, and a locked row is skipped). A failure is counted, never thrown: the
 * weekly prune's window is 14 days and the next run retries.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function touchSeenUnchanged(db: any, seen: SeenUnchanged[]): Promise<{ touched: number; errors: number }> {
  let touched = 0
  let errors = 0
  for (let i = 0; i < seen.length; i += WRITE_CHUNK) {
    const chunk = seen.slice(i, i + WRITE_CHUNK)
    try {
      const { data, error } = await db.rpc("candy_touch_wmc_seen", {
        p_wallets: chunk.map((s) => s.wallet),
        p_moments: chunk.map((s) => s.id),
      })
      if (error) errors++
      else touched += typeof data === "number" ? data : 0
    } catch {
      errors++
    }
  }
  return { touched, errors }
}
