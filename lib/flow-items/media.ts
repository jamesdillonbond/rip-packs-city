// lib/flow-items/media.ts
//
// Gaia (Ballerz) Display thumbnails come off chain as `ipfs://<dir-cid>/<file>` URIs, which a
// browser cannot load — every Baller card rendered a blank image (2026-11-29).
//
// ⚠ The gateway is Filebase, NOT ipfs.io. Measured 2026-11-29 in Trevor's real Chrome:
// ipfs.io answers a hotlinked image with a Cloudflare "Performing security verification"
// page, so every ipfs.io Baller image failed and DeadImageGuard blanked it. Probed from the
// sandbox the same night on Baller paths: ipfs.filebase.io 5/5 200 image/png in <1 s;
// ipfs.io, dweb.link, w3s.link, nftstorage.link, gateway.pinata.cloud all 429;
// ipfs.dapperlabs.com 403 (Dapper-pinned content only). The host is in proxy.ts CSP
// img-src + media-src. The same-origin /api/public/ipfs-media/<cid> proxy takes a bare CID
// only, so it cannot carry these `<dir-cid>/<file>` paths.
//
// An already-converted ipfs.io URL is moved onto the same gateway; anything else (MFL's
// https URLs) passes through unchanged.

export const FLOW_ITEM_IPFS_GATEWAY = "https://ipfs.filebase.io/ipfs/"
const IPFS_IO = "https://ipfs.io/ipfs/"

export function flowItemImageUrl(uri: string | null | undefined): string | null {
  if (!uri) return null
  if (uri.startsWith("ipfs://")) return FLOW_ITEM_IPFS_GATEWAY + uri.slice("ipfs://".length)
  if (uri.startsWith(IPFS_IO)) return FLOW_ITEM_IPFS_GATEWAY + uri.slice(IPFS_IO.length)
  return uri
}
