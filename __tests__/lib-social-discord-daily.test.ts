import { describe, it, expect } from "vitest"
import { buildDiscordDaily, isDiscordWebhook, plain, topSalesLastDay, type SaleInput } from "@/lib/social/discord-daily"

const NOW = Date.parse("2026-12-27T17:26:00Z")
const sale = (over: Partial<SaleInput> = {}): SaleInput =>
  ({ player_name: "Damian Lillard", set_name: "Mojo", subedition_name: null, serial_number: 7, price_usd: 450, sold_at: "2026-12-27T10:00:00Z", external_id: "295:9552", ...over }) as SaleInput
const game = { gameId: "1", awayTeam: "POR", homeTeam: "DET", tipoffAt: "2026-12-28T00:00:00Z", status: "scheduled" }

describe("isDiscordWebhook", () => {
  it("accepts a Discord channel webhook and no other host", () => {
    expect(isDiscordWebhook("https://discord.com/api/webhooks/123/ab-C_d")).toBe(true)
    for (const bad of ["", null, undefined, "http://discord.com/api/webhooks/1/a", "https://discord.com.evil.io/api/webhooks/1/a", "https://evil.io/?x=https://discord.com/api/webhooks/1/a"])
      expect(isDiscordWebhook(bad)).toBe(false)
  })
})

describe("topSalesLastDay", () => {
  it("keeps the last 24 hours, highest first, five at most", () => {
    const rows = [100, 700, 300, 500, 200, 600].map((price_usd) => sale({ price_usd }))
    const out = topSalesLastDay([...rows, sale({ price_usd: 9000, sold_at: "2026-12-26T17:00:00Z" })], NOW)
    expect(out.map((r) => r.price_usd)).toEqual([700, 600, 500, 300, 200])
  })
})

describe("buildDiscordDaily", () => {
  it("lists games in the reader's own time and links each sale", () => {
    const d = buildDiscordDaily({ games: [game], sales: [sale()], nowMs: NOW })!.embeds[0].description
    expect(d).toContain("POR @ DET · <t:1798416000:t>")
    expect(d).toContain("**$450** [Damian Lillard](https://www.rippackscity.com/nba-top-shot/edition/295%3A9552) · Mojo · #7")
  })
  it("a part that could not be read, or is empty, is left out and never written up as none", () => {
    const d = buildDiscordDaily({ games: null, sales: [sale()], nowMs: NOW })!.embeds[0].description
    expect(d).not.toMatch(/games/i)
    expect(buildDiscordDaily({ games: [game], sales: [], nowMs: NOW })!.embeds[0].description).not.toMatch(/sales/i)
    expect(buildDiscordDaily({ games: null, sales: null, nowMs: NOW })).toBeNull()
    expect(buildDiscordDaily({ games: [], sales: [], nowMs: NOW })).toBeNull()
  })
  it("pings nobody, and a name cannot carry markdown into the post", () => {
    const p = buildDiscordDaily({ games: null, sales: [sale({ player_name: "@everyone [x](http://evil)" })], nowMs: NOW })!
    expect(p.allowed_mentions).toEqual({ parse: [] })
    expect(p.embeds[0].description).not.toContain("](http://evil)")
    expect(plain("a_b*c")).toBe("a\\_b\\*c")
  })
  it("carries no estimate, deal or buying language", () => {
    const text = JSON.stringify(buildDiscordDaily({ games: [game], sales: [sale()], nowMs: NOW }))
    expect(text).not.toMatch(/fmv|deal|underpriced|buy|alert/i)
  })
})
