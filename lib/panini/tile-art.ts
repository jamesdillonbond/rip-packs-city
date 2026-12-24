// lib/panini/tile-art.ts — card art at tile size (2026-12-24). Panini's originals are ~1 MB PNGs; our image
// optimizer serves the same card as WebP at the width a tile needs (measured 12-24: 256 w = 14 KB). The host is
// already in next.config.ts remotePatterns. Both widths are in Next's default imageSizes, so neither is refused.

import { paniniAssetUrl } from "@/lib/panini/assets"

export interface TileArt {
  src: string
  srcSet: string
}

export function paniniTileArt(path: string | null | undefined): TileArt | null {
  const url = paniniAssetUrl(path)
  if (!url) return null
  const at = (w: number) => `/_next/image?url=${encodeURIComponent(url)}&w=${w}&q=75`
  return { src: at(256), srcSet: `${at(256)} 256w, ${at(384)} 384w` }
}
