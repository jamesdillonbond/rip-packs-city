// lib/candy/sealed-packs.ts
//
// Sealed Candy packs of every product (2026-12-24). The chain walks read these pack assets anyway and used to drop
// them; noteSealedPacks() files them in candy_sealed_packs. The wallet panel reads them back through
// lib/candy/wallet-sealed-packs.ts.

import type { DasAsset } from "@/lib/chains/solana/das"
import { isBurnt, isPack, normalizePack } from "@/lib/chains/solana/normalize"

export interface SealedPackRow {
  token_mint: string
  pack_collection: string
  owner: string
  name: string | null
  serial_number: number | null
  pack_supply: number | null
}

/** The sealed packs among these assets. An asset without an owner or a collection is left out, never guessed. */
export function sealedPackRows(assets: readonly DasAsset[], owner?: string): SealedPackRow[] {
  const out: SealedPackRow[] = []
  for (const a of assets) {
    if (!a.id || !isPack(a) || isBurnt(a)) continue
    const coll = a.grouping?.find((g) => g.group_key === "collection")?.group_value
    const p = normalizePack(a)
    const holder = owner ?? p.owner
    if (!coll || !holder) continue
    out.push({ token_mint: p.token_mint, pack_collection: coll, owner: holder, name: p.name, serial_number: p.serial_number, pack_supply: p.pack_supply })
  }
  return out
}

/** Failures are returned, never thrown: a pack that could not be filed must not stop the card walk. */
export async function noteSealedPacks(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  rows: readonly SealedPackRow[],
  opts: { gone?: readonly string[]; seenAt: string; completeWallet?: string },
): Promise<{ written: number; removed: number; error: string | null }> {
  const gone = opts.gone ?? []
  if (rows.length === 0 && gone.length === 0 && !opts.completeWallet) return { written: 0, removed: 0, error: null }
  try {
    const { data, error } = await db.rpc("candy_note_sealed_packs", { p_rows: rows, p_gone: gone, p_seen_at: opts.seenAt, p_wallet: opts.completeWallet ?? null })
    if (error) return { written: 0, removed: 0, error: String(error.message ?? error).slice(0, 200) }
    return { written: Number(data?.written ?? 0), removed: Number(data?.removed ?? 0), error: null }
  } catch (e) {
    return { written: 0, removed: 0, error: (e instanceof Error ? e.message : String(e)).slice(0, 200) }
  }
}
