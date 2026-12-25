"use client"

// components/FooterLinkGroup.tsx
//
// One column of footer links that folds on a phone (2026-12-25, phone design pass).
//
// The footer lists every public page of every job group, the Insights boards and each
// collection: about 60 links. On a desktop that is six short columns. At phone width the
// columns stack into one, and each link is a 44 px row, so the footer measured about
// 2,800 px (more than three screens) under every page of the site, the home page and
// every search landing included.
//
// At 640 px and under each column is a button that opens its own list; above that the
// button is not drawn and the list always is. The links are in the server HTML either
// way, closed or open, so a crawler and a screen reader's link list see all of them.

import { useId, useState, type ReactNode } from "react"

export default function FooterLinkGroup({
  label,
  groupId,
  children,
}: {
  label: string
  /** The IA group this column renders, when it is one (component-SiteFooter reads it). */
  groupId?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  return (
    <div className="rpc-footer-group" data-ia-footer-group={groupId} data-open={open ? "true" : "false"}>
      <div className="rpc-footer-group-label">{label}</div>
      <button
        type="button"
        className="rpc-footer-group-toggle"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((o) => !o)}
      >
        <span>{label}</span>
        <span aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      <div id={listId} className="rpc-footer-group-links">
        {children}
      </div>
    </div>
  )
}
