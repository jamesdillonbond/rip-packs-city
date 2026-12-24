// components/candy/CandyBrowseStrip.tsx
//
// The way into Candy's catalogue (2026-12-24): new releases and the most traded collections as a row of covers, the
// league / brand shortcuts, and the browser. On the Candy overview, and on the Sets tab before a wallet is loaded.
// A failed read keeps the link and says nothing about how many there are.

import Link from "next/link"
import CandyCollectionArt from "@/components/candy/CandyCollectionArt"
import { fmtCount, fmtUsd } from "@/components/entity/_shared"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import { fetchCandyCollectionIndex } from "@/lib/candy/collection-index"
import { browseEntries, candyBrowseHref, candySetHref, type CandyCollectionIndex } from "@/lib/candy/collection-browse"

const COVERS = 12

export function CandyBrowseStripView({ collection, index }: { collection: string; index: CandyCollectionIndex | null }) {
  const covers = index ? [...index.items.filter((i) => i.fresh).sort((a, b) => b.cards - a.cards), ...browseEntries(index.items.filter((i) => !i.fresh), "active").map((e) => [...e.items].sort((a, b) => b.sales - a.sales)[0])].slice(0, COVERS) : []
  const brands = index
    ? index.brands
        .map((b) => ({ ...b, n: index.items.filter((i) => i.brand === b.slug).length }))
        .filter((b) => b.n > 0)
        .sort((a, b) => b.n - a.n)
    : []
  return (
    <section className="rpc-card rpc-cb" data-testid="candy-browse-strip" style={{ padding: "16px 20px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, color: "var(--rpc-text-primary)" }}>
          {index ? `Browse ${fmtCount(index.items.length)} Candy collections` : "Browse every Candy collection"}
        </h2>
        <Link prefetch={false} href={candyBrowseHref(collection)} data-testid="candy-browse-strip-all" className="rpc-btn-primary rpc-cb-cta">
          Search and filter
        </Link>
      </div>
      {brands.length > 0 ? (
        <div className="rpc-cb-row" {...scrollRegion("Leagues and brands")}>
          {brands.map((b) => (
            <Link key={b.slug} prefetch={false} href={candyBrowseHref(collection, { brand: b.slug })} className="rpc-cb-pill rpc-cb-pill--sub">
              {b.name} {fmtCount(b.n)}
            </Link>
          ))}
        </div>
      ) : null}
      {covers.length > 0 ? (
        <div className="rpc-cb-rail" style={{ marginTop: 14 }} {...scrollRegion("New and most traded collections")}>
          <ul>
            {covers.map((i) => (
              <li key={i.key}>
                <Link prefetch={false} href={candySetHref(collection, i.slug)} className="rpc-cb-tile">
                  <span className="rpc-cb-frame">
                    <CandyCollectionArt art={i.art} sizes="120px" />
                    {i.fresh ? <span className="rpc-cb-badge">New</span> : null}
                  </span>
                  <span className="rpc-cb-name">{i.name}</span>
                  <span className="rpc-cb-meta">
                    <span>{i.unsold ? "Not on sale yet" : i.ask !== null ? `From ${fmtUsd(i.ask)}` : "No ask"}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}

export default async function CandyBrowseStrip({ collection }: { collection: string }) {
  const r = await fetchCandyCollectionIndex()
  return <CandyBrowseStripView collection={collection} index={r.ok ? r.index : null} />
}
