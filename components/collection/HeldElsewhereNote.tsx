"use client"

// Under an EMPTY binder: the other collections RPC has this wallet's holdings for.
// Renders nothing while loading, on a failed read, and when there is nothing to
// point to — it never says the wallet holds nothing (RPC may not have read it).

import { useEffect, useState } from "react"
import Link from "next/link"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { getPublishedCollection } from "@/lib/collections"

export default function HeldElsewhereNote({ wallet, collectionSlug }: { wallet: string; collectionSlug: string }) {
  const [held, setHeld] = useState<{ wallet: string; ids: string[] } | null>(null)
  useEffect(function() {
    let cancelled = false
    fetchJson<{ collections?: string[] }>("/api/public/wallet-collections?wallet=" + encodeURIComponent(wallet)).then(function(r) {
      if (cancelled || !r.ok) return
      setHeld({ wallet, ids: r.json?.collections ?? [] })
    })
    return function() { cancelled = true }
  }, [wallet])

  // An answer for the previous wallet is never shown beside the next one.
  const others = (held && held.wallet === wallet ? held.ids : [])
    .filter(function(id) { return id !== collectionSlug })
    .map(function(id) { return getPublishedCollection(id) })
    .filter(function(c) { return c !== undefined })
  if (others.length === 0) return null
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="held-elsewhere-note"
      className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-3 text-sm text-[color:var(--rpc-text-secondary)]"
    >
      <span>This wallet has items in:</span>
      {others.map(function(c) {
        return (
          <Link key={c.id} prefetch={false} className="rpc-chip inline-flex items-center min-h-[44px]" href={"/" + c.id + "/collection?wallet=" + encodeURIComponent(wallet)}>
            {c.label}
          </Link>
        )
      })}
    </div>
  )
}
