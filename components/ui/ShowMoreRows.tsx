"use client"

// components/ui/ShowMoreRows.tsx
// 2026-11-28 (Trevor, on a phone): long tables — the pack page's Top pulls by
// EV / What drives the remaining EV / Pinnacle pin list, and the Insights boards
// (100–300 rows, 7,000–16,000px at 390px wide) — ran screens tall and buried
// every section under them. This <tbody> shows the first `initial` rows, a
// "Show all N" row, and once open a "Collapse" row that scrolls back to the
// table. Server components pass their <tr>s as children unchanged (a
// `rows.map(...)` array is flattened by Children.toArray).
//
// `mobileOnly`: cap only at ≤640px. A board whose table IS the page keeps every
// row on a desktop, where it was never the problem. The server render (no
// viewport) shows every row; a phone caps after hydration.

import { Children, useLayoutEffect, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { usePrefersReducedMotion } from "@/lib/a11y/prefers-reduced-motion"

export const SHOW_MORE_ROWS_DEFAULT = 8
const PHONE_QUERY = "(max-width: 640px)"
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect

function subscribePhone(cb: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {}
  const mq = window.matchMedia(PHONE_QUERY)
  mq.addEventListener?.("change", cb)
  return () => mq.removeEventListener?.("change", cb)
}
function isPhone() {
  return typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(PHONE_QUERY).matches
}

export default function ShowMoreRows({
  children,
  colSpan,
  initial = SHOW_MORE_ROWS_DEFAULT,
  mobileOnly = false,
}: {
  children: ReactNode
  /** The table's column count. Omit to read it from the table's header row. */
  colSpan?: number
  initial?: number
  mobileOnly?: boolean
}) {
  const rows = Children.toArray(children)
  const [open, setOpen] = useState(false)
  const [detectedSpan, setDetectedSpan] = useState(1)
  const ref = useRef<HTMLTableSectionElement | null>(null)
  const reducedMotion = usePrefersReducedMotion()
  const phone = useSyncExternalStore(subscribePhone, isPhone, () => false)

  useIsoLayoutEffect(() => {
    if (colSpan != null) return
    const head = ref.current?.closest("table")?.querySelector("thead tr")
    if (!head) return
    const n = Array.from(head.children).reduce((sum, c) => sum + ((c as HTMLTableCellElement).colSpan || 1), 0)
    if (n > 0) setDetectedSpan(n)
  }, [colSpan])

  const capActive = !mobileOnly || phone
  const collapsible = capActive && rows.length > initial
  const shown = collapsible && !open ? rows.slice(0, initial) : rows

  function toggle() {
    if (open) {
      setOpen(false)
      const table = ref.current?.closest("table")
      const anchor = (table?.closest("section") ?? table ?? ref.current) as HTMLElement | null
      anchor?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" })
    } else {
      setOpen(true)
    }
  }

  return (
    <tbody ref={ref}>
      {shown}
      {collapsible && (
        <tr>
          <td colSpan={colSpan ?? detectedSpan} style={{ padding: "10px 0 4px" }}>
            {/* sticky + viewport-wide, so the button stays on screen even when the
                table is wider than the phone and scrolled sideways */}
            <div style={{ position: "sticky", left: 0, width: "min(100%, calc(100vw - 32px))", display: "flex", justifyContent: "center" }}>
              <button
                type="button"
                className="rpc-btn-ghost"
                data-testid="show-more-rows"
                aria-expanded={open}
                onClick={toggle}
              >
                {open ? <>Collapse &#9652;</> : <>Show all {rows.length} &#9662;</>}
              </button>
            </div>
          </td>
        </tr>
      )}
    </tbody>
  )
}
