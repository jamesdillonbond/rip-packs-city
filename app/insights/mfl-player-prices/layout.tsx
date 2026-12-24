// app/insights/mfl-player-prices/layout.tsx
//
// SEO surface for the public MFL Player Prices board (2026-12-24). The OG card is the registry-driven default
// (app/api/og/insights/[slug]) — text only, no number that could go stale.

import type { Metadata } from "next"
import { TWITTER_INHERITED, insightsBoardJsonLd } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { OG_CARD_VERSION } from "@/lib/og/card-day-key"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

export const metadata: Metadata = {
  // The root template appends " | Rip Packs City" (deep-audit D24).
  title: "MFL Player Prices",
  description:
    "What moves an MFL Player's price: rating, age, and whether it just came out of a Pack. Real sale prices by rating and age, from the Flow blockchain.",
  keywords: [
    "MFL player prices",
    "Metaverse Football League",
    "MFL player value",
    "MFL player age",
  ].join(", "),
  alternates: { canonical: `${SITE_URL}/insights/mfl-player-prices` },
  openGraph: {
    title: "MFL Player Prices",
    description: "What rating, age and a fresh pull do to an MFL Player's sale price.",
    url: `${SITE_URL}/insights/mfl-player-prices`,
    siteName: "Rip Packs City",
    images: [
      {
        url: `${SITE_URL}/api/og/insights/mfl-player-prices?v=${OG_CARD_VERSION}`,
        width: 1200,
        height: 630,
        alt: "MFL Player Prices — Rip Packs City",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    ...TWITTER_INHERITED,
    card: "summary_large_image",
    title: "MFL Player Prices",
    description: "What rating, age and a fresh pull do to an MFL Player's sale price.",
    images: [`${SITE_URL}/api/og/insights/mfl-player-prices?v=${OG_CARD_VERSION}`],
    creator: "@RipPacksCity",
  },
}

export default function MflPlayerPricesLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = insightsBoardJsonLd("mfl-player-prices")
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      {children}
    </>
  )
}
