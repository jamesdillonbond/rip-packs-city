"use client"

// components/entity/PaniniPropertyProducts.tsx
//
// A league / brand's Panini products as card-art tiles, with a brand-line filter (2026-11-26; tiles 2026-12-24, was a
// seven-column table a phone showed two columns of): Prizm · Select · Donruss Optic … The line is read from the
// product's own name (lib/panini/brand-line.ts); a product whose name carries none is shown only under "All". The
// chips appear only when there are two or more lines.

import { useMemo, useState } from "react"
import { fmtCount } from "@/components/entity/_shared"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import { PaniniProductTile } from "@/components/panini/PaniniTiles"
import { buildCatalogue, lineOptions } from "@/lib/panini/catalogue"

export interface PropertyProductRow {
  slug: string
  name: string
  editions: number
  sets: number
  listed_editions: number
  fmv_total_usd: number | null
  sales_30d: number
}

export default function PaniniPropertyProducts({ collection, products, covers = {} }: { collection: string; products: PropertyProductRow[]; covers?: Record<string, string | null> }) {
  const [line, setLine] = useState("")
  const all = useMemo(
    () => buildCatalogue(products.map((p) => ({ ...p, cover_path: Object.hasOwn(covers, p.slug) ? covers[p.slug] : null })), null).products,
    [products, covers],
  )
  const options = useMemo(() => lineOptions(all), [all])
  const rows = line ? all.filter((p) => p.line === line) : all
  return (
    <>
      {options.length >= 2 ? (
        <div className="rpc-scroll-x rpc-pillrow" {...scrollRegion("Brand line")} data-testid="panini-property-lines" style={{ marginBottom: 12 }}>
          <button type="button" aria-pressed={line === ""} onClick={() => setLine("")} className="rpc-pill">All · {fmtCount(products.length)}</button>
          {options.map((o) => (
            <button key={o.value} type="button" aria-pressed={line === o.value} onClick={() => setLine(o.value)} className="rpc-pill">
              {o.value} · {fmtCount(o.count)}
            </button>
          ))}
        </div>
      ) : null}
      <div data-testid="panini-property-products" className="rpc-ptile-grid">
        {rows.map((r) => (
          <PaniniProductTile key={r.slug} collection={collection} product={r} />
        ))}
      </div>
    </>
  )
}
