// app/api/og/team/route.tsx
// Branded per-team OG card (2x2 montage). GET /api/og/team?collection=<slug>&slug=<teamSlug>
import { NextRequest } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { getCollectionByUrlSlug } from "@/lib/collection-slug"
import { getCollection } from "@/lib/collections"
import { renderEntityOg } from "@/lib/og/entity-card"
// The LOGGED bounded read: a failed read here ends in a fallback card and nothing else records it
// (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead as boundedRead } from "@/lib/api/logged-bounded-read"
import { OG_FETCH_TIMEOUT_MS } from "@/lib/og/og-fetch"
import { usdSignFirst } from "@/lib/usd-format"
import { ogTeamNoun } from "@/lib/entity-labels"
import { paniniLabelSetFor } from "@/lib/panini/label-set"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

function fmtUsd(n: number | null | undefined): string {
  const neg = usdSignFirst(n, fmtUsd); if (neg !== null) return neg
  if (n == null || !Number.isFinite(n)) return ""
  if (Math.abs(n) >= 1000) return "$" + Math.round(n).toLocaleString("en-US")
  return "$" + n.toFixed(2)
}
function thumbs(rows: unknown): string[] {
  if (!Array.isArray(rows)) return []
  return rows.map((r) => (r && typeof r === "object" ? (r as Record<string, unknown>).thumbnail_url : null)).filter((u): u is string => typeof u === "string")
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const collection = sp.get("collection") || ""
  const slug = sp.get("slug") || ""
  // `hub=1` (2026-12-10): the same montage dressed for the cross-collection
  // franchise hub (/teams/<league>/<slug>) — lib/seo.ts hubCardImage. The eyebrow
  // says HUB, and the edition count and aggregate FMV are left off: they are this
  // one collection's figures, and the hub's title spans every collection.
  const forHub = sp.get("hub") === "1"
  const coll = getCollectionByUrlSlug(collection)
  const accent = getCollection(collection)?.accent ?? null
  const label = coll?.displayName ?? "Rip Packs City"
  if (!coll || !slug) return renderEntityOg({ eyebrow: "RIP PACKS CITY", title: label, images: [], accent })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabaseAdmin as any
  let detail: Record<string, any> | null = null
  let images: string[] = []
  // A failed detail read is not "no such team": its placeholder must not be cached for a day.
  let readFailed = false
  try {
    const [d, eds] = await Promise.all([
      boundedRead(sb.rpc("get_team_detail", { p_collection_id: coll.id, p_team_slug: slug }), "og/team/get_team_detail", OG_FETCH_TIMEOUT_MS),
      boundedRead(sb.rpc("get_team_top_editions", { p_collection_id: coll.id, p_team_slug: slug, p_limit: 4, p_offset: 0 }), "og/team/get_team_top_editions", OG_FETCH_TIMEOUT_MS),
    ])
    if (d.error) readFailed = true
    detail = Array.isArray(d.data) ? (d.data[0] ?? null) : (d.data ?? null)
    images = thumbs(eds.data)
  } catch { readFailed = true }

  if (!detail) return renderEntityOg({ eyebrow: label.toUpperCase(), title: "Team", images, accent, readFailed })

  const isFranchise = detail.is_franchise === true
  const edCount = detail.edition_count != null ? Number(detail.edition_count) : null
  const fmvTotal = detail.fmv_total_usd != null ? Number(detail.fmv_total_usd) : null
  // Panini only: the product decides the noun (never throws; a failed read is the sports noun).
  const paniniLabelSet = collection === "panini-blockchain" ? await paniniLabelSetFor("team_name", detail.team_name) : null
  return renderEntityOg({
    eyebrow: forHub ? "TEAM HUB" : `${label.toUpperCase()} · ${ogTeamNoun({ isFranchise, labelSet: paniniLabelSet })}`,
    title: detail.team_name ?? "Team",
    // A Pinnacle franchise counts PINS (the render catalog, 2026-09-26).
    subtitle: forHub ? null : edCount ? `${edCount.toLocaleString("en-US")} ${isFranchise ? (edCount === 1 ? "pin" : "pins") : (edCount === 1 ? "edition" : "editions")}` : null,
    accent,
    images,
    statLabel: !forHub && fmvTotal && fmvTotal > 0 ? "Aggregate FMV" : null,
    statValue: !forHub && fmvTotal && fmvTotal > 0 ? fmtUsd(fmvTotal) : null,
  })
}
