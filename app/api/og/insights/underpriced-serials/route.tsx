// app/api/og/insights/underpriced-serials/route.tsx
//
// Open Graph card for /insights/underpriced-serials. 1200x630 PNG rendered
// server-side via next/og. Surfaces the biggest live discounts so the Twitter /
// iMessage / Slack preview is data-rich rather than a logo + tagline. Falls back
// to a generic card if the board is empty. The hardcoded #E03A2F is the
// documented universal Satori exception all insights OG routes share (Satori
// can't resolve CSS vars).

import { ImageResponse } from "next/og"
import { NextRequest } from "next/server"
import { boardEmptyCopy } from "@/lib/og/board-empty-copy"
import { brandFonts, brandFamilies, ogCacheHeaders } from "@/lib/og/brand-fonts"

import { fetchBoardCount, boardCountLabel, type BoardCount } from "@/lib/og/board-count"
import { boardMaxAgeHours, boardLivenessLabel } from "@/lib/og/board-freshness"
import { ogFetch } from "@/lib/og/og-fetch"
import { usdSignFirst } from "@/lib/usd-format"
export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Row = {
  player_name: string | null
  set_name: string | null
  tier: string | null
  serial_number: number | null
  circulation_count: number | null
  kind: "first" | "perfect"
  ask_usd: number | null
  serial_fmv_usd: number | null
  discount_pct: number | null
  estimate_quality: "tight" | "coarse"
  // The spine timestamp. Present on every row of this board; the card bounds
  // its liveness claim with it — see the liveness block in GET below.
  last_seen_at: string | null
}

function tierColor(tier: string | null): string {
  const t = (tier ?? "").replace(/^MOMENT_TIER_/, "")
  switch (t) {
    case "LEGENDARY":
      return "#FFD700"
    case "ULTIMATE":
      return "#FF6B35"
    case "RARE":
      return "#818CF8"
    default:
      return "rgba(255,255,255,0.55)"
  }
}

function fmtMoney(n: number | null): string {
  const neg = usdSignFirst(n, fmtMoney); if (neg !== null) return neg
  if (n == null) return "—"
  const v = Number(n)
  if (v >= 100) return `$${Math.round(v).toLocaleString("en-US")}`
  return `$${v.toFixed(2)}`
}

function fmtDiscount(r: Row): string {
  if (r.discount_pct == null) return "—"
  const v = Math.round(Number(r.discount_pct))
  return `${v}%`
}

function serialLabel(r: Row): string {
  const serial = r.serial_number ?? (r.kind === "first" ? 1 : null)
  if (r.circulation_count != null) return `#${serial} / ${r.circulation_count}`
  return `#${serial}`
}

