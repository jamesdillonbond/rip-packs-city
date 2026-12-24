"use client"

// components/ui/Shelf.tsx
//
// One horizontal row of tiles (2026-12-24): swipe on a phone, arrow buttons or the keyboard on a desktop. Every
// tile stays in the DOM, so every link is in the served HTML. The scroller is a named, focusable region
// (lib/a11y/scroll-region.ts, label from the caller, so the class is its own rather than .rpc-scroll-x, whose
// guard wants a literal; __tests__/component-PaniniProductGallery.test.tsx holds the same property here). The arrow buttons appear only when the row is wider than its box, and each is disabled at
// its end. The row scrolls itself only, never the page.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { scrollRegion } from "@/lib/a11y/scroll-region"

export default function Shelf({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [edge, setEdge] = useState<{ start: boolean; end: boolean }>({ start: true, end: true })

  const measure = useCallback(() => {
    const el = ref.current
    if (!el) return
    const start = el.scrollLeft <= 4
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 4
    setEdge((p) => (p.start === start && p.end === end ? p : { start, end }))
  }, [])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const raf = requestAnimationFrame(measure)
    el.addEventListener("scroll", measure, { passive: true })
    window.addEventListener("resize", measure)
    return () => {
      cancelAnimationFrame(raf)
      el.removeEventListener("scroll", measure)
      window.removeEventListener("resize", measure)
    }
  }, [measure])

  const move = (dir: 1 | -1) => {
    const el = ref.current
    if (!el) return
    const left = el.scrollLeft + dir * Math.max(160, el.clientWidth * 0.85)
    if (typeof el.scrollTo === "function") el.scrollTo({ left, behavior: "smooth" })
    else el.scrollLeft = left
  }

  const scrolls = !(edge.start && edge.end)
  return (
    <div className="rpc-shelf-wrap">
      <div ref={ref} className="rpc-shelf" data-testid={testId} {...scrollRegion(label)}>
        {children}
      </div>
      {scrolls ? (
        <>
          <button type="button" className="rpc-shelf-btn rpc-shelf-btn--prev" aria-label={`Scroll ${label} back`} disabled={edge.start} onClick={() => move(-1)}>‹</button>
          <button type="button" className="rpc-shelf-btn rpc-shelf-btn--next" aria-label={`Scroll ${label} forward`} disabled={edge.end} onClick={() => move(1)}>›</button>
        </>
      ) : null}
    </div>
  )
}
