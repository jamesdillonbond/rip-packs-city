// app/insights/allday-big-weeks/layout.tsx
//
// SEO surface for the public NFL All Day Big Weeks board. Canonical is param-stripped so ?week= / ?player= URLs don't
// index as duplicates. The OG card is the registry's default text card (app/api/og/insights/[slug]). No counts or
// freshness claims in the copy.

import type { Metadata } from "next"
import { TWITTER_INHERITED, insightsBoardJsonLd } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { OG_CARD_VERSION } from "@/lib/og/card-day-key"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const TITLE = "Big Weeks on NFL All Day — This Week's Best NFL Lines and Their Moments"
const DESCRIPTION =
  "Who went off in the NFL this week, what their NFL All Day Moments cost now, and whether collectors noticed: every player's box-score line beside his cheapest Moment and his Moment sales before and after kickoff. Free, no signup."
const OG_IMAGE = `${SITE_URL}/api/og/insights/allday-big-weeks?v=${OG_CARD_VERSION}`

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  keywords: [
    "NFL All Day this week",
    "NFL All Day Moments after big game",
    "NFL All Day player price reaction",
    "cheapest NFL All Day Moment player",
    "NFL box score NFL All Day",
  ].join(", "),
  alternates: { canonical: `${SITE_URL}/insights/allday-big-weeks` },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE_URL}/insights/allday-big-weeks`,
    siteName: "Rip Packs City",
    images: [{ url: OG_IMAGE, width: 1200, height: 630, alt: `${TITLE} — Rip Packs City` }],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    ...TWITTER_INHERITED,
    card: "summary_large_image",
    title: TITLE,
    description: "This week's best NFL lines beside each player's cheapest NFL All Day Moment — and whether his Moments sold after the game.",
    images: [OG_IMAGE],
    creator: "@RipPacksCity",
  },
}

export default function AllDayBigWeeksLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = insightsBoardJsonLd("allday-big-weeks")
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      {children}
    </>
  )
}
