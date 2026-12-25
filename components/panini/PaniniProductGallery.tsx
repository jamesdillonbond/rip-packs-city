"use client"

// components/panini/PaniniProductGallery.tsx
//
// The products index as a gallery (2026-12-24; was sixteen text tables, 9,500 px on a phone with no search). With
// nothing picked: one swipeable shelf per league / brand, every product link in the served HTML. With a search, a
// league, a line, a season or a sort picked: one grid of what matches. The picks live in the address, so a filtered
// view can be shared and Back returns to it.
//
// HONESTY: "no product matches" is said only about the list that loaded, and names what to clear.

import Link from "next/link"
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react"
import Shelf from "@/components/ui/Shelf"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import { PaniniProductTile } from "@/components/panini/PaniniTiles"
import { LINE_MIN_PRODUCTS, paniniLineHref } from "@/lib/panini/lines"
import {
  CATALOGUE_SORTS,
  NO_FILTER,
  filterProducts,
  filterQuery,
  isFiltered,
  lineOptions,
  parseFilter,
  seasonOptions,
  type CatalogueFilter,
  type CatalogueProduct,
  type CatalogueSort,
  type PaniniCatalogue,
} from "@/lib/panini/catalogue"

export interface GalleryGroup {
  key: string
  /** Set on a league / brand: its anchor and its own page. */
  id?: string
  title: string
  note: string | null
  heading: string | null
  products: CatalogueProduct[]
}

const subscribe = (onChange: () => void) => {
  window.addEventListener("popstate", onChange)
  return () => window.removeEventListener("popstate", onChange)
}
const readSearch = () => window.location.search
const readNothing = () => ""

const field: CSSProperties = {
  minHeight: 44, padding: "0 12px", borderRadius: 6, border: "1px solid var(--rpc-border)", background: "var(--rpc-surface)",
  color: "var(--rpc-text-primary)", fontFamily: "var(--font-mono)", fontSize: 16, minWidth: 0,
}
const h2: CSSProperties = { fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: 0 }

