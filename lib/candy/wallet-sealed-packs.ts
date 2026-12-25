// lib/candy/wallet-sealed-packs.ts
//
// One wallet's sealed Candy packs, by product (2026-12-24): the parse of get_candy_wallet_sealed_packs(). Client-safe.

export interface WalletSealedProduct {
  name: string
  setSlug: string | null
  packs: number
  listed: number
  serials: number[]
  /** null = that pack's asks have not been checked; 0 = checked, none stands. */
  asks: number | null
  lowestAskUsd: number | null
  lastSaleUsd: number | null
  lastSaleAt: string | null
  /** What half of this product's packs hold in cards, at RPC's prices; null = no such figure. */
  typicalUsd: number | null
}

export interface WalletSealedPacks {
  packs: number
  products: WalletSealedProduct[]
}

/** Pure parse of get_candy_wallet_sealed_packs / its API; null = not the expected shape (a failed read). */
export function toWalletSealedPacks(json: unknown): WalletSealedPacks | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null
  const d = json as Record<string, unknown>
  if (!Array.isArray(d.products)) return null
  const num = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))
  const str = (v: unknown) => (typeof v === "string" && v ? v : null)
  const products: WalletSealedProduct[] = []
  for (const raw of d.products as Array<Record<string, unknown> | null>) {
    const name = str(raw?.name)
    const packs = num(raw?.packs)
    if (!raw || !name || packs === null || packs <= 0) return null
    products.push({
      name,
      setSlug: str(raw.set_slug ?? raw.setSlug),
      packs,
      listed: num(raw.listed) ?? 0,
      serials: Array.isArray(raw.serials) ? raw.serials.map(Number).filter(Number.isFinite) : [],
      asks: num(raw.asks),
      lowestAskUsd: num(raw.lowest_ask_usd ?? raw.lowestAskUsd),
      lastSaleUsd: num(raw.last_sale_usd ?? raw.lastSaleUsd),
      lastSaleAt: str(raw.last_sale_at ?? raw.lastSaleAt),
      typicalUsd: num(raw.typicalUsd),
    })
  }
  return { packs: products.reduce((s, p) => s + p.packs, 0), products }
}

/** The value figures are an extra: a failed read (null) leaves every one blank. */
export function withPackValues(p: WalletSealedPacks, values: Record<string, { typicalUsd: number }> | null): WalletSealedPacks {
  return { ...p, products: p.products.map((r) => ({ ...r, typicalUsd: (r.setSlug && values?.[r.setSlug]?.typicalUsd) || null })) }
}
