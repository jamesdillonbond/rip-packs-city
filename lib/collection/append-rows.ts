// lib/collection/append-rows.ts
//
// Append a fetched page of binder rows without duplicating a Moment.
//
// ⛔ 2026-11-29 (Trevor, mobile screenshot: a LOCKED Wembanyama card under the
// "Unlocked" filter, showing "×2 (2🔒)" for a Moment he holds once). The
// collection page loaded page 1 at limit 50, then the mobile auto-paginator
// asked for page 2 at limit 25 — the API pages by OFFSET ((page-1)*limit), so
// that "page 2" was rows 26-50 again. Every mobile binder carried 25 doubled
// Moments: the held count doubled, and two cards shared one React key, so when
// a filter removed both React could leave a stale card on screen. The limits
// now match; this guard makes any future overlap (a re-sort between pages,
// two loaders racing) drop the repeat instead of rendering it.

import type { MomentRow } from "@/lib/collection/types"

export function appendUniqueRows(prev: MomentRow[], next: MomentRow[]): MomentRow[] {
  const seen = new Set<string>()
  for (const r of prev) seen.add(String(r.momentId))
  const add: MomentRow[] = []
  for (const r of next) {
    const k = String(r.momentId)
    if (seen.has(k)) continue
    seen.add(k)
    add.push(r)
  }
  return add.length ? prev.concat(add) : prev
}
