"use client"

import { useEffect } from "react"
import { isBotUserAgent } from "@/lib/bot-ua"
import { LOCKED_ALL_DAY_NOTE } from "@/lib/share/name-list"

// The card's figure is whole but for this wallet's locked All Day Moments, because Cloudflare challenged our server when
// it asked Dapper's index for them. That is chance, not the wallet: 61 of 96 such wallets were answered the next time
// (72 h to 2027-01-01). So each view asks for one ordinary re-read (the endpoint allows one per wallet per 6 h) and the
// next view usually has them. Nothing here waits for it.
export default function ShareLockedNote({ wallet }: { wallet: string }) {
  useEffect(() => {
    if (isBotUserAgent(navigator.userAgent)) return
    fetch("/api/public/queue-wallet", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet }),
    }).catch(() => {})
  }, [wallet])

  return (
    <div data-testid="share-locked-note" style={{ fontSize: 13, color: "var(--rpc-text-secondary)", lineHeight: 1.5, margin: "10px auto 0", maxWidth: 460, padding: "0 16px" }}>
      {LOCKED_ALL_DAY_NOTE}
    </div>
  )
}
