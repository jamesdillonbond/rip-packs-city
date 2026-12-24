// lib/ipfs-media.ts
//
// Rewrites slow public-gateway IPFS media URLs (https://ipfs.io/ipfs/<cid>) to
// our same-origin, edge-cached proxy (/api/public/ipfs-media/<cid>) so heavy
// UFC/legacy assets paint reliably instead of timing out on ipfs.io. See
// app/api/public/ipfs-media/[cid]/route.ts. Non-ipfs.io URLs (typed CDN URLs
// used by Top Shot / All Day / Golazos / Pinnacle) pass through untouched.

// Matches a public IPFS-gateway path form and captures the CID. Covers the two
// slow/flaky gateways whose bare `/ipfs/<cid>` art we proxy: ipfs.io (UFC /
// legacy) and ipfs.dapperlabs.com (pre-2022 Top Shot Series-1 moments). Both
// serve the same content-addressed CID, so the same-origin proxy (which fetches
// upstream from ipfs.io) resolves either.
//
// ⚠ cloudflare-ipfs.com STAYS IN THIS REGEX even though it was dropped from the
// proxy.ts CSP on 2026-09-05. The original reason given was "parity with the CSP"
// and that reason is now dead, but the entry earns its place on its own: matching
// it REWRITES a legacy cloudflare URL onto our same-origin proxy, which resolves
// the CID from a gateway that is still alive. Deleting it would leave such a URL
// hotlinking a decommissioned host — i.e. removing it makes the failure WORSE,
// which is the opposite of what "keep it in sync with the CSP" would suggest.
// 2026-11-29: ipfs.filebase.io added — BALLERZ (Gaia) art is stored on it (lib/flow-items/media.ts).
const IPFS_GATEWAY_RE =
  /^https?:\/\/(?:ipfs\.io|ipfs\.dapperlabs\.com|cloudflare-ipfs\.com|ipfs\.filebase\.io)\/ipfs\/([A-Za-z0-9]+)/;

// 🚨 A FILE INSIDE A FOLDER CID — `<gateway>/ipfs/<dir-cid>/<file>` (BALLERZ art, 2026-11-29).
// IPFS_GATEWAY_RE above captures only the CID and so DROPPED the file: the proxy then
// served the folder, not the picture. This form is checked FIRST and carries the file as
// `?f=`, which the route validates against the same strict one-segment pattern (no `/`,
// no `..`) before it reaches an upstream URL. Anything looser falls through unchanged.
export const IPFS_DIR_FILE_RE =
  /^https?:\/\/(?:ipfs\.io|ipfs\.dapperlabs\.com|cloudflare-ipfs\.com|ipfs\.filebase\.io)\/ipfs\/([A-Za-z0-9]+)\/([A-Za-z0-9_-]{1,64}(?:\.[A-Za-z0-9]{1,8})?)$/;

export function proxyIpfsUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const f = url.match(IPFS_DIR_FILE_RE);
  if (f) return `/api/public/ipfs-media/${f[1]}?f=${f[2]}`;
  const m = url.match(IPFS_GATEWAY_RE);
  if (!m) return url;
  return `/api/public/ipfs-media/${m[1]}`;
}

// The widths /api/public/ipfs-thumb/<cid>?w= serves. A fixed set so a caller cannot mint
// unbounded cache variants; each (CID, width) is resized once and then CDN-cached.
export const IPFS_THUMB_WIDTHS = [160, 320, 640, 960] as const;
export type IpfsThumbWidth = (typeof IPFS_THUMB_WIDTHS)[number];
export const IPFS_THUMB_DEFAULT_WIDTH: IpfsThumbWidth = 640;

// The durable mirror of resized IPFS art (Supabase Storage, public bucket, migration
// 20261101163315_audit_20261101_ipfs_thumb_mirror_bucket). Object key: `<cid>/<width>.webp`.
// ⚠ scripts/ipfs-thumb-mirror.mjs writes the SAME keys and cannot import this TS file, so it
// spells them itself; __tests__/ipfs-thumb-mirror.test.ts pins the two spellings together.
export const IPFS_THUMB_MIRROR_BUCKET = "ipfs-thumbs"
export function ipfsThumbMirrorKey(cid: string, width: IpfsThumbWidth): string {
  return `${cid}/${width}.webp`
}

