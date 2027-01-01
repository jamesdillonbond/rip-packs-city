// Name and price the pins a wallet's first read just wrote.
//
// 2026-12-31: the chain walk writes a pin's id, set-level key and serial. WHICH pin it is (render_id) comes
// from the hourly :37 lane and its price from the hourly :09 job, so a wallet read on demand would show
// "$0 · 2,333 Pins" for up to 90 minutes. This does both for one wallet, in the same read.
//
// Pins neither source can name stay NULL (unpriced, never $0) for the hourly lane. Never throws.

import { resolvePinnacleRenderIds } from "@/lib/pinnacle/render-lookup"

const PINNACLE_COLLECTION_ID = "7dd9dd11-e8b6-45c4-ac99-71331f959714"
const PAGE = 500

export type PinFillResult = {
  unnamed: number
  filled: number
  unresolvable: number
  atlasErrors: number
  /** True when every page was reached before the deadline. */
  complete: boolean
  error: string | null
}

export async function fillWalletPins(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  wallet: string,
  deadlineAt: number,
): Promise<PinFillResult> {
  const out: PinFillResult = { unnamed: 0, filled: 0, unresolvable: 0, atlasErrors: 0, complete: false, error: null }
  const apply = async (map: Record<string, { r: string; s: number | null }>) => {
    const { data, error } = await db.rpc("fill_pinnacle_wallet_pins", { p_wallet: wallet, p_map: map })
    if (error) throw new Error(`fill: ${error.message}`)
    out.filled += Number(data) || 0
  }
  try {
    // Keyset, not offset: filled rows leave the set being paged.
    let after = ""
    for (;;) {
      if (Date.now() > deadlineAt) return out
      const { data, error } = await db
        .from("wallet_moments_cache")
        .select("moment_id")
        .eq("wallet_address", wallet)
        .eq("collection_id", PINNACLE_COLLECTION_ID)
        .is("render_id", null)
        .gt("moment_id", after)
        .order("moment_id", { ascending: true })
        .limit(PAGE)
      if (error) throw new Error(`read: ${error.message}`)
      const ids = ((data ?? []) as Array<{ moment_id: unknown }>).map((r) => String(r.moment_id))
      if (ids.length > 0) {
        out.unnamed += ids.length
        const look = await resolvePinnacleRenderIds(db, ids)
        if (look.mintReadError) out.error = out.error ?? `mint records: ${look.mintReadError}`
        out.atlasErrors += look.atlasErrors
        out.unresolvable += look.unresolvable.length
        const map: Record<string, { r: string; s: number | null }> = {}
        for (const [id, hit] of look.hits) map[id] = { r: hit.render_id, s: hit.serial }
        if (Object.keys(map).length > 0) await apply(map)
        after = ids[ids.length - 1]
      }
      if (ids.length < PAGE) break
    }
    // The empty map runs the price arm alone: pins the hourly lane named while this ran.
    await apply({})
    out.complete = true
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e)
  }
  return out
}
