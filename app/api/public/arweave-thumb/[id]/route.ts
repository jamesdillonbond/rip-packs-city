// app/api/public/arweave-thumb/[id]/route.ts
//
// A RESIZED image for an Arweave transaction id: GET /api/public/arweave-thumb/<id>?w=<width>[&f=png]
//
// WHY (2026-10-26, Candy parity). Every Candy MLB card image is a full-size PNG on arweave.net —
// 3.9 MB for a base ICON, 7.5 MB for a Rainbow (measured: Ohtani, Murakami Blue) — and the site
// rendered it with a plain <img>. A Candy edition page (hero + Parallel Printings ladder + More
// editions) downloaded tens of megabytes on a phone, and the Rainbow editions' social card (OG) had
// NO art at all, because the card's 4 MB image cap drops a 7.5 MB original. Same answer as UFC's
// IPFS art (#162, /api/public/ipfs-thumb): decode once, resize to a fixed width, serve WebP (PNG for
// the OG card — satori cannot decode WebP) with an immutable cache.
//
// ⭐ THE MIRROR COMES FIRST (2026-12-24, the ipfs-thumb shape). "Computed ONCE and then served by the CDN" was only
// true until the next deploy, which empties the CDN: 15 of 15 Candy covers answered MISS and took 1.8-5.1 s. The
// resized bytes now live in Supabase Storage (`<id>/<width>.webp`): a hit is served from there, a miss is resized as
// before and written back, and scripts/arweave-thumb-mirror.mjs fills the collection covers and traded cards ahead
// of a reader. A MIRROR FAILURE IS NEVER A RENDER FAILURE: it falls through to the gateways.
// ⛔ Only an id that is a Candy edition's own thumbnail is written: this is a public route, and any of the billions
// of Arweave ids could otherwise be parked in our bucket by asking for it.
//
// ⭐ TWO GATEWAYS (2026-12-24): arweave.net, then Candy's own (lib/ipfs-media.ts ARWEAVE_GATEWAYS). The 2026 MLB
// Postseason ICONs art is only on the second, so every card of the set showed a blank tile.
//
// ⛔ FAILS OPEN TO THE ORIGINAL, NEVER TO A BROKEN IMAGE. Anything that goes wrong (upstream not ok,
// not an image, too large, a decode error) 302s to the original on the gateway that has it, uncached, so the reader
// still sees the art at its old weight and the next request retries the resize.
//
// SSRF: the hosts are fixed (each 302s to its own content-addressed subdomain, which fetch follows)
// and the id is a 43-char base64url transaction id — nothing caller-supplied reaches the host part.

import { NextRequest, NextResponse } from "next/server"
import sharp from "sharp"
import {
  ARWEAVE_GATEWAYS,
  ARWEAVE_THUMB_MIRROR_BUCKET,
  IPFS_THUMB_DEFAULT_WIDTH,
  IPFS_THUMB_WIDTHS,
  arweaveThumbMirrorKey,
  type IpfsThumbWidth,
} from "@/lib/ipfs-media"

export const runtime = "nodejs"
export const maxDuration = 30

const ID_RE = /^[A-Za-z0-9_-]{43}$/
const WIDTHS = new Set<number>(IPFS_THUMB_WIDTHS)
const MAX_INPUT_BYTES = 20 * 1024 * 1024
// 10 s, not ipfs-thumb's 20: measured live 2026-10-26, a COLD 7.5 MB arweave original ran past 20 s and
// the reader waited all of it before the fail-open 302 sent them to the same original. Failing open
// sooner costs nothing (the next request retries; warm fetches took ~1–5 s).
const FETCH_TIMEOUT_MS = 10_000
const MIRROR_READ_TIMEOUT_MS = 3_000
const MIRROR_WRITE_TIMEOUT_MS = 5_000
const CANDY_COLLECTION_ID = "209ade70-32c5-4470-bc7c-4793d660f713"

const errText = (e: unknown) => (e instanceof Error ? e.message.slice(0, 160) : String(e))

function toOriginal(id: string, gateway: string = ARWEAVE_GATEWAYS[0]): NextResponse {
  return new NextResponse(null, {
    status: 302,
    headers: { Location: `${gateway}${id}`, "Cache-Control": "no-store" },
  })
}

function image(bytes: Uint8Array, type: "image/webp" | "image/png", tag: string): NextResponse {
  return new NextResponse(bytes as Uint8Array<ArrayBuffer>, {
    status: 200,
    headers: {
      "Content-Type": type,
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Arweave-Thumb": tag,
    },
  })
}

/** The mirror's bytes, or null on a miss OR any failure (logged — never thrown). */
async function readMirror(id: string, width: IpfsThumbWidth): Promise<Uint8Array | null> {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!base) return null
  try {
    const res = await fetch(`${base}/storage/v1/object/public/${ARWEAVE_THUMB_MIRROR_BUCKET}/${arweaveThumbMirrorKey(id, width)}`, {
      signal: AbortSignal.timeout(MIRROR_READ_TIMEOUT_MS),
    })
    const type = res.headers.get("content-type") ?? ""
    if (res.ok && type.startsWith("image/webp")) return new Uint8Array(await res.arrayBuffer())
    // Supabase answers a missing object 400/404; anything else is the mirror failing, not missing.
    if (res.status !== 400 && res.status !== 404) console.warn(`[arweave-thumb] mirror read failed id=${id} w=${width} status=${res.status} type=${type || "none"}`)
    else res.body?.cancel().catch(() => {})
    return null
  } catch (err) {
    console.warn(`[arweave-thumb] mirror read failed id=${id} w=${width} error=${errText(err)}`)
    return null
  }
}

