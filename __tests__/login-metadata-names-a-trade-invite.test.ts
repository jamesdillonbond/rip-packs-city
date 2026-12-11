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
import { loginMetadata, isTradeRoomNext, TRADE_ROOM_PATH, TRADE_INVITE_TITLE } from "@/lib/login-metadata"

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
      "/dashboard",
      "/dashboard?tab=trophy&challenge=dame-time",
      "/trades",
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
    for (const next of [ROOM, "/dashboard", null]) {
      expect(loginMetadata(next).robots).toEqual({ index: false, follow: true })
    }
  })

  it("the card carries no room code and no address: it is the same for every room", () => {
    const a = JSON.stringify(loginMetadata("/trades/aaaaaaaaaa"))
    const b = JSON.stringify(loginMetadata("/trades/bbbbbbbbbb"))
    expect(a).toBe(b)
    expect(a).not.toMatch(/aaaaaaaaaa|0x[0-9a-f]{16}/)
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
