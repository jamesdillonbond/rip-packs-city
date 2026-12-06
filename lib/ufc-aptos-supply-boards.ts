// lib/ufc-aptos-supply-boards.ts
//
// UFC Strike overview: "Fewest on Aptos" and "Still in UFC Strike's store" (2026-12-06).
//
// WHY: the migration to Aptos is opt-in, so an edition minted to 3,000 can have a handful of Moments a
// collector can actually buy, and UFC Strike's own wallets still hold unsold stock of others. Both are the
// first questions a UFC collector asks about supply, and both are answered by counts the census lane already
// writes per edition (ufc_aptos_collections: current_supply, holders, issuer_held).
//
// THREE STATES: `ok:false` = a read failed or was clamped (the page says it couldn't load); `ok:true` with
// empty lists = the counts exist and nothing qualifies. An edition with any unread count is left out of both
// lists (pickUfcAptosSupplyBoards), and the lists are withheld entirely until MOST editions have holder
// counts: a "scarcest" list picked from a third of the editions would name the wrong ones.

import { supabaseAdmin } from "@/lib/supabase"
import { apiReadTimeoutMs } from "@/lib/api/bounded-read"
import { withQueryDeadline } from "@/lib/analytics/rpc-with-retry"
import { pickUfcAptosSupplyBoards, type UfcAptosSupplyBoards, type UfcAptosSupplyCountRow } from "@/lib/ufc-aptos"

type Raw = { data: unknown; error: unknown }
const READ_CAP = 1000
/** Share of mapped editions that must carry a holder count before a ranking over them is shown. */
export const MIN_HOLDER_COVERAGE = 0.95

export async function readUfcAptosSupplyBoards(
  db: any = supabaseAdmin, // eslint-disable-line @typescript-eslint/no-explicit-any
): Promise<{ ok: true; boards: UfcAptosSupplyBoards } | { ok: false }> {
  try {
    const collRes = await withQueryDeadline<Raw>(
      db.from("ufc_aptos_collections")
        .select("aptos_collection_id,edition_id,current_supply,max_supply,holders,issuer_held")
        .order("aptos_collection_id", { ascending: true })
        .limit(READ_CAP),
      "ufc-aptos-supply-boards/collections",
      apiReadTimeoutMs(),
    )
    if (collRes.error) return { ok: false }
    const all = (collRes.data ?? []) as Array<UfcAptosSupplyCountRow>
    if (all.length >= READ_CAP) return { ok: false }
    const mapped = all.filter((r) => r.edition_id != null)
    if (mapped.length === 0) return { ok: false }
    const counted = mapped.filter((r) => r.holders != null && r.issuer_held != null).length
    if (counted < mapped.length * MIN_HOLDER_COVERAGE) return { ok: false }

    const picked = pickUfcAptosSupplyBoards(mapped)
    const ids = Array.from(new Set([...picked.scarcest, ...picked.storeStock].map((r) => r.editionId)))
    const names = new Map<string, { external_id: string | null; player_name: string | null; set_name: string | null }>()
    if (ids.length > 0) {
      const edRes = await withQueryDeadline<Raw>(
        db.from("editions").select("id,external_id,player_name,set_name").in("id", ids),
        "ufc-aptos-supply-boards/editions",
        apiReadTimeoutMs(),
      )
      // A failed name read fails the block: a list of counts with no names is not a list a reader can use.
      if (edRes.error) return { ok: false }
      for (const e of (edRes.data ?? []) as Array<{ id: string; external_id: string | null; player_name: string | null; set_name: string | null }>) names.set(e.id, e)
    }
    const named = <T extends { editionId: string }>(r: T) => {
      const e = names.get(r.editionId)
      return { ...r, editionKey: e?.external_id ?? null, fighter: e?.player_name ?? null, setName: e?.set_name ?? null }
    }
    return { ok: true, boards: { scarcest: picked.scarcest.map(named), storeStock: picked.storeStock.map(named) } }
  } catch {
    return { ok: false }
  }
}
