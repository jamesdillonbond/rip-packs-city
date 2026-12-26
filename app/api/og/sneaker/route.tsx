// app/api/og/sneaker/route.tsx
// Per-Sneaker OG card (2026-12-11). GET /api/og/sneaker?t=<gaia template id>
//
// The Sneakerz pages (Gaia set 7, shipped 2026-12-11) shared the generic BALLERZ card, so a link
// to one of 20,735 Sneakerz unfurled with no Sneaker in it. This card shows the Sneaker's own
// art, rarity, design and colorway, and its jump with its rank. Never a price: Sneakerz are not
// priced.
//
// Three states, as on the Baller card: a FAILED read renders the generic card on the short cache
// (`readFailed`), a template with no Sneaker renders the generic card on the long cache, and a
// Sneaker whose art failed renders without art on the short cache (`artFailed`).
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
  if (!/^\d{1,9}$/.test(raw)) return renderEntityOg({ eyebrow: "BALLERZ · SNEAKERZ", title: "Sneakerz", images: [], accent })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabaseAdmin as any
  let profile: Record<string, any> | null = null
  let readFailed = false
  try {
    const r = await boundedRead(sb.rpc("get_sneaker_profile", { p_template_id: Number(raw) }), "og/sneaker/get_sneaker_profile", OG_FETCH_TIMEOUT_MS)
    if (r.error) readFailed = true
    else profile = (r.data as Record<string, any> | null) ?? null
  } catch {
    readFailed = true
  }
  const s = profile?.sneaker as Record<string, any> | undefined
  if (!profile || !s) return renderEntityOg({ eyebrow: "BALLERZ · SNEAKERZ", title: "Sneaker", images: [], accent, readFailed })

  const title = s.sneaker_number != null ? `Sneaker #${s.sneaker_number}` : String(s.title ?? "Sneaker")
  const total = Number(profile.total)
  const jump = s.jump != null && Number.isFinite(Number(s.jump)) ? Number(s.jump) : null
  const rank = profile.jump_rank != null ? Number(profile.jump_rank) : null
  const pct = rank !== null ? topPercent(rank, total) : null
  const artUrl = proxyIpfsImageUrl(typeof s.image_url === "string" ? s.image_url : null, 640)
  const art = artUrl ? await ogImageDataUri(artUrl) : null
  // One line: satori collapses a newline inside a flex text node.
  const subtitle = [
    s.rarity && s.design ? `${s.rarity} ${s.design}` : (s.rarity ?? s.design ?? null),
    s.team ? `${s.team} colorway` : null,
    s.enhancement && s.enhancement !== "None" ? s.enhancement : null,
  ].filter(Boolean).join(" · ") || null

  return renderEntityOg({
    eyebrow: "BALLERZ · SNEAKERZ",
    title,
    subtitle,
    accent,
    images: art ? [art] : [],
    artFailed: !!artUrl && !art,
    statLabel: jump !== null ? "Jump" : null,
    statValue: jump !== null ? `${jump}${pct !== null ? ` · top ${pct}%` : ""}` : null,
  })
}
