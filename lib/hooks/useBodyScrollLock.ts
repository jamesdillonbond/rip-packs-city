// lib/hooks/useBodyScrollLock.ts
//
// Lock the page behind a modal while it is open (2026-12-12). A tester entering
// Blazers Legends: 3J on a phone flicked fast through the trophy picker's CJ list:
// "I think it latched on to the background scroll instead of the popup with the
// moments" — the page behind the picker scrolled, the picker stopped, and only a
// refresh brought scrolling back. The picker is a fixed overlay with scrolling
// content; nothing stopped a touch scroll from chaining to the page underneath.
//
// While `active`, <html> and <body> get overflow: hidden (and overscroll-behavior:
// none, so iOS doesn't rubber-band the page). On release the PREVIOUS inline values
// are put back exactly, so a page that set its own overflow keeps it. Nested locks
// (two modals) count: only the last release restores.

import { useEffect } from "react"

let locks = 0
let saved: { html: string; body: string; htmlOs: string; bodyOs: string } | null = null

export function lockBodyScroll(): () => void {
  if (typeof document === "undefined") return () => {}
  const html = document.documentElement
  const body = document.body
  if (locks === 0) {
    saved = {
      html: html.style.overflow,
      body: body.style.overflow,
      htmlOs: html.style.getPropertyValue("overscroll-behavior"),
      bodyOs: body.style.getPropertyValue("overscroll-behavior"),
    }
    html.style.overflow = "hidden"
    body.style.overflow = "hidden"
    html.style.setProperty("overscroll-behavior", "none")
    body.style.setProperty("overscroll-behavior", "none")
  }
  locks += 1
  let released = false
  return () => {
    if (released) return
    released = true
    locks = Math.max(0, locks - 1)
    if (locks === 0 && saved) {
      html.style.overflow = saved.html
      body.style.overflow = saved.body
      if (saved.htmlOs) html.style.setProperty("overscroll-behavior", saved.htmlOs)
      else html.style.removeProperty("overscroll-behavior")
      if (saved.bodyOs) body.style.setProperty("overscroll-behavior", saved.bodyOs)
      else body.style.removeProperty("overscroll-behavior")
      saved = null
    }
  }
}

export function useBodyScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return
    return lockBodyScroll()
  }, [active])
}
