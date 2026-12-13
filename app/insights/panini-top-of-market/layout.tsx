// app/insights/panini-top-of-market/layout.tsx
//
// SEO surface for the Panini Top of Market board (2026-12-13). Server component so the metadata export
// is honoured. Canonical is param-stripped. The share image is the text-only default board
// card (/api/og/insights/panini-top-of-market). Gated like every /insights/panini* surface: proxy.ts 302s it while
// PANINI_PUBLIC is false, and `robots` drops to noindex on the same flag. Title uses `absolute`
// (the root template would otherwise append the brand twice).

import type { Metadata } from "next"
import { PANINI_PUBLIC } from "@/lib/launch-flags"
import { TWITTER_INHERITED, insightsBoardJsonLd } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { OG_CARD_VERSION } from "@/lib/og/card-day-key"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const TITLE = "Panini Top of Market — The Highest Sales-Backed Prices on Panini Blockchain"
const DESCRIPTION =
  "The 50 most valuable Panini Blockchain digital cards by RPC's published price, listed only when at least three sales stand behind it — with each card's sales on record, last sale and lowest confirmed ask. Free. No signup."
// The text-only default board card (app/api/og/insights/[slug]).
const OG_IMAGE = `${SITE_URL}/api/og/insights/panini-top-of-market?v=${OG_CARD_VERSION}`

export const metadata: Metadata = {
  title: { absolute: `${TITLE} | Rip Packs City` },
  description: DESCRIPTION,
  keywords: [
    "most valuable Panini Blockchain cards",
    "Panini NFT top sales",
    "Panini digital cards prices",
    "Panini Prizm Gold value",
    "Panini Blockchain marketplace",
  ].join(", "),
  alternates: { canonical: `${SITE_URL}/insights/panini-top-of-market` },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE_URL}/insights/panini-top-of-market`,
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

export default function PaniniTopOfMarketLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = insightsBoardJsonLd("panini-top-of-market")
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      {children}
    </>
  )
}
