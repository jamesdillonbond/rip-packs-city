"use client"

// components/dashboard/NewOnRpcStrip.tsx
//
// "New on RPC" on the signed-in dashboard (2026-11-30 activity review). Pages shipped in the
// two weeks to 11-29 (MFL / Ballerz, team hubs, the beginner's guide, Fast Break) had ZERO
// external page-views — every view was internal — and the slab was used by two members. The weekly email's "New on Rip Packs City" block carried the news,
// and the email brought ~4 human clicks a week. This puts the same list (one registry:
// lib/emails/weekly-digest-news.ts, each item expiring 28 days after it shipped) where members
// already are.
//
// Dismissable per device: dismissing records the newest item's ship date, so the strip comes
// back by itself when something newer ships. Storage can throw (private mode, blocked) — a
// failure only means the strip shows again, never a broken dashboard.

import Link from "next/link"
import { useEffect, useState, useSyncExternalStore } from "react"
import { NEW_ITEMS, currentNewItems, type NewItem } from "@/lib/emails/weekly-digest-news"
import { track } from "@/lib/telemetry/track"

const KEY = "rpc_new_on_rpc_dismissed"

function newestShipped(items: NewItem[]): string {
  return items.reduce((m, i) => (i.shipped > m ? i.shipped : m), "")
}

/** Campaign ids to show on this device now, comma-joined (a string, so the snapshot is stable). */
function visibleSnapshot(): string {
  // hydration-safe: read only via useSyncExternalStore's CLIENT snapshot; the server snapshot is "".
  const current = currentNewItems(new Date())
  let dismissed = ""
  try { dismissed = window.localStorage.getItem(KEY) ?? "" } catch { /* storage blocked: show it */ }
  return current.length && newestShipped(current) > dismissed ? current.map((i) => i.campaign).join(",") : ""
}
const noSubscribe = () => () => {}

export default function NewOnRpcStrip() {
  // Client-only: the list depends on today's date and the device's dismissal, neither of
  // which the server render can know, so the server snapshot is empty (renders nothing).
  const snapshot = useSyncExternalStore(noSubscribe, visibleSnapshot, () => "")
  const [hidden, setHidden] = useState(false)
  const items = snapshot ? NEW_ITEMS.filter((i) => snapshot.split(",").includes(i.campaign)) : []

  useEffect(() => {
    if (snapshot) track("new-on-rpc-shown", { items: snapshot })
  }, [snapshot])

  if (hidden || items.length === 0) return null

  function dismiss() {
    try { window.localStorage.setItem(KEY, newestShipped(items)) } catch { /* session-only */ }
    track("new-on-rpc-dismissed", {})
    setHidden(true)
  }

  return (
    <section className="rpc-section" data-testid="new-on-rpc" aria-labelledby="new-on-rpc-title">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <div id="new-on-rpc-title" className="rpc-section-title">New on RPC</div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Hide what's new"
          className="rpc-tap44"
          style={{ background: "none", border: "none", color: "var(--rpc-text-muted)", cursor: "pointer", fontSize: 12 }}
        >
          Hide
        </button>
      </div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        {items.map((i) => (
          <li key={i.campaign} style={{ fontSize: 13, lineHeight: 1.5 }}>
            <Link
              href={i.path}
              prefetch={false}
              onClick={() => track("new-on-rpc-click", { campaign: i.campaign })}
              // 2026-12-06: these read as bold body text (white, no underline) and
              // drew 0 clicks in 15 shows. A link has to look like one.
              style={{ color: "var(--rpc-red-text)", fontWeight: 700, textDecoration: "underline", textUnderlineOffset: 3 }}
            >
              {i.title}<span aria-hidden="true"> →</span>
            </Link>{" "}
            <span style={{ color: "var(--rpc-text-secondary)" }}>· {i.line}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
