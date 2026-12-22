"use client"

// Quiet re-read of the list a page is already showing (Trevor 2026-12-21: a sold pack only appeared
// after a reload). Every two minutes while the tab is visible, and on returning to it when what is on
// screen is at least 30 s old. Used by the binder's Packs section, /dashboard/packs and /dashboard/history.
//
// The rows stay up throughout: no loading state, and a failed re-read changes nothing -- the list
// already shown is still the last good answer. The page's own load() always wins: `seq` is the
// page's request counter, and an answer that comes back after it moved is dropped.

import { useEffect, useRef, type RefObject } from "react"
import { fetchJson } from "@/lib/analytics/fetch-json"

export const QUIET_REFRESH_MS = 2 * 60 * 1000
export const QUIET_RETURN_REFRESH_MS = 30 * 1000

export function useQuietRefresh<T>({ url, shown, loading, seq, onRead }: {
  /** The URL of the read on screen; null = nothing to refresh. */
  url: string | null
  /** The answer on screen; null (never read, or the read failed) = nothing to refresh. */
  shown: T | null
  loading: boolean
  seq: RefObject<number>
  /** A good re-read. The page decides whether it changed anything. */
  onRead: (next: T, shown: T) => void
}): void {
  const latest = useRef({ shown, loading, onRead })
  useEffect(() => { latest.current = { shown, loading, onRead } })
  const lastReadAt = useRef(0)
  useEffect(() => {
    // hydration-safe: runs only after mount, never during render
    lastReadAt.current = Date.now()
  }, [shown])
  const busy = useRef(false)

  useEffect(() => {
    if (!url) return
    const refresh = async () => {
      if (document.hidden || busy.current || latest.current.loading || latest.current.shown == null) return
      const at = seq.current
      busy.current = true
      // hydration-safe: runs only after mount, never during render
      lastReadAt.current = Date.now()
      try {
        const r = await fetchJson<T>(url, { cache: "no-store" })
        const now = latest.current
        if (at !== seq.current || !r.ok || r.json == null || now.shown == null) return
        now.onRead(r.json, now.shown)
      } finally {
        busy.current = false
      }
    }
    const onVisible = () => {
      // hydration-safe: runs only after mount, never during render
      if (!document.hidden && Date.now() - lastReadAt.current >= QUIET_RETURN_REFRESH_MS) void refresh()
    }
    const id = setInterval(() => { void refresh() }, QUIET_REFRESH_MS)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      clearInterval(id)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [url, seq])
}
