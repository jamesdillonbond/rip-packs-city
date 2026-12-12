// app/insights/big-nights/layout.tsx
//
// SEO surface for the public Top Shot Big Nights board. Canonical is param-stripped so ?date= / ?player= URLs don't
// index as duplicates. Mirrors trade-in-auctions/layout.tsx; the OG card is the registry's default text card
// (app/api/og/insights/[slug]). No counts or freshness claims in the copy.

import type { Metadata } from "next"
import { TWITTER_INHERITED, insightsBoardJsonLd } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { OG_CARD_VERSION } from "@/lib/og/card-day-key"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const TITLE = "Big Nights on Top Shot — Last Night's Best NBA Lines and Their Moments"
const DESCRIPTION =
  "Who went off last night in the NBA, what their Top Shot Moments cost now, and whether collectors noticed: every player's box-score line beside his cheapest Moment and his Moment sales before and after tip-off. Free, no signup."

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  keywords: [
    "NBA Top Shot last night",
    "Top Shot Moments after big game",
    "Top Shot player price reaction",
    "cheapest Top Shot Moment player",
    "NBA box score Top Shot",
  ].join(", "),
  alternates: { canonical: `${SITE_URL}/insights/big-nights` },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE_URL}/insights/big-nights`,
    siteName: "Rip Packs City",
    images: [
      {
        url: `${SITE_URL}/api/og/insights/big-nights?v=${OG_CARD_VERSION}`,
        width: 1200,
        height: 630,
        alt: `${TITLE} — Rip Packs City`,
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    ...TWITTER_INHERITED,
    card: "summary_large_image",
    title: TITLE,
    description: "Last night's best NBA lines beside each player's cheapest Top Shot Moment — and whether his Moments sold after the game.",
    images: [`${SITE_URL}/api/og/insights/big-nights?v=${OG_CARD_VERSION}`],
    creator: "@RipPacksCity",
  },
}

export default function BigNightsLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = insightsBoardJsonLd("big-nights")
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      {children}
    </>
  )
}
