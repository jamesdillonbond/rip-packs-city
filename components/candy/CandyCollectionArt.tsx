"use client"

// components/candy/CandyCollectionArt.tsx
//
// One Candy collection's cover (2026-12-24): a representative card's art through the same-origin resizer. The box
// keeps its size while the art loads and when it fails, so a grid never jumps; a failed image says "No image",
// never a broken icon.

import { useState } from "react"
import { proxyIpfsImageUrl } from "@/lib/ipfs-media"
import { isResizableArt } from "@/lib/candy/collection-browse"

export default function CandyCollectionArt({ art, sizes, eager = false }: { art: string | null; sizes: string; eager?: boolean }) {
  const [failed, setFailed] = useState(false)
  const src = art ? proxyIpfsImageUrl(art, 320) : null
  return (
    <span className="rpc-cb-art">
      {src && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          srcSet={isResizableArt(art) ? `${src} 320w, ${proxyIpfsImageUrl(art, 640)} 640w` : undefined}
          sizes={sizes}
          alt=""
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="rpc-cb-noart">No image</span>
      )}
    </span>
  )
}