/** Keep a resize of a Candy card's own art. "skipped" = not a card we list; a failure is logged, never thrown. */
async function writeMirror(id: string, width: IpfsThumbWidth, bytes: Uint8Array): Promise<"ok" | "failed" | "skipped"> {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!base || !key) return "failed"
  const auth = { Authorization: `Bearer ${key}`, apikey: key }
  try {
    const known = await fetch(
      `${base}/rest/v1/editions?select=id&collection_id=eq.${CANDY_COLLECTION_ID}&thumbnail_url=eq.${encodeURIComponent(`https://arweave.net/${id}`)}&limit=1`,
      { headers: auth, signal: AbortSignal.timeout(MIRROR_WRITE_TIMEOUT_MS) },
    )
    if (!known.ok) {
      console.warn(`[arweave-thumb] edition check failed id=${id} status=${known.status}`)
      return "failed"
    }
    const rows: unknown = await known.json()
    if (!Array.isArray(rows) || rows.length === 0) return "skipped"
    const res = await fetch(`${base}/storage/v1/object/${ARWEAVE_THUMB_MIRROR_BUCKET}/${arweaveThumbMirrorKey(id, width)}`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "image/webp", "Cache-Control": "31536000", "x-upsert": "true" },
      body: bytes as Uint8Array<ArrayBuffer>,
      signal: AbortSignal.timeout(MIRROR_WRITE_TIMEOUT_MS),
    })
    if (!res.ok) {
      console.warn(`[arweave-thumb] mirror write failed id=${id} w=${width} status=${res.status}`)
      return "failed"
    }
    return "ok"
  } catch (err) {
    console.warn(`[arweave-thumb] mirror write failed id=${id} w=${width} error=${errText(err)}`)
    return "failed"
  }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!ID_RE.test(id)) return new NextResponse(null, { status: 404 })

  const wParam = req.nextUrl.searchParams.get("w")
  const width = wParam === null ? IPFS_THUMB_DEFAULT_WIDTH : Number(wParam)
  if (!WIDTHS.has(width)) {
    return NextResponse.json({ error: `w must be one of ${IPFS_THUMB_WIDTHS.join(", ")}` }, { status: 400 })
  }
  const w = width as IpfsThumbWidth
  const fParam = req.nextUrl.searchParams.get("f")
  if (fParam !== null && fParam !== "png" && fParam !== "webp") {
    return NextResponse.json({ error: "f must be png or webp" }, { status: 400 })
  }
  const asPng = fParam === "png"
  const toPng = async (b: Uint8Array) => new Uint8Array(await sharp(b).png({ compressionLevel: 9 }).toBuffer())

  const mirrored = await readMirror(id, w)
  if (mirrored) {
    if (!asPng) return image(mirrored, "image/webp", `${w}w; mirror`)
    try {
      return image(await toPng(mirrored), "image/png", `${w}w; mirror; png`)
    } catch (err) {
      console.warn(`[arweave-thumb] mirror decode failed id=${id} w=${w} error=${errText(err)}`)
    }
  }

  for (const gateway of ARWEAVE_GATEWAYS) {
    try {
      const res = await fetch(`${gateway}${id}`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
      const type = res.headers.get("content-type") ?? ""
      const declared = Number(res.headers.get("content-length") ?? 0)
      if (!res.ok || !type.startsWith("image/")) {
        res.body?.cancel().catch(() => {})
        console.warn(`[arweave-thumb] ${new URL(gateway).host} id=${id} status=${res.status} type=${type || "none"}`)
        continue // not held here, or this gateway is in trouble: ask the next one
      }
      if (declared > MAX_INPUT_BYTES) return toOriginal(id, gateway)
      const input = Buffer.from(await res.arrayBuffer())
      if (input.byteLength > MAX_INPUT_BYTES) return toOriginal(id, gateway)
      try {
        const out = new Uint8Array(
          await sharp(input, { limitInputPixels: 60_000_000 }).rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer(),
        )
        const kept = await writeMirror(id, w, out)
        const tag = `${w}w; ${input.byteLength}->${out.byteLength}; mirror-write=${kept}`
        return asPng ? image(await toPng(out), "image/png", `${tag}; png`) : image(out, "image/webp", tag)
      } catch (err) {
        console.warn(`[arweave-thumb] resize failed id=${id} error=${errText(err)}`)
        return toOriginal(id, gateway)
      }
    } catch (err) {
      console.warn(`[arweave-thumb] ${new URL(gateway).host} id=${id} error=${errText(err)}`)
    }
  }
  return toOriginal(id)
}
