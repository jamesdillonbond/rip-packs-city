// app/insights/pulls/layout.tsx
//
// SEO surface for the public Pulls feed. Canonical is param-stripped so ?collection= / ?list=
// URLs don't index as duplicates. The board's OG card is the registry's default text card
// (app/api/og/insights/[slug]); each rip page sets its own share card. No counts or freshness
// claims in the copy.

import type { Metadata } from "next"
import { TWITTER_INHERITED, insightsBoardJsonLd } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { OG_CARD_VERSION } from "@/lib/og/card-day-key"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const TITLE = "Pulls — The Best Pack Rips on Top Shot, Pinnacle and All Day, Ranked"
const DESCRIPTION =
  "Every opened pack on NBA Top Shot, Disney Pinnacle, NFL All Day and LaLiga Golazos, valued at today's fair market value and ranked against every other rip of the same pack. The week's biggest hits, today's best-ranked rips, the latest standouts and the most valuable Panini cards pulled. Free, no signup."

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  keywords: [
    "Top Shot pack pulls",
    "best Top Shot pack rips",
    "Disney Pinnacle pack pulls",
    "NFL All Day pack pulls",
    "pack rip value",
    "what did I pull Top Shot",
    "Panini Blockchain pack pulls",
  ].join(", "),
  alternates: { canonical: `${SITE_URL}/insights/pulls` },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE_URL}/insights/pulls`,
    siteName: "Rip Packs City",
    images: [{ url: `${SITE_URL}/api/og/insights/pulls?v=${OG_CARD_VERSION}`, width: 1200, height: 630, alt: `${TITLE} — Rip Packs City` }],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    ...TWITTER_INHERITED,
    card: "summary_large_image",
    title: TITLE,
    description: "The best pack rips of the week, valued at today's prices and ranked against every rip of the same pack.",
    images: [`${SITE_URL}/api/og/insights/pulls?v=${OG_CARD_VERSION}`],
    creator: "@RipPacksCity",
  },
}

export default function PullsLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = insightsBoardJsonLd("pulls")
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      {children}
    </>
  )
}
