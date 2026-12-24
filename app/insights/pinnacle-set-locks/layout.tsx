// app/insights/pinnacle-set-locks/layout.tsx
//
// SEO surface for the public Disney Pinnacle Set Locks board (2026-12-24). The OG card is the registry-driven default
// (app/api/og/insights/[slug]) — text only, no number that could go stale.

import type { Metadata } from "next"
import { TWITTER_INHERITED, insightsBoardJsonLd } from "@/lib/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"
import { OG_CARD_VERSION } from "@/lib/og/card-day-key"

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

export const metadata: Metadata = {
  // The root template appends " | Rip Packs City" (deep-audit D24).
  title: "Disney Pinnacle Set Locks",
  description:
    "Every set you can lock on Disney Pinnacle right now, what each lock earns, and what the set costs at today's lowest listings. Check a wallet to see which you already hold.",
  keywords: [
    "Disney Pinnacle lock a set",
    "Disney Pinnacle Holiday 2026",
    "Disney Pinnacle Early Access",
    "Disney Pinnacle Collector Box",
  ].join(", "),
  alternates: { canonical: `${SITE_URL}/insights/pinnacle-set-locks` },
  openGraph: {
    title: "Disney Pinnacle Set Locks",
    description: "Which Disney Pinnacle sets qualify, what each lock earns, and what the set costs at live listings.",
    url: `${SITE_URL}/insights/pinnacle-set-locks`,
    siteName: "Rip Packs City",
    images: [
      {
        url: `${SITE_URL}/api/og/insights/pinnacle-set-locks?v=${OG_CARD_VERSION}`,
        width: 1200,
        height: 630,
        alt: "Disney Pinnacle Set Locks — Rip Packs City",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    ...TWITTER_INHERITED,
    card: "summary_large_image",
    title: "Disney Pinnacle Set Locks",
    description: "Which Disney Pinnacle sets qualify, what each lock earns, and what the set costs at live listings.",
    images: [`${SITE_URL}/api/og/insights/pinnacle-set-locks?v=${OG_CARD_VERSION}`],
    creator: "@RipPacksCity",
  },
}

export default function PinnacleSetLocksLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = insightsBoardJsonLd("pinnacle-set-locks")
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      {children}
    </>
  )
}
