// app/insights/trade-in-auctions/layout.tsx
//
// SEO surface for the public Top Shot Trade-In Auction values board. Canonical is param-stripped so ?player= /
// ?wallet= URLs don't index as duplicates. Mirrors trade-in/layout.tsx; the OG card is the registry's default
// text card (app/api/og/insights/[slug]). No counts or freshness claims in the copy.

import type { Metadata } from "next"
import { TWITTER_INHERITED, insightsBoardJsonLd } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { OG_CARD_VERSION } from "@/lib/og/card-day-key"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const TITLE = "Top Shot Trade-In Auction Values — Bid Value vs Lowest Ask"
const DESCRIPTION =
  "In a Top Shot trade-in auction your bid is the total bid value of the Moments you commit, and Top Shot now sets that value as the median of recent sales. See which editions add the most bid value per dollar at the lowest ask, and what your own Moments are worth in a trade-in auction. Free, no signup."

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  keywords: [
    "Top Shot trade-in auction",
    "NBA Top Shot bid value",
    "Top Shot trade in auction calculator",
    "Rookie Debut trade-in auction",
    "Top Shot Vault Pack trade-in",
    "Top Shot median sale price",
  ].join(", "),
  alternates: { canonical: `${SITE_URL}/insights/trade-in-auctions` },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE_URL}/insights/trade-in-auctions`,
    siteName: "Rip Packs City",
    images: [
      {
        url: `${SITE_URL}/api/og/insights/trade-in-auctions?v=${OG_CARD_VERSION}`,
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
    description: "Which Top Shot Moments add the most to a trade-in auction bid per dollar — and what your own Moments are worth in one.",
    images: [`${SITE_URL}/api/og/insights/trade-in-auctions?v=${OG_CARD_VERSION}`],
    creator: "@RipPacksCity",
  },
}

export default function TradeInAuctionsLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = insightsBoardJsonLd("trade-in-auctions")
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      {children}
    </>
  )
}
