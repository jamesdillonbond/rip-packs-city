// app/insights/allday-playoff-race/layout.tsx
//
// SEO surface for the public "Road to the Super Bowl" board (NFL All Day). The OG card is the registry's default text card
// (app/api/og/insights/[slug]). No counts, odds or freshness claims in the copy.

import type { Metadata } from "next"
import { TWITTER_INHERITED, insightsBoardJsonLd } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { OG_CARD_VERSION } from "@/lib/og/card-day-key"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const TITLE = "Road to the Super Bowl — NFL All Day Moments of Every Team Still Alive"
const DESCRIPTION =
  "Every NFL team's record, playoff seed and whether it is still alive, beside how many of its NFL All Day Moments sold this fortnight and the last, and what past playoff runs did to Moment prices. Free, no signup."
const OG_IMAGE = `${SITE_URL}/api/og/insights/allday-playoff-race?v=${OG_CARD_VERSION}`

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  keywords: [
    "NFL All Day playoffs",
    "NFL All Day Super Bowl Moments",
    "do NFL All Day prices go up in the playoffs",
    "NFL playoff teams NFL All Day",
    "NFL All Day team Moments sales",
  ].join(", "),
  alternates: { canonical: `${SITE_URL}/insights/allday-playoff-race` },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE_URL}/insights/allday-playoff-race`,
    siteName: "Rip Packs City",
    images: [{ url: OG_IMAGE, width: 1200, height: 630, alt: `${TITLE} — Rip Packs City` }],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    ...TWITTER_INHERITED,
    card: "summary_large_image",
    title: TITLE,
    description: "Which NFL teams are still alive, whether collectors are buying their NFL All Day Moments, and what past playoff runs did to prices.",
    images: [OG_IMAGE],
    creator: "@RipPacksCity",
  },
}

export default function AllDayPlayoffRaceLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(insightsBoardJsonLd("allday-playoff-race")) }} />
      {children}
    </>
  )
}
