// app/insights/pinnacle-burns/layout.tsx
//
// SEO surface for the public Disney Pinnacle Burns board (2026-12-24). The OG card is the registry-driven default
// (app/api/og/insights/[slug]) — text only, no number that could go stale.

import type { Metadata } from "next"
import { TWITTER_INHERITED, insightsBoardJsonLd } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { OG_CARD_VERSION } from "@/lib/og/card-day-key"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

export const metadata: Metadata = {
  // The root template appends " | Rip Packs City" (deep-audit D24).
  title: "Disney Pinnacle Burns",
  description:
    "How many Disney Pinnacle pins have been burned, which finishes and pins the most, and what share of each mint is gone. Read from the Flow blockchain every 15 minutes.",
  keywords: [
    "Disney Pinnacle burned pins",
    "Disney Pinnacle The Forge",
    "Disney Pinnacle supply",
    "Disney Pinnacle Prisms",
  ].join(", "),
  alternates: { canonical: `${SITE_URL}/insights/pinnacle-burns` },
  openGraph: {
    title: "Disney Pinnacle Burns",
    description: "How many Disney Pinnacle pins have been burned, by day, finish and pin, read from the Flow blockchain.",
    url: `${SITE_URL}/insights/pinnacle-burns`,
    siteName: "Rip Packs City",
    images: [
      {
        url: `${SITE_URL}/api/og/insights/pinnacle-burns?v=${OG_CARD_VERSION}`,
        width: 1200,
        height: 630,
        alt: "Disney Pinnacle Burns — Rip Packs City",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    ...TWITTER_INHERITED,
    card: "summary_large_image",
    title: "Disney Pinnacle Burns",
    description: "How many Disney Pinnacle pins have been burned, by day, finish and pin, read from the Flow blockchain.",
    images: [`${SITE_URL}/api/og/insights/pinnacle-burns?v=${OG_CARD_VERSION}`],
    creator: "@RipPacksCity",
  },
}

export default function PinnacleBurnsLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = insightsBoardJsonLd("pinnacle-burns")
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      {children}
    </>
  )
}
