/**
 * One sealed product's page (/sealed/<id>, 2026-12-21, Trevor: "Do it all"): the product, its launch price where
 * a VERIFIED one is on file, and its nightly TCGplayer market price history (get_sealed_product_history).
 *
 * Honesty:
 *  · a failed read is ok:false (the page says so) — never an empty chart passed off as "no history";
 *  · an MSRP shows only when its source is verified; a pre-order (set not out yet) gets no vs-MSRP figure;
 *  · a price older than SEALED_PRODUCT_STALE_DAYS is shown as "last read <date>", never as today's, and gets no
 *    vs-MSRP figure either;
 *  · a change is null when no read exists that far back — never 0.
 */
import { supabaseAdmin } from "@/lib/supabase"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { isStandardMsrpSource, isVerifiedMsrpSource, sealedNum, todayPt } from "@/lib/sealed/public-board-shape"

export const SEALED_PRODUCT_STALE_DAYS = 4

export type SealedPoint = { d: string; market: number; low: number | null }

export type SealedProduct = {
  id: string
  game: string
  name: string
  set: string
  /** The set's TCGCSV group id (its /sealed/set/<id> page); null when unknown. */
  set_id?: number | null
  product_type: string
  image_url: string | null
  tcgplayer_url: string | null
  msrp_usd: number | null
  /** The MSRP is a store-wide standard price, not read for this product. */
  msrp_standard: boolean
  released_on: string | null
}

export type SealedProductSummary = {
  latest: SealedPoint | null
  stale: boolean
  preorder: boolean
  vs_msrp_pct: number | null
  change: { d7: number | null; d30: number | null; d90: number | null; d365: number | null }
  high: SealedPoint | null
  low: SealedPoint | null
  first: string | null
  reads: number
}

export type SealedProductPage =
  | { ok: true; product: SealedProduct; points: SealedPoint[]; summary: SealedProductSummary }
  | { ok: false; reason: "not_found" | "read_failed" }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function isSealedProductId(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v)
}

function addDays(d: string, n: number): string {
  const t = new Date(`${d}T00:00:00Z`)
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}

const pct = (a: number, b: number) => Math.round((a / b - 1) * 1000) / 10

/** The summary the page shows. PURE: points are ascending by date. */
export function summarizeSealedHistory(points: readonly SealedPoint[], product: Pick<SealedProduct, "msrp_usd" | "released_on">, today: string = todayPt()): SealedProductSummary {
  const latest = points.length ? points[points.length - 1] : null
  const stale = !latest || latest.d < addDays(today, -SEALED_PRODUCT_STALE_DAYS)
  const preorder = !!product.released_on && product.released_on.slice(0, 10) > today
  // A move is measured only against a read inside its window (2026-12-21): the newest read at least `days` old, and no
  // more than `slack` days older than that. Before, a "7d" could be measured against a read months back. The slack
  // covers the archive's weekly reads (median and p90 gap 7 days, p99 14).
  const back = (days: number, slack: number): number | null => {
    if (!latest) return null
    const cut = addDays(latest.d, -days)
    const floor = addDays(cut, -slack)
    for (let i = points.length - 1; i >= 0; i--) {
      if (points[i].d > cut) continue
      if (points[i].d < floor) return null
      return points[i].market > 0 ? pct(latest.market, points[i].market) : null
    }
    return null
  }
  let high: SealedPoint | null = null
  let low: SealedPoint | null = null
  for (const p of points) {
    if (!high || p.market > high.market) high = p
    if (!low || p.market < low.market) low = p
  }
  return {
    latest,
    stale,
    preorder,
    vs_msrp_pct: latest && !stale && !preorder && product.msrp_usd ? pct(latest.market, product.msrp_usd) : null,
    change: { d7: back(7, 3), d30: back(30, 7), d90: back(90, 14), d365: back(365, 30) },
    high,
    low,
    first: points.length ? points[0].d : null,
    reads: points.length,
  }
}

/** The 400 px TCGplayer image for a 200 px one (the page shows it larger than the board). */
export function largerImage(url: string | null): string | null {
  return url ? url.replace(/_200w\.jpg$/, "_400w.jpg") : null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchSealedProductPage(id: string, db: any = supabaseAdmin, today: string = todayPt()): Promise<SealedProductPage> {
  if (!isSealedProductId(id)) return { ok: false, reason: "not_found" }
  try {
    const [prod, hist] = await Promise.all([
      withBoardBudget(
        Promise.resolve(db.from("sealed_products").select("id, game, name, group_name, group_id, product_type, image_url, tcgplayer_url, msrp_usd, msrp_source, group_published_on").eq("id", id).maybeSingle()) as Promise<{ data: unknown; error: { message: string } | null }>,
        "sealed_product",
        8_000,
        "sealed/",
      ),
      withBoardBudget(
        Promise.resolve(db.rpc("get_sealed_product_history", { p_product_id: id })) as Promise<{ data: unknown; error: { message: string } | null }>,
        "sealed_product_history",
        8_000,
        "sealed/",
      ),
    ])
    if (prod.error || hist.error) {
      console.error("[sealed] product read", prod.error?.message ?? hist.error?.message)
      return { ok: false, reason: "read_failed" }
    }
    const p = prod.data as Record<string, unknown> | null
    if (!p) return { ok: false, reason: "not_found" }
    const msrp = isVerifiedMsrpSource(p.msrp_source) ? sealedNum(p.msrp_usd) : null
    const product: SealedProduct = {
      id: String(p.id),
      game: String(p.game ?? ""),
      name: String(p.name ?? ""),
      set: String(p.group_name ?? ""),
      set_id: Number.isInteger(Number(p.group_id)) && Number(p.group_id) > 0 ? Number(p.group_id) : null,
      product_type: String(p.product_type ?? "other"),
      image_url: typeof p.image_url === "string" ? p.image_url : null,
      tcgplayer_url: typeof p.tcgplayer_url === "string" ? p.tcgplayer_url : null,
      msrp_usd: msrp != null && msrp > 0 ? msrp : null,
      msrp_standard: msrp != null && msrp > 0 && isStandardMsrpSource(p.msrp_source),
      released_on: typeof p.group_published_on === "string" ? p.group_published_on.slice(0, 10) : null,
    }
    const points = ((Array.isArray(hist.data) ? hist.data : []) as Record<string, unknown>[])
      .map((r) => ({ d: String(r.snapshot_date ?? "").slice(0, 10), market: sealedNum(r.market_usd) ?? NaN, low: sealedNum(r.low_usd) }))
      .filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.d) && Number.isFinite(r.market) && r.market > 0)
      .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0))
    return { ok: true, product, points, summary: summarizeSealedHistory(points, product, today) }
  } catch (e) {
    console.error("[sealed] product bound", e instanceof Error ? e.message : e)
    return { ok: false, reason: "read_failed" }
  }
}

