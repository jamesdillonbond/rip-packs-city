// lib/sealed/release-alert.ts
//
// Pure logic for the sealed-product release-week alert (app/api/cron/sealed-release-alert).
// Candidates come from public.get_sealed_release_alert_candidates (migration
// 20261213235852): products with an MSRP whose net per unit is at or above the threshold,
// priced in the last 2 days, from a set published in "release week". The route sends ONE
// ops alert (Telegram + email, lib/ops-alert.ts) per distinct candidate set per day.
//
// Internal only (Trevor's sealed buying). Never shown to users.

export interface SealedAlertCandidate {
  product_id: string
  game: string
  group_name: string
  group_published_on: string | null
  name: string
  product_type: string
  tcgplayer_url: string | null
  msrp_usd: number | string
  market_usd: number | string
  priced_on: string
  spread_pct: number | string | null
  net_per_unit_usd: number | string
}

export const DEFAULT_MIN_NET_USD = 10

/** The six games in sealed_tcgcsv_categories (its CHECK constraint), in board order. */
export const SEALED_GAMES = ["pokemon", "pokemon_jp", "one_piece", "riftbound", "lorcana", "magic"] as const
export type SealedGame = (typeof SEALED_GAMES)[number]

export const SEALED_GAME_LABEL: Record<SealedGame, string> = {
  pokemon: "Pokémon",
  pokemon_jp: "Pokémon JP",
  one_piece: "One Piece",
  riftbound: "Riftbound",
  lorcana: "Lorcana",
  magic: "Magic",
}

/**
 * The threshold from env, or the default. A blank, non-numeric or negative value falls back
 * to the default rather than to 0 — a 0 threshold would alert on every seeded product.
 */
export function minNetFromEnv(raw: string | undefined): number {
  if (raw == null || raw.trim() === "") return DEFAULT_MIN_NET_USD
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_MIN_NET_USD
}

/**
 * Debounce key for one alert: the PT day plus the sorted candidate ids, hashed. The same
 * set re-read on the same day is suppressed; a product joining the set sends a new alert.
 */
export function alertKey(ids: string[], ptDay: string): string {
  const s = [...ids].sort().join(",")
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return `sealed-release:${ptDay}:${(h >>> 0).toString(16)}`
}

/** Today's date in Pacific time, YYYY-MM-DD. */
export function ptDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(now)
}

const usd = (v: number | string) => `$${Number(v).toFixed(2)}`

/** Plain-text body (Telegram + email). At most `max` lines; the rest are counted, not dropped silently. */
export function formatAlert(rows: SealedAlertCandidate[], minNet: number, max = 15): { subject: string; text: string } {
  const subject = `[Sealed] ${rows.length} release-week product${rows.length === 1 ? "" : "s"} netting ≥ ${usd(minNet)}/unit`
  const lines = rows.slice(0, max).map((r) => {
    const spread = r.spread_pct == null ? "" : ` (${Number(r.spread_pct) >= 0 ? "+" : ""}${Number(r.spread_pct).toFixed(1)}% vs MSRP)`
    const link = r.tcgplayer_url ? `\n  ${r.tcgplayer_url}` : ""
    return `• ${r.name} [${r.group_name}] — net ${usd(r.net_per_unit_usd)}/unit; market ${usd(r.market_usd)} vs MSRP ${usd(r.msrp_usd)}${spread}; priced ${r.priced_on}${link}`
  })
  const more = rows.length > max ? `\n…and ${rows.length - max} more on /admin/sealed.` : ""
  const text =
    `${subject}\n\n${lines.join("\n")}${more}\n\n` +
    `Net = TCGplayer market × 0.8675 (eBay fee) − $0.40 − shipping ($10 box/case, else $5) − MSRP. ` +
    `MSRPs marked "verify" are not yet checked against the retailer listing.`
  return { subject, text }
}
