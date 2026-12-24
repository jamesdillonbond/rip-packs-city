import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { cache } from "react"
import { OG_INHERITED, TWITTER_INHERITED } from "@/lib/seo"
import SealedPublicBoard from "@/components/sealed/SealedPublicBoard"
import { PUBLIC_PRODUCT_TYPES, SEALED_SORT_KEYS, cleanSealedQuery, type SealedSort } from "@/lib/sealed/public-board-shape"
import { fetchSealedLaunchStatusCached, fetchSealedPublicBoardCached, isSealedBoardPublic } from "@/lib/sealed/public-board"
import { SEALED_GAME_LABEL, type SealedGame } from "@/lib/sealed/release-alert"

// /sealed — physical sealed product (booster boxes, Elite Trainer Boxes, bundles…) for each game that meets
// the launch bar (Pokémon since 2026-12-21 evening, One Piece, Lorcana, Riftbound, Magic): today's market price, the MSRP where we hold one, and
// how prices have moved. Built 2026-12-20; OFF (404) until SEALED_BOARD_PUBLIC=1, which waits on
// Trevor's OK to show TCGplayer prices publicly (docs/physical/product-ideas-2026-12-20.md).
// Even when on, a game is shown only once it clears the launch bar (a verified MSRP on >= 75% of its
// boxes, ETBs and bundles from the last 24 months — decided 2026-12-20 under Trevor's delegation).
// No game clears it, or the coverage read fails → 404 (fail closed).

export const dynamic = "force-dynamic"

const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const launchStatus = cache(() => fetchSealedLaunchStatusCached())

/** The game to show: the requested one if it is launched, else the first launched game; null if none. */
async function pickGame(raw: string | undefined): Promise<{ game: SealedGame; launched: SealedGame[] } | null> {
  const status = await launchStatus()
  if (!status.ok || status.launched.length === 0) return null
  const game = raw && (status.launched as string[]).includes(raw) ? (raw as SealedGame) : status.launched[0]
  return { game, launched: status.launched }
}

export async function generateMetadata(props: { searchParams: Promise<{ game?: string }> }): Promise<Metadata> {
  if (!isSealedBoardPublic()) return { robots: { index: false, follow: false } }
  const picked = await pickGame((await props.searchParams).game)
  if (!picked) return { robots: { index: false, follow: false } }
  const { game, launched } = picked
  // Each game is its own page (its own title and rows), so a non-default game is its own canonical; the view and
  // type params (?sort=, ?type=) are re-orderings of the same products and stay stripped.
  const url = game === launched[0] ? `${SITE}/sealed` : `${SITE}/sealed?game=${game}`
  const title = `${SEALED_GAME_LABEL[game]} sealed product prices vs MSRP`
  // The game is named (2026-12-23): every game's board carried this description word for word.
  const description = `${SEALED_GAME_LABEL[game]} booster boxes, bundles and other sealed products: today's market price, the launch price and how it has moved, read nightly.`
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { ...OG_INHERITED, title, description, url, siteName: "Rip Packs City", type: "website", images: [{ url: `${SITE}/api/og/sealed`, width: 1200, height: 630, alt: "Sealed: market vs MSRP — Rip Packs City" }] },
    twitter: { ...TWITTER_INHERITED, title, description, images: [`${SITE}/api/og/sealed`] },
  }
}

export default async function SealedPage(props: { searchParams: Promise<{ game?: string; sort?: string; type?: string; q?: string }> }) {
  if (!isSealedBoardPublic()) notFound()
  const sp = await props.searchParams
  const initialSort: SealedSort = (SEALED_SORT_KEYS as readonly string[]).includes(String(sp.sort)) ? (sp.sort as SealedSort) : "spread"
  const picked = await pickGame(sp.game)
  if (!picked) notFound()
  const { game, launched } = picked
  const type = (PUBLIC_PRODUCT_TYPES as readonly string[]).includes(String(sp.type)) ? String(sp.type) : null
  const query = cleanSealedQuery(sp.q)
  const board = await fetchSealedPublicBoardCached(game, { view: initialSort, type, query })
  return (
    <main style={{ maxWidth: 960, margin: "0 auto", padding: "32px 16px 80px" }}>
      <div className="rpc-label" style={{ color: "var(--rpc-red-text)", letterSpacing: "0.12em", fontSize: 11 }}>SEALED PRODUCT</div>
      <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(28px, 5vw, 44px)", textTransform: "uppercase", margin: "6px 0 10px", lineHeight: 1.02 }}>
        Sealed: market vs MSRP
      </h1>
      <p style={{ color: "var(--rpc-text-secondary)", maxWidth: 720, fontSize: 15, lineHeight: 1.5, marginBottom: 18 }}>
        What booster boxes, Elite Trainer Boxes and bundles sell for today, against their launch price where we hold one, and how
        the price has moved over our own nightly reads.
      </p>
      <p style={{ margin: "-8px 0 14px" }}>
        <Link href={game === launched[0] ? "/sealed/sets" : `/sealed/sets?game=${game}`} style={{ fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-secondary)", display: "inline-flex", alignItems: "center", minHeight: 44 }}>Browse {SEALED_GAME_LABEL[game]} by set →</Link>
      </p>
      <SealedPublicBoard key={`${game}:${initialSort}:${type ?? "all"}:${query ?? ""}`} board={board} basePath="/sealed" games={launched} initialSort={initialSort} />
    </main>
  )
}
