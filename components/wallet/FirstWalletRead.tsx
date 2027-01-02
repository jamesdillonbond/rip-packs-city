"use client"

import { useEffect, useRef, useState } from "react"
import { isBotUserAgent } from "@/lib/bot-ua"

// A page asked about a wallet RPC holds nothing for: never read, or read so long ago that its rows expired (so it does not
// say "never"). It starts the read and asks the page to look again until something lands
// (then the page has numbers, and WalletReadNote takes over). 2027-01-02: Sets answered such a wallet with a red "ERROR …
// Open it on the Binder tab to start a scan, then come back": a dead end, and it reads as a broken site in a screenshot.

const LOOK_MS = 6_000
const MAX_LOOKS = 50 // 5 minutes; a first page of rows lands in about 15 s

export default function FirstWalletRead({ wallet, what, onLook }: { wallet: string; /** "Sets" */ what: string; onLook: () => void }) {
  const [state, setState] = useState<"reading" | "refused" | "quiet">("reading")
  const look = useRef(onLook)
  useEffect(() => {
    look.current = onLook
  })

  useEffect(() => {
    if (isBotUserAgent(navigator.userAgent)) return // a crawler must not spend chain reads
    let stopped = false
    let looks = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const next = () => {
      if (stopped) return
      looks += 1
      look.current()
      if (looks >= MAX_LOOKS) setState("quiet")
      else timer = setTimeout(next, LOOK_MS)
    }
    void fetch("/api/public/queue-wallet", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wallet }) })
      .then(async (r) => r.ok && ((await r.json()) as { queued?: unknown } | null)?.queued === true)
      .catch(() => false)
      .then((queued) => {
        if (stopped) return
        if (queued) timer = setTimeout(next, LOOK_MS)
        else setState("refused")
      })
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
    }
  }, [wallet])

  return (
    <div
      role="status"
      data-testid="first-wallet-read"
      style={{ fontSize: 14, lineHeight: 1.5, color: "var(--rpc-text-primary)", background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)", borderLeft: "3px solid var(--rpc-warning)", borderRadius: 6, padding: "14px 16px", marginBottom: 20 }}
    >
      {state === "refused"
        ? "We don’t hold this wallet yet, and couldn’t start reading it just now. Try again in a few minutes."
        : state === "quiet"
          ? "We started reading this wallet, but nothing has come in yet. Try again in a few minutes."
          : `We’re reading this wallet now. ${what} appear here by themselves, usually within a minute.`}
    </div>
  )
}
