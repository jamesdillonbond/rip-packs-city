// app/(collections)/[collection]/item/[kind]/[id]/page.tsx
//
// One ITEM-grain NFT (2026-11-28): an MFL Player / Club / Pack or a Baller — traits read from
// its holder, its comparable-sales price (Players), and every recorded sale. Edition-grain
// collections have no item route: their NFTs live under /moment/[momentId].
//
// Indexing (2026-11-28 go-live QA): any well-formed id renders a 200 page, so an id RPC holds
// NO record of would otherwise be an unbounded set of indexable, self-canonical duplicates
// (/mfl/item/player/999999999999 served `index, follow`). A read that answers "no such row"
// is noindex; a read that FAILED keeps the default — a database blip must not de-index a real
// item.

import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { getCollection } from "@/lib/collections"
import { ItemDetail } from "@/components/item-collection/ItemViews"
import { FLOW_ITEM_UNITS, type FlowItemKind } from "@/lib/flow-items/registry"
import { readItem } from "@/lib/flow-items/read"
import { OG_INHERITED, TWITTER_INHERITED } from "@/lib/seo"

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
  const unit = FLOW_ITEM_UNITS[p.kind].one
  const cid = p.registry.supabaseCollectionId
  const item = cid ? await readItem(cid, p.kind, p.nftId) : null
  // 2026-11-28: the item's own name when RPC has read it. openGraph / twitter are set here in
  // full — Next merges metadata shallowly, so a page that sets openGraph without the layout's
  // image would ship a card with no image.
  const named = item?.ok && item.value?.name ? item.value.name : null
  const title = named ? `${named} — ${p.registry.label} ${unit} #${p.nftId}` : `${p.registry.label} ${unit} #${p.nftId}`
  const description = `Sales history${p.kind === "player" ? ", rating and comparable-sales price" : p.kind === "club" ? ", division and division price" : ""} for ${named ?? `${p.registry.label} ${unit} #${p.nftId}`} on Flow.`
  const url = `/${p.registry.id}/item/${p.kind}/${p.nftId}`
  const image = `/api/og/collection?id=${p.registry.id}`
  const meta: Metadata = {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { ...OG_INHERITED, title, description, url, images: [image] },
    twitter: { ...TWITTER_INHERITED, title, description, images: [image] },
  }
  if (item?.ok && item.value === null) return { ...meta, robots: { index: false, follow: true } }
  return meta
}

export default async function ItemPage(props: { params: Promise<{ collection: string; kind: string; id: string }> }) {
  const { collection, kind, id } = await props.params
  const p = parse(collection, kind, id)
  if (!p) notFound()
  return <ItemDetail collection={p.registry} kind={p.kind} nftId={p.nftId} />
}
