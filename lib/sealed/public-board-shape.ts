// Client-safe shapes and labels for the public sealed board (lib/sealed/public-board.ts reads the database).
import type { SealedGame } from "@/lib/sealed/release-alert"

export const PUBLIC_PRODUCT_TYPES = ["booster_box", "etb", "booster_bundle", "collection", "tin", "booster_pack", "booster_box_case"] as const

export const PRODUCT_TYPE_LABEL: Record<string, string> = {
  booster_box: "Booster box",
  booster_box_case: "Box case",
  etb: "Elite Trainer Box",
  booster_bundle: "Booster bundle",
  collection: "Collection",
  tin: "Tin",
  blister: "Blister",
  build_battle: "Build & Battle",
  booster_pack: "Booster pack",
  deck: "Deck",
  vault_bundle: "Vault / bundle",
  other: "Other",
}

export type SealedPublicRow = {
  product_id: string
  game: string
  set: string
  name: string
  product_type: string
  image_url: string | null
  tcgplayer_url: string | null
  msrp_usd: number | null
  market_usd: number
  priced_on: string | null
  spread_pct: number | null
  change_7d_pct: number | null
  change_30d_pct: number | null
}

export type SealedPublicBoard = { ok: true; game: SealedGame; rows: SealedPublicRow[]; pricedOn: string | null } | { ok: false; game: SealedGame }

export function sealedNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = typeof v === "number" ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

/** One board row; null for a row with no market price (it cannot be shown as a price). */
export function shapeSealedRow(r: Record<string, unknown>, images: Map<string, string | null>): SealedPublicRow | null {
  const market = sealedNum(r.market_usd)
  const id = typeof r.product_id === "string" ? r.product_id : null
  if (market == null || market <= 0 || !id) return null
  const msrp = sealedNum(r.msrp_usd)
  return {
    product_id: id,
    game: String(r.game ?? ""),
    set: String(r.group_name ?? ""),
    name: String(r.name ?? ""),
    product_type: String(r.product_type ?? "other"),
    image_url: images.get(id) ?? null,
    tcgplayer_url: typeof r.tcgplayer_url === "string" ? r.tcgplayer_url : null,
    msrp_usd: msrp != null && msrp > 0 ? msrp : null,
    market_usd: market,
    priced_on: typeof r.priced_on === "string" ? r.priced_on : null,
    spread_pct: msrp != null && msrp > 0 ? sealedNum(r.spread_pct) : null,
    change_7d_pct: sealedNum(r.change_7d_pct),
    change_30d_pct: sealedNum(r.change_30d_pct),
  }
}

