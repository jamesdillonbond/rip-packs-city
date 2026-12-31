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
//
// 2026-12-31: single-NFT pages of a kind lib/seo-index-policy.ts does not list are noindex whatever
// the read said (none is listed today). The rules above decide again for a kind that comes back.

import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { getCollection } from "@/lib/collections"
import { ItemDetail } from "@/components/item-collection/ItemViews"
import { BallerDetail, ballerTitle } from "@/components/item-collection/BallerViews"
import { SneakerDetail } from "@/components/item-collection/SneakerViews"
import { readSneakerProfile, readSneakerTemplateForNft, sneakerHref, sneakerTitle } from "@/lib/flow-items/sneakerz-read"
import { FLOW_ITEM_UNITS, type FlowItemKind } from "@/lib/flow-items/registry"
import { readBallerProfile, readBallerTemplateForNft, readBallerz, readItem } from "@/lib/flow-items/read"
import { ballerHref, topPercent } from "@/lib/flow-items/format"
import { MflPackTypeDetail, contentsLabel } from "@/components/item-collection/MflBrowse"
import { packTypeHref, packTypeOf, readMflPackTypes } from "@/lib/flow-items/mfl-browse"
import { OG_INHERITED, TWITTER_INHERITED } from "@/lib/seo"
import { NOT_LISTED_ROBOTS, isItemKindSearchable } from "@/lib/seo-index-policy"

const KINDS: Record<string, FlowItemKind[]> = { mfl: ["player", "club", "pack"], ballerz: ["baller", "sneaker"] }

/** /mfl/item/pack-type/<template id>: a Pack TYPE's page (2026-12-24), not one NFT's. Null for anything else. */
function parsePackType(collection: string, kind: string, id: string): { id: number } | null {
  const registry = getCollection(collection)
  if (registry?.id !== "mfl" || kind !== "pack-type" || !/^\d{1,9}$/.test(id)) return null
  return { id: Number(id) }
}

async function packTypeMetadata(id: number): Promise<Metadata> {
  const types = await readMflPackTypes()
  // A FAILED read keeps the default (indexable): a database blip must not de-index a real Pack type.
  if (!types.ok) return { title: "MFL Pack type" }
  const t = packTypeOf(types.value, id)
  if (!t) return { title: "No such MFL Pack type", robots: { index: false, follow: true } }
  const contents = contentsLabel(t.slots)
  // MFL names more than one type alike (two "Rare Pack" designs with different slots): the id tells them apart.
  const twin = types.value.some((x) => x.id !== t.id && x.name === t.name)
  const title = `${t.name}${twin ? ` (type ${t.id})` : ""}: price, resale and chances — MFL Packs`
  const description = `MFL's ${t.name}${contents ? ` holds ${contents}` : ""}. What MFL charges, what sealed Packs resell for, what openings returned, MFL's own chances by rarity, and the latest sales on Flow.`
  const url = packTypeHref(t.id)
  const image = "/api/og/collection?id=mfl"
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { ...OG_INHERITED, title, description, url, images: [image] },
    twitter: { ...TWITTER_INHERITED, title, description, images: [image] },
  }
}

function parse(collection: string, kind: string, id: string) {
  const registry = getCollection(collection)
  if (!registry || registry.grain !== "item") return null
  if (!(KINDS[registry.id] ?? []).includes(kind as FlowItemKind)) return null
  // 2026-12-06: a Baller's own page is keyed by Gaia TEMPLATE id, written "t<id>" — every minted
  // Baller has one, while RPC knows the NFT id only for Ballerz it has located. The bare-number
  // form stays the NFT id (older links, sale rows) and resolves to the same page.
  if ((kind === "baller" || kind === "sneaker") && /^t\d{1,9}$/.test(id)) return { registry, kind: kind as FlowItemKind, nftId: null, templateId: Number(id.slice(1)) }
  if (!/^\d{1,15}$/.test(id)) return null
  return { registry, kind: kind as FlowItemKind, nftId: Number(id) as number | null, templateId: null as number | null }
}

