// app/insights/allday-version-premiums/layout.tsx
//
// SEO surface for NFL All Day Version Premiums (2026-12-11). Server component so the metadata export is honoured.
// Canonical is param-stripped. The share image is the text-only default board card
// (/api/og/insights/allday-version-premiums, from lib/insights/board-registry.ts).

import type { Metadata } from "next"
import { TWITTER_INHERITED, insightsBoardJsonLd } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { OG_CARD_VERSION } from "@/lib/og/card-day-key"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const TITLE = "NFL All Day Version Premiums"
const DESCRIPTION =
  "What the scarcer versions of an NFL All Day play really sell for — a /25 parallel against its /299, a Legendary /30 against its Rare /300 — from real sales over 180 days. Free. No signup."
const OG_IMAGE = `${SITE_URL}/api/og/insights/allday-version-premiums?v=${OG_CARD_VERSION}`

export const metadata: Metadata = {
  // The root template appends " | Rip Packs City" (deep-audit D24).
  title: TITLE,
  description: DESCRIPTION,
  keywords: [
    "NFL All Day parallels",
    "NFL All Day parallel premium",
    "NFL All Day Legendary vs Rare",
    "NFL All Day prices",
  ].join(", "),
  alternates: { canonical: `${SITE_URL}/insights/allday-version-premiums` },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE_URL}/insights/allday-version-premiums`,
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

export default function AllDayVersionPremiumsLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = insightsBoardJsonLd("allday-version-premiums")
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      {children}
    </>
  )
}
