// app/insights/gacha/layout.tsx
//
// SEO surface for the public ON-CHAIN gacha returns board (Courtyard first). The OG card is the registry's default
// TEXT card (app/api/og/insights/[slug]) — no logo, no images, no card pictures (docs/strategy/features/
// gacha-and-vaulted-cards.md, item e). `robots` is keyed off GACHA_ONCHAIN_PUBLIC so the go-live flip cannot leave a
// public board telling search engines to ignore it, or a staged one indexed.

import type { Metadata } from "next"
import { GACHA_ONCHAIN_PUBLIC } from "@/lib/launch-flags"
import { TWITTER_INHERITED, insightsBoardJsonLd } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { OG_CARD_VERSION } from "@/lib/og/card-day-key"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const TITLE = "Courtyard Pull Returns — Public On-Chain Records"
const DESCRIPTION =
  "What Courtyard pack pulls paid in USDC on Polygon got back when sold back within 7 days, by week and by price point, from public blockchain records. Past results, not odds."

export const metadata: Metadata = {
  title: { absolute: `${TITLE} | Rip Packs City` },
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}/insights/gacha` },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE_URL}/insights/gacha`,
    siteName: "Rip Packs City",
    images: [{ url: `${SITE_URL}/api/og/insights/gacha?v=${OG_CARD_VERSION}`, width: 1200, height: 630, alt: `${TITLE} — Rip Packs City` }],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    ...TWITTER_INHERITED,
    card: "summary_large_image",
    title: TITLE,
    description: "Courtyard pulls paid in USDC on Polygon and what selling back returned within 7 days. Public records only.",
    images: [`${SITE_URL}/api/og/insights/gacha?v=${OG_CARD_VERSION}`],
    creator: "@RipPacksCity",
  },
  ...(GACHA_ONCHAIN_PUBLIC ? {} : { robots: { index: false, follow: false } }),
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
