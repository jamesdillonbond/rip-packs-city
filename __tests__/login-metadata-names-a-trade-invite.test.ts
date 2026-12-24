// /login is what a shared link to a signed-in page becomes for anyone signed
// out (proxy.ts → /login?next=<path>). A trade room invite (`/trades/<code>`,
// the "Copy invite link" target) unfurled as the generic site card under the
// title "Sign in" until 2026-12-10. lib/login-metadata.ts now names it.
//
// Pins: the invite card for a trade room `next`; the plain "Sign in" metadata
// for every other destination (the no-change control); noindex in both; and
// that the card says nothing a signed-out reader could not already know.

import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  loginMetadata,
  isTradeRoomNext,
  gatedDestinationCard,
  GATED_DESTINATION_CARDS,
  TRADE_ROOM_PATH,
  TRADE_INVITE_TITLE,
} from "@/lib/login-metadata"

const ROOM = "/trades/abcdefghij"

describe("login metadata: a trade room invite says what it is", () => {
  it("a trade room next gets the invite title, description and a card image", () => {
    const m = loginMetadata(ROOM)
    expect(m.title).toBe(TRADE_INVITE_TITLE)
    expect(String(m.description)).toMatch(/trade room/i)
    const og = m.openGraph as { title?: string; description?: string; images?: { url: string }[]; siteName?: string }
    expect(og.title).toMatch(/invited to a trade/i)
    expect(og.siteName).toBe("Rip Packs City")
    expect(og.images?.[0]?.url).toMatch(/^\/api\/og\/default/)
    const tw = m.twitter as { card?: string; site?: string; title?: string; images?: { url: string }[] }
    expect(tw.card).toBe("summary_large_image")
    expect(tw.site).toBe("@RipPacksCity")
    expect(tw.title).toMatch(/invited to a trade/i)
    expect(tw.images?.[0]?.url).toMatch(/^\/api\/og\/default/)
  })

  it("a query string or fragment on next does not hide the room path", () => {
    expect(isTradeRoomNext(`${ROOM}?from=copy`)).toBe(true)
    expect(isTradeRoomNext(`${ROOM}#offer`)).toBe(true)
  })

  it("no-change control: every other destination is still plain Sign in, with no card of its own", () => {
    for (const next of [
      null,
      undefined,
      "",
      "/dashboard/packs",
      "/dashboard/history",
      "/alerts/anything",
      "/my-teams/nba",
      "/special-serial-owners",
      "/nba-top-shot/badges",
      "/constructor",
      "/__proto__",
      "/trades/block/mine",
      "/trades/compare",
      "/trades/ABCDEFGHIJ",
      "/trades/abcdefghij/extra",
      "/trades/short",
      "https://evil.example/trades/abcdefghij",
      "//evil.example/trades/abcdefghij",
    ]) {
      const m = loginMetadata(next)
      expect(m.title, String(next)).toBe("Sign in")
      expect(m.openGraph, String(next)).toBeUndefined()
      expect(m.twitter, String(next)).toBeUndefined()
      expect(m.description, String(next)).toBeUndefined()
    }
  })

  it("the sign-in page is never indexable, invite or not", () => {
    for (const next of [ROOM, "/dashboard", "/alerts", "/my-teams", "/trades", null]) {
      expect(loginMetadata(next).robots).toEqual({ index: false, follow: true })
    }
  })

  it("the card carries no room code and no address: it is the same for every room", () => {
    const a = JSON.stringify(loginMetadata("/trades/aaaaaaaaaa"))
    const b = JSON.stringify(loginMetadata("/trades/bbbbbbbbbb"))
    expect(a).toBe(b)
    expect(a).not.toMatch(/aaaaaaaaaa|0x[0-9a-f]{16}/)
  })

  // Later 2026-12-10: a member pasting /alerts or /my-teams for a friend got the
  // generic site card. The CARD names the tool; the tab still says "Sign in".
  it("a link to a signed-in tool gets a card that names the tool, under a tab that still says Sign in", () => {
    for (const [path, card] of Object.entries(GATED_DESTINATION_CARDS)) {
      for (const next of [path, `${path}?tab=trophy&challenge=dame-time`, `${path}#top`]) {
        const m = loginMetadata(next)
        expect(m.title, next).toBe("Sign in")
        const og = m.openGraph as { title?: string; description?: string; images?: { url: string }[]; siteName?: string; url?: unknown }
        expect(og.title, next).toBe(`${card.title} on Rip Packs City`)
        expect(og.description, next).toBe(card.description)
        expect(og.siteName).toBe("Rip Packs City")
        expect(og.images?.[0]?.url).toMatch(/^\/api\/og\/default/)
        // No og:url: the address being shared is the tool's, and this is the sign-in page.
        expect(og.url).toBeUndefined()
        const tw = m.twitter as { card?: string; title?: string; description?: string }
        expect(tw.card).toBe("summary_large_image")
        expect(tw.title).toBe(og.title)
        expect(tw.description).toBe(card.description)
      }
    }
  })

  it("every tool card asks for a sign-in and names nothing about the person", () => {
    expect(Object.keys(GATED_DESTINATION_CARDS).sort()).toEqual(["/alerts", "/dashboard", "/my-teams", "/trades"])
    for (const card of Object.values(GATED_DESTINATION_CARDS)) {
      expect(card.description).toMatch(/^Sign in to Rip Packs City/)
      expect(card.description.length).toBeLessThanOrEqual(200)
      expect(card.description).not.toMatch(/0x[0-9a-f]{16}|@/)
    }
  })

  it("an off-site or protocol-relative next never earns a tool card", () => {
    for (const next of ["https://evil.example/alerts", "//evil.example/alerts", "alerts", " /alerts"]) {
      expect(gatedDestinationCard(next), next).toBeNull()
    }
  })

  it("the path shape matches the store's ROOM_CODE (restated here, so pin it)", () => {
    const store = readFileSync(join(process.cwd(), "lib/trade-room/store.ts"), "utf8")
    const m = store.match(/export const ROOM_CODE = \/\^(.+?)\$\//)
    expect(m, "ROOM_CODE not found in lib/trade-room/store.ts").not.toBeNull()
    expect(TRADE_ROOM_PATH.source).toBe(`^\\/trades\\/${m![1]}$`)
  })

  it("the page shell reads next from the query and hands it to loginMetadata", () => {
    const page = readFileSync(join(process.cwd(), "app/login/page.tsx"), "utf8")
    expect(page).toMatch(/export async function generateMetadata/)
    expect(page).toMatch(/loginMetadata\(/)
    expect(page).not.toMatch(/export const metadata/)
  })
})

// 2026-12-23: /login?intent=signup heads the page "Create your free account" under a tab
// that read "Sign in". The tab now says what the heading says; nothing else changes.
describe("loginMetadata — the sign-up form's tab title", () => {
  it("intent=signup titles the tab for the form it shows, still noindex", () => {
    const m = loginMetadata(undefined, "signup")
    expect(m.title).toBe("Create your free account")
    expect(m.robots).toEqual({ index: false, follow: true })
  })

  it("any other intent, or none, is the sign-in form", () => {
    for (const intent of [undefined, null, "", "signin", "SIGNUP", "signup "]) {
      expect(loginMetadata(undefined, intent).title).toBe("Sign in")
    }
  })

  it("a trade invite keeps its own title whatever the intent", () => {
    expect(loginMetadata("/trades/aaaaaaaaaa", "signup").title).toBe("You're invited to a trade")
  })
})

