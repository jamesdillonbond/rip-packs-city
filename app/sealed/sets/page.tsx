import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { cache } from "react"
import { OG_INHERITED, TWITTER_INHERITED } from "@/lib/seo"
import { fetchSealedLaunchStatusCached, isSealedBoardPublic } from "@/lib/sealed/public-board"
import { fetchSealedSetsCached } from "@/lib/sealed/sets-index"
import { TCGPLAYER_CREDIT } from "@/lib/physical/price-credit"
import { SEALED_DISCLOSURE } from "@/lib/sealed/public-board-shape"
import { SEALED_GAME_LABEL, type SealedGame } from "@/lib/sealed/release-alert"

// /sealed/sets (2026-12-21, Trevor: "Keep going"): every set of a launched game with a priced sealed product, newest
// release first, each linking to its /sealed/set/<id> page. Gated like the board (switch on, a launched game; else 404).
// A failed read says so, never an empty list.

export const dynamic = "force-dynamic"

const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

const launchStatus = cache(() => fetchSealedLaunchStatusCached())

async function pickGame(raw: string | undefined): Promise<{ game: SealedGame; launched: SealedGame[] } | null> {
  if (!isSealedBoardPublic()) return null
  const status = await launchStatus()
  if (!status.ok || status.launched.length === 0) return null
  const game = raw && (status.launched as string[]).includes(raw) ? (raw as SealedGame) : status.launched[0]
  return { game, launched: status.launched }
}

export async function generateMetadata(props: { searchParams: Promise<{ game?: string }> }): Promise<Metadata> {
  const picked = await pickGame((await props.searchParams).game)
  if (!picked) return { robots: { index: false, follow: false } }
  const { game, launched } = picked
  const url = game === launched[0] ? `${SITE}/sealed/sets` : `${SITE}/sealed/sets?game=${game}`
  const title = `${SEALED_GAME_LABEL[game]} sealed prices by set`
  const description = `Every ${SEALED_GAME_LABEL[game]} set with sealed product on the market — booster boxes, Elite Trainer Boxes, bundles — newest first, each with today's prices against MSRP.`
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { ...OG_INHERITED, title, description, url, siteName: "Rip Packs City", type: "website", images: [{ url: `${SITE}/api/og/sealed`, width: 1200, height: 630, alt: "Sealed: market vs MSRP — Rip Packs City" }] },
    twitter: { ...TWITTER_INHERITED, title, description, images: [`${SITE}/api/og/sealed`] },
  }
}

const muted: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-muted)" }
// The board's chip style (components/sealed/SealedPublicBoard.tsx is a client module, so it is mirrored, not imported).
const chip = (on: boolean): React.CSSProperties => ({
  display: "inline-flex", alignItems: "center", minHeight: 44, padding: "0 14px", borderRadius: 999, flexShrink: 0, whiteSpace: "nowrap",
  border: `1px solid ${on ? "var(--rpc-red)" : "var(--rpc-border)"}`, background: on ? "var(--rpc-red-fill)" : "transparent",
  // brand-exception: white label on the red fill — theme-independent
  color: on ? "#fff" : "var(--rpc-text-secondary)", fontFamily: "var(--font-mono)", fontSize: 12, textDecoration: "none",
})

function usd(v: number | null): string {
  if (v == null) return "—"
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export default async function SealedSetsRoute(props: { searchParams: Promise<{ game?: string }> }) {
  const picked = await pickGame((await props.searchParams).game)
  if (!picked) notFound()
  const { game, launched } = picked
  const idx = await fetchSealedSetsCached(game)
  return (
    <main style={{ maxWidth: 960, margin: "0 auto", padding: "32px 16px 80px" }}>
      <Link href={`/sealed?game=${game}`} style={{ ...muted, color: "var(--rpc-text-secondary)", textDecoration: "none", display: "inline-flex", alignItems: "center", minHeight: 44 }}>← {SEALED_GAME_LABEL[game]} sealed board</Link>
      <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(26px, 5vw, 40px)", textTransform: "uppercase", margin: "6px 0 10px", lineHeight: 1.02 }}>
        {SEALED_GAME_LABEL[game]} sealed by set
      </h1>
      <nav aria-label="Game" style={{ display: "flex", gap: 6, overflowX: "auto", marginBottom: 16, paddingBottom: 2 }}>
        {launched.map((g) => (
          <Link key={g} href={`/sealed/sets?game=${g}`} aria-current={g === game ? "page" : undefined} style={chip(g === game)}>{SEALED_GAME_LABEL[g]}</Link>
        ))}
      </nav>
      {!idx.ok ? (
        <p data-testid="sealed-sets-unavailable" style={muted}>Couldn&apos;t load the sets just now. That says nothing about the market — reload to try again.</p>
      ) : idx.sets.length === 0 ? (
        <p data-testid="sealed-sets-none" style={muted}>No {SEALED_GAME_LABEL[game]} set has a sealed product priced at $5 or more in the last few days.</p>
      ) : (
        <>
          <p style={{ ...muted, margin: "0 0 10px" }}>{idx.sets.length} sets, newest release first. A set is listed when a booster box, Elite Trainer Box, bundle or other sealed product of it has a recent TCGplayer market price.</p>
          <ul data-testid="sealed-sets-rows" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {idx.sets.map((s) => (
              <li key={s.group_id} style={{ borderTop: "1px solid var(--rpc-border-subtle)" }}>
                <Link href={`/sealed/set/${s.group_id}`} prefetch={false} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 2px", minHeight: 44, textDecoration: "none", color: "var(--rpc-text-secondary)" }}>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: "block", color: "var(--rpc-text-primary)", fontSize: 14, lineHeight: 1.3 }}>{s.name}</span>
                    <span style={{ ...muted, fontSize: 11 }}>{s.released_on ? `${s.released_on} · ` : ""}{s.products} product{s.products === 1 ? "" : "s"}{s.with_msrp ? ` · ${s.with_msrp} with MSRP` : ""}</span>
                  </span>
                  <span style={{ textAlign: "right", fontFamily: "var(--font-mono)", fontSize: 12, flexShrink: 0 }}>
                    <span style={{ display: "block", color: "var(--rpc-text-primary)" }}>{usd(s.top_market)}</span>
                    <span style={{ ...muted, fontSize: 11 }}>top price</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <p style={{ ...muted, marginTop: 16, fontSize: 11 }}>Prices are TCGplayer&apos;s market price, via TCGCSV, read nightly. Not advice to buy or sell. {SEALED_DISCLOSURE} {TCGPLAYER_CREDIT}</p>
    </main>
  )
}
