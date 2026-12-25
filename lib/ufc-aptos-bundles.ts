// lib/ufc-aptos-bundles.ts
//
// UFC Strike bundles for sale on Aptos (2026-12-24): several Moments, one price. Shape shared by /api/ufc/bundles,
// the Sniper panel and the concierge; the data is public.get_ufc_aptos_bundles(), best value first.
//
// Bundles are where UFC Strike can be bought under the single price: a single listing is what FMV is held to, so it
// never shows as a discount. The comparison is against each edition's cheapest single ask, and is made ONLY when
// every Moment inside has one: with some unlisted, the singles' sum is not the price of the same Moments.
//
// THREE STATES: a malformed or failed read is { ok: false }; no bundles is ok with an empty list; `current` false means
// the listings book is behind, so the panel shows nothing rather than a bundle that may have sold.

export interface UfcBundleItem {
  editionKey: string | null
  player: string | null
  setName: string | null
  tier: string | null
  serial: number | null
  singleUsd: number | null
}

export interface UfcBundle {
  listing: string
  priceUsd: number
  priceApt: number | null
  moments: number
  /** What the same Moments cost one at a time, at each edition's cheapest ask. Null unless every one is listed. */
  singlesUsd: number | null
  /** How many of the Moments also have a single listing. */
  withSingle: number
  fromStore: boolean
  items: UfcBundleItem[]
}

export interface UfcBundles {
  checkedAt: string | null
  current: boolean
  bundles: UfcBundle[]
}

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null)

export function parseUfcBundles(raw: unknown): { ok: true; data: UfcBundles } | { ok: false } {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { bundles?: unknown }).bundles)) return { ok: false }
  const r = raw as Record<string, unknown>
  const bundles: UfcBundle[] = []
  for (const b of r.bundles as Array<Record<string, unknown>>) {
    const listing = str(b?.listing)
    const price = num(b?.price_usd)
    const moments = num(b?.moments)
    if (!listing || price == null || price <= 0 || moments == null || moments < 1 || !Array.isArray(b.items)) continue
    const withSingle = num(b.with_single) ?? 0
    const singles = num(b.singles_usd)
    bundles.push({
      listing, priceUsd: price, priceApt: num(b.price_apt), moments, withSingle,
      singlesUsd: withSingle === moments && singles != null && singles > 0 ? singles : null,
      fromStore: b.from_store === true,
      items: (b.items as Array<Record<string, unknown>>).map((i) => ({
        editionKey: str(i?.edition_key), player: str(i?.player), setName: str(i?.set_name), tier: str(i?.tier),
        serial: num(i?.serial), singleUsd: num(i?.single_usd),
      })),
    })
  }
  return { ok: true, data: { checkedAt: str(r.checked_at), current: r.current === true, bundles } }
}

export const bundleUsd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" })

/** Whole percent under the one-by-one price; null when it is not cheaper (or cannot be compared). */
export function bundleSavingPct(b: Pick<UfcBundle, "priceUsd" | "singlesUsd">): number | null {
  if (b.singlesUsd == null || b.priceUsd >= b.singlesUsd) return null
  const pct = Math.floor((1 - b.priceUsd / b.singlesUsd) * 100)
  return pct >= 1 ? pct : null
}

/** "$11.11 one at a time" / "2 of 7 are also listed one at a time". Never a comparison with Moments missing from it. */
export function bundleSinglesLine(b: Pick<UfcBundle, "singlesUsd" | "withSingle" | "moments">): string {
  if (b.singlesUsd != null) return `from ${bundleUsd(b.singlesUsd)} one at a time`
  return b.withSingle > 0 ? `${b.withSingle} of ${b.moments} are also listed one at a time` : "none of these is listed one at a time"
}

export const bundleExplorerUrl = (listing: string) => `https://explorer.aptoslabs.com/object/${encodeURIComponent(listing)}?network=mainnet`
