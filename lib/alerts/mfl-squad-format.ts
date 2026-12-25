// lib/alerts/mfl-squad-format.ts
//
// Text pieces for an 'mfl_squad' delivery (MFL squad alerts, 2026-12-24) and for "Changed this week" in the MFL
// Binder. Pure: no DB, no network. lib/alerts/format.ts assembles these into the Telegram / Discord / email digest.
//
// HONESTY: ratings and divisions as RPC read them, never a price and never "today": each Player is re-read once a
// week, so a change can be a few days old, and SQUAD_ALERT_NOTE says so in every message.

import type { MflSquadPayload } from "@/lib/alerts"
import type { MflItemChange } from "@/lib/flow-items/mfl-changes"
import { itemHref } from "@/lib/flow-items/format"
import { walletLabel } from "@/lib/alerts/wallet-move-format"

const SITE = "https://www.rippackscity.com"

export const SQUAD_ALERT_NOTE = "Ratings and divisions as RPC read them. Each Player is read again once a week, so a change can be a few days old."

type Counts = Pick<MflSquadPayload, "players_changed" | "players_up" | "clubs_changed" | "clubs_promoted">

/** "4 Players gained rating, 1 Club promoted". Empty string when nothing changed. */
export function squadChangeSummary(c: Counts): string {
  const parts: string[] = []
  const p = c.players_changed, k = c.clubs_changed
  if (p > 0) parts.push(`${p.toLocaleString("en-US")} ${p === 1 ? "Player" : "Players"} ${c.players_up === p ? "gained rating" : c.players_up === 0 ? "lost rating" : "changed rating"}`)
  if (k > 0) parts.push(`${k.toLocaleString("en-US")} ${k === 1 ? "Club" : "Clubs"} ${c.clubs_promoted === k ? "promoted" : c.clubs_promoted === 0 ? "relegated" : "changed division"}`)
  return parts.join(", ")
}

/** "trev: 4 Players gained rating, 1 Club promoted" */
export function squadAlertHeadline(p: MflSquadPayload): string {
  return `${walletLabel(p)}: ${squadChangeSummary(p)}`
}

export function changeTitle(kind: "player" | "club", c: MflItemChange): string {
  return c.name ?? `${kind === "player" ? "Player" : "Club"} #${c.id}`
}

/** "64 → 66 (+2)" for a Player; "Division 9 → 8 (promoted)" for a Club. */
export function changeMove(kind: "player" | "club", c: MflItemChange): string {
  if (kind === "club") return `Division ${c.from} → ${c.to} (${c.to < c.from ? "promoted" : "relegated"})`
  const d = c.to - c.from
  return `${c.from} → ${c.to} (${d > 0 ? "+" : "-"}${Math.abs(d)})`
}

export function changeIsGood(kind: "player" | "club", c: MflItemChange): boolean {
  return kind === "club" ? c.to < c.from : c.to > c.from
}

export interface SquadAlertRow { title: string; sub: string; move: string; href: string; good: boolean }

/** Clubs first (they move once a season), then Players, biggest change first. */
export function squadAlertRows(p: MflSquadPayload): SquadAlertRow[] {
  const line = (kind: "player" | "club") => (c: MflItemChange): SquadAlertRow => ({
    title: changeTitle(kind, c),
    // A Club's move is its longest text; the word goes under the name so a phone keeps both columns on one line.
    sub: kind === "club" ? `Club ${c.to < c.from ? "promoted" : "relegated"}` : (c.positions ?? []).join("/"),
    move: kind === "club" ? `Division ${c.from} → ${c.to}` : changeMove(kind, c),
    href: `${SITE}${itemHref("mfl", kind, c.id)}`,
    good: changeIsGood(kind, c),
  })
  return [...p.clubs.map(line("club")), ...p.players.map(line("player"))]
}

/** "…and 19 more Players" when the payload carried only the first of them; null when it carried all. */
export function squadAlertMore(p: Pick<MflSquadPayload, "players_changed" | "clubs_changed" | "players" | "clubs">): string | null {
  const a = p.players_changed - p.players.length, b = p.clubs_changed - p.clubs.length
  const parts = [a > 0 ? `${a.toLocaleString("en-US")} more ${a === 1 ? "Player" : "Players"}` : "", b > 0 ? `${b.toLocaleString("en-US")} more ${b === 1 ? "Club" : "Clubs"}` : ""].filter(Boolean)
  return parts.length ? `…and ${parts.join(" and ")}` : null
}

export function squadAlertHref(p: Pick<MflSquadPayload, "wallet_addr">): string {
  return `${SITE}/mfl/collection?wallet=${encodeURIComponent(p.wallet_addr)}`
}
