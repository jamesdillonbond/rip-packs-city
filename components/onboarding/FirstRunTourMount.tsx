"use client"
// components/onboarding/FirstRunTourMount.tsx
//
// Wrapper that fetches first-run state from /api/profile/first-run-tour
// and renders FirstRunTour conditionally. Drop this near the bottom of
// any authenticated page tree (dashboard is the canonical home) and the
// tour fires once per user — afterwards the GET returns completed=true
// and the wrapper renders nothing.
//
// ⚠ THE SERVER IS THE AUTHORITY. The device flag used to short-circuit the
// fetch, and localStorage is per-ORIGIN, not per-user: a second account
// signing in on the same browser inherited the first account's "done" and
// never saw the tour (observed 2026-09-02 on a brand-new signup). The flag is
// still written (FirstRunTour's dismiss uses it to cover the moment before
// the POST lands) but it no longer decides anything here. If the API cannot
// answer, nothing is shown — a tour is not worth guessing about.
//
// REPLAY (2026-12-23): /dashboard?tour=1 shows the tour to a member who has
// already closed it. Until then nothing in the product could bring it back,
// though any dismissal (Skip on step 1 included) stamps it done for good. The
// server is still asked first, so a signed-out visitor is shown nothing.

import { useEffect, useState } from "react"
import FirstRunTour from "./FirstRunTour"

const DEVICE_FLAG = "rpc:first-run-completed"

/** True when the address asks for the tour again (`?tour=1`). */
function replayRequested(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("tour") === "1"
  } catch {
    return false
  }
}

export default function FirstRunTourMount() {
  const [shouldShow, setShouldShow] = useState(false)
  const [resolved, setResolved] = useState(false)
  const [replay, setReplay] = useState(false)

  useEffect(() => {
    let cancelled = false

    fetch("/api/profile/first-run-tour", { cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then(j => {
        if (cancelled) return
        if (!j || typeof j.completed !== "boolean") {
          // The API did not answer the question — show nothing.
          setShouldShow(false)
          setResolved(true)
          return
        }
        const isCompleted = j.completed
        // A replay only counts as one for a member who had already closed the
        // tour; a first-timer who lands on ?tour=1 is still a first run.
        const asked = isCompleted && replayRequested()
        setReplay(asked)
        setShouldShow(!isCompleted || asked)
        setResolved(true)
        try {
          if (isCompleted) localStorage.setItem(DEVICE_FLAG, "1")
          else localStorage.removeItem(DEVICE_FLAG)
        } catch { /* swallow */ }
      })
      .catch(() => {
        if (!cancelled) setResolved(true)
      })

    return () => { cancelled = true }
  }, [])

  if (!resolved || !shouldShow) return null

  return (
    <FirstRunTour
      enabled={true}
      replay={replay}
      onDismiss={() => {
        setShouldShow(false)
        // Drop ?tour=1 so a reload does not start the replay again.
        if (replay) {
          try {
            const url = new URL(window.location.href)
            url.searchParams.delete("tour")
            window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash)
          } catch { /* older engines */ }
        }
      }}
    />
  )
}
