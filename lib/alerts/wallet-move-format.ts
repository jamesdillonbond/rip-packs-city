// lib/alerts/wallet-move-format.ts
//
// Text pieces for a 'wallet_move' delivery (whole-wallet alerts, 2026-12-20,
// Trevor: "Alerts on a whole wallet"). Pure — no DB, no network. lib/alerts/format.ts
// assembles these into the Telegram / Discord / email digest.
//
// HONESTY: every price here is a published FMV (the dispatcher leaves out STALE,
// NO_DATA and ASK_ONLY FMVs), and every move is "since we last told you" — `since`
// is when that baseline was taken. Nothing is a sale price, so nothing says "sold".

import type { WalletMovePayload, WalletMover } from "@/lib/alerts"
import { COLLECTION_UUID_BY_SLUG } from "@/lib/collections"
import { editionRouteHref } from "@/lib/entity-href"
import { fullCollectionHref } from "@/lib/share-card-view"
import { usdSignFirst } from "@/lib/usd-format"

const SITE = "https://www.rippackscity.com"

const URL_SLUG_BY_UUID: Record<string, string> = Object.fromEntries(
  Object.entries(COLLECTION_UUID_BY_SLUG).map(([slug, uuid]) => [uuid.toLowerCase(), slug]),
)

function money(n: number | null | undefined): string {
  const neg = usdSignFirst(n, money); if (neg !== null) return neg
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return "—"
  return `$${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** "+$12.50" / "-$12.50" — a change always carries its sign. */
export function signedMoney(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return "—"
  return Number(n) > 0 ? `+${money(n)}` : money(n)
}

/** "+100%" / "-35%" — whole percent, signed. */
export function signedPct(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return "—"
  const r = Math.round(Number(n))
  return r > 0 ? `+${r}%` : `${r}%`
}

/** The wallet's name as the reader saved it: their label, else a short address. */
export function walletLabel(p: Pick<WalletMovePayload, "label" | "wallet_addr">): string {
  const l = (p.label ?? "").trim()
  if (l) return l
  const a = p.wallet_addr ?? ""
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a || "your wallet"
}

function tierWord(t: string | null | undefined): string {
  if (!t) return ""
  return t === t.toUpperCase() ? t.charAt(0) + t.slice(1).toLowerCase() : t
}

/** "LeBron James" — the name the reader knows the Moment by. */
export function moverTitle(m: WalletMover): string {
  return (m.player_name ?? "").trim() || m.edition_key || "Moment"
}

/** "Deck the Hoops · Legendary · ×2" */
export function moverSubline(m: WalletMover): string {
  return [m.set_name, tierWord(m.tier), m.qty > 1 ? `×${m.qty}` : ""].filter(Boolean).join(" · ")
}

/** "$127.50 → $255.00 (+100%)" — per Moment. */
export function moverMove(m: WalletMover): string {
  return `${money(m.from_usd)} → ${money(m.to_usd)} (${signedPct(m.pct)})`
}

/** Absolute link to the edition page, or null when the collection is unknown here. */
export function moverHref(m: WalletMover): string | null {
  const urlSlug = URL_SLUG_BY_UUID[String(m.collection_id ?? "").toLowerCase()]
  // Pinnacle's page is keyed on the render id, which the wallet cache does not
  // always carry as edition_key — no link beats a wrong one.
  if (!urlSlug || urlSlug === "disney-pinnacle" || !m.edition_key) return null
  return `${SITE}${editionRouteHref(urlSlug, m.edition_key)}`
}

/** Absolute link to the wallet's binder (its biggest collection's tab). */
export function walletHref(p: Pick<WalletMovePayload, "wallet_addr" | "collections_held">): string {
  return `${SITE}${fullCollectionHref(p.collections_held ?? [], p.wallet_addr)}`
}

/** "3 Moments in Trevor's wallet moved 20% or more" — the one-line headline. */
export function walletMoveHeadline(p: WalletMovePayload): string {
  const n = Number(p.movers_count) || 0
  return `${n} Moment${n === 1 ? "" : "s"} in ${walletLabel(p)} moved ${Math.round(Number(p.move_pct))}% or more`
}

/** "2 up, 1 down · net +$435.56 on these" — null when there is nothing to sum. */
export function walletMoveSummary(p: WalletMovePayload): string {
  const n = Number(p.movers_count) || 0
  const up = Math.min(Number(p.up_count) || 0, n)
  const down = n - up
  const parts = [`${up} up, ${down} down`]
  if (p.net_usd !== null && p.net_usd !== undefined && Number.isFinite(Number(p.net_usd))) {
    parts.push(`net ${signedMoney(p.net_usd)} on ${n === 1 ? "it" : "these"}`)
  }
  return parts.join(" · ")
}

/** "…and 4 more" when the payload carried only the top 10. */
export function walletMoveMore(p: WalletMovePayload): string | null {
  const extra = (Number(p.movers_count) || 0) - (p.movers?.length ?? 0)
  return extra > 0 ? `…and ${extra} more` : null
}
