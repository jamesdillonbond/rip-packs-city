// lib/social/discord-daily.ts
//
// The daily Discord post (2026-12-27; the "Locker Room digest" idea on Top Shot's builder page):
// today's NBA games and NBA Top Shot's biggest sales of the last 24 hours. Pure shaping; the
// sender is app/api/cron/discord-daily.
//
// Facts only, by design: no price alert, no deal, no FMV, no "buy". Buyers and sellers are not
// named: a post in someone's server is not the place to name a collector.
// Pack drops are left out: Trevor's rule is that every drop is checked against the official page
// before it is posted, and nothing here can do that.

import type { SlateGame } from "@/lib/fast-break/page-data"
import type { TopSaleRow } from "@/lib/insights/top-sales"

export const SITE = "https://www.rippackscity.com"
const SALES_SHOWN = 5
const DAY_MS = 86_400_000

export type SaleInput = Pick<TopSaleRow, "player_name" | "set_name" | "subedition_name" | "serial_number" | "price_usd" | "sold_at" | "external_id">

export interface DiscordPayload {
  username: string
  allowed_mentions: { parse: never[] }
  embeds: Array<{ title: string; url: string; description: string; footer: { text: string } }>
}

/** A Discord channel webhook and nothing else: the post must not be sendable to another host. */
export function isDiscordWebhook(url: string | null | undefined): url is string {
  return /^https:\/\/(?:discord|discordapp)\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+$/.test(String(url ?? ""))
}

/** Names come from outside; Discord markdown in one must not restyle or link the post. */
export const plain = (s: string) => s.replace(/([\\*_~`|>[\]()#])/g, "\\$1")

function gameLine(g: SlateGame): string {
  const ms = g.tipoffAt ? Date.parse(g.tipoffAt) : NaN
  // <t:…:t> is drawn by Discord in each reader's own time zone.
  return `${plain(g.awayTeam)} @ ${plain(g.homeTeam)}${Number.isFinite(ms) ? ` · <t:${Math.floor(ms / 1000)}:t>` : ""}`
}

/** The five highest prices sold in the 24 hours to `nowMs`. */
export function topSalesLastDay(rows: SaleInput[], nowMs: number): SaleInput[] {
  return rows
    .filter((r) => {
      const at = Date.parse(String(r.sold_at))
      return Number.isFinite(at) && at > nowMs - DAY_MS && at <= nowMs && Number(r.price_usd) > 0 && !!r.player_name
    })
    .sort((a, b) => Number(b.price_usd) - Number(a.price_usd))
    .slice(0, SALES_SHOWN)
}

function saleLine(r: SaleInput): string {
  const price = Number(r.price_usd).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })
  const name = plain(String(r.player_name))
  const linked = r.external_id ? `[${name}](${SITE}/nba-top-shot/edition/${encodeURIComponent(r.external_id)})` : name
  const what = [r.set_name, r.subedition_name].filter(Boolean).map((s) => plain(String(s))).join(", ")
  return `**${price}** ${linked}${what ? ` · ${what}` : ""}${r.serial_number ? ` · #${r.serial_number}` : ""}`
}

/**
 * The post, or null when there is nothing to say. `null` for a part means it could not be read:
 * that part is left out, never written up as "no games" or "no sales".
 */
export function buildDiscordDaily(input: { games: SlateGame[] | null; sales: SaleInput[] | null; nowMs: number }): DiscordPayload | null {
  const parts: string[] = []
  if (input.games && input.games.length > 0) parts.push(`**Today's NBA games**\n${input.games.map(gameLine).join("\n")}`)
  const top = input.sales ? topSalesLastDay(input.sales, input.nowMs) : []
  if (top.length > 0) parts.push(`**NBA Top Shot's biggest sales, last 24 hours**\n${top.map(saleLine).join("\n")}`)
  if (parts.length === 0) return null
  return {
    username: "Rip Packs City",
    allowed_mentions: { parse: [] },
    embeds: [{ title: "Top Shot today", url: SITE, description: parts.join("\n\n").slice(0, 4000), footer: { text: "Data from NBA Top Shot · rippackscity.com" } }],
  }
}
