"use client"

import { useState } from "react"
import { topNineShareUrl } from "@/lib/share/top-nine-url"

// Shares /share/<wallet>/top9 — the OS share sheet on a touch device, else a copied link.
export default function TopNineShareButton({ wallet }: { wallet: string }) {
  const [label, setLabel] = useState("Share my Top 9")
  return (
    <button
      data-testid="top9-share-button"
      onClick={async () => {
        const url = topNineShareUrl(wallet, typeof window !== "undefined" ? window.location.origin : undefined)
        const touch = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches
        if (touch && typeof navigator !== "undefined" && navigator.share) {
          try {
            await navigator.share({ title: "My Top 9 on Rip Packs City", url })
            return
          } catch (e) {
            if (e instanceof Error && e.name === "AbortError") return
          }
        }
        try {
          await navigator.clipboard.writeText(url)
          setLabel("Link copied!")
        } catch {
          setLabel("Copy failed")
        }
        setTimeout(() => setLabel("Share my Top 9"), 2000)
      }}
      style={{
        padding: "12px 24px",
        background: "var(--rpc-red-fill)",
        border: "none",
        borderRadius: 8,
        // brand-exception: white label on the red button — theme-independent
        color: "#fff",
        fontWeight: 700,
        fontSize: 14,
        cursor: "pointer",
        letterSpacing: "0.04em",
      }}
    >
      {label}
    </button>
  )
}
