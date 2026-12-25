// components/entity/PaniniLineBody.tsx
//
// /panini-blockchain/line/<slug> (2026-12-24): every product of one Panini line, by league, newest season first.
// Pure props (lib/panini/lines.ts). Counts are cards RPC has SEEN; sales are those ON RECORD and lag.

import Link from "next/link"
import Breadcrumbs from "@/components/entity/Breadcrumbs"
import { StatCell, fmtCount, fmtUsd } from "@/components/entity/_shared"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import { PaniniProductTile } from "@/components/panini/PaniniTiles"
import { paniniLineHref, type PaniniLine } from "@/lib/panini/lines"
import type { CatalogueLeague, CatalogueProduct } from "@/lib/panini/catalogue"

export default function PaniniLineBody({ collection, collectionLabel, line, groups, lines }: {
  collection: string
  collectionLabel: string
  line: PaniniLine
  groups: { league: CatalogueLeague | null; products: CatalogueProduct[] }[]
  /** Every line with a page, for the row of links beside this one. */
  lines: PaniniLine[]
}) {
  const leagues = groups.filter((g) => g.league).length
  return (
    <div data-testid="panini-line">
      <Breadcrumbs items={[{ name: collectionLabel, href: `/${collection}/overview` }, { name: "Products", href: `/${collection}/product` }, { name: line.name }]} />
      <nav aria-label="Panini lines" data-testid="panini-line-strip" style={{ marginBottom: 12 }}>
        <div className="rpc-scroll-x rpc-pillrow" {...scrollRegion("Panini lines")}>
          {[line, ...lines.filter((l) => l.slug !== line.slug)].map((l) => (
            <Link key={l.slug} prefetch={false} href={paniniLineHref(collection, l.name)} aria-current={l.slug === line.slug ? "page" : undefined} className="rpc-pill">
              {l.name} · {l.products.length}
            </Link>
          ))}
        </div>
      </nav>
      <header style={{ marginTop: 8 }}>
        <div className="rpc-mono" style={{ fontSize: 10, letterSpacing: "0.2em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>Panini · Line</div>
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: "clamp(24px, 5vw, 40px)", letterSpacing: "0.03em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: "4px 0 6px" }}>
          Panini {line.name} cards
        </h1>
        <div className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-secondary)" }}>
          {fmtCount(line.products.length)} products{line.seasons ? ` · ${line.seasons}` : ""}{leagues > 1 ? ` · ${fmtCount(leagues)} leagues and brands` : ""}
        </div>
      </header>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginTop: 14 }}>
        <StatCell label="Cards seen" value={fmtCount(line.editions)} sub="across every product below" />
        <StatCell label="Sales · 30 days" value={fmtCount(line.sales30)} sub={line.sales30 > 0 && line.volume30 !== null ? `on record · ${fmtUsd(line.volume30)}` : line.sales30 > 0 ? "on record" : "none on record yet"} />
      </div>
      {groups.map((g) => (
        <section key={g.league?.slug ?? "other"} data-testid={`panini-line-group-${g.league?.slug ?? "other"}`} style={{ marginTop: 22 }}>
          <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, letterSpacing: "0.03em", color: "var(--rpc-text-primary)", margin: "0 0 10px" }}>
            {g.league ? (
              <Link prefetch={false} href={`/${collection}/property/${encodeURIComponent(g.league.slug)}`} style={{ color: "inherit", textDecoration: "none" }}>{g.league.name} →</Link>
            ) : "Other"}
          </h2>
          <div className="rpc-ptile-grid">
            {g.products.map((p) => <PaniniProductTile key={p.slug} collection={collection} product={p} />)}
          </div>
        </section>
      ))}
    </div>
  )
}
