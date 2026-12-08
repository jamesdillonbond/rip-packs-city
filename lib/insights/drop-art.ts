// lib/insights/drop-art.ts — card-sized art for /insights/drops (2026-12-08).
//
// The drop cards drew Dapper's and Panini's ORIGINAL pack PNGs in a 200 px box: 3.6–3.8 MB each for
// Top Shot (WNBA Vault 3,827,192 B), 1.1 MB for Panini, so scrolling the page on a phone pulled
// ~100 MB. Our own image optimizer serves the same art as WebP at the size the card needs:
// measured 2026-12-08, WNBA Vault 384 w = 36,478 B; a Pinnacle pin 344 KB → 10,250 B.
//
// Hosts: ONLY those in OG_OPTIMIZER_HOSTS (lib/og/img-data.ts), which a test asserts are all in
// next.config.ts `remotePatterns` — one registry, never a second list here. Any other host keeps its
// original url, so an unlisted host can never break a card (the optimizer 400s a host it does not allow).
// Site-relative art (our Pinnacle resolver) goes through as-is, WITHOUT a query: the optimizer 400s a
// local url carrying one (INVALID_IMAGE_OPTIMIZE_REQUEST, measured 2026-12-07).
import { OG_OPTIMIZER_HOSTS } from "@/lib/og/img-data"

/** Next's default imageSizes/deviceSizes include all three, so the optimizer accepts each w. */
export const DROP_ART_WIDTHS = [384, 640, 750] as const

export interface ArtSources {
  src: string
  srcSet?: string
}

export function dropArtSources(raw: string | null | undefined): ArtSources | null {
  if (!raw || typeof raw !== "string") return null
  let optimizable = false
  if (raw.startsWith("/") && !raw.startsWith("//")) {
    optimizable = !raw.includes("?")
  } else {
    try {
      const u = new URL(raw)
      optimizable = u.protocol === "https:" && OG_OPTIMIZER_HOSTS.includes(u.hostname.toLowerCase())
    } catch {
      return null
    }
  }
  if (!optimizable) return { src: raw }
  const at = (w: number) => `/_next/image?url=${encodeURIComponent(raw)}&w=${w}&q=75`
  return { src: at(640), srcSet: DROP_ART_WIDTHS.map((w) => `${at(w)} ${w}w`).join(", ") }
}

/** A Pinnacle pin through our resolver, in the optimizer-friendly bare form. */
export function pinArtPath(renderId: string): string {
  return `/api/public/pinnacle-image/${encodeURIComponent(renderId)}`
}
