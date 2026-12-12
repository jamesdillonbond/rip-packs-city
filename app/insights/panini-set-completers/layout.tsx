// app/insights/panini-set-completers/layout.tsx
//
// SEO surface for the Panini Set Completers board (2026-12-11). Server component so the metadata export
// is honoured. Canonical is param-stripped. The share image is the text-only default board
// card (/api/og/insights/panini-set-completers). Gated like every /insights/panini* surface: proxy.ts 302s it while
// PANINI_PUBLIC is false, and `robots` drops to noindex on the same flag. Title uses `absolute`
// (the root template would otherwise append the brand twice).

import type { Metadata } from "next"
import { PANINI_PUBLIC } from "@/lib/launch-flags"
import { TWITTER_INHERITED, insightsBoardJsonLd } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { OG_CARD_VERSION } from "@/lib/og/card-day-key"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const TITLE = "Panini Set Completers — Who Is Closest to Finishing Every Panini Set"
const DESCRIPTION =
  "Every Panini Blockchain set ranked by how many collectors hold a card of every player in it, how many are one card away, and who leads — read from Panini's own serial pages. Free. No signup."
// The text-only default board card (app/api/og/insights/[slug]).
const OG_IMAGE = `${SITE_URL}/api/og/insights/panini-set-completers?v=${OG_CARD_VERSION}`

export const metadata: Metadata = {
  title: { absolute: `${TITLE} | Rip Packs City` },
  description: DESCRIPTION,
  keywords: [
    "Panini Blockchain set completion",
    "Panini NFT set checklist",
    "Panini Prizm set collectors",
    "Panini digital card collectors",
    "Panini Blockchain cards",
  ].join(", "),
  alternates: { canonical: `${SITE_URL}/insights/panini-set-completers` },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE_URL}/insights/panini-set-completers`,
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

export default function PaniniSetCompletersLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = insightsBoardJsonLd("panini-set-completers")
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      {children}
    </>
  )
}
