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
import { gatedDestinationCard } from "@/lib/login-destinations"

// The gated-tool cards live in lib/login-destinations.ts (2026-12-23) so the sign-in FORM, a
// client component, can read them without pulling lib/seo into its bundle. Re-exported here
// because this module is where they were born and what the tests import.
export { GATED_DESTINATION_CARDS, gatedDestinationCard } from "@/lib/login-destinations"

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

/** The tab title of the plain form. `?intent=signup` heads the page "Create your free
 *  account" (LoginClient), so the tab says the same; until 2026-12-23 it read "Sign in"
 *  over that heading. Any other value is the sign-in form. */
export const SIGN_UP_TITLE = "Create your free account"

export function loginMetadata(next: string | null | undefined, intent?: string | null): Metadata {
  // A sign-in form is not a page to index, whatever it leads to.
  const robots = { index: false, follow: true }
  const formTitle = intent === "signup" ? SIGN_UP_TITLE : "Sign in"
  const gated = gatedDestinationCard(next)
  if (gated) {
    const title = `${gated.title} on Rip Packs City`
    return {
      title: formTitle,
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
  if (!isTradeRoomNext(next)) return { title: formTitle, robots }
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
