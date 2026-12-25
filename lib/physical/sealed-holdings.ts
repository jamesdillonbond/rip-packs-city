/**
 * Sealed products a collector has (2026-12-24): boxes, bundles, tins and packs kept closed. Pure rules for
 * /api/physical/sealed and the panel on /cards. A price is TCGplayer's market price for the product, never this box; a
 * product with none is counted as unpriced, never $0. What was paid is the collector's own number and is optional.
 */
import { UUID_RE } from "@/lib/physical/uuid"

export type SealedHolding = {
  product_id: string
  quantity: number
  paid_each_usd: number | null
  product: SealedProduct
}
export type SealedProduct = {
  product_id: string
  /** TCGplayer's set id, the same one the card catalogue and /cards/open use. */
  group_id: number
  game: string
  set_name: string
  name: string
  product_type: string
  image_url: string | null
  tcgplayer_url: string | null
  market_usd: number | null
  priced_on: string | null
}
export type ProductRow = { id: string; group_id: number; game: string; group_name: string; name: string; product_type: string; image_url: string | null; tcgplayer_url: string | null }
export type LatestPrice = { product_id: string; market_usd: number | string; priced_on: string | null }

/** Different products on one profile. */
export const MAX_SEALED = 500
export const MOST_PAID = 100_000

export function sealedProduct(p: ProductRow, prices: Map<string, LatestPrice>): SealedProduct {
  const at = prices.get(p.id)
  const usd = at == null ? NaN : Number(at.market_usd)
  const priced = Number.isFinite(usd) && usd > 0
  return { product_id: p.id, group_id: p.group_id, game: p.game, set_name: p.group_name, name: p.name, product_type: p.product_type, image_url: p.image_url, tcgplayer_url: p.tcgplayer_url, market_usd: priced ? usd : null, priced_on: priced ? (at?.priced_on ?? null) : null }
}

export type SealedChange = { productId: string; quantity: number; paidEach?: number | null }
/** The change a request asks for, or the words to refuse it with. paidEach left out = leave what is saved. */
export function sealedChange(body: unknown): SealedChange | string {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>
  if (typeof b.productId !== "string" || !UUID_RE.test(b.productId)) return "Pick a product from the results first."
  if (typeof b.quantity !== "number" || !Number.isInteger(b.quantity) || b.quantity < 1 || b.quantity > 999) return "Quantity must be a whole number from 1 to 999. To take it off, remove it."
  if (b.paidEach === undefined) return { productId: b.productId, quantity: b.quantity }
  if (b.paidEach !== null && (typeof b.paidEach !== "number" || !Number.isFinite(b.paidEach) || b.paidEach < 0 || b.paidEach > MOST_PAID)) return "What you paid must be a dollar amount."
  return { productId: b.productId, quantity: b.quantity, paidEach: b.paidEach === null ? null : Math.round((b.paidEach as number) * 100) / 100 }
}

/** What was typed in "Paid each": a dollar amount, null for an empty box, or undefined when it is neither. */
export function typedPaid(raw: string): number | null | undefined {
  const s = raw.trim().replace(/^\$\s*/, "")
  if (s === "") return null
  if (!/^(\d+|\d{1,3}(,\d{3})+)?(\.\d{1,2})?$/.test(s) || !/\d/.test(s)) return undefined
  const n = Number(s.replace(/,/g, ""))
  return n <= MOST_PAID ? n : undefined
}

export type SealedTotals = {
  items: number
  market: number
  /** Items with a market price. */
  priced: number
  /** Over the items with BOTH a price and what was paid, so the two sides are the same boxes. */
  both: { items: number; paid: number; market: number }
}
export function sealedTotals(list: SealedHolding[]): SealedTotals {
  const t: SealedTotals = { items: 0, market: 0, priced: 0, both: { items: 0, paid: 0, market: 0 } }
  for (const h of list) {
    t.items += h.quantity
    if (h.product.market_usd == null) continue
    t.priced += h.quantity
    t.market += h.quantity * h.product.market_usd
    if (h.paid_each_usd == null) continue
    t.both.items += h.quantity
    t.both.paid += h.quantity * h.paid_each_usd
    t.both.market += h.quantity * h.product.market_usd
  }
  return t
}
