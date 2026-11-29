"use client"

// components/ui/ShowMoreRows.tsx
// 2026-11-28 (Trevor, on a phone): long tables on the pack page — Top pulls by
// EV, What drives the remaining EV, the Pinnacle pin list — ran screens tall and
// buried every section under them. This <tbody> shows the first `initial` rows,
// a "Show all N" row, and once open a "Collapse" row that scrolls back to the
// table's section. Server components pass their <tr>s as children unchanged.

import { Children, useRef, useState, type ReactNode } from "react"
import { usePrefersReducedMotion } from "@/lib/a11y/prefers-reduced-motion"

export const SHOW_MORE_ROWS_DEFAULT = 8

export default function ShowMoreRows({
  children,
  colSpan,
  initial = SHOW_MORE_ROWS_DEFAULT,
}: {
  children: ReactNode
  /** The table's column count, so the toggle row spans it. */
  colSpan: number
  initial?: number
}) {
  const rows = Children.toArray(children)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLTableSectionElement | null>(null)
  const reducedMotion = usePrefersReducedMotion()
  const collapsible = rows.length > initial
  const shown = collapsible && !open ? rows.slice(0, initial) : rows

  function toggle() {
    if (open) {
      setOpen(false)
      const anchor = ref.current?.closest("section") ?? ref.current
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
          <td colSpan={colSpan} style={{ paddingTop: 10, textAlign: "center" }}>
            <button
              type="button"
              className="rpc-btn-ghost"
              data-testid="show-more-rows"
              aria-expanded={open}
              onClick={toggle}
            >
              {open ? <>Collapse &#9652;</> : <>Show all {rows.length} &#9662;</>}
            </button>
          </td>
        </tr>
      )}
    </tbody>
  )
}
