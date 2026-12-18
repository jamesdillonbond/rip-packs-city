"use client"

// components/ui/HideAfter.tsx
//
// Renders its children until a moment passes, then renders nothing (2026-12-18).
//
// WHY: a cached (ISR) page is rebuilt only when someone next asks for it, so a block that was true when the
// page was built — "eligible in a trade-in auction that closes Monday noon" — can be SERVED after it stopped
// being true, for as long as nobody visits. The server cannot fix that; the reader's clock can.
//
// Hydration-safe: the server and the first client render both show the children (the server snapshot is
// always "not past"), and React swaps to the client's answer after hydration — no mismatch. An absent or
// unparsable `until` never hides anything.

import { useCallback, useSyncExternalStore, type ReactNode } from "react"

/** setTimeout's ceiling is 2^31 − 1 ms; a wait longer than this is left to the next render. */
const MAX_TIMER_MS = 2_000_000_000

export default function HideAfter({ until, children }: { until: string | null | undefined; children: ReactNode }) {
  const untilMs = until ? Date.parse(until) : Number.NaN
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!Number.isFinite(untilMs)) return () => {}
      // hydration-safe: subscribe runs only after mount (it arms the timer); nothing here is rendered.
      const wait = untilMs - Date.now()
      if (wait <= 0 || wait > MAX_TIMER_MS) return () => {}
      const timer = setTimeout(onChange, wait)
      return () => clearTimeout(timer)
    },
    [untilMs],
  )
  const past = useSyncExternalStore(
    subscribe,
    // hydration-safe: read only via useSyncExternalStore's CLIENT snapshot; the server snapshot below is a constant
    // false, so SSR and the hydration render both show the children and React swaps in this answer afterwards.
    () => Number.isFinite(untilMs) && Date.now() >= untilMs,
    () => false,
  )
  return past ? null : <>{children}</>
}
