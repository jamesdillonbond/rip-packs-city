// Physical cards on a public profile (2026-12-24): the collector's choice and the shape the page reads.

/** "2026-12-23" → "Dec 23, 2026". A calendar day, so it is read as written, never shifted by a timezone. */
export function cardDay(iso: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "")
  const month = m ? "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[Number(m[2]) - 1] : undefined
  return m && month ? `${month} ${Number(m[3])}, ${m[1]}` : null
}

export const VISIBILITIES = ["off", "cards", "value"] as const
export type PhysicalVisibility = (typeof VISIBILITIES)[number]
export const isVisibility = (v: unknown): v is PhysicalVisibility => (VISIBILITIES as readonly unknown[]).includes(v)

export type PublicPhysicalCard = { name: string; set_name: string; card_number: string | null; image_url: string | null; printing: string | null; quantity: number; market_usd: number | null }
export type PublicPhysicalSlab = { grader: string; grade: string | null; subject: string | null; year: string | null; set_name: string | null; card_number: string | null }
export type PublicPhysicalCards = {
  show_value: boolean
  copies: number
  cards: number
  sets: number
  slabs: number
  /** null = prices are not shown, or no card here has one. Never $0 for "unknown". */
  value_usd: number | null
  unpriced_copies: number | null
  top_cards: PublicPhysicalCard[]
  top_slabs: PublicPhysicalSlab[]
}

/** The function's answer, or null when it is not that shape (treated as a failed read, never as "no cards"). */
export function asPublicPhysicalCards(v: unknown): PublicPhysicalCards | null {
  const o = v as Partial<PublicPhysicalCards> | null
  if (!o || typeof o !== "object" || typeof o.show_value !== "boolean") return null
  if (typeof o.copies !== "number" || typeof o.cards !== "number" || typeof o.sets !== "number" || typeof o.slabs !== "number") return null
  if (!Array.isArray(o.top_cards) || !Array.isArray(o.top_slabs)) return null
  return o as PublicPhysicalCards
}
