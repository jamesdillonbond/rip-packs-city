"use client"

// components/panini/PaniniGameOn.tsx — /panini-blockchain/challenges holds two halves of Panini's "Game On":
// Challenges and Crafting (2026-12-24). The half is the URL hash, so it can be linked and Back works, and the page
// stays one cached document: the server always renders Challenges, the browser switches.

import { useSyncExternalStore, type ReactNode } from "react"

function subscribe(cb: () => void): () => void {
  window.addEventListener("hashchange", cb)
  return () => window.removeEventListener("hashchange", cb)
}

export default function PaniniGameOn({ challenges, crafting }: { challenges: ReactNode; crafting: ReactNode }) {
  const onCrafting = useSyncExternalStore(subscribe, () => window.location.hash === "#crafting", () => false)
  const pill = (href: string, label: string, on: boolean) => (
    <a href={href} className="rpc-pill" aria-current={on ? "page" : undefined} style={{ textDecoration: "none", ...(on ? { borderColor: "var(--rpc-red)", color: "var(--rpc-text-primary)" } : null) }}>{label}</a>
  )
  return (
    <>
      <nav aria-label="Panini games" style={{ display: "flex", gap: 8, paddingTop: 8 }}>
        {pill("#challenges", "Challenges", !onCrafting)}
        {pill("#crafting", "Crafting", onCrafting)}
      </nav>
      {onCrafting ? crafting : challenges}
    </>
  )
}
