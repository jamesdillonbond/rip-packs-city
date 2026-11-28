// lib/flow-items/format.ts — display helpers for the item-grain pages (MFL, BALLERZ).

import type { FlowItemKind } from "@/lib/flow-items/registry"

export function timeAgo(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "—"
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return "—"
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return "just now"
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} h ago`
  const d = Math.round(h / 24)
  return `${d} d ago`
}

/** "Jan 5, 2026" in Pacific time (Trevor: every date a user reads is PT). */
export function shortDatePt(iso: string | null | undefined): string {
  if (!iso) return "—"
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return "—"
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles" })
}

export const VENUE_LABEL: Record<string, string> = {
  dapper_storefront_v1: "Listing",
  dapper_storefront_v2: "Listing",
  dapper_offers_v2: "Offer",
  flowty_storefront_v2: "Flowty",
}

/** A one-line description of what was sold: rating + positions for a Player, division for a Club. */
export function itemSubtitle(kind: FlowItemKind, overall: number | null, positions: string[] | null, division: number | null): string {
  if (kind === "player") {
    const parts = [overall !== null ? `${overall} OVR` : null, positions && positions.length ? positions.join("/") : null].filter(Boolean)
    return parts.length ? parts.join(" · ") : "Rating not read"
  }
  if (kind === "club") return division !== null ? `Division ${division}` : "Division not read"
  if (kind === "pack") return "Pack"
  return "Baller"
}

export function itemHref(collectionUrlSlug: string, kind: FlowItemKind, nftId: number | string): string {
  return `/${collectionUrlSlug}/item/${kind}/${nftId}`
}

export function flowscanTxHref(tx: string): string {
  return `https://www.flowscan.io/tx/${tx}`
}
