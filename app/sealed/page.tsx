import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { OG_INHERITED } from "@/lib/seo"
import SealedPublicBoard from "@/components/sealed/SealedPublicBoard"
import { fetchSealedPublicBoard, isSealedBoardPublic, parseSealedGame } from "@/lib/sealed/public-board"
import { SEALED_GAME_LABEL } from "@/lib/sealed/release-alert"

// /sealed — physical sealed product (booster boxes, Elite Trainer Boxes, bundles…) for Pokémon,
// One Piece, Lorcana, Riftbound and Magic: today's market price, the MSRP where we hold one, and
// how prices have moved. Built 2026-12-20; OFF (404) until SEALED_BOARD_PUBLIC=1, which waits on
// Trevor's OK to show TCGplayer prices publicly (docs/physical/product-ideas-2026-12-20.md).

export const dynamic = "force-dynamic"

const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

export async function generateMetadata(props: { searchParams: Promise<{ game?: string }> }): Promise<Metadata> {
  if (!isSealedBoardPublic()) return { robots: { index: false, follow: false } }
  const game = parseSealedGame((await props.searchParams).game)
  const title = `${SEALED_GAME_LABEL[game]} sealed product prices vs MSRP`
  const description = `Booster boxes, Elite Trainer Boxes and bundles: today's market price, the launch price and how it has moved, read nightly.`
  return {
    title,
    description,
    alternates: { canonical: `${SITE}/sealed` },
    openGraph: { ...OG_INHERITED, title, description, url: `${SITE}/sealed`, siteName: "Rip Packs City", type: "website", images: [{ url: `${SITE}/api/og/default`, width: 1200, height: 630, alt: "Rip Packs City" }] },
  }
}

export default async function SealedPage(props: { searchParams: Promise<{ game?: string }> }) {
  if (!isSealedBoardPublic()) notFound()
  const game = parseSealedGame((await props.searchParams).game)
  const board = await fetchSealedPublicBoard(game)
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
      <SealedPublicBoard board={board} basePath="/sealed" />
    </main>
  )
}
