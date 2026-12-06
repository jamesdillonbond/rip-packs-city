// app/api/entity/panini-product-checklist/route.ts
//
// Panini PRODUCT checklist (2026-12-06, Panini audit pass): "a card of every player in the product" — one row per
// player, whether a PANINI USERNAME holds any card of that player in the product, and the cheapest way in for each
// missing player, split by price source. The Top Shot series checklist's job for a Panini product page. Backs
// components/panini/PaniniPlayerChecklist.tsx (product mode) on /panini-blockchain/product/<slug>.
//
//   GET /api/entity/panini-product-checklist?slug=<product slug>&username=<Panini username, optional>
//
// Anon-visible GET (proxy.ts opens GET /api/entity/*); the RPC (get_panini_product_player_checklist, migration
// 20261206210124) is service-role only.
// Three states: 404 = unknown product, or a product whose cards name no single player · 400 = bad input ·
// error = apiErrorResponse, never an empty checklist.
//
// The function returns panini_editions' RELATIVE image paths; paniniAssetUrl makes them absolute here (and drops
// an unsafe one to null), so the client never builds a media URL itself.

import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { normalizePaniniUsername } from "@/lib/profile/collector-identities"
import { paniniAssetUrl } from "@/lib/panini/assets"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const SLUG_RE = /^[a-z0-9-]{1,160}$/

export async function GET(req: Request) {
  const url = new URL(req.url)
  const slug = (url.searchParams.get("slug") ?? "").trim().toLowerCase()
  if (!SLUG_RE.test(slug)) {
    return NextResponse.json({ error: "missing or invalid product" }, { status: 400 })
  }
  const rawUsername = (url.searchParams.get("username") ?? "").trim()
  let username: string | null = null
  if (rawUsername) {
    username = normalizePaniniUsername(rawUsername)
    if (!username) {
      return NextResponse.json(
        { error: "That doesn't look like a Panini username (2–16 letters, numbers, . _ -)." },
        { status: 400 },
      )
    }
  }

  const supa = supabaseAdmin as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>
  }
  const { data, error } = await boundedRead(
    supa.rpc("get_panini_product_player_checklist", { p_slug: slug, p_username: username }),
    "api/entity/panini-product-checklist",
  )
  if (error) return apiErrorResponse(error, "api/entity/panini-product-checklist")
  if (data == null) return NextResponse.json({ error: "unknown Panini product" }, { status: 404 })
  const d = data as { total?: unknown; cards?: unknown }
  if (!Array.isArray(d.cards) || typeof d.total !== "number") {
    return apiErrorResponse({ message: "panini product checklist RPC returned an unexpected shape" }, "api/entity/panini-product-checklist")
  }
  if (d.total === 0) return NextResponse.json({ error: "no single-player cards in this product" }, { status: 404 })
  const cards = (d.cards as Array<Record<string, unknown>>).map((c) => ({
    ...c,
    thumbnail_url: paniniAssetUrl(typeof c.thumbnail_url === "string" ? c.thumbnail_url : null),
  }))
  return NextResponse.json({ ...(data as Record<string, unknown>), cards }, {
    headers: { "Cache-Control": username ? "private, no-store" : "public, s-maxage=300, stale-while-revalidate=600" },
  })
}
