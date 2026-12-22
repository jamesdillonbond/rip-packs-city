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
//
// ?id=<product uuid> (2026-12-21 evening): the card for one product page (/sealed/<id>) — its picture, name, market
// price, MSRP and % vs MSRP (only when verified, released and fresh: the page's own summary), the 30-day move and a
// line of its price reads. Gated exactly like the page (switch on, game launched, board type); anything else, or any
// failed read, falls back to the board card above — never a product card with a blank or $0 figure.

import { ImageResponse } from "next/og"
import { brandFonts, brandFamilies, OG_CACHE_HEADERS } from "@/lib/og/brand-fonts"
import { FALLBACK_RED } from "@/lib/og/entity-card"
import { fetchSealedLaunchStatusCached, fetchSealedPublicBoardCached, isSealedBoardPublic, type SealedPublicRow } from "@/lib/sealed/public-board"
import { topAboveMsrp, type SealedTopRow } from "@/lib/sealed/public-board-shape"
import { SEALED_GAME_LABEL, type SealedGame } from "@/lib/sealed/release-alert"
import { PRODUCT_TYPE_LABEL, PUBLIC_PRODUCT_TYPES } from "@/lib/sealed/public-board-shape"
import { fetchSealedProductPage, isSealedProductId, largerImage, sealedOgLine, type SealedProductPage } from "@/lib/sealed/product-history"
import { ogImageDataUri } from "@/lib/og/img-data"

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

type ProductOk = Extract<SealedProductPage, { ok: true }>

async function readProduct(id: string): Promise<ProductOk | null> {
  if (!isSealedBoardPublic() || !isSealedProductId(id)) return null
  try {
    const [status, page] = await Promise.all([fetchSealedLaunchStatusCached(), fetchSealedProductPage(id)])
    if (!status.ok || !page.ok) return null
    if (!(status.launched as string[]).includes(page.product.game)) return null
    if (!(PUBLIC_PRODUCT_TYPES as readonly string[]).includes(page.product.product_type)) return null
    if (!page.summary.latest) return null
    return page
  } catch {
    return null
  }
}

function money(n: number): string {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function signed(v: number): string {
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`
}

async function productCard(page: ProductOk) {
  const { product: p, summary: s, points } = page
  const [fonts, img] = await Promise.all([brandFonts(), ogImageDataUri(largerImage(p.image_url), { optimize: false, timeoutMs: 3000 })])
  const fam = brandFamilies(fonts)
  const latest = s.latest!
  const line = sealedOgLine(points, 640, 150)
  const game = SEALED_GAME_LABEL[p.game as SealedGame] ?? "Sealed"
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#0D0D0D", color: "#F1F1F1", padding: 56, fontFamily: fam.display }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
          <div style={{ fontSize: 18, letterSpacing: 6, color: FALLBACK_RED, textTransform: "uppercase", display: "flex" }}>{`RIP PACKS CITY · ${game} SEALED`}</div>
          <div style={{ fontSize: 18, color: "rgba(255,255,255,0.55)", display: "flex", fontFamily: fam.mono }}>{PRODUCT_TYPE_LABEL[p.product_type] ?? "Sealed"}</div>
        </div>
        <div style={{ display: "flex", gap: 40, marginTop: 28, flex: 1 }}>
          {img ? (
            <div style={{ width: 300, height: 400, display: "flex", alignItems: "center", justifyContent: "center", background: "#161616", borderRadius: 16, flexShrink: 0 }}>
              {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
              <img src={img} width={270} height={370} style={{ objectFit: "contain" }} />
            </div>
          ) : null}
          <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 52, fontWeight: 900, lineHeight: 1.04, textTransform: "uppercase", display: "flex" }}>{clamp(p.name, 70)}</div>
            <div style={{ marginTop: 10, fontSize: 22, color: "rgba(255,255,255,0.65)", display: "flex", fontFamily: fam.mono }}>{clamp(p.set, 60)}</div>
            <div style={{ display: "flex", gap: 36, marginTop: 26, fontFamily: fam.mono }}>
              <div style={{ display: "flex", flexDirection: "column" }}>
                <div style={{ fontSize: 16, letterSpacing: 3, color: "rgba(255,255,255,0.55)", display: "flex" }}>MARKET</div>
                <div style={{ fontSize: 46, fontFamily: fam.display, fontWeight: 900, display: "flex" }}>{money(latest.market)}</div>
              </div>
              {p.msrp_usd != null && !s.preorder ? (
                <div style={{ display: "flex", flexDirection: "column" }}>
                  <div style={{ fontSize: 16, letterSpacing: 3, color: "rgba(255,255,255,0.55)", display: "flex" }}>MSRP</div>
                  <div style={{ fontSize: 46, fontFamily: fam.display, fontWeight: 900, display: "flex" }}>{money(p.msrp_usd)}</div>
                </div>
              ) : null}
              {s.vs_msrp_pct != null ? (
                <div style={{ display: "flex", flexDirection: "column" }}>
                  <div style={{ fontSize: 16, letterSpacing: 3, color: "rgba(255,255,255,0.55)", display: "flex" }}>VS MSRP</div>
                  <div style={{ fontSize: 46, fontFamily: fam.display, fontWeight: 900, color: FALLBACK_RED, display: "flex" }}>{signed(s.vs_msrp_pct)}</div>
                </div>
              ) : s.change.d30 != null ? (
                <div style={{ display: "flex", flexDirection: "column" }}>
                  <div style={{ fontSize: 16, letterSpacing: 3, color: "rgba(255,255,255,0.55)", display: "flex" }}>30 DAYS</div>
                  <div style={{ fontSize: 46, fontFamily: fam.display, fontWeight: 900, display: "flex" }}>{signed(s.change.d30)}</div>
                </div>
              ) : null}
            </div>
            {line ? (
              <svg width={640} height={150} viewBox="0 0 640 150" style={{ marginTop: 22 }}>
                <polyline points={line} fill="none" stroke={FALLBACK_RED} strokeWidth={4} strokeLinejoin="round" strokeLinecap="round" />
              </svg>
            ) : null}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 18, color: "rgba(255,255,255,0.55)", borderTop: `3px solid ${FALLBACK_RED}`, paddingTop: 18, fontFamily: fam.mono }}>
          <div style={{ display: "flex" }}>{`TCGplayer market price via TCGCSV · read ${latest.d}`}</div>
          <div style={{ display: "flex" }}>rippackscity.com/sealed</div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, ...(fonts ? { fonts } : {}), headers: OG_CACHE_HEADERS },
  )
}

export async function GET(req?: Request) {
  const id = req ? new URL(req.url).searchParams.get("id") : null
  if (id) {
    const page = await readProduct(id)
    if (page) return productCard(page)
  }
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