export default function PaniniProductGallery({ collection, catalogue, groups, children }: {
  collection: string
  catalogue: PaniniCatalogue
  groups: GalleryGroup[]
  /** Shown above the shelves while nothing is picked ("Newest products"). */
  children?: ReactNode
}) {
  const search = useSyncExternalStore(subscribe, readSearch, readNothing)
  const [draft, setDraft] = useState<CatalogueFilter | null>(null)
  const asked = draft ?? parseFilter(search)
  // A pick the list does not know (an old link) is dropped rather than emptying the page.
  const filter: CatalogueFilter = {
    ...asked,
    league: catalogue.leagues.some((l) => l.slug === asked.league) ? asked.league : "",
    line: catalogue.products.some((p) => p.line === asked.line) ? asked.line : "",
    season: catalogue.products.some((p) => p.season === asked.season) ? asked.season : "",
  }
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  const set = useCallback((next: CatalogueFilter) => {
    setDraft(next)
    // Written after typing settles: browsers refuse a burst of history writes.
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      try {
        window.history.replaceState(null, "", window.location.pathname + filterQuery(next) + window.location.hash)
      } catch {
        // The address could not be updated; the view still is.
      }
    }, 250)
  }, [])

  // The pickers offer what exists inside the chosen league, so no pick leads to an empty page by itself.
  const inLeague = useMemo(() => (filter.league ? catalogue.products.filter((p) => p.league === filter.league) : catalogue.products), [catalogue, filter.league])
  const lines = useMemo(() => lineOptions(inLeague), [inLeague])
  const seasons = useMemo(() => seasonOptions(inLeague), [inLeague])
  const leagueName = useMemo(() => new Map(catalogue.leagues.map((l) => [l.slug, l.name])), [catalogue])
  const filtered = isFiltered(filter)
  const hits = filtered ? filterProducts(catalogue, filter) : []

  const pickLeague = (league: string) => {
    const pool = league ? catalogue.products.filter((p) => p.league === league) : catalogue.products
    set({
      ...filter,
      league,
      line: pool.some((p) => p.line === filter.line) ? filter.line : "",
      season: pool.some((p) => p.season === filter.season) ? filter.season : "",
    })
  }

  return (
    <div data-testid="panini-product-gallery">
      <div role="search" aria-label="Find a Panini product" style={{ display: "grid", gap: 10, marginTop: 14 }}>
        <input
          type="search"
          value={filter.q}
          onChange={(e) => set({ ...filter, q: e.target.value })}
          placeholder="Search products: nba prizm 2024"
          aria-label="Search Panini products"
          data-testid="panini-gallery-search"
          style={{ ...field, width: "100%" }}
        />
        {catalogue.leagues.length >= 2 ? (
          <div className="rpc-scroll-x rpc-pillrow" data-testid="panini-gallery-leagues" {...scrollRegion("League or brand")}>
            <button type="button" className="rpc-pill" aria-pressed={filter.league === ""} onClick={() => pickLeague("")}>All · {catalogue.products.length}</button>
            {catalogue.leagues.map((l) => (
              <button key={l.slug} type="button" className="rpc-pill" aria-pressed={filter.league === l.slug} onClick={() => pickLeague(filter.league === l.slug ? "" : l.slug)}>
                {l.name} · {l.products}
              </button>
            ))}
          </div>
        ) : null}
        <div className="rpc-gallery-selects">
          <select value={filter.line} onChange={(e) => set({ ...filter, line: e.target.value })} aria-label="Line" style={field}>
            <option value="">Every line</option>
            {lines.map((o) => <option key={o.value} value={o.value}>{o.value} ({o.count})</option>)}
          </select>
          <select value={filter.season} onChange={(e) => set({ ...filter, season: e.target.value })} aria-label="Season" style={field}>
            <option value="">Every season</option>
            {seasons.map((o) => <option key={o.value} value={o.value}>{o.value} ({o.count})</option>)}
          </select>
          <select value={filter.sort} onChange={(e) => set({ ...filter, sort: e.target.value as CatalogueSort })} aria-label="Sort" style={field}>
            {CATALOGUE_SORTS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
        </div>
      </div>

      {filtered ? (
        <section data-testid="panini-gallery-results" style={{ marginTop: 18 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 14px", marginBottom: 10 }}>
            <h2 style={h2} role="status">
              {hits.length} {hits.length === 1 ? "product" : "products"}
              {filter.league ? ` · ${leagueName.get(filter.league)}` : ""}
            </h2>
            {filter.league ? (
              <Link prefetch={false} href={`/${collection}/property/${encodeURIComponent(filter.league)}`} className="rpc-mono rpc-tap44" style={{ fontSize: 12, color: "var(--rpc-text-secondary)" }}>
                Open the {leagueName.get(filter.league)} page →
              </Link>
            ) : null}
            {filter.line && catalogue.products.filter((p) => p.line === filter.line).length >= LINE_MIN_PRODUCTS ? (
              <Link prefetch={false} href={paniniLineHref(collection, filter.line)} data-testid="panini-gallery-line-link" className="rpc-mono rpc-tap44" style={{ fontSize: 12, color: "var(--rpc-text-secondary)" }}>
                Open the {filter.line} page →
              </Link>
            ) : null}
            <button type="button" className="rpc-pill" onClick={() => set(NO_FILTER)}>Clear</button>
          </div>
          {hits.length === 0 ? (
            <div data-testid="panini-gallery-none" className="rpc-mono" style={{ fontSize: 13, lineHeight: 1.6, color: "var(--rpc-text-secondary)" }}>
              None of the {catalogue.products.length} products RPC has cards from match that. For a player or a single card, use the search at the top of the page.
            </div>
          ) : (
            <div className="rpc-ptile-grid">
              {hits.map((p) => (
                <PaniniProductTile key={p.slug} collection={collection} product={p} league={filter.league ? null : p.league ? leagueName.get(p.league) : null} />
              ))}
            </div>
          )}
        </section>
      ) : (
        <>
        {children}
        {groups.map((g, i) => (
          <div key={g.key}>
            {g.heading && g.heading !== (groups[i - 1]?.heading ?? null) ? (
              <div data-testid="panini-product-index-heading" className="rpc-label" style={{ marginTop: 26 }}>{g.heading}</div>
            ) : null}
            <section id={g.id} style={{ marginTop: 18, scrollMarginTop: 80 }}>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "2px 12px", marginBottom: 10 }}>
                <h2 style={h2}>
                  {g.id ? <Link prefetch={false} href={`/${collection}/property/${encodeURIComponent(g.id)}`} data-testid={`panini-product-index-group-${g.id}`} style={{ color: "inherit", textDecoration: "none" }}>{g.title} →</Link> : g.title}
                </h2>
                <span className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-muted)" }}>
                  {g.products.length} {g.products.length === 1 ? "product" : "products"}{g.note ? ` · ${g.note}` : ""}
                </span>
              </div>
              <Shelf label={`${g.title} products`}>
                {g.products.map((p) => <PaniniProductTile key={p.slug} collection={collection} product={p} dense />)}
              </Shelf>
            </section>
          </div>
        ))}
        </>
      )}
    </div>
  )
}
