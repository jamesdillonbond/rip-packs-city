// app/api/og/sealed/route.tsx
//
// Open Graph card for /sealed (2026-12-21, launch day; Trevor: "Keep going"). 1200×630 PNG: the board's name,
// the games on it, and the three products trading furthest above their launch price across those games,
// with the date of the price read. Replaces the generic /api/og/default card the page launched with.
//
// HONESTY: the rows come from the same gated readers as the page (fetchSealedLaunchStatus +
// fetchSealedPublicBoard). Board not public, no game launched, or ANY read failed → the card renders its
// TEXT-ONLY version (name, description, URL) and prints no figure — never a "0 products" or "$0" card.
// An MSRP reaches a row only when its source is verified (shapeSealedRow), so every "% vs MSRP" here has one.

import { ImageResponse } from "next/og"
import { brandFonts, brandFamilies, OG_CACHE_HEADERS } from "@/lib/og/brand-fonts"
import { FALLBACK_RED } from "@/lib/og/entity-card"
import { fetchSealedLaunchStatusCached, fetchSealedPublicBoardCached, isSealedBoardPublic, type SealedPublicRow } from "@/lib/sealed/public-board"
import { topAboveMsrp, type SealedTopRow } from "@/lib/sealed/public-board-shape"
import { SEALED_GAME_LABEL, type SealedGame } from "@/lib/sealed/release-alert"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

function usd(n: number): string {
  return `$${Math.round(n).toLocaleString("en-US")}`
}

function clamp(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

async function readTop(): Promise<{ games: SealedGame[]; top: SealedTopRow[]; pricedOn: string | null } | null> {
  if (!isSealedBoardPublic()) return null
  try {
    const status = await fetchSealedLaunchStatusCached()
    if (!status.ok || status.launched.length === 0) return null
    const boards: Array<{ game: SealedGame; rows: SealedPublicRow[] }> = []
    let pricedOn: string | null = null
    for (const g of status.launched) {
      const b = await fetchSealedPublicBoardCached(g)
      if (!b.ok) return null
      boards.push({ game: g, rows: b.rows })
      if (b.pricedOn && (!pricedOn || b.pricedOn > pricedOn)) pricedOn = b.pricedOn
    }
    return { games: status.launched, top: topAboveMsrp(boards), pricedOn }
  } catch {
    return null
  }
}

export async function GET() {
  const [fonts, data] = await Promise.all([brandFonts(), readTop()])
  const fam = brandFamilies(fonts)
  const games = data?.games.map((g) => SEALED_GAME_LABEL[g]).join(" · ") ?? "Trading card games"
  const rows = data?.top ?? []

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#0D0D0D", color: "#F1F1F1", padding: 60, fontFamily: fam.display }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
          <div style={{ fontSize: 18, letterSpacing: 6, color: FALLBACK_RED, textTransform: "uppercase", display: "flex" }}>RIP PACKS CITY · SEALED</div>
          <div style={{ fontSize: 18, color: "rgba(255,255,255,0.55)", display: "flex", fontFamily: fam.mono }}>Free · No signup · Read nightly</div>
        </div>

        <div style={{ marginTop: 30, fontSize: 80, fontWeight: 900, letterSpacing: 1, lineHeight: 1.02, display: "flex", textTransform: "uppercase" }}>
          Sealed: market vs MSRP
        </div>
        <div style={{ marginTop: 14, fontSize: 26, color: "rgba(255,255,255,0.72)", display: "flex", fontFamily: fam.mono }}>{games}</div>

        {rows.length > 0 ? (
          <div style={{ marginTop: 34, display: "flex", flexDirection: "column", gap: 14 }}>
            {rows.map(({ game, row }) => (
              <div key={row.product_id} style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 24, fontFamily: fam.mono, fontSize: 26 }}>
                <div style={{ display: "flex", color: "#F1F1F1" }}>{clamp(`${row.name} · ${SEALED_GAME_LABEL[game]}`, 52)}</div>
                <div style={{ display: "flex", gap: 18 }}>
                  <div style={{ display: "flex" }}>{usd(row.market_usd)}</div>
                  <div style={{ display: "flex", color: FALLBACK_RED }}>+{Math.round(row.spread_pct as number)}% vs MSRP</div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ marginTop: 34, fontSize: 26, color: "rgba(255,255,255,0.72)", lineHeight: 1.35, display: "flex", maxWidth: 1040, fontFamily: fam.mono }}>
            Booster boxes, Elite Trainer Boxes and bundles: today&apos;s market price against the launch price, and how it has moved.
          </div>
        )}

        <div style={{ flex: 1 }} />

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 18, color: "rgba(255,255,255,0.55)", borderTop: `3px solid ${FALLBACK_RED}`, paddingTop: 20, fontFamily: fam.mono }}>
          <div style={{ display: "flex" }}>{data?.pricedOn ? `TCGplayer market price via TCGCSV · read ${data.pricedOn}` : "TCGplayer market price via TCGCSV"}</div>
          <div style={{ display: "flex" }}>rippackscity.com/sealed</div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, ...(fonts ? { fonts } : {}), headers: OG_CACHE_HEADERS },
  )
}
