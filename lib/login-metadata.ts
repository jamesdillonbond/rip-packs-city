// lib/login-metadata.ts
//
// Metadata for /login, which is also what a link to a signed-in page becomes
// when the person (or a link-preview fetcher) opening it is signed out:
// proxy.ts answers with a redirect to `/login?next=<path>`.
//
// 2026-12-10: the trade room's "Copy invite link" hands out `/trades/<code>`.
// Pasted into a chat, it unfurled as the site's generic card under the tab
// title "Sign in", so the person invited could not tell what the link was for.
// For that one destination the sign-in page now says what is behind it. The
// card names the feature and nothing about the room: the room's contents are
// read only after sign-in, and this module never reads them.
//
// Later the same night: the signed-in tools a member is likely to paste a link
// to (/alerts, /my-teams, /trades, /dashboard) unfurled the same way, as the
// site's generic card. For those exact paths the CARD names the tool; the tab
// title stays "Sign in", because the person looking at the tab is looking at a
// sign-in form. Text only, no read, the same for every visitor.
//
// Every other destination keeps the plain "Sign in" metadata it had.

import type { Metadata } from "next"
import { OG_INHERITED, ROOT_OG_CONTENT, TWITTER_INHERITED } from "@/lib/seo"

// Same shape as lib/trade-room/store.ts ROOM_CODE. Restated because that module
// is server-only (node:crypto, service role) and this one is imported by a page
// shell; the test pins the two against each other.
export const TRADE_ROOM_PATH = /^\/trades\/[a-z0-9]{10}$/

export const TRADE_INVITE_TITLE = "You're invited to a trade"
export const TRADE_INVITE_DESCRIPTION =
  "Sign in to Rip Packs City to open this trade room. Both collectors sign one transaction, so every Moment moves or nothing does. No custody, no fee."

/** `next` as proxy.ts wrote it: a path, optionally with a query string. */
export function isTradeRoomNext(next: string | null | undefined): boolean {
  if (!next) return false
  const path = next.split("?")[0].split("#")[0]
  return TRADE_ROOM_PATH.test(path)
}

/**
 * Signed-in tools whose link, pasted somewhere, should say what it opens.
 * EXACT paths only: a deeper path (a trade listing, a dashboard tab that a
 * later page might make public) is not claimed here.
 */
export const GATED_DESTINATION_CARDS: Readonly<Record<string, { title: string; description: string }>> = {
  "/alerts": {
    title: "Deal alerts",
    description:
      "Sign in to Rip Packs City to set alerts for listings below fair market value, by player, set, team, tier, price and discount. Delivered by email, Telegram or Discord.",
  },
  "/my-teams": {
    title: "My Teams",
    description:
      "Sign in to Rip Packs City to follow your teams: checklist completion, cost to complete and market activity in one place.",
  },
  "/trades": {
    title: "Trades",
    description:
      "Sign in to Rip Packs City to trade Moments collector to collector. Both wallets sign one transaction, so every Moment moves or nothing does. No custody, no fee.",
  },
  "/dashboard": {
    title: "Your collection dashboard",
    description:
      "Sign in to Rip Packs City to see what your collection is worth across every collection you hold, with pack history and deal alerts.",
  },
}

/** The card for `next`, when `next` is exactly one of the gated tools. Own-property lookup only. */
export function gatedDestinationCard(next: string | null | undefined): { title: string; description: string } | null {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return null
  const path = next.split("?")[0].split("#")[0]
  return Object.prototype.hasOwnProperty.call(GATED_DESTINATION_CARDS, path) ? GATED_DESTINATION_CARDS[path] : null
}

export function loginMetadata(next: string | null | undefined): Metadata {
  // A sign-in form is not a page to index, whatever it leads to.
  const robots = { index: false, follow: true }
  const gated = gatedDestinationCard(next)
  if (gated) {
    const title = `${gated.title} on Rip Packs City`
    return {
      title: "Sign in",
      robots,
      openGraph: { ...OG_INHERITED, title, description: gated.description, images: ROOT_OG_CONTENT.images },
      twitter: {
        ...TWITTER_INHERITED,
        title,
        description: gated.description,
        images: ROOT_OG_CONTENT.images.map((i) => ({ url: i.url, alt: i.alt })),
      },
    }
  }
  if (!isTradeRoomNext(next)) return { title: "Sign in", robots }
  return {
    title: TRADE_INVITE_TITLE,
    description: TRADE_INVITE_DESCRIPTION,
    robots,
    openGraph: {
      ...OG_INHERITED,
      title: `${TRADE_INVITE_TITLE} on Rip Packs City`,
      description: TRADE_INVITE_DESCRIPTION,
      images: ROOT_OG_CONTENT.images,
    },
    twitter: {
      ...TWITTER_INHERITED,
      title: `${TRADE_INVITE_TITLE} on Rip Packs City`,
      description: TRADE_INVITE_DESCRIPTION,
      images: ROOT_OG_CONTENT.images.map((i) => ({ url: i.url, alt: i.alt })),
    },
  }
}
