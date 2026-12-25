// app/insights/topshot-rewards-store/layout.tsx
//
// SEO surface for the public Top Shot rewards store board. The OG card is the registry's default text card
// (app/api/og/insights/[slug]). No counts, prices or freshness claims in the copy.

import type { Metadata } from "next"
import { TWITTER_INHERITED, insightsBoardJsonLd } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { OG_CARD_VERSION } from "@/lib/og/card-day-key"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const TITLE = "What a Trade Ticket Buys — NBA Top Shot Rewards Store Prices"
const DESCRIPTION =
  "The Moments collectors bought in NBA Top Shot's rewards store this week, how many Trade Tickets each one took, and what it is worth on the marketplace today. Free, no signup."
const OG_IMAGE = `${SITE_URL}/api/og/insights/topshot-rewards-store?v=${OG_CARD_VERSION}`

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  keywords: [
    "NBA Top Shot Trade Tickets",
    "Top Shot rewards store",
    "what are Trade Tickets worth",
    "Top Shot Trade Ticket value",
    "best Moments to buy with Trade Tickets",
  ].join(", "),
  alternates: { canonical: `${SITE_URL}/insights/topshot-rewards-store` },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE_URL}/insights/topshot-rewards-store`,
    siteName: "Rip Packs City",
    images: [{ url: OG_IMAGE, width: 1200, height: 630, alt: `${TITLE} — Rip Packs City` }],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    ...TWITTER_INHERITED,
    card: "summary_large_image",
    title: TITLE,
    description: "How many Trade Tickets each Moment took in Top Shot's rewards store this week, and what it is worth today.",
    images: [OG_IMAGE],
    creator: "@RipPacksCity",
  },
}

export default function TopShotRewardsStoreLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(insightsBoardJsonLd("topshot-rewards-store")) }} />
      {children}
    </>
  )
}
