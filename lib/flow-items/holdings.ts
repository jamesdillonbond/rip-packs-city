// lib/flow-items/holdings.ts
//
// A wallet's MFL Players / Clubs / Packs or BALLERZ, read live from its public collections
// on chain (2026-11-28). IDs first (one script), then each NFT's traits from the same wallet
// (HOLDER_READ_SCRIPT, batches of 150). Nothing here is cached: the chain is the source.
//
// ⚠ A wallet past MAX_ITEMS is reported as capped (`capped: true` with the full count),
// never silently truncated. A batch whose read failed leaves those items unread
// (`read: false`), not dropped and not shown as empty.

import { MFL_ADDRESS, GAIA_ADDRESS, BALLERZ_SET_IDS, SNEAKERZ_SET_ID, intTrait, parsePositions, type FlowItemKind } from "@/lib/flow-items/registry"
import { readFromHolders, runScript } from "@/lib/flow-items/chain"
import { flowItemImageUrl } from "@/lib/flow-items/media"

export const MAX_ITEMS = 3000
const BATCH = 150

const IDS_SCRIPT = `import MFLPlayer from ${MFL_ADDRESS}
import MFLClub from ${MFL_ADDRESS}
import MFLPack from ${MFL_ADDRESS}
import Gaia from ${GAIA_ADDRESS}
access(all) fun main(a: Address, which: String): {String: [UInt64]} {
  let acct = getAccount(a)
  let out: {String: [UInt64]} = {}
  if which == "mfl" {
    if let c = acct.capabilities.borrow<&MFLPlayer.Collection>(MFLPlayer.CollectionPublicPath) { out["player"] = c.getIDs() }
    if let c = acct.capabilities.borrow<&MFLClub.Collection>(MFLClub.CollectionPublicPath) { out["club"] = c.getIDs() }
    if let c = acct.capabilities.borrow<&MFLPack.Collection>(MFLPack.CollectionPublicPath) { out["pack"] = c.getIDs() }
  } else {
    if let c = acct.capabilities.borrow<&Gaia.Collection>(Gaia.CollectionPublicPath) { out["baller"] = c.getIDs() }
  }
  return out
}`

export interface HeldItem {
  kind: FlowItemKind
  nft_id: string
  read: boolean
  name: string | null
  image_url: string | null
  overall: number | null
  positions: string[] | null
  division: number | null
  pack_template_id: number | null
  template_id: number | null
  set_id: number | null
  traits: Record<string, unknown> | null
}

export interface Holdings {
  wallet: string
  counts: Partial<Record<FlowItemKind, number>>
  capped: boolean
  items: HeldItem[]
  unread: number
}

/** Throws when the ID read itself fails — the caller answers "couldn't read", never "holds nothing". */
export async function readHoldings(wallet: string, collection: "mfl" | "ballerz"): Promise<Holdings> {
  const ids = (await runScript(IDS_SCRIPT, [
    { type: "Address", value: wallet },
    { type: "String", value: collection },
  ])) as Record<string, string[]>
  const counts: Partial<Record<FlowItemKind, number>> = {}
  const all: Array<{ kind: FlowItemKind; id: string }> = []
  for (const kind of ["player", "club", "pack", "baller"] as FlowItemKind[]) {
    const list = ids?.[kind]
    if (!Array.isArray(list)) continue
    counts[kind] = list.length
    // Newest first: MFL and Gaia IDs are assigned in mint order.
    for (const id of [...list].sort((a, b) => Number(b) - Number(a))) all.push({ kind, id: String(id) })
  }
  const capped = all.length > MAX_ITEMS
  const slice = all.slice(0, MAX_ITEMS)
  const batches: Array<Array<{ kind: FlowItemKind; id: string }>> = []
  for (let i = 0; i < slice.length; i += BATCH) batches.push(slice.slice(i, i + BATCH))
  // Four batches in flight; results keep their batch order.
  const results: Array<Awaited<ReturnType<typeof readFromHolders>> | null> = new Array(batches.length).fill(null)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(4, batches.length) }, async () => {
      while (next < batches.length) {
        const k = next++
        try {
          results[k] = await readFromHolders(batches[k].map((b) => ({ holder: wallet, kind: b.kind, id: b.id })))
        } catch {
          results[k] = null
        }
      }
    }),
  )
  const items: HeldItem[] = []
  let unread = 0
  batches.forEach((batch, bi) => {
    const reads = results[bi]
    batch.forEach((b, k) => {
      const r = reads?.[k]
      if (!r || !r.found) {
        unread++
        items.push({ kind: b.kind, nft_id: b.id, read: false, name: null, image_url: null, overall: null, positions: null, division: null, pack_template_id: null, template_id: null, set_id: null, traits: null })
        return
      }
      const t = r.traits ?? {}
      const extra = r.extra ?? {}
      items.push({
        kind: b.kind,
        nft_id: b.id,
        read: true,
        name: r.name ?? null,
        // Gaia (Ballerz) Display thumbnails are ipfs:// URIs a browser cannot load (2026-11-29).
        image_url: flowItemImageUrl(r.img),
        overall: intTrait(t.overall),
        positions: parsePositions(t.positions),
        division: intTrait(t.division),
        pack_template_id: intTrait(extra.packTemplateID),
        template_id: intTrait(extra.templateID),
        set_id: intTrait(extra.setID),
        traits: t,
      })
    })
  })
  // Gaia holds other sets too; a BALLERZ binder lists sets 1-3 as Ballerz and, since 2026-12-11,
  // set 7 as Sneakerz (unread items stay, flagged, under Ballerz as before).
  const kept = collection === "ballerz"
    ? items
      .filter((x) => !x.read || (x.set_id !== null && (BALLERZ_SET_IDS.has(x.set_id) || x.set_id === SNEAKERZ_SET_ID)))
      .map((x) => (x.read && x.set_id === SNEAKERZ_SET_ID ? { ...x, kind: "sneaker" as FlowItemKind } : x))
    : items
  if (collection === "ballerz") {
    counts.baller = kept.filter((x) => x.kind === "baller").length
    const sneakers = kept.filter((x) => x.kind === "sneaker").length
    if (sneakers > 0) counts.sneaker = sneakers
    else delete counts.sneaker
  }
  return { wallet, counts, capped, items: kept, unread }
}
