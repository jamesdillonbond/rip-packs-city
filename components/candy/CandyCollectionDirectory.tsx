// components/candy/CandyCollectionDirectory.tsx
//
// Every Candy collection as plain links, by league / brand (2026-12-24): the browser above shows 24 tiles at a time,
// so this closed list is the whole catalogue for a crawler, a screen reader or anyone who wants a name to scan.
// Closed by default (Trevor 11-28: a long list must not bury what is under it).

import Link from "next/link"
import { fmtCount } from "@/components/entity/_shared"
import { candySetHref, type CandyBrand, type CandyCollectionItem } from "@/lib/candy/collection-browse"

export default function CandyCollectionDirectory({ collection, brands, items }: { collection: string; brands: CandyBrand[]; items: CandyCollectionItem[] }) {
  const groups = [...brands.map((b) => ({ key: b.slug, name: b.name, rows: items.filter((i) => i.brand === b.slug) })), { key: "other", name: "Other", rows: items.filter((i) => !i.brand) }].filter((g) => g.rows.length > 0)
  if (groups.length === 0) return null
  return (
    <details className="rpc-card rpc-cb-dir" data-testid="candy-directory">
      <summary>Every collection by name ({fmtCount(items.length)})</summary>
      {groups.map((g) => (
        <div key={g.key}>
          {groups.length > 1 ? <h3>{g.name}</h3> : null}
          <ul>
            {[...g.rows]
              .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" }))
              .map((i) => (
                <li key={i.key}>
                  <Link prefetch={false} href={candySetHref(collection, i.slug)}>
                    {i.name}
                  </Link>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </details>
  )
}
