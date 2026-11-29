"use client"

// components/ui/ShowMoreItems.tsx
// 2026-11-28 (Trevor, on a phone): the card-list boards ran 10,000–55,000px at
// 390px wide (Pack Sniper 200 cards, Trophy Room 200, Rookie Board 62 player
// blocks). This renders a list CONTAINER (any element + className) holding the
// first `initial` items, then "Show all N" / "Collapse" below it.
//
// It takes the container's place, so the list's own class still styles it:
//   <ShowMoreItems as="div" className="rpc-ps-cards" initial={20} mobileOnly>
//     {rows.map(...)}
//   </ShowMoreItems>
//
// `mobileOnly`: cap only at ≤640px (the server render shows every item; a phone
// caps after hydration) — on a board the list IS the page, and a desktop never
// had the problem.

import { Children, useRef, useState, useSyncExternalStore, createElement, type ReactNode, type CSSProperties } from "react"
import { usePrefersReducedMotion } from "@/lib/a11y/prefers-reduced-motion"

const PHONE_QUERY = "(max-width: 640px)"
function subscribePhone(cb: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {}
  const mq = window.matchMedia(PHONE_QUERY)
  mq.addEventListener?.("change", cb)
  return () => mq.removeEventListener?.("change", cb)
}
function isPhone() {
  return typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(PHONE_QUERY).matches
}

export default function ShowMoreItems({
  children,
  as = "div",
  className,
  style,
  initial = 20,
  mobileOnly = false,
  noun = "",
  testId = "show-more-items",
}: {
  children: ReactNode
  as?: "div" | "ul" | "ol" | "section"
  className?: string
  style?: CSSProperties
  initial?: number
  mobileOnly?: boolean
  /** Plural noun for the button ("cards" → "Show all 200 cards"). */
  noun?: string
  testId?: string
}) {
  const items = Children.toArray(children)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLElement | null>(null)
  const reducedMotion = usePrefersReducedMotion()
  const phone = useSyncExternalStore(subscribePhone, isPhone, () => false)

  const collapsible = (!mobileOnly || phone) && items.length > initial
  const shown = collapsible && !open ? items.slice(0, initial) : items

  function toggle() {
    if (open) {
      setOpen(false)
      ref.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" })
    } else {
      setOpen(true)
    }
  }

  return (
    <>
      {createElement(as, { ref, className, style: { scrollMarginTop: 72, ...style }, "data-testid": testId }, shown)}
      {collapsible && (
        <div style={{ margin: "12px 0", display: "flex", justifyContent: "center" }}>
          <button type="button" className="rpc-btn-ghost" data-testid={`${testId}-toggle`} aria-expanded={open} onClick={toggle}>
            {open ? <>Collapse &#9652;</> : <>Show all {items.length}{noun ? ` ${noun}` : ""} &#9662;</>}
          </button>
        </div>
      )}
    </>
  )
}
