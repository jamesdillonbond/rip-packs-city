/**
 * Realized pull rates — what a drop's opened packs actually pulled.
 *
 * Added 2026-12-20 (Trevor: "Yes do it all", after the Rare Candy intel). Rare Candy
 * prints chances as value bands ("53.8% chance of a $3–9 card") and its terms call
 * them "for illustrative and entertainment purposes only". RPC can do better: the
 * bands here are MEASURED from every valued on-chain opening of the drop.
 *
 * Source: `pack_rip_value_quantiles` (one row per collection + dist: `n` valued
 * openings and the 1st..99th percentile of pull value), refreshed daily, and the
 * drop's price from `pack_table_rows` — drop retail first, else the pack's market
 * price, the same rule the Pulls board uses (a "multiple" needs ONE price basis).
 *
 * ⚠ Values are CURRENT FMV of what was pulled, not the value on the day it was
 * opened, and they count the pulled Moments/Pins only (a Trade Ticket inside a
 * pack is not counted). The copy says both.
 *
 * ⚠ Resolution: 99 percentile points. A band no point reaches is "under 1%", never
 * "0%" — 99 points cannot tell a rare hit from none, and "0%" would be a claim.
 */
import { supabaseAdmin } from "@/lib/supabase"
import { withoutTicketRetail } from "@/lib/packs/ticket-price"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"

/** Fewer valued openings than this and the distribution is noise (same floor as Pulls rank). */
export const REALIZED_PULLS_MIN_OPENS = 20

/** Bands as multiples of the pack price. Upper bound exclusive; the last is open. */
export const PRICE_BANDS: ReadonlyArray<{ lo: number; hi: number | null; label: string }> = [
  { lo: 0, hi: 0.5, label: "Under half the price" },
  { lo: 0.5, hi: 1, label: "Half to the price" },
  { lo: 1, hi: 2, label: "1× to 2×" },
  { lo: 2, hi: 5, label: "2× to 5×" },
  { lo: 5, hi: null, label: "5× or more" },
]

export type RealizedBand = {
  label: string
  /** Whole-percent share of openings, or null when no percentile point falls in it ("under 1%"). */
  pct: number | null
  /** Dollar range for the band at this pack's price, e.g. "$2.50–$5". */
  range: string
}

export type RealizedPulls =
  | { kind: "thin"; n: number }
  | { kind: "flat"; n: number; value: number; computedAt: string | null }
  | {
      kind: "spread"
      n: number
      median: number
      p90: number
      /** Only when n >= 100 — a "1 in 100" claim from fewer openings is a guess. */
      p99: number | null
      price: number | null
      priceKind: "drop" | "market" | null
      /** Share of openings that pulled at least the pack price; null if no price. Whole percent; null too when under 1%. */
      atLeastPricePct: number | null
      atLeastPriceUnder1: boolean
      bands: RealizedBand[] | null
      computedAt: string | null
    }

export type RealizedPullsRow = { n: number | null; q: Array<number | string> | null; computed_at?: string | null }
export type RealizedPriceRow = { title?: string | null; retail_price_usd: number | string | null; ev_pack_price: number | string | null }

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const x = typeof v === "number" ? v : Number(v)
  return Number.isFinite(x) ? x : null
}

function money(v: number): string {
  if (v === Math.trunc(v)) return `$${v.toLocaleString("en-US")}`
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** Points (of 99) at or above a threshold. */
function pointsAtLeast(q: number[], t: number): number {
  let c = 0
  for (const x of q) if (x >= t) c++
  return c
}

export function shapeRealizedPulls(row: RealizedPullsRow | null, priceRow: RealizedPriceRow | null): RealizedPulls | null {
  if (!row) return null
  const n = num(row.n) ?? 0
  if (n < REALIZED_PULLS_MIN_OPENS) return { kind: "thin", n }
  const q = (row.q ?? []).map(num).filter((x): x is number => x !== null)
  if (q.length !== 99) return null
  const computedAt = row.computed_at ?? null
  if (q[0] === q[98]) return { kind: "flat", n, value: q[0], computedAt }

  // A Trade Ticket pack's retail is a ticket count: its pulls are measured against the market price.
  const retail = num(priceRow ? withoutTicketRetail(priceRow).retail_price_usd : null)
  const market = num(priceRow?.ev_pack_price)
  const price = retail && retail > 0 ? retail : market && market > 0 ? market : null
  const priceKind = retail && retail > 0 ? "drop" : market && market > 0 ? "market" : null

  let atLeastPricePct: number | null = null
  let atLeastPriceUnder1 = false
  let bands: RealizedBand[] | null = null
  if (price) {
    const pts = pointsAtLeast(q, price)
    if (pts === 0) atLeastPriceUnder1 = true
    else atLeastPricePct = Math.round((pts / 99) * 100)
    bands = PRICE_BANDS.map((b) => {
      const ptsBand = pointsAtLeast(q, b.lo * price) - (b.hi === null ? 0 : pointsAtLeast(q, b.hi * price))
      const range = b.hi === null ? `${money(b.lo * price)}+` : b.lo === 0 ? `under ${money(b.hi * price)}` : `${money(b.lo * price)}–${money(b.hi * price)}`
      return { label: b.label, pct: ptsBand > 0 ? Math.round((ptsBand / 99) * 100) : null, range }
    })
  }

  return {
    kind: "spread",
    n,
    median: q[49],
    p90: q[89],
    p99: n >= 100 ? q[98] : null,
    price,
    priceKind,
    atLeastPricePct,
    atLeastPriceUnder1,
    bands,
    computedAt,
  }
}

export type RealizedPullsResult = { ok: true; data: RealizedPulls | null } | { ok: false }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchRealizedPulls(collectionId: string, distId: string, db: any = supabaseAdmin): Promise<RealizedPullsResult> {
  try {
    const [qRes, pRes] = await withBoardBudget(
      Promise.all([
        db.from("pack_rip_value_quantiles").select("n, q, computed_at").eq("collection_id", collectionId).eq("dist_id", distId).maybeSingle(),
        db.from("pack_table_rows").select("title, retail_price_usd, ev_pack_price").eq("collection_id", collectionId).eq("dist_id", distId).limit(1),
      ]),
      "realized_pulls",
      5_000,
      "pack-detail/",
    )
    if (qRes.error) {
      console.error("[pack-detail] realized pulls error", qRes.error.message)
      return { ok: false }
    }
    // A failed PRICE read must not erase the distribution — it only drops the price bands.
    if (pRes.error) console.error("[pack-detail] realized pulls price error", pRes.error.message)
    const priceRow = pRes.error ? null : ((pRes.data ?? [])[0] as RealizedPriceRow | undefined) ?? null
    return { ok: true, data: shapeRealizedPulls(qRes.data as RealizedPullsRow | null, priceRow) }
  } catch (e) {
    console.error("[pack-detail] realized pulls bound", e instanceof Error ? e.message : e)
    return { ok: false }
  }
}
