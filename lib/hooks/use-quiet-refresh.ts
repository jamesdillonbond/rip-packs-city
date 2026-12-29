"use client"

// Quiet re-read of the list a page is already showing (Trevor 2026-12-21: a sold pack only appeared
// after a reload). Every minute while the tab is visible (two until 2026-12-29), and on returning to it, or to its
// window, when the last check is at least 30 s old. Used by the binder's Packs section, /dashboard/packs and /dashboard/history.
//
// Each check asks the same route `probe=1` first: a small stamp that changes when the wallet buys, sells
// or opens something (get_wallet_activity_stamp, ~570 blocks). The list itself (12k–72k blocks) is read
// only when the stamp moved. Before that (same night) every check re-read the list, which put the heaviest
// read on the page back on the database every two minutes, and timed out during an IO spell.
//
// The rows stay up throughout: no loading state, and a failed check or re-read changes nothing -- the list
// already shown is still the last good answer. The page's own load() always wins: `seq` is the
// page's request counter, and an answer that comes back after it moved is dropped.

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react"
import { fetchJson } from "@/lib/analytics/fetch-json"

export const QUIET_REFRESH_MS = 60 * 1000
export const QUIET_RETURN_REFRESH_MS = 30 * 1000
/** What is on screen is a stand-in for a live read that did not finish: try the live one again this soon. */
export const QUIET_STALE_RETRY_MS = 30 * 1000

interface WalletStamp { wallet: string | null; seen: string | null; ready: Promise<void> }

export function useQuietRefresh<T>({ url, shown, loading, stale = false, seq, onRead }: {
  /** The URL of the read on screen (with a query string); null = nothing to refresh. */
  url: string | null
  /** The answer on screen; null (never read, or the read failed) = nothing to refresh. */
  shown: T | null
  loading: boolean
  /** The answer on screen is an older copy: re-read it whether or not the wallet's stamp moved. */
  stale?: boolean
  seq: RefObject<number>
  /** A good re-read. The page decides whether it changed anything. */
  onRead: (next: T, shown: T) => void
}): void {
  const latest = useRef({ shown, loading, stale, onRead })
  // A LAYOUT effect (2026-12-22): it runs in the same commit that puts the rows on screen. As a passive
  // useEffect it ran a moment later, so a tick landing in between saw loading=true / shown=null and skipped
  // that check. In production that only cost one tick; under CI load it reddened main twice in ~11 h
  // (component-WalletPacksView "quiet refresh", "expected 1 to be 2"), reproduced 2 of 8 runs under
  // parallel load locally.
  useLayoutEffect(() => { latest.current = { shown, loading, stale, onRead } })
  const lastCheckAt = useRef(0)
  // A LAYOUT effect as well (2026-12-25), for the same reason as the one above: the time the list was
  // last read is stamped in the commit that shows it. As a passive useEffect the stamp could land after
  // the clock had moved on, and it then read as "checked just now": a return to the tab inside the next
  // 30 s of that late stamp skipped its check. The 12-22 fix left this one passive, and the same test
  // file failed on CI again on 12-25 ("reads nothing while the tab is hidden, and re-reads on return",
  // "expected 1 to be 2"): 1 of 40 runs on Node 24, where the log showed the stamp written six minutes
  // late, 20 ms before the return. Pinned without a race in
  // __tests__/hook-quiet-refresh-stamps-in-the-commit.test.tsx.
  useLayoutEffect(() => {
    // hydration-safe: runs only after mount, never during render
    lastCheckAt.current = Date.now()
  }, [shown])

  const stampOf = useRef<WalletStamp | null>(null)

  useEffect(() => {
    if (!url) return
    let cancelled = false
    let busy = false
    const probe = async (): Promise<string | null> => {
      const r = await fetchJson<{ stamp?: unknown }>(url + "&probe=1", { cache: "no-store" })
      return r.ok && typeof r.json?.stamp === "string" ? r.json.stamp : null
    }
    // The stamp as of the page's first read of this wallet, which starts now too. Unknown (it failed) = the
    // first check re-reads the list once, never "nothing changed". The stamp is the wallet's, so a new tab,
    // filter or page keeps it: at worst that is one extra re-read, never a missed one.
    const wallet = new URLSearchParams(url.slice(url.indexOf("?"))).get("wallet")
    if (stampOf.current?.wallet !== wallet) {
      const fresh: WalletStamp = { wallet, seen: null, ready: Promise.resolve() }
      fresh.ready = probe().then((s) => { fresh.seen = s })
      stampOf.current = fresh
    }
    const known = stampOf.current

    const refresh = async () => {
      if (cancelled || document.hidden || busy || latest.current.loading || latest.current.shown == null) return
      const at = seq.current
      busy = true
      // hydration-safe: runs only after mount, never during render
      lastCheckAt.current = Date.now()
      try {
        await known.ready
        const stamp = await probe()
        if (stamp == null || (stamp === known.seen && !latest.current.stale) || cancelled || at !== seq.current) return
        const r = await fetchJson<T>(url, { cache: "no-store" })
        const now = latest.current
        if (cancelled || at !== seq.current || !r.ok || r.json == null || now.shown == null) return
        known.seen = stamp // only once the list that includes it has been read
        now.onRead(r.json, now.shown)
      } finally {
        busy = false
      }
    }
    const onVisible = () => {
      // hydration-safe: runs only after mount, never during render
      if (!document.hidden && Date.now() - lastCheckAt.current >= QUIET_RETURN_REFRESH_MS) void refresh()
    }
    const id = setInterval(() => { void refresh() }, QUIET_REFRESH_MS)
    const soon = stale ? setTimeout(() => { void refresh() }, QUIET_STALE_RETRY_MS) : undefined
    document.addEventListener("visibilitychange", onVisible)
    // Two windows side by side: this one was never hidden while the pack was opened in the other.
    window.addEventListener("focus", onVisible)
    return () => {
      cancelled = true
      clearInterval(id)
      clearTimeout(soon)
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("focus", onVisible)
    }
  }, [url, seq, stale])
}
