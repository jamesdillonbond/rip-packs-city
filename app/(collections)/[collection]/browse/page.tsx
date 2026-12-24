// app/(collections)/[collection]/browse/page.tsx
//
// /candy-mlb/browse (2026-12-24): every Candy collection — covers, search, league / brand, line, season, for sale,
// yours. The catalogue is one shared read (lib/candy/collection-index.ts); the page is cached for everyone and the
// filters run on the client. A failed read says so, never an empty catalogue.

import CandyCollectionBrowser from "@/components/candy/CandyCollectionBrowser"
import CandyCollectionDirectory from "@/components/candy/CandyCollectionDirectory"
import { SectionUnavailable, fmtCount } from "@/components/entity/_shared"
import { fetchCandyCollectionIndex } from "@/lib/candy/collection-index"

export const revalidate = 1800

export default async function BrowsePage(props: { params: Promise<{ collection: string }> }) {
  const { collection } = await props.params
  const read = await fetchCandyCollectionIndex()
  return (
    <div className="rpc-cb-page">
      <h1>
        Every Candy collection
      </h1>
      {read.ok ? (
        <>
          <p style={{ margin: "0 0 14px", fontSize: 13, lineHeight: 1.5, color: "var(--rpc-text-secondary)" }}>
            {fmtCount(read.index.items.length)} collections across {fmtCount(read.index.brands.length)} leagues and brands, from MLB ICONs to DC comics.
          </p>
          <CandyCollectionBrowser collection={collection} brands={read.index.brands} items={read.index.items} />
          <CandyCollectionDirectory collection={collection} brands={read.index.brands} items={read.index.items} />
          <p className="rpc-mono" style={{ marginTop: 16, fontSize: 11, lineHeight: 1.6, color: "var(--rpc-text-muted)" }}>
            &ldquo;From&rdquo; is the lowest ask seen on Magic Eden or OpenSea in the last 12 hours. Cards are counted on chain. Each cover is one card from the collection.
            {read.index.withoutCards > 0 ? ` ${fmtCount(read.index.withoutCards)} more collections exist on chain with no card to show yet.` : ""}
          </p>
        </>
      ) : (
        <div style={{ marginTop: 14 }}>
          <SectionUnavailable noun="Candy's collections" />
        </div>
      )}
    </div>
  )
}
