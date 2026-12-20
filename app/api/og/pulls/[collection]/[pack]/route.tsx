// app/api/og/pulls/[collection]/[pack]/route.tsx
//
// Share card for one rip (/insights/pulls/<collection>/<pack>). 1200x630 PNG via next/og.
// Shows the pack, what was pulled (current FMV), the rip's rank against every other opened pack
// of the drop, and the best pull. It names NO collector: these cards travel under other people's
// posts and @RipPacksCity's, and the account does not name collectors on a card (Trevor,
// 2026-12-13). A failed read renders the generic card — "—" for every value, never a zero.
// The hardcoded #E03A2F is the documented Satori exception every OG route shares (Satori can't
// resolve CSS vars). No remote images: Satori would fetch them at render time.

import { ImageResponse } from "next/og"
import { NextRequest } from "next/server"
import { brandFonts, brandFamilies, OG_CACHE_HEADERS } from "@/lib/og/brand-fonts"
import { ogFetch } from "@/lib/og/og-fetch"
import { fmtUsd, pctLabel, pullUnit, pullsCollectionLabel } from "@/lib/insights/pulls-board"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(req: NextRequest, ctx: { params: Promise<{ collection: string; pack: string }> }) {
  const { collection, pack } = await ctx.params
  const fonts = await brandFonts()
  const fam = brandFamilies(fonts)

  let packName: string | null = null
  let coll: string | null = null
  let value: number | null = null
  let pulls: number | null = null
  let pct: number | null = null
  let opens: number | null = null
  let mult: number | null = null
  let priceKind: string | null = null
  let hitName: string | null = null
  let hitLine: string | null = null
  try {
    const origin = new URL(req.url).origin
    const r = await ogFetch(`${origin}/api/public/pulls/${encodeURIComponent(collection)}/${encodeURIComponent(pack)}`, { cache: "no-store" })
    if (r.ok) {
      const j = await r.json()
      const rip = j?.rip
      if (rip && typeof rip === "object") {
        packName = typeof rip.pack === "string" ? rip.pack : null
        coll = typeof rip.collection === "string" ? rip.collection : null
        value = typeof rip.value_usd === "number" ? rip.value_usd : null
        pulls = typeof rip.pulls === "number" ? rip.pulls : null
        pct = typeof rip.pct === "number" ? rip.pct : null
        opens = typeof rip.drop_opens === "number" ? rip.drop_opens : null
        mult = typeof rip.mult === "number" ? rip.mult : null
        priceKind = typeof rip.price_kind === "string" ? rip.price_kind : null
        const h = rip.hit
        if (h && typeof h.name === "string") {
          hitName = h.name
          const bits = [h.set, h.tier ? String(h.tier).toLowerCase().replace(/^./, (c: string) => c.toUpperCase()) : null,
            typeof h.serial === "number" ? `#${h.serial}${typeof h.circ === "number" ? `/${h.circ}` : ""}` : null,
            typeof h.fmv_usd === "number" ? fmtUsd(h.fmv_usd) : null].filter(Boolean)
          hitLine = bits.join(" · ")
        }
      }
    }
  } catch {
    /* generic card fallback */
  }

  const rank = pctLabel(pct)
  const stats: { label: string; value: string }[] = [
    { label: "Pulled", value: value != null ? fmtUsd(value) : "—" },
    { label: opens != null ? `Of ${opens.toLocaleString("en-US")} rips of this pack` : "Rank vs this pack", value: rank ?? "—" },
    { label: priceKind === "drop" ? "× drop price" : "× pack price now", value: mult != null ? `${mult.toFixed(mult >= 10 ? 0 : 1)}×` : "—" },
  ]

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#0D0D0D", color: "#F1F1F1", padding: 60, fontFamily: fam.display }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
          <div style={{ fontSize: 18, letterSpacing: 6, color: "#E03A2F", textTransform: "uppercase", display: "flex" }}>
            {`RIP PACKS CITY · PULLS${coll ? ` · ${pullsCollectionLabel(coll).toUpperCase()}` : ""}`}
          </div>
          <div style={{ fontSize: 18, color: "rgba(255,255,255,0.55)", display: "flex" }}>
            {pulls != null && coll ? `${pulls} ${pullUnit(coll, pulls)}` : "Ranked against every rip of the pack"}
          </div>
        </div>

        <div style={{ marginTop: 22, fontSize: 64, fontWeight: 900, letterSpacing: 1, lineHeight: 1.04, display: "flex", maxWidth: 1080 }}>
          {(packName ?? "A pack rip").toUpperCase()}
        </div>
        {hitName ? (
          <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ fontSize: 34, fontWeight: 800, display: "flex" }}>{`Best pull: ${hitName}`}</div>
            {hitLine ? <div style={{ fontSize: 22, color: "rgba(255,255,255,0.65)", display: "flex" }}>{hitLine}</div> : null}
          </div>
        ) : null}

        <div style={{ marginTop: 30, display: "flex", gap: 16 }}>
          {stats.map((s, i) => (
            <div key={i} style={{ display: "flex", flexDirection: "column", gap: 6, padding: "20px 24px", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.12)", borderLeft: "4px solid #E03A2F", borderRadius: 6, minWidth: 320 }}>
              <div style={{ fontSize: 15, color: "rgba(255,255,255,0.55)", letterSpacing: 1, textTransform: "uppercase", display: "flex" }}>{s.label}</div>
              <div style={{ fontSize: 46, fontWeight: 800, color: "#E03A2F", display: "flex" }}>{s.value}</div>
            </div>
          ))}
        </div>

        <div style={{ flex: 1 }} />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 18, color: "rgba(255,255,255,0.55)" }}>
          <div style={{ display: "flex" }}>Values are current fair market value</div>
          <div style={{ display: "flex" }}>rippackscity.com/insights/pulls</div>
        </div>
      </div>
    ),
    { width: 1200, height: 630, ...(fonts ? { fonts } : {}), headers: OG_CACHE_HEADERS }
  )
}
