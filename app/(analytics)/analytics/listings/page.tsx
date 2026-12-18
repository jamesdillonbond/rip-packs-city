import type { Metadata } from "next"
import ListingsDashboard from "@/components/analytics/ListingsDashboard"
import { analyticsMetadata, ANALYTICS_BASE_URL } from "@/lib/analytics/seo"
import { jsonLdScript } from "@/lib/seo/json-ld-script"

export const metadata: Metadata = analyticsMetadata({
  title: "Listings — Open Offers and Orderbook",
  description:
    "Historical Flowty loan offers and Top Shot's own count of copies listed. Flow marketplace ask data is sourced from the Sniper deal feed across Top Shot, NFL All Day, Golazos, UFC, and Pinnacle; Candy MLB asks are a full active-listing snapshot from Magic Eden on Solana. Flowty loan offers are a frozen archive (marketplace closed May 2026).",
  path: "/analytics/listings",
})

const datasetJsonLd = {
  "@context": "https://schema.org",
  "@type": "Dataset",
  name: "Rip Packs City Listings Analytics",
  description:
    "Historical Flowty loan offers (marketplace closed May 2026), Sniper-feed ask snapshots across Flow collectibles, and a full Magic Eden ask snapshot for Candy MLB on Solana. For Top Shot the page shows Top Shot's own count of copies listed per edition, summed; no ask distribution is shown for it.",
  creator: { "@type": "Organization", name: "Rip Packs City" },
  url: `${ANALYTICS_BASE_URL}/analytics/listings`,
  distribution: [
    {
      "@type": "DataDownload",
      encodingFormat: "application/json",
      contentUrl: `${ANALYTICS_BASE_URL}/api/analytics/listings/summary`,
    },
    {
      "@type": "DataDownload",
      encodingFormat: "application/json",
      contentUrl: `${ANALYTICS_BASE_URL}/api/analytics/listings/loan-offers`,
    },
  ],
}

export default function ListingsPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdScript(datasetJsonLd) }}
      />
      <ListingsDashboard />
    </>
  )
}
