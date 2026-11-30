// lib/flow-items/media.ts
//
// Gaia (Ballerz) Display thumbnails come off chain as `ipfs://<cid>/<file>` URIs, which a
// browser cannot load — every Baller card rendered a blank image (2026-11-29). Rewrite them
// to the public gateway the Ballerz catalog already uses. Anything else (MFL's https URLs)
// passes through unchanged. The same-origin /api/public/ipfs-media/<cid> proxy takes a bare
// CID only, so it cannot carry these `<dir-cid>/<file>` paths.

const IPFS_GATEWAY = "https://ipfs.io/ipfs/"

export function flowItemImageUrl(uri: string | null | undefined): string | null {
  if (!uri) return null
  return uri.startsWith("ipfs://") ? IPFS_GATEWAY + uri.slice("ipfs://".length) : uri
}
