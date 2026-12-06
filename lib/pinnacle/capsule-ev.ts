// lib/pinnacle/capsule-ev.ts
//
// Reader for Disney Pinnacle mystery-capsule odds and value (2026-12-06): get_pinnacle_capsule_ev over the
// official release book (pinnacle_releases / pinnacle_release_capsule_odds, written by
// /api/cron/pinnacle-releases from disneypinnacle.com/releases) joined to RPC's per-pin FMV.
//
// The odds are the issuer's own. The value figures are RPC's: each pin's chance times its FMV. They are
// null unless pins carrying at least 98 % of the chance are priced — an unpriced pin is unknown, not $0.
// Never throws: a failed read is { ok: false } and the caller says so or renders nothing; it is never
// "no capsule".

import { supabaseAdmin } from "@/lib/supabase"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"

export interface PinnacleCapsuleFinish {
  variant: string
  n_pins: number
  /** Chance that one capsule reveals a pin in this finish, in percent. */
  chance_pct: number
  avg_fmv_usd: number | null
  /** One of every design in this finish: live ask within 3× FMV, else FMV. Null when nothing is priced. */
  cost_usd: number | null
  n_at_ask: number
  n_at_fmv: number
  n_unpriced: number
}

export interface PinnacleCapsulePin {
  edition_id: string
  render_id: string | null
  name: string | null
  variant: string | null
  chance_pct: number
  fmv_usd: number | null
}

export interface PinnacleCapsuleRelease {
  release_id: string
  title: string
  set_key: string | null
  price_usd: number
  purchase_start: string | null
  purchase_end: string | null
  is_purchasable: boolean | null
  total_purchase_count: number | null
  /** When RPC last read this release on the issuer's page. */
  odds_seen_at: string | null
  n_pins: number
  n_priced: number
  priced_chance_pct: number
  /**
   * PackNFT distributions the same release also sells (Walt Disney Mugs Vol.1's hidden LE chasers). The odds
   * table leaves that pool out, so the reader computes NO capsule value for such a release.
   */
  packed_pool_dist_ids: string[]
  /** Average capsule at RPC's per-pin FMV; null under the 98 % coverage gate, or when a packed pool exists. */
  ev_usd: number | null
  /** Share of capsules whose pin is worth at least the price; null under the same gate. */
  pct_worth_price: number | null
  finishes: PinnacleCapsuleFinish[]
  pins: PinnacleCapsulePin[]
}

/** A decorative panel: 6 s, then the page renders without it. */
const CAPSULE_READ_BUDGET_MS = 6000

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null)

/** Shapes the RPC's jsonb. A row without an id, a title or a price is dropped (it could not be shown truthfully). */
export function shapeCapsuleReleases(data: unknown): PinnacleCapsuleRelease[] {
  if (!Array.isArray(data)) return []
  const out: PinnacleCapsuleRelease[] = []
  for (const raw of data as Array<Record<string, unknown>>) {
    const release_id = str(raw?.release_id)
    const title = str(raw?.title)
    const price = num(raw?.price_usd)
    if (!release_id || !title || price == null) continue
    const finishes = Array.isArray(raw.finishes) ? (raw.finishes as Array<Record<string, unknown>>) : []
    const pins = Array.isArray(raw.pins) ? (raw.pins as Array<Record<string, unknown>>) : []
    out.push({
      release_id,
      title,
      set_key: str(raw.set_key),
      price_usd: price,
      purchase_start: str(raw.purchase_start),
      purchase_end: str(raw.purchase_end),
      is_purchasable: typeof raw.is_purchasable === "boolean" ? raw.is_purchasable : null,
      total_purchase_count: num(raw.total_purchase_count),
      odds_seen_at: str(raw.odds_seen_at),
      n_pins: num(raw.n_pins) ?? pins.length,
      n_priced: num(raw.n_priced) ?? 0,
      priced_chance_pct: num(raw.priced_chance_pct) ?? 0,
      packed_pool_dist_ids: Array.isArray(raw.packed_pool_dist_ids) ? (raw.packed_pool_dist_ids as unknown[]).map(String).filter(Boolean) : [],
      ev_usd: num(raw.ev_usd),
      pct_worth_price: num(raw.pct_worth_price),
      finishes: finishes
        .map((f) => ({
          variant: str(f.variant) ?? "Unknown",
          n_pins: num(f.n_pins) ?? 0,
          chance_pct: num(f.chance_pct) ?? 0,
          avg_fmv_usd: num(f.avg_fmv_usd),
          cost_usd: num(f.cost_usd),
          n_at_ask: num(f.n_at_ask) ?? 0,
          n_at_fmv: num(f.n_at_fmv) ?? 0,
          n_unpriced: num(f.n_unpriced) ?? 0,
        }))
        .filter((f) => f.n_pins > 0),
      pins: pins
        .map((p) => ({
          edition_id: String(p.edition_id ?? ""),
          render_id: str(p.render_id),
          name: str(p.name),
          variant: str(p.variant),
          chance_pct: num(p.chance_pct) ?? 0,
          fmv_usd: num(p.fmv_usd),
        }))
        .filter((p) => p.edition_id !== ""),
    })
  }
  return out
}

