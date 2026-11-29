"use client"

// components/ui/SectionJumpNav.tsx  (was components/packs/PackSectionNav.tsx)
// 2026-11-28 (Trevor, on a phone): pages run 6,000–10,000px on a phone and
// sections below a long list were easy to miss. This is a sticky row of jump
// links under the site header, one per section on the page. 2026-11-29: mounted
// ONCE in the collection layout, so every team / player / set / series /
// edition / character / pack page gets it; the shared entity `Section` tags
// itself.
//
// It DISCOVERS sections rather than listing them: every section that opts in
// carries `id` + `data-jump-section="<label>"`. Several stream in late
// (Suspense) or render nothing for a given page, so a hard-coded list would
// link to sections that are not there. A MutationObserver picks up streamed
// sections; a section with no height (rendered empty) is skipped. The layout
// persists across client navigations, so it re-collects on every pathname.
// Fewer than MIN_SECTIONS → nothing renders (a short page needs no jump row).

import { useEffect, useState } from "react"
import { usePathname } from "next/navigation"

export const MIN_SECTIONS = 3

type Entry = { id: string; label: string }

function collect(): Entry[] {
  const seen = new Set<string>()
  return Array.from(document.querySelectorAll<HTMLElement>("[data-jump-section]"))
    .filter((el) => el.id && el.offsetHeight > 0 && !seen.has(el.id) && (seen.add(el.id), true))
    .map((el) => ({ id: el.id, label: el.dataset.jumpSection ?? el.id }))
}

function same(a: Entry[], b: Entry[]) {
  return a.length === b.length && a.every((e, i) => e.id === b[i].id && e.label === b[i].label)
}

export default function SectionJumpNav() {
  const [entries, setEntries] = useState<Entry[]>([])
  const pathname = usePathname()

  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null
    const refresh = () => setEntries((prev) => {
      const next = collect()
      return same(prev, next) ? prev : next
    })
    refresh()
    const mo = new MutationObserver(() => {
      if (t) clearTimeout(t)
      t = setTimeout(refresh, 150)
    })
    mo.observe(document.body, { childList: true, subtree: true })
    // Streamed sections land within seconds; stop watching after that.
    const stop = setTimeout(() => mo.disconnect(), 20000)
    return () => { mo.disconnect(); clearTimeout(stop); if (t) clearTimeout(t) }
  }, [pathname])

  if (entries.length < MIN_SECTIONS) return null

  return (
    <nav
      aria-label="Jump to section"
      data-testid="section-jump-nav"
      style={{
        position: "sticky",
        top: 57, // GlobalSiteHeader height (measured 2026-11-28, phone and desktop)
        zIndex: 90,
        margin: "0 -4px",
        padding: "8px 4px",
        background: "var(--rpc-header-bg)",
        borderBottom: "1px solid var(--rpc-border-subtle)",
        display: "flex",
        gap: 6,
        overflowX: "auto",
        scrollbarWidth: "none",
        WebkitOverflowScrolling: "touch",
      }}
    >
      {entries.map((e) => (
        <a
          key={e.id}
          href={`#${e.id}`}
          className="rpc-chip"
          style={{ whiteSpace: "nowrap", textDecoration: "none", flexShrink: 0 }}
        >
          {e.label}
        </a>
      ))}
    </nav>
  )
}
