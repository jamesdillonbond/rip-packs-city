// app/players/[slug]/layout.tsx
//
// Existence gate and one-collection redirect for the player hub (2026-12-26).
//
// This segment ships a loading.tsx, so Next flushes the shell (committing a 200) before
// the page body runs. While the page was ISR that did not show: the document was finished
// before its status went out. Rendered per request, the page's own notFound() would be a
// soft 404 and its redirect() a 200 with a client hop. A layout is awaited before the
// first flush, so the real 404 / 307 is committed here and the skeleton is kept. Same
// shape as the entity segments: lib/entity-detail-gate.ts.
//
// Same cache()'d read the page makes, so no extra round trip. A FAILED read passes
// through: the page renders "unavailable", never a 404.

import { notFound, redirect } from "next/navigation"
import { fetchPlayerHubOnce, parsePlayerHubSlug, routableEntries } from "@/lib/player-hub"
import { playerPagePath } from "@/lib/player-route"

interface LayoutProps {
  children: React.ReactNode
  params: Promise<{ slug: string }>
}

export default async function PlayerHubSegmentLayout({ children, params }: LayoutProps) {
  const slug = parsePlayerHubSlug((await params).slug)
  if (!slug) notFound()

  const { hub, ok } = await fetchPlayerHubOnce(slug)
  if (!ok) return <>{children}</>
  if (!hub) notFound()

  const routable = routableEntries(hub)
  if (routable.length === 0) notFound()
  if (routable.length === 1) {
    redirect(playerPagePath(routable[0].collection.urlSlug, routable[0].entry.player_slug))
  }
  return <>{children}</>
}