export async function GET(req: NextRequest) {
  // Brand typography + a long shared cache. `brandFonts` never rejects and
  // validates the bytes before satori sees them, so this cannot break the card.
  const fonts = await brandFonts();
  const fam = brandFamilies(fonts);

  let rows: Row[] = []
  // Headline count: ONE request at the route's own max limit, reading the
  // honest returned_rows/truncated pair. Never derived from the top-3 page —
  // that is what published "3 sales this week" for a 30,592-sale market.
  let count: BoardCount | null = null
  // Did the board READ succeed? Not 'were there rows' — see lib/og/board-empty-copy.ts.
  let fetched = false
  // 2026-12-05: the listings table's own last refresh, from the route's meta. The
  // rows below cannot date an EMPTY board, which is exactly when this card states
  // "Nothing qualifying … right now".
  let listingsSeenAt: string | null = null
  try {
    const origin = new URL(req.url).origin
    count = await fetchBoardCount(origin, "/api/public/insights/underpriced-serials?sort=discount", 100)
    // Lead the card with the tight-estimate deals (internal ordering; the split is not shown, 2026-10-18).
    const r = await ogFetch(
      `${origin}/api/public/insights/underpriced-serials?quality=tight&sort=discount&limit=3`,
      { cache: "no-store" }
    )
    if (r.ok) {
      fetched = true
      const j = await r.json()
      if (Array.isArray(j?.rows)) rows = j.rows as Row[]
      if (typeof j?.meta?.listings_last_seen_at === "string") listingsSeenAt = j.meta.listings_last_seen_at
    }
    // If no tight deals right now, fall back to all rows so the card isn't empty.
    if (rows.length === 0) {
      const r2 = await ogFetch(
        `${origin}/api/public/insights/underpriced-serials?sort=discount&limit=3`,
        { cache: "no-store" }
      )
      if (r2.ok) {
        fetched = true
        const j2 = await r2.json()
        if (Array.isArray(j2?.rows)) rows = j2.rows as Row[]
        if (typeof j2?.meta?.listings_last_seen_at === "string") listingsSeenAt = j2.meta.listings_last_seen_at

      }
    }
  } catch {
    /* generic card fallback */
  }

  // ── LIVENESS: this card must not claim "Live deals" over a FROZEN board ────
  // The board gates on `l.active`, which is cleared only by a SUCCESSFUL ingest,
  // so a failing ingest leaves real-but-sold listings marked active. The count
  // stays honest and the liveness claim stops being. See lib/og/board-freshness.ts.
  //
  // ⚠ Age comes from the COUNT request's rows (limit=100, the whole board), not
  // from the 3 hero rows — those are a `quality=tight` slice and a much smaller
  // population. The hero rows are appended only as a fallback for when the count
  // request itself failed, since a bound from 3 rows beats no bound at all.
  const ageHours = boardMaxAgeHours(
    [...(count?.rows ?? []), ...rows, ...(listingsSeenAt ? [{ last_seen_at: listingsSeenAt }] : [])],
    "last_seen_at",
  )
  // null => age unknown => NO liveness claim at all. Three states, not two.
  const liveness = boardLivenessLabel(ageHours, "Live deals")

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          background: "#0D0D0D",
          color: "#F1F1F1",
          padding: 60,
          fontFamily: fam.display,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
          <div style={{ fontSize: 18, letterSpacing: 6, color: "#E03A2F", textTransform: "uppercase" }}>
            RIP PACKS CITY · INSIGHTS
          </div>
          <div style={{ fontSize: 18, color: "rgba(255,255,255,0.55)", display: "flex" }}>
            {boardCountLabel(count, 'live deals')}
          </div>
        </div>

        <div style={{ marginTop: 22, fontSize: 78, fontWeight: 900, letterSpacing: 1.5, lineHeight: 1.02, display: "flex" }}>
          UNDERPRICED #1s
        </div>
        <div
          style={{
            marginTop: 10,
            fontSize: 22,
            color: "rgba(255,255,255,0.65)",
            letterSpacing: 0.5,
            lineHeight: 1.35,
            display: "flex",
            maxWidth: 1000,
          }}
        >
          #1 mints &amp; perfect mints listed below what the serial is worth — right now.
        </div>

        <div style={{ marginTop: 26, display: "flex", flexDirection: "column", gap: 12 }}>
          {rows.length === 0 ? (
            <div style={{ fontSize: 22, color: "rgba(255,255,255,0.45)", display: "flex" }}>
              {fetched && ageHours != null && ageHours >= 4
                ? `Nothing qualifying in the last listings refresh, ${Math.round(ageHours)}h ago.`
                : boardEmptyCopy(fetched, "board")}
            </div>
          ) : (
            rows.slice(0, 3).map((r, i) => (
              <div
                key={i}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "16px 22px",
                  background: "rgba(255,255,255,0.04)",
                  border: "1px solid rgba(255,255,255,0.12)",
                  borderLeft: "4px solid #E03A2F",
                  borderRadius: 6,
                  fontSize: 24,
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: 4, maxWidth: 760 }}>
                  <div style={{ fontWeight: 700, letterSpacing: 0.5, display: "flex" }}>
                    {r.player_name ?? r.set_name ?? "—"}
                  </div>
                  <div
                    style={{
                      fontSize: 15,
                      color: "rgba(255,255,255,0.55)",
                      letterSpacing: 0.5,
                      display: "flex",
                      gap: 10,
                    }}
                  >
                    <span style={{ color: tierColor(r.tier), textTransform: "uppercase" }}>
                      {(r.tier ?? "").replace(/^MOMENT_TIER_/, "") || "—"}
                    </span>
                    <span>·</span>
                    <span>{serialLabel(r)}</span>
                    <span>·</span>
                    <span>
                      {fmtMoney(r.ask_usd)} vs {fmtMoney(r.serial_fmv_usd)} est
                    </span>
                  </div>
                </div>
                <div style={{ display: "flex", fontSize: 34, fontWeight: 800, color: "#E03A2F" }}>
                  {fmtDiscount(r)}
                </div>
              </div>
            ))
          )}
        </div>

        <div style={{ flex: 1 }} />

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: 18,
            color: "rgba(255,255,255,0.55)",
          }}
        >
          <div style={{ display: "flex" }}>{liveness ? `${liveness} · buy on Dapper` : "buy on Dapper"}</div>
          <div style={{ display: "flex" }}>rippackscity.com/insights/underpriced-serials</div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, ...(fonts ? { fonts } : {}), headers: ogCacheHeaders(!fetched) }
  )
}