// The same mirror for Candy's Arweave art (2026-12-24, migration 20261224155254): `<tx id>/<width>.webp`, written by
// /api/public/arweave-thumb and scripts/arweave-thumb-mirror.mjs (which spells these itself; the test pins them).
export const ARWEAVE_THUMB_MIRROR_BUCKET = "arweave-thumbs"
export function arweaveThumbMirrorKey(id: string, width: IpfsThumbWidth): string {
  return `${id}/${width}.webp`
}
/**
 * Where an Arweave transaction is read, in order. arweave.net alone is not enough: the 2026 MLB Postseason ICONs art
 * answers 404 there and 200 on Candy's own gateway (3 of 3 cards, 12-24). Fixed hosts — nothing caller-supplied.
 */
export const ARWEAVE_GATEWAYS = ["https://arweave.net/", "https://candy.permaweb.services/"] as const

/** The smallest allowed thumb width that covers `px` device pixels (the largest, if none does). */
export function thumbWidthFor(px: number): IpfsThumbWidth {
  for (const w of IPFS_THUMB_WIDTHS) if (w >= px) return w;
  return IPFS_THUMB_WIDTHS[IPFS_THUMB_WIDTHS.length - 1];
}

// ⛔ IMAGES ONLY. The RESIZED variant of proxyIpfsUrl, for an <img> of IPFS art (known-issues #162:
// every UFC image is a 3.7–4.4 MB PNG, and a 60–120 px tile downloaded all of it). It must never be
// given a VIDEO url — the same CID form carries both, and a video fed to the resizer 302s back to
// the original (fail-open), so it costs a wasted round trip. Non-IPFS URLs (the typed CDN art of
// Top Shot / All Day / Golazos / Pinnacle) pass through untouched, exactly as proxyIpfsUrl does.
// Width: the rendered CSS size × device pixel ratio, rounded UP to the next allowed width.
export function proxyIpfsImageUrl(
  url: string | null | undefined,
  width: IpfsThumbWidth = IPFS_THUMB_DEFAULT_WIDTH,
): string | null {
  if (!url) return null;
  // A file inside a folder CID cannot be resized by CID (the resizer would get the folder):
  // serve it unresized through the media proxy. Ballerz art is a few-KB pixel PNG.
  if (IPFS_DIR_FILE_RE.test(url)) return proxyIpfsUrl(url);
  const m = url.match(IPFS_GATEWAY_RE);
  if (m) return `/api/public/ipfs-thumb/${m[1]}?w=${width}`;
  // 2026-10-26: Candy MLB's card art is a full-size 3.9–7.5 MB PNG on arweave.net; the same resize,
  // through /api/public/arweave-thumb (fails open to the original). Images only, as above.
  const a = url.match(ARWEAVE_TX_RE);
  if (a) return `/api/public/arweave-thumb/${a[1]}?w=${width}`;
  return url;
}

/** A bare `https://arweave.net/<43-char tx id>` url (Candy MLB's card art); captures the id. */
export const ARWEAVE_TX_RE = /^https:\/\/arweave\.net\/([A-Za-z0-9_-]{43})$/;

/** The same bare Arweave transaction on Candy's own gateway, for a clip arweave.net does not hold; null for any other url. */
export function arweaveFallbackUrl(url: string | null | undefined): string | null {
  const m = url?.match(ARWEAVE_TX_RE);
  return m ? `${ARWEAVE_GATEWAYS[1]}${m[1]}` : null;
}

// Absolute-URL variant for contexts that require a fully-qualified URL rather
// than a same-origin path — notably JSON-LD structured data and OG/meta image
// fields, where a relative path is invalid. Rewrites slow ipfs.io CIDs to the
// edge-cached proxy under baseUrl; non-ipfs.io URLs (typed CDN art) pass through.
export function proxyIpfsUrlAbsolute(
  url: string | null | undefined,
  baseUrl: string
): string | null {
  if (!url) return null;
  const f = url.match(IPFS_DIR_FILE_RE);
  if (f) return `${baseUrl}/api/public/ipfs-media/${f[1]}?f=${f[2]}`;
  const m = url.match(IPFS_GATEWAY_RE);
  if (!m) return url;
  return `${baseUrl}/api/public/ipfs-media/${m[1]}`;
}
