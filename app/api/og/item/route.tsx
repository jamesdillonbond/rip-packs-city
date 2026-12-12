// app/api/og/item/route.tsx
//
// Link-preview card for one ITEM-grain NFT (2026-12-11, MFL first): GET
// /api/og/item?collection=mfl&kind=player&id=400764. Until this card, every MFL Player, Club and
// Pack page unfurled as the generic MFL collection card — on X a shared Player showed no Player.
// Now: the Player's own card art, name, rating and positions; a Club's logo and division; a
// Pack's art.
//
// ⚠ ART FORMAT. Satori cannot decode WebP (lib/og/img-data.ts). MFL Player cards and Pack art are
// PNG; Club logos are addressed as `logo.webp` and the same path with `.png` answers PNG
// (measured 12-11: 200 image/png, 385,039 B — under the 4 MB cap). `mflOgArt` asks for the PNG.
// It is not an optimizer host: Player PNGs measured ~106 KB, so the direct fetch is right.
//
// Three states, as every card: a failed read is cached briefly (`readFailed`), a missing item
// renders the plain collection card, art that fails to load is `artFailed`.
import { NextRequest } from "next/server"
import { getCollection } from "@/lib/collections"
import { renderEntityOg } from "@/lib/og/entity-card"
import { ogImageDataUriFirst } from "@/lib/og/img-data"
import { readItem } from "@/lib/flow-items/read"
import { FLOW_ITEM_UNITS, type FlowItemKind } from "@/lib/flow-items/registry"
import { mflOgArt } from "@/lib/flow-items/format"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const MFL_KINDS: ReadonlySet<string> = new Set(["player", "club", "pack"])

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const slug = sp.get("collection") || ""
  const kind = sp.get("kind") || ""
  const idRaw = sp.get("id") || ""
  const coll = getCollection(slug)
  const accent = coll?.accent ?? null
  const label = (coll?.label ?? "Rip Packs City").toUpperCase()

  // MFL only for now: BALLERZ pages keep their collection card (their art is an IPFS montage).
  if (!coll || coll.id !== "mfl" || !MFL_KINDS.has(kind) || !/^\d{1,12}$/.test(idRaw) || !coll.supabaseCollectionId) {
    return renderEntityOg({ eyebrow: "RIP PACKS CITY", title: coll?.label ?? "Rip Packs City", images: [], accent })
  }
  const k = kind as FlowItemKind
  const unit = FLOW_ITEM_UNITS[k].one
  const nftId = Number(idRaw)

  const item = await readItem(coll.supabaseCollectionId, k, nftId)
  if (!item.ok) return renderEntityOg({ eyebrow: `${label} · ${unit.toUpperCase()}`, title: `${unit} #${nftId}`, images: [], accent, readFailed: true })
  if (!item.value) return renderEntityOg({ eyebrow: label, title: `${unit} #${nftId}`, images: [], accent })

  const it = item.value
  const art = mflOgArt(it.image_url)
  const image = art ? await ogImageDataUriFirst([art]) : null
  const positions = Array.isArray(it.positions) && it.positions.length ? it.positions.join(" / ") : null

  const stat =
    k === "player" && it.overall !== null ? { statLabel: "Rating", statValue: String(it.overall) }
    : k === "club" && it.division !== null ? { statLabel: "Division", statValue: String(it.division) }
    : { statLabel: null, statValue: null }

  return renderEntityOg({
    eyebrow: `${label} · ${unit.toUpperCase()}`,
    title: it.name ?? `${unit} #${nftId}`,
    subtitle: k === "player" ? positions : `#${nftId}`,
    accent,
    images: image ? [image] : [],
    artFailed: art !== null && image === null,
    heroShape: k === "player" ? "portrait" : "square",
    ...stat,
  })
}
