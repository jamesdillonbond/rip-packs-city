// components/panini/PaniniLeagueStrip.tsx
//
// Two rows of plain links (2026-12-24): every Panini league / brand beside the one you are on, and the tabs that
// open already filtered to it. ⛔ The word "property" never renders (it is in the URL only). prefetch off, as every
// league-page link (__tests__/league-page-links-do-not-prefetch.test.ts).

import Link from "next/link"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import { SCOPED_TABS, scopedTabHref, sortLeagues } from "@/lib/panini/catalogue"

export interface LeagueStripItem {
  slug: string
  name: string
  products: number
  volume30: number | null
}

export default function PaniniLeagueStrip({ collection, leagues, current }: { collection: string; leagues: LeagueStripItem[]; current: string }) {
  if (leagues.length < 2) return null
  // The current one leads, so it is on screen without scrolling; the rest keep the order used everywhere.
  const ordered = sortLeagues(leagues)
  const list = [...ordered.filter((l) => l.slug === current), ...ordered.filter((l) => l.slug !== current)]
  return (
    <nav aria-label="Panini leagues and brands" data-testid="panini-league-strip" style={{ marginBottom: 12 }}>
      <div className="rpc-scroll-x rpc-pillrow" {...scrollRegion("Panini leagues and brands")}>
        {list.map((l) => (
          <Link key={l.slug} prefetch={false} href={`/${collection}/property/${encodeURIComponent(l.slug)}`} aria-current={l.slug === current ? "page" : undefined} className="rpc-pill">
            {l.name}
          </Link>
        ))}
      </div>
    </nav>
  )
}

export function PaniniScopedTabs({ collection, league, name, onNavigate }: { collection: string; league: string; name: string; onNavigate?: () => void }) {
  return (
    <div className="rpc-pillrow rpc-pillrow--wrap" role="group" aria-label={`${name} in each tab`} data-testid="panini-scoped-tabs">
      {SCOPED_TABS.map((t) => (
        <Link key={t.tab} prefetch={false} href={scopedTabHref(collection, t.tab, league)} onClick={onNavigate} className="rpc-pill" aria-label={`${t.label}, ${name} only`}>
          {t.label} →
        </Link>
      ))}
    </div>
  )
}
