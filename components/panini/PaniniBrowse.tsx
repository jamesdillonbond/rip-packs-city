"use client"

// components/panini/PaniniBrowse.tsx
//
// "Browse Panini" (2026-12-24): one bar at the top of every Panini page that says where you are and opens the whole
// catalogue — league or brand first, then its products, or type to jump. Before it, the only way between two
// products was the products index, which no tab linked, and "What Panini covers" sat 3,900 px down the overview on a
// phone.
//
// The list is fetched once per visit (/api/panini-catalogue, edge-cached): on a page that sits inside the catalogue,
// so the bar can name it, otherwise when the sheet is opened. HONESTY: a failed list says so and links the products
// page; it never reads as "no products". ⛔ The word "property" never renders.

import { findPaniniLine, paniniLineHref, paniniLines, type PaniniLine } from "@/lib/panini/lines"
import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { Suspense, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"
import { useModalA11y } from "@/lib/hooks/useModalA11y"
import { cachedCatalogue, loadCatalogue } from "@/lib/panini/catalogue-client"
import { PANINI_SCOPE_EVENT } from "@/lib/panini/scope"
import { paniniProductHref } from "@/lib/panini/product-url"
import { paniniTileArt } from "@/lib/panini/tile-art"
import { PaniniScopedTabs } from "@/components/panini/PaniniLeagueStrip"
import {
  NO_FILTER,
  filterProducts,
  leagueMatches,
  locateInCatalogue,
  sortProducts,
  type CatalogueLeague,
  type CatalogueProduct,
  type PaniniCatalogue,
} from "@/lib/panini/catalogue"

const subscribe = (onChange: () => void) => {
  window.addEventListener("popstate", onChange)
  window.addEventListener(PANINI_SCOPE_EVENT, onChange)
  return () => {
    window.removeEventListener("popstate", onChange)
    window.removeEventListener(PANINI_SCOPE_EVENT, onChange)
  }
}
const readSearch = () => window.location.search
const readNothing = () => ""

/**
 * Tells every Panini reader of the address (this bar, the league pick, the one-product filter) that a link changed it.
 * A link to the same tab with other parameters fires no popstate, and the tab re-renders BEFORE the address changes,
 * so without this the old product's list stayed on screen under the new league's address (seen 2026-12-24).
 * useSearchParams sits in its own Suspense boundary, so the statically cached pages keep their server HTML.
 */
function AddressWatcher() {
  const params = useSearchParams()?.toString() ?? ""
  useEffect(() => {
    window.dispatchEvent(new Event(PANINI_SCOPE_EVENT))
  }, [params])
  return null
}

const LOCATED = /^\/[^/]+\/(product|property|line|edition|set)\/./

export default function PaniniBrowse({ collection }: { collection: string }) {
  const pathname = usePathname() ?? ""
  const search = useSyncExternalStore(subscribe, readSearch, readNothing)
  const [catalogue, setCatalogue] = useState<PaniniCatalogue | null>(cachedCatalogue)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)

  const load = useCallback(() => {
    void loadCatalogue().then((c) => {
      setCatalogue(c)
      setFailed(c === null)
    })
  }, [])
  const wantsPlace = LOCATED.test(pathname) || /[?&](property|product)=/.test(search)
  useEffect(() => {
    if (wantsPlace) load()
  }, [wantsPlace, load])

  const here = useMemo(() => locateInCatalogue(pathname, search, catalogue), [pathname, search, catalogue])
  // The products page is this list, full size.
  if (pathname === `/${collection}/product`) return null

  const league = catalogue?.leagues.find((l) => l.slug === here.league) ?? null
  const product = catalogue?.products.find((p) => p.slug === here.product) ?? null
  const lineSeg = /^\/[^/]+\/line\/([^/]+)/.exec(pathname)?.[1]
  const line = catalogue && lineSeg ? findPaniniLine(catalogue, lineSeg.toLowerCase()) : null
  const place = line ? `${line.name} · every league` : [league?.name, product ? [product.season, product.short].filter(Boolean).join(" ") : null].filter(Boolean).join(" › ")

  return (
    <>
      <Suspense fallback={null}><AddressWatcher /></Suspense>
      <button
        type="button"
        className="rpc-browse-bar"
        data-testid="panini-browse-open"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => { setFailed(false); load(); setOpen(true) }}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style={{ flexShrink: 0 }}>
          <path d="M1 1h6v6H1zM9 1h6v6H9zM1 9h6v6H1zM9 9h6v6H9z" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
        <span className="rpc-browse-bar-title">Browse Panini</span>
        <span className="rpc-browse-bar-place">{place || "every league, brand and product"}</span>
        <span aria-hidden="true" style={{ marginLeft: "auto" }}>▾</span>
      </button>
      {open && typeof document !== "undefined"
        ? createPortal(
            <BrowseSheet collection={collection} catalogue={catalogue} failed={failed} league={here.league} product={here.product} onClose={() => setOpen(false)} />,
            document.body,
          )
        : null}
    </>
  )
}

