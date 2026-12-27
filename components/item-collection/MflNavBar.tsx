"use client"

// components/item-collection/MflNavBar.tsx
//
// One row that moves between MFL's collections (2026-12-24, Trevor: "a smooth UI for navigating all of
// the MFL collections"): Players, Clubs, Packs, and every sale. Mounted in the collection layout, above
// the page's own jump links, so it stays in place while the page under it changes and a collector on a
// Club page is one tap from the Packs. Four equal cells, so nothing scrolls off a phone.

import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { MFL_VIEWS, MFL_VIEW_LABEL, mflSectionOf, mflViewHref, type MflView } from "@/components/item-collection/MflNav"

/** The row itself. `active` null = no section lit (the overview, and the server's first frame). */
export function MflNavRow({ active, accent }: { active: MflView | null; accent: string }) {
  return (
    <nav aria-label="MFL collections" data-mfl-nav style={{ display: "grid", gridTemplateColumns: `repeat(${MFL_VIEWS.length}, minmax(0, 1fr))`, gap: 6, margin: "0 0 12px" }}>
      {MFL_VIEWS.map((v) => {
        const on = v === active
        return (
          <Link
            key={v}
            // Not prefetched (2026-12-26). Each cell opens /mfl/market, a page rendered per request with
            // no loading boundary, so a prefetch returns only the route tree (739 bytes, read on
            // production) and saves a click nothing. It did cost four requests on every MFL page view.
            prefetch={false}
            href={mflViewHref(v)}
            aria-current={on ? "page" : undefined}
            className="rpc-card"
            style={{
              minHeight: 44, display: "flex", alignItems: "center", justifyContent: "center", padding: "8px 4px", textDecoration: "none",
              fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 14, letterSpacing: "0.04em", textTransform: "uppercase",
              color: on ? "var(--rpc-text-primary)" : "var(--rpc-text-secondary)",
              background: on ? "var(--rpc-surface-hover)" : undefined,
              borderBottom: `2px solid ${on ? accent : "transparent"}`,
            }}
          >
            {MFL_VIEW_LABEL[v]}
          </Link>
        )
      })}
    </nav>
  )
}

export default function MflNavBar({ accent }: { accent: string }) {
  const pathname = usePathname() ?? ""
  const params = useSearchParams()
  const active = mflSectionOf(pathname, Object.fromEntries(params?.entries() ?? []))
  return active === undefined ? null : <MflNavRow active={active} accent={accent} />
}