/**
 * BreadcrumbList JSON-LD for the /sealed pages (2026-12-22): Sealed › <set> › <product>. Each item names a URL that
 * answers 200 (the board, the set page, the product page). Serialise with jsonLdScript, never bare JSON.stringify.
 */
export function sealedBreadcrumbLd(site: string, set: { id: number | null | undefined; name: string } | null, product?: { id: string; name: string }) {
  const items: Array<{ name: string; url: string }> = [{ name: "Sealed", url: `${site}/sealed` }]
  if (set?.id) items.push({ name: set.name, url: `${site}/sealed/set/${set.id}` })
  if (product) items.push({ name: product.name, url: `${site}/sealed/${product.id}` })
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, item: it.url })),
  }
}

export type SealedSibling = {
  id: string
  name: string
  product_type: string
  image_url: string | null
  market_usd: number
  msrp_usd: number | null
  /** Market vs a verified MSRP; null for a pre-order or with no MSRP on file. */
  vs_msrp_pct: number | null
}
export type SealedSiblings = { ok: true; rows: SealedSibling[] } | { ok: false }

/**
 * "More from this set" (2026-12-21): the set's other board-type products, latest price each (get_sealed_set_siblings:
 * single products before cases, at most 12). Same rules as the board — an MSRP only from a verified source, no % for a
 * pre-order. A failed read is `{ok:false}` so the page can say so; it never turns into "nothing else in this set".
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchSealedSetSiblings(id: string, db: any = supabaseAdmin, today: string = todayPt()): Promise<SealedSiblings> {
  if (!isSealedProductId(id)) return { ok: true, rows: [] }
  try {
    const res = await withBoardBudget(
      Promise.resolve(db.rpc("get_sealed_set_siblings", { p_product_id: id })) as Promise<{ data: unknown; error: { message: string } | null }>,
      "sealed_set_siblings",
      8_000,
      "sealed/",
    )
    if (res.error || !Array.isArray(res.data)) {
      console.error("[sealed] set siblings read", res.error?.message ?? "not an array")
      return { ok: false }
    }
    const rows: SealedSibling[] = []
    for (const r of res.data as Record<string, unknown>[]) {
      const market = sealedNum(r.market_usd)
      if (!isSealedProductId(String(r.id ?? "")) || market == null || market <= 0) continue
      const m = isVerifiedMsrpSource(r.msrp_source) ? sealedNum(r.msrp_usd) : null
      const msrp = m != null && m > 0 ? m : null
      const released = typeof r.group_published_on === "string" ? r.group_published_on.slice(0, 10) : null
      const preorder = released != null && released > today
      rows.push({
        id: String(r.id),
        name: String(r.name ?? ""),
        product_type: String(r.product_type ?? "other"),
        image_url: typeof r.image_url === "string" ? r.image_url : null,
        market_usd: market,
        msrp_usd: msrp,
        vs_msrp_pct: msrp != null && !preorder ? ((market - msrp) / msrp) * 100 : null,
      })
    }
    return { ok: true, rows }
  } catch (e) {
    console.error("[sealed] set siblings bound", e instanceof Error ? e.message : e)
    return { ok: false }
  }
}

/** Polyline points for the price line, x by DATE (not by read count), over the last 400 days of reads. */
export function sealedOgLine(points: ReadonlyArray<{ d: string; market: number }>, w: number, h: number): string | null {
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000
  if (points.length < 2) return null
  const lastDay = day(points[points.length - 1].d)
  const pts = points.filter((p) => day(p.d) >= lastDay - 400)
  if (pts.length < 2) return null
  const x0 = day(pts[0].d)
  const x1 = Math.max(lastDay, x0 + 1)
  const lo = Math.min(...pts.map((p) => p.market))
  const hi = Math.max(...pts.map((p) => p.market))
  // A price that has not moved is drawn through the middle, not along the bottom edge.
  const y = (m: number) => (hi - lo < 0.01 ? h / 2 : 4 + (1 - (m - lo) / (hi - lo)) * (h - 8))
  return pts.map((p) => `${(((day(p.d) - x0) / (x1 - x0)) * w).toFixed(1)},${y(p.market).toFixed(1)}`).join(" ")
}