/** A Baller page's metadata. A template with no minted Baller, or an NFT RPC has never read, is noindex. */
async function ballerMetadata(p: { nftId: number | null; templateId: number | null }): Promise<Metadata> {
  // The generic collection card until the Baller is known; its own card (/api/og/baller) after.
  let image = "/api/og/collection?id=ballerz"
  let tpl = p.templateId
  if (tpl === null && p.nftId !== null) {
    const r = await readBallerTemplateForNft(p.nftId)
    // A FAILED read keeps the default (indexable) — a database blip must not de-index a real Baller.
    if (!r.ok) return { title: `BALLERZ Baller #${p.nftId}` }
    tpl = r.value
  }
  if (tpl === null) return { title: `BALLERZ NFT #${p.nftId}`, robots: { index: false, follow: true } }
  const url = ballerHref(tpl)
  image = `/api/og/baller?t=${tpl}`
  const prof = await readBallerProfile(tpl)
  if (!prof.ok) return { title: "BALLERZ Baller", alternates: { canonical: url } }
  if (prof.value === null) return { title: "No such Baller", robots: { index: false, follow: true } }
  const b = prof.value.baller
  const name = ballerTitle(b)
  // Sets 1 and 3 re-use main-set numbers: name the set so two pages never share a title.
  // Five main-set numbers (#1001–1005) were minted twice with the same team and art: the template
  // id is then the only thing that tells the two pages apart. A failed read adds nothing.
  const same = b.baller_number != null ? await readBallerz({ number: b.baller_number, limit: 12 }) : null
  const twin = same?.ok ? same.value.rows.some((r) => r.template_id !== b.template_id && r.set_id === b.set_id && r.team === b.team) : false
  const title = `${name}${b.team ? ` · ${b.team}` : ""}${b.set_id !== 2 ? ` (Gaia set ${b.set_id})` : ""}${twin ? ` (Gaia template ${b.template_id})` : ""} — BALLERZ`
  const pct = topPercent(prof.value.ranks.overall, prof.value.total)
  const description = `${name}${b.team ? ` of the ${b.team}` : ""}: ${b.overall !== null ? `${b.overall.toFixed(1)} overall${pct !== null ? ` (top ${pct}% of ${prof.value.total.toLocaleString("en-US")} Ballerz)` : ""}, ` : ""}shooting ${b.shooting}, playmaking ${b.playmaking}, defense ${b.defense}, dunks ${b.dunks}. Traits, how many Ballerz share them, holder and sales on Flow.`
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { ...OG_INHERITED, title, description, url, images: [image] },
    twitter: { ...TWITTER_INHERITED, title, description, images: [image] },
  }
}

/** A Sneaker page's metadata (2026-12-11). A template with no minted Sneaker, or an NFT RPC has never read, is noindex. */
async function sneakerMetadata(p: { nftId: number | null; templateId: number | null }): Promise<Metadata> {
  let tpl = p.templateId
  if (tpl === null && p.nftId !== null) {
    const r = await readSneakerTemplateForNft(p.nftId)
    if (!r.ok) return { title: `BALLERZ Sneaker #${p.nftId}` }
    tpl = r.value
  }
  if (tpl === null) return { title: `Sneakerz NFT #${p.nftId}`, robots: { index: false, follow: true } }
  const url = sneakerHref(tpl)
  // 2026-12-11: the Sneaker's own card (art, rarity, design, jump), like the Baller card.
  const image = `/api/og/sneaker?t=${tpl}`
  const prof = await readSneakerProfile(tpl)
  if (!prof.ok) return { title: "BALLERZ Sneaker", alternates: { canonical: url } }
  if (prof.value === null) return { title: "No such Sneaker", robots: { index: false, follow: true } }
  const s = prof.value.sneaker
  const name = sneakerTitle(s)
  const title = `${name}${s.rarity ? ` · ${s.rarity}` : ""}${s.design ? ` ${s.design}` : ""} — BALLERZ Sneakerz`
  const description = `${name}: ${[s.rarity, s.design, s.team ? `${s.team} colorway` : null].filter(Boolean).join(", ")}, jump ${s.jump ?? "—"}, drip factor ${s.dripfactor ?? "—"}${s.enhancement && s.enhancement !== "None" ? `, ${s.enhancement}` : ""}. Traits, how many Sneakerz share them, and holder on Flow.`
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { ...OG_INHERITED, title, description, url, images: [image] },
    twitter: { ...TWITTER_INHERITED, title, description, images: [image] },
  }
}

export async function generateMetadata(props: { params: Promise<{ collection: string; kind: string; id: string }> }): Promise<Metadata> {
  const { collection, kind, id } = await props.params
  const packType = parsePackType(collection, kind, id)
  if (packType) return packTypeMetadata(packType.id)
  const p = parse(collection, kind, id)
  if (!p) return { robots: { index: false, follow: false } }
  const meta = await itemMetadata(p)
  return isItemKindSearchable(p.kind) || meta.robots ? meta : { ...meta, robots: NOT_LISTED_ROBOTS }
}

async function itemMetadata(p: NonNullable<ReturnType<typeof parse>>): Promise<Metadata> {
  if (p.kind === "baller") return ballerMetadata(p)
  if (p.kind === "sneaker") return sneakerMetadata(p)
  if (p.nftId === null) return { robots: { index: false, follow: false } }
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
  // 2026-12-11: MFL items unfurl with their own card (Player art, rating; Club logo, division).
  const image = p.registry.id === "mfl" ? `/api/og/item?collection=mfl&kind=${p.kind}&id=${p.nftId}` : `/api/og/collection?id=${p.registry.id}`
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
  const packType = parsePackType(collection, kind, id)
  if (packType) return <MflPackTypeDetail id={packType.id} />
  const p = parse(collection, kind, id)
  if (!p) notFound()
  if (p.kind === "baller") return <BallerDetail templateId={p.templateId} nftId={p.nftId} />
  if (p.kind === "sneaker") return <SneakerDetail templateId={p.templateId} nftId={p.nftId} />
  if (p.nftId === null) notFound()
  return <ItemDetail collection={p.registry} kind={p.kind} nftId={p.nftId} />
}
