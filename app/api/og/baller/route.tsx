// app/api/og/baller/route.tsx
// Per-Baller OG card (2026-12-11). GET /api/og/baller?t=<gaia template id>
//
// Until today every Baller page shared the generic BALLERZ collection card, so a link to one of
// 9,902 Ballerz unfurled with no Baller in it. This card shows the Baller's own art, team and
// role, and its overall rating and rank. Never a price: Ballerz are not priced.
//
// Three states, as on the entity cards: a FAILED read renders the generic card on the short cache
// (`readFailed`), a template with no minted Baller renders the generic card on the long cache, and
// a Baller whose art failed renders without art on the short cache (`artFailed`).
import { NextRequest } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { getCollection } from "@/lib/collections"
import { renderEntityOg } from "@/lib/og/entity-card"
import { ogImageDataUri } from "@/lib/og/img-data"
// The LOGGED bounded read: a failed read here ends in a fallback card and nothing else records it
// (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead as boundedRead } from "@/lib/api/logged-bounded-read"
import { OG_FETCH_TIMEOUT_MS } from "@/lib/og/og-fetch"
import { proxyIpfsImageUrl } from "@/lib/ipfs-media"
import { topPercent } from "@/lib/flow-items/format"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("t") || ""
  const accent = getCollection("ballerz")?.accent ?? null
  if (!/^\d{1,9}$/.test(raw)) return renderEntityOg({ eyebrow: "BALLERZ", title: "BALLERZ", images: [], accent })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabaseAdmin as any
  let profile: Record<string, any> | null = null
  let readFailed = false
  try {
    const r = await boundedRead(sb.rpc("get_baller_profile", { p_template_id: Number(raw) }), "og/baller/get_baller_profile", OG_FETCH_TIMEOUT_MS)
    if (r.error) readFailed = true
    else profile = (r.data as Record<string, any> | null) ?? null
  } catch {
    readFailed = true
  }
  const b = profile?.baller as Record<string, any> | undefined
  if (!profile || !b) return renderEntityOg({ eyebrow: "BALLERZ", title: "Baller", images: [], accent, readFailed })

  const title = b.baller_number != null ? `Baller #${b.baller_number}` : String(b.title ?? "Baller")
  const total = Number(profile.total)
  const overall = b.overall != null && Number.isFinite(Number(b.overall)) ? Number(b.overall) : null
  const rank = profile.ranks?.overall != null ? Number(profile.ranks.overall) : null
  const pct = rank !== null ? topPercent(rank, total) : null
  const rarity = b.rarity_rank != null ? Number(b.rarity_rank) : null
  // The page's own image through our proxy (a file inside a folder CID; lib/ipfs-media.ts).
  const artUrl = proxyIpfsImageUrl(typeof b.image_url === "string" ? b.image_url : null, 640)
  const art = artUrl ? await ogImageDataUri(artUrl) : null
  // One line: satori collapses a newline inside a flex text node.
  const subtitle = [
    b.team ?? null,
    b.role ?? null,
    rarity !== null ? `Rarity #${rarity.toLocaleString("en-US")}` : null,
  ].filter(Boolean).join(" · ") || null

  return renderEntityOg({
    eyebrow: `BALLERZ · BALLER${b.set_id != null && Number(b.set_id) !== 2 ? ` · GAIA SET ${b.set_id}` : ""}`,
    title,
    subtitle,
    accent,
    images: art ? [art] : [],
    artFailed: !!artUrl && !art,
    statLabel: overall !== null ? "Overall" : null,
    statValue: overall !== null ? `${overall.toFixed(1)}${pct !== null ? ` · top ${pct}%` : ""}` : null,
  })
}