/** One pill per line with a page: every Prizm, whatever the league. */
function LineLinks({ collection, lines, onNavigate }: { collection: string; lines: PaniniLine[]; onNavigate: () => void }) {
  return (
    <div className="rpc-pillrow rpc-pillrow--wrap" data-testid="panini-browse-lines">
      {lines.map((l) => (
        <Link key={l.slug} prefetch={false} href={paniniLineHref(collection, l.name)} onClick={onNavigate} className="rpc-pill">
          {l.name} · {l.products.length}
        </Link>
      ))}
    </div>
  )
}

function BrowseSheet({ collection, catalogue, failed, league, product, onClose }: { collection: string; catalogue: PaniniCatalogue | null; failed: boolean; league: string | null; product: string | null; onClose: () => void }) {
  const ref = useModalA11y<HTMLDivElement>(true, onClose)
  const [q, setQ] = useState("")
  // undefined = still where the page sits; "" = the list of leagues; a slug = that league's products.
  const [picked, setPicked] = useState<string | undefined>(undefined)
  const view = picked ?? league ?? ""

  // On a touch screen the sheet itself takes focus: focusing the field would raise the keyboard over the list.
  useEffect(() => {
    if (window.matchMedia?.("(hover: none)").matches) ref.current?.focus()
  }, [ref])

  useEffect(() => {
    const root = document.documentElement
    const before = root.style.overflow
    root.style.overflow = "hidden"
    return () => { root.style.overflow = before }
  }, [])

  const typed = q.trim()
  const leagueOf = useMemo(() => new Map((catalogue?.leagues ?? []).map((l) => [l.slug, l])), [catalogue])
  const hits = useMemo(() => (catalogue && typed ? filterProducts(catalogue, { ...NO_FILTER, q: typed }) : []), [catalogue, typed])
  const leagueHits = typed ? (catalogue?.leagues ?? []).filter((l) => leagueMatches(l, typed)) : []
  const lines = useMemo(() => (catalogue ? paniniLines(catalogue) : []), [catalogue])
  const lineHits = typed ? lines.filter((l) => l.name.toLowerCase().startsWith(typed.toLowerCase())) : []
  const current = leagueOf.get(view) ?? null
  const unplaced = sortProducts((catalogue?.products ?? []).filter((p) => !p.league), "newest")

  return (
    <div className="rpc-browse-scrim" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Browse Panini" className="rpc-browse-sheet" data-testid="panini-browse-sheet">
        <div className="rpc-browse-head">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Jump to a league or product"
            aria-label="Jump to a Panini league or product"
            data-testid="panini-browse-search"
          />
          <button type="button" className="rpc-browse-close" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="rpc-browse-body">
          {!catalogue ? (
            failed ? (
              <div data-testid="panini-browse-failed" className="rpc-mono rpc-browse-note">
                The product list couldn&rsquo;t load. Close this and open it again, or go to{" "}
                <Link prefetch={false} href={`/${collection}/product`} onClick={onClose} style={{ color: "var(--rpc-text-primary)" }}>all Panini products</Link>.
              </div>
            ) : (
              <div role="status" className="rpc-mono rpc-browse-note">Loading the product list…</div>
            )
          ) : typed ? (
            <>
              {leagueHits.length > 0 ? <LeagueGrid leagues={leagueHits} onPick={(s) => { setPicked(s); setQ("") }} /> : null}
              {lineHits.length > 0 ? <LineLinks collection={collection} lines={lineHits} onNavigate={onClose} /> : null}
              {hits.length > 0 ? (
                <ProductRows collection={collection} products={hits} here={product} leagueOf={leagueOf} onNavigate={onClose} />
              ) : leagueHits.length === 0 ? (
                <div data-testid="panini-browse-none" className="rpc-mono rpc-browse-note">
                  No league or product matches &ldquo;{typed}&rdquo;. For a player or a single card, use the search at the top of the page.
                </div>
              ) : null}
            </>
          ) : current ? (
            <>
              <button type="button" className="rpc-pill" data-testid="panini-browse-back" onClick={() => setPicked("")}>‹ All leagues and brands</button>
              <div className="rpc-browse-title">
                <Link prefetch={false} href={`/${collection}/property/${encodeURIComponent(current.slug)}`} onClick={onClose} style={{ color: "inherit", textDecoration: "none" }}>
                  {current.name} →
                </Link>
              </div>
              <PaniniScopedTabs collection={collection} league={current.slug} name={current.name} onNavigate={onClose} />
              <ProductRows collection={collection} products={sortProducts(catalogue.products.filter((p) => p.league === current.slug), "newest")} here={product} onNavigate={onClose} />
            </>
          ) : (
            <>
              {(["leagues", "entertainment"] as const).map((h) => {
                const list = catalogue.leagues.filter((l) => l.heading === h)
                return list.length > 0 ? (
                  <div key={h}>
                    <div className="rpc-label" style={{ margin: "4px 0 8px" }}>{h === "leagues" ? "Leagues" : "Entertainment"}</div>
                    <LeagueGrid leagues={list} onPick={setPicked} />
                  </div>
                ) : null
              })}
              {lines.length > 0 ? (
                <div>
                  <div className="rpc-label" style={{ margin: "4px 0 8px" }}>Lines</div>
                  <LineLinks collection={collection} lines={lines} onNavigate={onClose} />
                </div>
              ) : null}
              {/* A new drop can arrive before its league has a row: listed here, never left out or guessed at. */}
              {unplaced.length > 0 ? (
                <div>
                  <div className="rpc-label" style={{ margin: "4px 0 8px" }}>Other</div>
                  <ProductRows collection={collection} products={unplaced} here={product} onNavigate={onClose} />
                </div>
              ) : null}
              <Link prefetch={false} href={`/${collection}/product`} onClick={onClose} className="rpc-pill" data-testid="panini-browse-all" style={{ alignSelf: "flex-start" }}>
                All {catalogue.products.length} products with card art →
              </Link>
              <Link prefetch={false} href={`/${collection}/challenges`} onClick={onClose} className="rpc-pill" data-testid="panini-browse-challenges" style={{ alignSelf: "flex-start" }}>
                Challenges, crafting and what they cost →
              </Link>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function LeagueGrid({ leagues, onPick }: { leagues: CatalogueLeague[]; onPick: (slug: string) => void }) {
  return (
    <div className="rpc-browse-leagues">
      {leagues.map((l) => (
        <button key={l.slug} type="button" className="rpc-browse-league" data-testid={`panini-browse-league-${l.slug}`} onClick={() => onPick(l.slug)}>
          <span className="rpc-browse-league-name">{l.name}</span>
          <span className="rpc-mono">{l.products} {l.products === 1 ? "product" : "products"}{l.seasons ? ` · ${l.seasons}` : ""}</span>
        </button>
      ))}
    </div>
  )
}

function ProductRows({ collection, products, here, leagueOf, onNavigate }: { collection: string; products: CatalogueProduct[]; here: string | null; leagueOf?: Map<string, CatalogueLeague>; onNavigate: () => void }) {
  return (
    <ul className="rpc-browse-products" data-testid="panini-browse-products">
      {products.map((p) => {
        const art = paniniTileArt(p.cover)
        const at = p.slug === here
        return (
          <li key={p.slug}>
            <Link prefetch={false} href={paniniProductHref(collection, p.slug)} onClick={onNavigate} aria-current={at ? "page" : undefined}>
              <span className="rpc-browse-thumb" aria-hidden="true">
                {/* eslint-disable-next-line @next/next/no-img-element -- already routed through the optimizer */}
                {art ? <img src={art.src} alt="" loading="lazy" decoding="async" /> : null}
              </span>
              <span style={{ minWidth: 0 }}>
                <span className="rpc-browse-product-name">{p.short}</span>
                <span className="rpc-mono">
                  {[p.season, leagueOf && p.league ? leagueOf.get(p.league)?.name : null, `${p.editions.toLocaleString("en-US")} cards`].filter(Boolean).join(" · ")}
                  {at ? " · you are here" : ""}
                </span>
              </span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