/** Capsule releases whose pins belong to `setName` (null = every capsule release on record). */
export async function fetchPinnacleCapsuleEv(
  setName: string | null,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any = supabaseAdmin,
): Promise<{ ok: boolean; releases: PinnacleCapsuleRelease[] }> {
  try {
    // Budgeted: a read that merely hangs must reach the caller's "render nothing" branch, not stall the page.
    const { data, error } = await withBoardBudget<{ data: unknown; error: { message: string } | null }>(
      Promise.resolve(db.rpc("get_pinnacle_capsule_ev", { p_set_name: setName })),
      "get_pinnacle_capsule_ev",
      CAPSULE_READ_BUDGET_MS,
      "pinnacle/",
    )
    if (error) {
      console.error("[pinnacle capsule ev] read failed:", error.message)
      return { ok: false, releases: [] }
    }
    return { ok: true, releases: shapeCapsuleReleases(data) }
  } catch (e) {
    console.error("[pinnacle capsule ev] read threw:", e instanceof Error ? e.message : String(e))
    return { ok: false, releases: [] }
  }
}

/** "on sale" | "upcoming" | "ended" from the purchase window, at `now`. An unknown window is null. */
export function capsuleSaleState(r: Pick<PinnacleCapsuleRelease, "purchase_start" | "purchase_end">, now: number): "upcoming" | "on_sale" | "ended" | null {
  const start = r.purchase_start ? Date.parse(r.purchase_start) : NaN
  const end = r.purchase_end ? Date.parse(r.purchase_end) : NaN
  if (Number.isFinite(start) && now < start) return "upcoming"
  if (Number.isFinite(end) && now >= end) return "ended"
  if (Number.isFinite(start) && Number.isFinite(end)) return "on_sale"
  return null
}

/** "1 in N" for a chance in percent; null for a chance of 0. Whole numbers above 10, one decimal below. */
export function oneIn(chancePct: number): string | null {
  if (!(chancePct > 0)) return null
  const n = 100 / chancePct
  return n >= 10 ? `1 in ${Math.round(n).toLocaleString("en-US")}` : `1 in ${n.toFixed(1).replace(/\.0$/, "")}`
}

/** A capsule sale date in Pacific time: "Mon, Jan 5, 2027, 9 AM PT". */
export function capsuleDatePT(iso: string): string {
  const d = new Date(iso)
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
  })
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]))
  const mins = p.minute === "00" ? "" : `:${p.minute}`
  return `${p.weekday}, ${p.month} ${p.day}, ${p.year}, ${p.hour}${mins} ${p.dayPeriod} PT`
}

/**
 * Capsules sold per day since the sale opened, to the last read of Disney Pinnacle's count: a plain
 * average over the sale so far, not a forecast. Null before the sale has run 12 hours (an opening rush
 * is not a daily rate), without a count or a read time, or once the sale has closed (the figure would
 * then divide by time in which nothing could sell).
 */
export function capsulesPerDay(r: PinnacleCapsuleRelease, now: number): number | null {
  if (capsuleSaleState(r, now) !== "on_sale") return null
  const sold = r.total_purchase_count
  const start = r.purchase_start ? Date.parse(r.purchase_start) : NaN
  const read = r.odds_seen_at ? Date.parse(r.odds_seen_at) : NaN
  if (sold == null || !(sold > 0) || !Number.isFinite(start) || !Number.isFinite(read)) return null
  const days = (read - start) / 86_400_000
  if (!(days >= 0.5)) return null
  return Math.round(sold / days)
}
