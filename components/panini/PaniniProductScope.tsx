"use client"

// components/panini/PaniniProductScope.tsx
//
// One Panini product, on the tabs that list many (2026-12-24): `?product=<slug>`, linked from the product's page. The
// Sniper and Packs tabs narrow the rows they already hold by Panini set id; the Market narrows at the source
// (/api/market?product=). It is read from the address and never remembered, and it wins over the league pick.
//
// HONESTY: a list that could not be narrowed says so. It is never shown as if it were the product's.

import Link from "next/link"
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { cleanProductSlug, type PaniniCatalogue } from "@/lib/panini/catalogue"
import { cachedCatalogue, loadCatalogue } from "@/lib/panini/catalogue-client"
import { paniniProductHref } from "@/lib/panini/product-url"
import { PANINI_SCOPE_EVENT } from "@/lib/panini/scope"

const subscribe = (onChange: () => void) => {
  window.addEventListener("popstate", onChange)
  window.addEventListener(PANINI_SCOPE_EVENT, onChange)
  return () => {
    window.removeEventListener("popstate", onChange)
    window.removeEventListener(PANINI_SCOPE_EVENT, onChange)
  }
}
const readAsk = () => cleanProductSlug(new URLSearchParams(window.location.search).get("product"))
const readNothing = () => ""

export interface PaniniProductScope {
  /** The product asked for, "" = none. */
  slug: string
  /** Its Panini set ids once known; null = the list is NOT narrowed (nothing asked, still loading, failed, unknown). */
  setIds: ReadonlySet<number> | null
  name: string | null
  state: "none" | "loading" | "failed" | "unknown" | "on"
  clear: () => void
}

export function usePaniniProductScope(): PaniniProductScope {
  const slug = useSyncExternalStore(subscribe, readAsk, readNothing)
  const [catalogue, setCatalogue] = useState<PaniniCatalogue | null>(cachedCatalogue)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!slug) return
    let cancelled = false
    void loadCatalogue().then((c) => {
      if (cancelled) return
      setCatalogue(c)
      setFailed(c === null)
    })
    return () => {
      cancelled = true
    }
  }, [slug])

  const clear = useCallback(() => {
    try {
      const url = new URL(window.location.href)
      url.searchParams.delete("product")
      // null, not history.state: handing Next its own state back hides the change from its router (routes-and-surfaces.md).
      window.history.replaceState(null, "", url.toString())
    } catch {
      // History unavailable: the filter stays, and the strip keeps saying so.
    }
    window.dispatchEvent(new Event(PANINI_SCOPE_EVENT))
  }, [])

  return useMemo(() => {
    if (!slug) return { slug, setIds: null, name: null, state: "none" as const, clear }
    if (!catalogue) return { slug, setIds: null, name: null, state: failed ? ("failed" as const) : ("loading" as const), clear }
    const p = catalogue.products.find((x) => x.slug === slug)
    if (!p || p.setIds.length === 0) return { slug, setIds: null, name: p?.name ?? null, state: "unknown" as const, clear }
    return { slug, setIds: new Set(p.setIds), name: p.name, state: "on" as const, clear }
  }, [slug, catalogue, failed, clear])
}

/** "Showing one product: … · Show every product". `clear` is a handler, or the unfiltered page's address. */
export function PaniniProductStrip({ collection, slug, name, clear, state = "on" }: { collection: string; slug: string; name: string | null; clear: string | (() => void); state?: PaniniProductScope["state"] }) {
  if (!slug || state === "none") return null
  const applied = state === "on"
  return (
    <div role="status" data-testid="panini-product-strip" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, margin: "12px 0 0" }}>
      <span className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-secondary)" }}>
        {state === "loading" ? "Finding this product’s cards…" : null}
        {state === "failed" ? "The product filter couldn’t load, so this list is not filtered." : null}
        {state === "unknown" ? "RPC can’t match that product here, so this list is not filtered." : null}
        {applied ? (
          <>
            Showing one product:{" "}
            <Link prefetch={false} href={paniniProductHref(collection, slug)} style={{ color: "var(--rpc-text-primary)" }}>
              {name ?? "see its page"}
            </Link>
          </>
        ) : null}
      </span>
      {typeof clear === "string" ? (
        <Link prefetch={false} href={clear} className="rpc-pill">Show every product</Link>
      ) : (
        <button type="button" onClick={clear} className="rpc-pill">{applied ? "Show every product" : "Dismiss"}</button>
      )}
    </div>
  )
}
