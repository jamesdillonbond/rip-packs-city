// app/insights/trade-in-or-sell/layout.tsx
//
// SEO surface for the public Trade In or Sell? tool. Canonical is param-stripped so ?wallet= URLs don't index as
// duplicates. Mirrors trade-in/layout.tsx. No counts or freshness claims in the copy.

import type { Metadata } from "next"
import { TWITTER_INHERITED, insightsBoardJsonLd } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { OG_CARD_VERSION } from "@/lib/og/card-day-key"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const TITLE = "Trade In or Sell? Top Shot Trade-In Value Finder"
const DESCRIPTION =
  "Enter your Top Shot username or wallet and see which of your NBA Top Shot Moments count for more in a Top Shot This or trade-in auction trade-in than you'd keep selling them at the lowest ask. Free, no signup."

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  keywords: [
    "Top Shot trade in or sell",
    "Top Shot trade-in value",
    "NBA Top Shot trade in",
    "Top Shot This trade-in",
    "Top Shot trade-in auction",
    "Top Shot trade-in calculator",
  ].join(", "),
  alternates: { canonical: `${SITE_URL}/insights/trade-in-or-sell` },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE_URL}/insights/trade-in-or-sell`,
    siteName: "Rip Packs City",
    images: [
      {
        url: `${SITE_URL}/api/og/insights/trade-in-or-sell?v=${OG_CARD_VERSION}`,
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
    description: "Which of your Top Shot Moments count for more in a trade-in than they'd sell for.",
    images: [`${SITE_URL}/api/og/insights/trade-in-or-sell?v=${OG_CARD_VERSION}`],
    creator: "@RipPacksCity",
  },
}

export default function TradeInOrSellLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = insightsBoardJsonLd("trade-in-or-sell")
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      {children}
    </>
  )
}
