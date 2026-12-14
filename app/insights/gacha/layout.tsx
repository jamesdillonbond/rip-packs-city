// app/insights/gacha/layout.tsx
//
// SEO surface for the public vaulted-card gacha board. Canonical is param-stripped so ?category= / ?machine= URLs don't
// index as duplicates. Mirrors trade-in-auctions/layout.tsx; the OG card is the registry's default text card
// (app/api/og/insights/[slug]). No counts or freshness claims in the copy.

import type { Metadata } from "next"
import { TWITTER_INHERITED, insightsBoardJsonLd } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { OG_CARD_VERSION } from "@/lib/og/card-day-key"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const TITLE = "Courtyard Pack Odds & Expected Value — What a Pull Really Returns"
const DESCRIPTION =
  "Every Courtyard vending machine pack side by side: the price, Courtyard's own stated value and odds, the chance a pull is worth what you paid, and what you get back on average if you sell every pull back. Free, no signup."

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  keywords: [
    "Courtyard pack odds",
    "Courtyard vending machine expected value",
    "Courtyard buyback",
    "Pokemon digital pack odds",
    "tokenized card gacha",
    "vaulted card packs",
  ].join(", "),
  alternates: { canonical: `${SITE_URL}/insights/gacha` },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE_URL}/insights/gacha`,
    siteName: "Rip Packs City",
    images: [
      {
        url: `${SITE_URL}/api/og/insights/gacha?v=${OG_CARD_VERSION}`,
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
    description: "What a Courtyard pack pull really returns: the odds, the stated value, and the sell-back math.",
    images: [`${SITE_URL}/api/og/insights/gacha?v=${OG_CARD_VERSION}`],
    creator: "@RipPacksCity",
  },
}

export default function GachaLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = insightsBoardJsonLd("gacha")
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      {children}
    </>
  )
}
