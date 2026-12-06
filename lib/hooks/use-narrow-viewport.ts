// Is the viewport phone-width? Read without a set-state-in-effect: a
// useSyncExternalStore subscription to a media query (the same shape as
// lib/a11y/prefers-reduced-motion.ts). The server snapshot is `false`, so SSR
// and the first client paint agree and the real value lands on hydration.
//
// 2026-12-06 four-way sweep (phone 390 + desktop 1280, dark + light): the one
// class of defect it found on phones was a placeholder longer than its input —
// "Top Shot username, 0x w" on the home hero, cut mid-word, on the first field
// a new visitor is asked to use. A placeholder is an attribute, so CSS cannot
// shorten it; this lets a field offer a shorter one where the long one cannot fit.
"use client"

import { useSyncExternalStore } from "react"

export const NARROW_VIEWPORT_QUERY = "(max-width: 480px)"

function subscribe(onChange: () => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => {}
  const mq = window.matchMedia(NARROW_VIEWPORT_QUERY)
  mq.addEventListener?.("change", onChange)
  return () => mq.removeEventListener?.("change", onChange)
}
function getSnapshot(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(NARROW_VIEWPORT_QUERY).matches
}
const getServerSnapshot = () => false

export function useNarrowViewport(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}
