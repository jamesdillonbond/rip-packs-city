// components/marketplace-status/useMarketplaceStatus.ts
//
// Client hook for reading per-collection marketplace status from
// /api/marketplace-status. Keeps results in a module-level Map so multiple
// components on the same page (banner, sniper rows, market rows, etc.)
// share one network call per slug.
//
// A kept status is used for STATUS_MAX_AGE_MS and then asked for again the next
// time a component mounts (2026-12-24). Before that it was kept for the whole
// browser session: a tab opened before a marketplace went down for maintenance
// kept saying "healthy" on every page until it was reloaded. While the new
// answer is on its way the previous one stays on screen, and it stays if the
// request fails: the last status read is better than a banner that vanishes.
//
// Status is intentionally returned along with a `loaded` boolean instead of
// a Suspense-style throw — callers should default to "buyable" optimistic
// rendering during the loading window so we don't briefly grey-out
// healthy-collection buy CTAs on first paint.

"use client"

import { useEffect, useState } from "react"
import type { MarketplaceStatus } from "@/lib/marketplace-status"

export type { MarketplaceStatus } from "@/lib/marketplace-status"

/** How long a status is used before the next mount asks again. The route's CDN copy lasts as long. */
export const STATUS_MAX_AGE_MS = 5 * 60_000

const memoryCache = new Map<string, { status: MarketplaceStatus; at: number }>()
const inflight = new Map<string, Promise<MarketplaceStatus>>()

/** The kept status for a slug, however old, or null. */
function keptStatus(slug: string): MarketplaceStatus | null {
  return memoryCache.get(slug)?.status ?? null
}

/** True when a status is kept for the slug and is young enough to use without asking. */
function keptIsCurrent(slug: string): boolean {
  const kept = memoryCache.get(slug)
  return !!kept && Date.now() - kept.at < STATUS_MAX_AGE_MS
}

async function fetchStatus(slug: string): Promise<MarketplaceStatus> {
  const existing = memoryCache.get(slug)
  if (existing && keptIsCurrent(slug)) return existing.status
  const pending = inflight.get(slug)
  if (pending) return pending

  const p = (async () => {
    try {
      // `no-cache` (revalidate against the server), NOT `force-cache`. The
      // per-session dedup is already handled by `memoryCache`/`inflight` above,
      // so `force-cache` bought nothing but staleness: it pins the browser's
      // HTTP-cache copy — fresh OR stale — indefinitely, ignoring the route's
      // `s-maxage=300` window. That left returning visitors seeing a stale
      // status (e.g. the Golazos "no confirmed marketplace" banner + suppressed
      // buy CTAs) for days after the collection was flipped healthy. `no-cache`
      // lets the CDN's 5-min cache absorb load while killing the indefinite pin.
      const res = await fetch(
        "/api/marketplace-status?collection=" + encodeURIComponent(slug),
        { cache: "no-cache" }
      )
      if (!res.ok) throw new Error("HTTP " + res.status)
      const data = (await res.json()) as MarketplaceStatus
      memoryCache.set(slug, { status: data, at: Date.now() })
      return data
    } finally {
      inflight.delete(slug)
    }
  })()
  inflight.set(slug, p)
  return p
}

export interface UseMarketplaceStatus {
  status: MarketplaceStatus | null
  loaded: boolean
}

export function useMarketplaceStatus(slug: string): UseMarketplaceStatus {
  const [status, setStatus] = useState<MarketplaceStatus | null>(() => keptStatus(slug))
  const [loaded, setLoaded] = useState<boolean>(() => memoryCache.has(slug))

  useEffect(() => {
    if (!slug) return
    let cancelled = false
    const cached = keptStatus(slug)
    if (cached) {
      setStatus(cached)
      setLoaded(true)
      // Young enough: done. Otherwise it stays on screen while the next one is read.
      if (keptIsCurrent(slug)) return
    }
    fetchStatus(slug)
      .then((s) => {
        if (cancelled) return
        setStatus(s)
        setLoaded(true)
      })
      .catch(() => {
        if (cancelled) return
        setLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [slug])

  return { status, loaded }
}
