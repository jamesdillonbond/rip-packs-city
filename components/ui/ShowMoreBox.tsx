"use client"

// components/ui/ShowMoreBox.tsx
// 2026-11-28 (Trevor, on a phone): "we need to figure out a way to have this not
// take so long to scroll through. It's easy to overlook any sections underneath
// as they get buried." Measured at 390px the same night: the team page ran
// 36,000px (Team Checklist 12,900 + Roster 14,300), a player checklist 9,700,
// the Insights index's first group 8,700.
//
// This clips ANY content — a grid, a checklist, a card list, a table — to a
// height, fades the cut edge, and offers "Show all" / "Collapse". It works by
// height rather than by counting children, so server-rendered content of any
// shape can be wrapped without restructuring it. If the content fits, nothing
// is clipped and no button shows.
//
// Keyboard: focusing anything inside the clipped part opens the box, so a
// tabbing reader never lands on an invisible control.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { usePrefersReducedMotion } from "@/lib/a11y/prefers-reduced-motion"

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect

export default function ShowMoreBox({
  children,
  mobileMax = 1100,
  desktopMax = 1600,
  label,
  testId = "show-more-box",
}: {
  children: ReactNode
  /** Clip height (px) at ≤640px wide. */
  mobileMax?: number
  /** Clip height (px) above 640px wide. */
  desktopMax?: number
  /** What is being shown, for the button ("Show all 34 players"). Omit for "Show all". */
  label?: string
  testId?: string
}) {
  const inner = useRef<HTMLDivElement | null>(null)
  const outer = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const [overflowing, setOverflowing] = useState(false)
  const reducedMotion = usePrefersReducedMotion()

  useIsoLayoutEffect(() => {
    const el = inner.current
    const box = outer.current
    if (!el || !box) return
    const check = () => {
      const max = parseFloat(getComputedStyle(box).getPropertyValue("--smb-max")) || mobileMax
      setOverflowing(el.scrollHeight > max + 48) // don't clip for a sliver
    }
    check()
    if (typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => ro.disconnect()
  }, [mobileMax, desktopMax])

  const clipped = overflowing && !open

  function collapse() {
    setOpen(false)
    outer.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" })
  }

  return (
    <div
      ref={outer}
      className="rpc-show-more-box"
      data-testid={testId}
      data-clipped={clipped ? "true" : "false"}
      style={{ ["--smb-mobile" as string]: `${mobileMax}px`, ["--smb-desktop" as string]: `${desktopMax}px`, scrollMarginTop: 72 }}
      onFocusCapture={clipped ? () => setOpen(true) : undefined}
    >
      <div
        ref={inner}
        className="rpc-show-more-box__inner"
        style={clipped ? { maxHeight: "var(--smb-max)", overflow: "hidden", position: "relative" } : undefined}
      >
        {children}
        {clipped && <div aria-hidden="true" className="rpc-show-more-box__fade" />}
      </div>
      {overflowing && (
        <div style={{ marginTop: 10, display: "flex", justifyContent: "center" }}>
          <button
            type="button"
            className="rpc-btn-ghost"
            data-testid={`${testId}-toggle`}
            aria-expanded={open}
            onClick={open ? collapse : () => setOpen(true)}
          >
            {open ? <>Collapse &#9652;</> : <>{label ? `Show all ${label}` : "Show all"} &#9662;</>}
          </button>
        </div>
      )}
    </div>
  )
}
