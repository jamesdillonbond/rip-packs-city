// app/insights/panini-new-collectors/layout.tsx
//
// SEO surface for the Panini New Collectors board (2026-12-11). Server component so the metadata export
// is honoured. Canonical is param-stripped. The share image is the text-only default board
// card (/api/og/insights/panini-new-collectors). Gated like every /insights/panini* surface: proxy.ts 302s it while
// PANINI_PUBLIC is false, and `robots` drops to noindex on the same flag. Title uses `absolute`
// (the root template would otherwise append the brand twice).

import type { Metadata } from "next"
import { PANINI_PUBLIC } from "@/lib/launch-flags"
import { TWITTER_INHERITED, insightsBoardJsonLd } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { OG_CARD_VERSION } from "@/lib/og/card-day-key"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const TITLE = "Panini New Collectors — Who Is Entering Panini Blockchain, Month by Month"
const DESCRIPTION =
  "How many collectors make their first Panini Blockchain marketplace purchase each month, what they spend, which products and players bring them in, and how many come back — from every Panini sale RPC has on record since 2021. Free. No signup."
// The text-only default board card (app/api/og/insights/[slug]).
const OG_IMAGE = `${SITE_URL}/api/og/insights/panini-new-collectors?v=${OG_CARD_VERSION}`

export const metadata: Metadata = {
  title: { absolute: `${TITLE} | Rip Packs City` },
  description: DESCRIPTION,
  keywords: [
    "Panini Blockchain new collectors",
    "Panini NFT buyers",
    "Panini digital cards growth",
    "Panini Prizm World Cup collectors",
    "Panini Blockchain marketplace",
  ].join(", "),
  alternates: { canonical: `${SITE_URL}/insights/panini-new-collectors` },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE_URL}/insights/panini-new-collectors`,
    siteName: "Rip Packs City",
    images: [{ url: OG_IMAGE, width: 1200, height: 630, alt: `${TITLE} — Rip Packs City` }],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    ...TWITTER_INHERITED,
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: [OG_IMAGE],
    creator: "@RipPacksCity",
  },
  ...(PANINI_PUBLIC ? {} : { robots: { index: false, follow: false } }),
}

export default function PaniniNewCollectorsLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = insightsBoardJsonLd("panini-new-collectors")
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      {children}
    </>
  )
}
