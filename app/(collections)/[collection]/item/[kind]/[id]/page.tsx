// app/(collections)/[collection]/item/[kind]/[id]/page.tsx
//
// One ITEM-grain NFT (2026-11-28): an MFL Player / Club / Pack or a Baller — traits read from
// its holder, its comparable-sales price (Players), and every recorded sale. Edition-grain
// collections have no item route: their NFTs live under /moment/[momentId].

import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { getCollection } from "@/lib/collections"
import { ItemDetail } from "@/components/item-collection/ItemViews"
import { FLOW_ITEM_UNITS, type FlowItemKind } from "@/lib/flow-items/registry"

const KINDS: Record<string, FlowItemKind[]> = { mfl: ["player", "club", "pack"], ballerz: ["baller"] }

function parse(collection: string, kind: string, id: string) {
  const registry = getCollection(collection)
  if (!registry || registry.grain !== "item") return null
  if (!(KINDS[registry.id] ?? []).includes(kind as FlowItemKind)) return null
  if (!/^\d{1,15}$/.test(id)) return null
  return { registry, kind: kind as FlowItemKind, nftId: Number(id) }
}

export async function generateMetadata(props: { params: Promise<{ collection: string; kind: string; id: string }> }): Promise<Metadata> {
  const { collection, kind, id } = await props.params
  const p = parse(collection, kind, id)
  if (!p) return { robots: { index: false, follow: false } }
  return {
    title: `${p.registry.label} ${FLOW_ITEM_UNITS[p.kind].one} #${p.nftId}`,
    description: `Sales history${p.kind === "player" ? ", rating and comparable-sales price" : ""} for ${p.registry.label} ${FLOW_ITEM_UNITS[p.kind].one} #${p.nftId} on Flow.`,
    alternates: { canonical: `/${p.registry.id}/item/${p.kind}/${p.nftId}` },
  }
}

export default async function ItemPage(props: { params: Promise<{ collection: string; kind: string; id: string }> }) {
  const { collection, kind, id } = await props.params
  const p = parse(collection, kind, id)
  if (!p) notFound()
  return <ItemDetail collection={p.registry} kind={p.kind} nftId={p.nftId} />
}
