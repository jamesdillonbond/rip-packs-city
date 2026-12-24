// components/panini/PaniniTiles.tsx
//
// The two Panini art tiles (2026-12-24): a PRODUCT (its highest-FMV card as the cover) and a CARD. One link per
// tile, prefetch off (a shelf of ISR pages must not regenerate each on sight: topics isr-link-prefetch-storm).
// The art is decorative — the title beside it names the subject — so its alt is empty. Server- and client-safe.
// Counts are cards RPC has seen; sales are those on record; no FMV tier.

import Link from "next/link"
import type { ReactNode } from "react"
import { fmtCount, fmtUsd } from "@/components/entity/_shared"
import { paniniTileArt } from "@/lib/panini/tile-art"
import { paniniProductHref } from "@/lib/panini/product-url"
import type { CatalogueProduct } from "@/lib/panini/catalogue"

function ArtTile({ href, art, eyebrow, title, children, testId, current }: { href: string; art: string | null; eyebrow: string | null; title: string; children: ReactNode; testId?: string; current?: boolean }) {
  const img = paniniTileArt(art)
  return (
    <Link href={href} prefetch={false} className="rpc-card rpc-ptile" data-testid={testId} aria-current={current ? "page" : undefined}>
      <span className="rpc-ptile-art" aria-hidden="true">
        {img ? (
          // eslint-disable-next-line @next/next/no-img-element -- already routed through the optimizer at tile size
          <img src={img.src} srcSet={img.srcSet} sizes="(max-width: 640px) 120px, 170px" alt="" loading="lazy" decoding="async" />
        ) : null}
      </span>
      <span className="rpc-ptile-body">
        {eyebrow ? <span className="rpc-mono rpc-ptile-eyebrow">{eyebrow}</span> : null}
        <span className="rpc-ptile-title">{title}</span>
        <span className="rpc-mono rpc-ptile-meta">{children}</span>
      </span>
    </Link>
  )
}

/**
 * `league` adds the league to the eyebrow (off where the shelf is already headed by it); `note` replaces the sales
 * line; `dense` (a shelf) leaves the FMV total to the grids, so a phone tile stays two lines under its title.
 */
export function PaniniProductTile({ collection, product: p, league, note, dense = false }: { collection: string; product: CatalogueProduct; league?: string | null; note?: string | null; dense?: boolean }) {
  return (
    <ArtTile
      href={paniniProductHref(collection, p.slug)}
      art={p.cover}
      eyebrow={[p.season, league].filter(Boolean).join(" · ") || null}
      title={p.short}
      testId={`panini-product-tile-${p.slug}`}
    >
      {fmtCount(p.editions)} {p.editions === 1 ? "card" : "cards"}
      {!dense && p.fmv != null ? ` · ${fmtUsd(p.fmv)} FMV` : ""}
      <br />
      {note ?? (p.sales30 > 0 ? `${fmtCount(p.sales30)} sold · 30d` : "none sold · 30d")}
    </ArtTile>
  )
}

export interface PaniniCardTileData {
  external_id: string
  player_name: string | null
  parallel: string | null
  mint_cap: number | null
  thumbnail_url: string | null
  fmv_usd: number | null
  low_ask_usd: number | null
}

/** `flag` replaces the FMV line ("You have it" on a challenge). */
export function PaniniCardTile({ collection, card: e, flag }: { collection: string; card: PaniniCardTileData; flag?: string | null }) {
  return (
    <ArtTile
      href={`/${collection}/edition/${encodeURIComponent(e.external_id)}`}
      art={e.thumbnail_url}
      eyebrow={[e.parallel, e.mint_cap ? `/${e.mint_cap}` : null].filter(Boolean).join(" ") || null}
      title={e.player_name ?? e.external_id}
    >
      {flag ? <b style={{ color: "var(--rpc-text-primary)" }}>{flag}</b> : <>FMV {fmtUsd(e.fmv_usd)}</>}
      <br />
      {e.low_ask_usd != null ? `Ask ${fmtUsd(e.low_ask_usd)}` : "not listed"}
    </ArtTile>
  )
}
