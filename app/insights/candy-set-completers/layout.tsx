// app/insights/candy-set-completers/layout.tsx
//
// SEO surface for the Candy Set Completers board (2026-12-11). Server component so the metadata export is
// honoured. Canonical is param-stripped. The share image is the text-only default board card
// (/api/og/insights/candy-set-completers). Gated like every /insights/candy* surface: proxy.ts 302s it while
// CANDY_MLB_PUBLIC is false (live since 2026-07-31).

import type { Metadata } from "next"
import { TWITTER_INHERITED, insightsBoardJsonLd } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { OG_CARD_VERSION } from "@/lib/og/card-day-key"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const TITLE = "Candy Set Completers"
const DESCRIPTION =
  "Every Candy MLB ICON set ranked by how many collectors hold a card of every player in it, how many are one player away, and who leads — counted from Candy's on-chain census of every wallet. Free. No signup."
const OG_IMAGE = `${SITE_URL}/api/og/insights/candy-set-completers?v=${OG_CARD_VERSION}`

export const metadata: Metadata = {
  // The root template appends " | Rip Packs City" (deep-audit D24).
  title: TITLE,
  description: DESCRIPTION,
  keywords: [
    "Candy MLB ICONs set completion",
    "Candy Digital set checklist",
    "Candy ICON collectors",
    "Candy Leadoff ICONs",
  ].join(", "),
  alternates: { canonical: `${SITE_URL}/insights/candy-set-completers` },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE_URL}/insights/candy-set-completers`,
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
}

export default function CandySetCompletersLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = insightsBoardJsonLd("candy-set-completers")
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      {children}
    </>
  )
}
