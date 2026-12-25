// lib/alerts/mfl-listing.ts
//
// MFL price alerts (2026-12-24): what one may ask for, and its words. Pure; the route, the page and the message
// builder (lib/alerts/format.ts) share it. Every MFL Player is one of a kind, so an alert names a KIND of Player.
//
// HONESTY: RPC reads MFL's listings twice a day, so a message says when they were read and that a Player may already
// be sold. It never says "cheap" or "under value": the price ceiling is the reader's own.

import type { MflListingPayload } from "@/lib/alerts"
import { itemHref } from "@/lib/flow-items/format"

const SITE = "https://www.rippackscity.com"

/** MFL's positions, back to front. The mfl_listing_alerts CHECK allows exactly these. */
export const MFL_POSITIONS = ["GK", "CB", "LB", "RB", "LWB", "RWB", "CDM", "CM", "CAM", "LM", "RM", "LW", "RW", "CF", "ST"] as const
export type MflPosition = (typeof MFL_POSITIONS)[number]

export interface MflListingCriteria {
  position: MflPosition | null
  min_overall: number | null
  max_overall: number | null
  max_age: number | null
  max_price: number
}

const blank = (v: unknown) => v === null || v === undefined || v === ""

/** A request body as criteria, or the sentence that says what is wrong with it. */
export function parseListingCriteria(body: Record<string, unknown> | null): MflListingCriteria | { error: string } {
  const whole = (v: unknown, lo: number, hi: number): number | null | undefined => {
    if (blank(v)) return null
    const n = Number(v)
    return Number.isInteger(n) && n >= lo && n <= hi ? n : undefined
  }
  const position = blank(body?.position) ? null : MFL_POSITIONS.find((p) => p === body?.position)
  if (position === undefined) return { error: "Choose a position from the list, or any." }
  const min_overall = whole(body?.min_overall, 1, 99)
  const max_overall = whole(body?.max_overall, 1, 99)
  if (min_overall === undefined || max_overall === undefined) return { error: "A rating is a whole number from 1 to 99." }
  if (min_overall !== null && max_overall !== null && min_overall > max_overall) return { error: "The lowest rating is above the highest." }
  const max_age = whole(body?.max_age, 15, 60)
  if (max_age === undefined) return { error: "An age is a whole number from 15 to 60." }
  const price = blank(body?.max_price) ? NaN : Number(body?.max_price)
  if (!Number.isFinite(price) || price < 0.01 || price > 100_000) return { error: "Set the most you'd pay, up to $100,000." }
  return { position, min_overall, max_overall, max_age, max_price: Math.round(price * 100) / 100 }
}

export function listingUsd(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })
}

/** "ST rated 70 or higher, age 28 or under, at $5 or less" */
export function describeListingCriteria(c: MflListingCriteria): string {
  const { min_overall: lo, max_overall: hi } = c
  const rating = lo !== null && hi !== null ? (lo === hi ? ` rated ${lo}` : ` rated ${lo} to ${hi}`) : lo !== null ? ` rated ${lo} or higher` : hi !== null ? ` rated ${hi} or lower` : ""
  const age = c.max_age !== null ? `, age ${c.max_age} or under,` : ""
  return `${c.position ?? "Any Player"}${rating}${age} at ${listingUsd(c.max_price)} or less`
}

/** "3 new MFL listings: ST rated 70 or higher at $5 or less" */
export function listingAlertHeadline(p: MflListingPayload): string {
  return `${p.count.toLocaleString("en-US")} new MFL ${p.count === 1 ? "listing" : "listings"}: ${describeListingCriteria(p)}`
}

export interface ListingAlertRow { title: string; sub: string; price: string; href: string }

/** Cheapest first, as the payload carries them. */
export function listingAlertRows(p: MflListingPayload): ListingAlertRow[] {
  return p.listings.map((l) => ({
    title: l.name ?? `Player #${l.player_id}`,
    sub: [`${l.overall} OVR`, (l.positions ?? []).join("/"), l.age != null ? `age ${l.age}` : ""].filter(Boolean).join(" · "),
    price: listingUsd(Number(l.price_usd)),
    href: `${SITE}${itemHref("mfl", "player", l.player_id)}`,
  }))
}

export function listingAlertMore(p: Pick<MflListingPayload, "count" | "listings">): string | null {
  const n = p.count - p.listings.length
  return n > 0 ? `…and ${n.toLocaleString("en-US")} more` : null
}

export const LISTINGS_HREF = `${SITE}/mfl/market#listings`

/** When the listings were read, in Pacific time, and what that means. */
export function listingAlertNote(p: Pick<MflListingPayload, "read_at">): string {
  const t = p.read_at ? Date.parse(p.read_at) : NaN
  const when = Number.isFinite(t) ? `Read from MFL ${new Date(t).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} PT. ` : ""
  return `${when}RPC reads MFL's listings twice a day, so a Player may already be sold.`
}
