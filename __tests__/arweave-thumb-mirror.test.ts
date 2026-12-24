import { beforeEach, describe, expect, it, vi } from "vitest"
import fs from "node:fs"
import path from "node:path"
import sharp from "sharp"
import { NextRequest } from "next/server"
import {
  ARWEAVE_GATEWAYS,
  ARWEAVE_THUMB_MIRROR_BUCKET,
  IPFS_THUMB_WIDTHS,
  type IpfsThumbWidth,
  arweaveFallbackUrl,
  arweaveThumbMirrorKey,
} from "@/lib/ipfs-media"

// 2026-12-24 — building /candy-mlb/browse: 15 of 15 covers answered MISS after a deploy and took 1.8-5.1 s each, and
// the whole 2026 MLB Postseason ICONs set rendered blank because its art is only on Candy's own gateway. Pinned: the
// mirror is read first; a miss is kept, but only for a card we list; the second gateway is asked; nothing the mirror
// does can break an image; and the backfill job writes the same keys with the same resize.

const ID = "HEYsDZyolFLbH8rjykYSchHStdIc9PjC5hzdtgfUO-Y"
const SB = process.env.NEXT_PUBLIC_SUPABASE_URL!
const read = (w: number) => `${SB}/storage/v1/object/public/${ARWEAVE_THUMB_MIRROR_BUCKET}/${ID}/${w}.webp`
const write = (w: number) => `${SB}/storage/v1/object/${ARWEAVE_THUMB_MIRROR_BUCKET}/${ID}/${w}.webp`
const [MAIN, CANDY] = ARWEAVE_GATEWAYS.map((g) => `${g}${ID}`)

const fetchMock = vi.fn()
vi.stubGlobal("fetch", fetchMock)
const { GET } = await import("@/app/api/public/arweave-thumb/[id]/route")
const call = (qs: string) => GET(new NextRequest(`https://www.rippackscity.com/api/public/arweave-thumb/${ID}?${qs}`), { params: Promise.resolve({ id: ID }) })
const png = () => sharp({ create: { width: 1200, height: 1800, channels: 4, background: { r: 20, g: 90, b: 160, alpha: 1 } } }).png().toBuffer()
const urls = () => fetchMock.mock.calls.map(([u]) => String(u))

type Handler = (init?: RequestInit) => Response | Promise<Response>
/** Unlisted URLs throw, so an unexpected host is a failure, not a silent pass. `known` = the card is one of ours. */
function routes(map: Record<string, Handler>, known = true) {
  fetchMock.mockImplementation(async (u: unknown, init?: RequestInit) => {
    const url = String(u)
    if (url.includes("/rest/v1/editions")) return new Response(known ? '[{"id":"x"}]' : "[]", { status: 200 })
    const h = map[url]
    if (!h) throw new Error(`unexpected fetch ${url}`)
    return h(init)
  })
}
const miss: Handler = () => new Response(null, { status: 400 })
const ok = (b: Buffer): Handler => () => new Response(new Uint8Array(b), { status: 200, headers: { "content-type": "image/png" } })
const gone: Handler = () => new Response("<html>", { status: 404, headers: { "content-type": "text/html" } })

