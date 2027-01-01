"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { isBotUserAgent } from "@/lib/bot-ua"
import { nameList } from "@/lib/share/name-list"

// Under the card's figure while some of the account has not been read (2027-01-01, lib/wallet-search/account-read.ts).
// Names what the figure leaves out, asks for the read (the endpoint holds the caps: one per wallet per 6 h), and
// re-renders the card each time another collection finishes. It asks the cheap read record, never the snapshot, which
// costs a large wallet seconds. When the time runs out it says the figure is short; it never goes quiet.

const POLL_MS = 5_000
const FAST_POLLS = 30 // 2.5 min; a whole-account read took a median 41 s
// 2027-01-01: a 9,517-Moment wallet took 9 minutes, and the page said it had given up at 2.5 while the read went on.
const SLOW_POLL_MS = 15_000
const MAX_POLLS = FAST_POLLS + 40 // 12.5 min in all

export default function ShareStillReading({ wallet, names }: { wallet: string; names: string[] }) {
  const router = useRouter()
  const [gaveUp, setGaveUp] = useState(false)
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    // A crawler reading the card must not spend five chain reads on it.
    if (isBotUserAgent(navigator.userAgent)) return
    let stopped = false
    let polls = 0
    let seen: string | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    const url = `/api/public/queue-wallet?wallet=${encodeURIComponent(wallet)}`

    const poll = async () => {
      polls += 1
      try {
        const res = await fetch(url, { cache: "no-store" })
        if (res.ok) {
          const { reads } = (await res.json()) as { reads: unknown }
          if (stopped) return
          // null = the record could not be read just now: not a change.
          if (reads) {
            const now = JSON.stringify(reads)
            if (seen !== null && now !== seen) router.refresh()
            seen = now
          }
        }
      } catch {
        // keep asking until the time is up
      }
      if (stopped) return
      if (polls >= MAX_POLLS) {
        router.refresh()
        setGaveUp(true)
        return
      }
      if (polls === FAST_POLLS) setSlow(true)
      timer = setTimeout(poll, polls < FAST_POLLS ? POLL_MS : SLOW_POLL_MS)
    }

    // The record is read BEFORE the read is queued, so the first collection to finish is seen as a change.
    void poll()
    fetch("/api/public/queue-wallet", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet }),
    }).catch(() => {})

    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
    }
  }, [wallet, router])

  return (
    <div
      role="status"
      data-testid="share-still-reading"
      style={{ fontSize: 13, color: "var(--rpc-text-secondary)", lineHeight: 1.5, margin: "10px auto 0", maxWidth: 460, padding: "0 16px" }}
    >
      {gaveUp
        ? `We couldn’t finish reading ${nameList(names)} just now, so this total may be missing some. Try again later.`
        : `Still reading ${nameList(names)}. ${slow ? "A big collection can take 10 minutes. " : ""}This page updates by itself.`}
    </div>
  )
}
