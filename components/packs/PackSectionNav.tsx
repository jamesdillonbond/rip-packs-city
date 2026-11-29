"use client"

// components/packs/PackSectionNav.tsx
// 2026-11-28 (Trevor, on a phone): the pack page runs ~9,000px on a phone and
// sections below a long list were easy to miss. This is a sticky row of jump
// links under the site header, one per section on the page.
//
// It DISCOVERS sections rather than listing them: every section that opts in
// carries `id` + `data-pack-section="<label>"`. Several of them stream in late
// (Suspense) or render nothing for a given pack, so a hard-coded list would
// link to sections that are not there. A MutationObserver picks up streamed
// sections; a section with no height (rendered empty) is skipped.

import { useEffect, useState } from "react"

type Entry = { id: string; label: string }

function collect(): Entry[] {
  return Array.from(document.querySelectorAll<HTMLElement>("[data-pack-section]"))
    .filter((el) => el.id && el.offsetHeight > 0)
    .map((el) => ({ id: el.id, label: el.dataset.packSection ?? el.id }))
}

function same(a: Entry[], b: Entry[]) {
  return a.length === b.length && a.every((e, i) => e.id === b[i].id && e.label === b[i].label)
}

export default function PackSectionNav() {
  const [entries, setEntries] = useState<Entry[]>([])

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
  }, [])

  if (entries.length < 2) return null

  return (
    <nav
      aria-label="Jump to section"
      data-testid="pack-section-nav"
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