beforeEach(() => {
  fetchMock.mockReset()
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

describe("arweave-thumb reads the mirror first", () => {
  it("a hit is served and touches no gateway; f=png is transcoded from it", async () => {
    const hit = await sharp(await png()).resize({ width: 320 }).webp().toBuffer()
    routes({ [read(320)]: () => new Response(new Uint8Array(hit), { status: 200, headers: { "content-type": "image/webp" } }) })
    const res = await call("w=320")
    expect(Buffer.from(await res.arrayBuffer()).equals(hit)).toBe(true)
    expect(res.headers.get("cache-control")).toContain("immutable")
    expect(urls()).toEqual([read(320)])
    expect((await call("w=320&f=png")).headers.get("content-type")).toBe("image/png")
  })

  it("a miss is resized and kept, byte for byte what was served", async () => {
    let kept: Uint8Array | null = null
    routes({ [read(320)]: miss, [MAIN]: ok(await png()), [write(320)]: (i) => { kept = i?.body as Uint8Array; return new Response("{}") } })
    const res = await call("w=320")
    const served = Buffer.from(await res.arrayBuffer())
    expect((await sharp(served).metadata()).width).toBe(320)
    expect(Buffer.from(kept!).equals(served)).toBe(true)
    expect(res.headers.get("x-arweave-thumb")).toContain("mirror-write=ok")
  })

  it("an id that is not one of our cards is served but NEVER written to our bucket", async () => {
    routes({ [read(320)]: miss, [MAIN]: ok(await png()) }, false)
    const res = await call("w=320")
    expect(res.status).toBe(200)
    expect(res.headers.get("x-arweave-thumb")).toContain("mirror-write=skipped")
    expect(urls()).not.toContain(write(320))
  })

  it("a mirror that is down, or a failed write, never costs the reader the image", async () => {
    const original = await png()
    for (const down of [() => { throw new Error("ECONNRESET") }, () => new Response(null, { status: 503 }), () => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } })] as Handler[]) {
      routes({ [read(160)]: down, [MAIN]: ok(original), [write(160)]: () => new Response("no", { status: 500 }) })
      const res = await call("w=160")
      expect(res.status).toBe(200)
      expect(res.headers.get("x-arweave-thumb")).toContain("mirror-write=failed")
    }
  })
})

describe("two gateways", () => {
  it("art arweave.net does not hold comes from Candy's gateway", async () => {
    routes({ [read(640)]: miss, [MAIN]: gone, [CANDY]: ok(await png()), [write(640)]: () => new Response("{}") })
    const res = await call("w=640")
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("image/webp")
  })
  it("a file only the second gateway has, too large to resize, fails open to THAT gateway", async () => {
    routes({ [read(640)]: miss, [MAIN]: gone, [CANDY]: () => new Response("x", { status: 200, headers: { "content-type": "image/png", "content-length": String(30 * 1024 * 1024) } }) })
    const res = await call("w=640")
    expect([res.status, res.headers.get("location"), res.headers.get("cache-control")]).toEqual([302, CANDY, "no-store"])
  })
  it("a clip has the same fallback, and only a bare transaction url does", () => {
    expect(arweaveFallbackUrl(MAIN)).toBe(CANDY)
    for (const u of [null, "", CANDY, "https://assets.nbatopshot.com/x.mp4", `${MAIN}/x`]) expect(arweaveFallbackUrl(u)).toBeNull()
  })
})

describe("the backfill job and the route agree", () => {
  it("bucket, keys, gateways and widths", async () => {
    const s = await import("../scripts/arweave-thumb-mirror.mjs")
    expect(s.BUCKET).toBe(ARWEAVE_THUMB_MIRROR_BUCKET)
    expect(s.GATEWAYS).toEqual([...ARWEAVE_GATEWAYS])
    expect(s.WIDTHS.length).toBeGreaterThan(0)
    for (const w of s.WIDTHS as IpfsThumbWidth[]) {
      expect(IPFS_THUMB_WIDTHS).toContain(w)
      expect(s.mirrorKey(ID, w)).toBe(arweaveThumbMirrorKey(ID, w))
    }
    expect([s.artId(MAIN), s.artId(CANDY), s.artId(null)]).toEqual([ID, null, null])
  })
  it("the resize is byte-identical to the route's", async () => {
    const original = await png()
    const s = await import("../scripts/arweave-thumb-mirror.mjs")
    routes({ [read(320)]: miss, [MAIN]: ok(original), [write(320)]: () => new Response("{}") })
    const res = await call("w=320")
    expect(Buffer.from(await res.arrayBuffer()).equals(await s.resizeToWebp(original, 320))).toBe(true)
  })
  it("the bucket is the one the migration creates", () => {
    const dir = path.join(process.cwd(), "supabase/migrations")
    const files = fs.readdirSync(dir).filter((f) => f.includes("arweave_thumb_mirror_bucket"))
    expect(files).toHaveLength(1)
    expect(fs.readFileSync(path.join(dir, files[0]), "utf8")).toContain(`values ('${ARWEAVE_THUMB_MIRROR_BUCKET}', '${ARWEAVE_THUMB_MIRROR_BUCKET}', true`)
  })
})
