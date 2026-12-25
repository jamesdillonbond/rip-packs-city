import { beforeEach, describe, expect, it, vi } from "vitest"
import fs from "node:fs"
import path from "node:path"
import sharp from "sharp"
import zlib from "node:zlib"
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

// 2026-12-25 — the first scheduled run of the backfill went red on two ids that fail the same way on every run: a
// collection cover that is a video, and one over the pixel limit the route decodes with. Counted as failures they
// were 2 of 10 tried (2 of 2 on a quiet day), so the job would have been red daily and a dead gateway would have
// looked like any other day. Pinned: those two are "cannot be mirrored", a real failure is still a red run, and
// only what is known to be permanent is ever moved out of the failures.
//
// INVERTED the same afternoon: the first version (and this file) required EVERY gateway to say "video". The job's
// first real run on it was red again, because arweave.net timed out for that id while Candy's gateway answered
// 200 video/mp4. A transaction id names fixed bytes, so one gateway's answer is the answer.
describe("the backfill job has three outcomes", () => {
  const video: Handler = () => new Response("x", { status: 200, headers: { "content-type": "video/mp4" } })
  const html: Handler = () => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } })
  const dead: Handler = () => { throw new Error("ECONNRESET") }
  const load = () => import("../scripts/arweave-thumb-mirror.mjs")

  it("art a gateway serves as a video is named a video, whatever the other gateway did (12-25: arweave.net timed out, Candy's said video)", async () => {
    const s = await load()
    routes({ [MAIN]: video, [CANDY]: video })
    const both = await s.download(ID)
    expect([both.buf, both.video]).toEqual([null, true])
    expect(both.attempts).toEqual(["arweave.net:200:video/mp4", "candy.permaweb.services:200:video/mp4"])
    const cases: [Handler, Handler][] = [[dead, video], [video, dead], [gone, video], [video, gone], [video, html], [html, video]]
    for (const [a, b] of cases) {
      routes({ [MAIN]: a, [CANDY]: b })
      const got = await s.download(ID)
      expect([got.buf, got.video]).toEqual([null, true])
    }
  })

  it("with NO gateway saying video, nothing is called one: gateways down, a 404, or a 200 that is a web page", async () => {
    const s = await load()
    const cases: [Handler, Handler][] = [[html, html], [gone, gone], [dead, dead], [dead, gone], [html, dead], [gone, html]]
    for (const [a, b] of cases) {
      routes({ [MAIN]: a, [CANDY]: b })
      const got = await s.download(ID)
      expect([got.buf, got.video]).toEqual([null, false])
    }
  })

  it("an image on the second gateway is still fetched when the first answers a video", async () => {
    const s = await load()
    routes({ [MAIN]: video, [CANDY]: ok(await png()) })
    const got = await s.download(ID)
    expect(got.buf).not.toBeNull()
    expect(got.host).toBe("candy.permaweb.services")
  })

  it("sharp's own pixel-limit refusal is recognised, and no other error is", async () => {
    const s = await load()
    const refused = await sharp(await png(), { limitInputPixels: 100 }).resize({ width: 320 }).webp().toBuffer().then(() => null, (e: unknown) => e)
    expect(refused).toBeInstanceOf(Error)
    expect(s.isOverPixelLimit(refused)).toBe(true)
    for (const other of [new Error("upload failed x/320.webp: HTTP 500 no"), new Error("mirror list failed id=x: HTTP 503"), new Error("Input buffer contains unsupported image format"), "timeout", null, undefined]) {
      expect(s.isOverPixelLimit(other)).toBe(false)
    }
  })

  it("the exit code: the two ids alone are a green run, a real failure is a red one, and a mass of 'cannot' is refused", async () => {
    const { exitCode } = await load()
    // The 12-25 run as it is now counted, then a quiet day with nothing new, then a run that looked at nothing.
    expect(exitCode({ attempted: 3933, mirrored: 8, failed: 0, cannot: 2 })).toBe(0)
    expect(exitCode({ attempted: 3933, mirrored: 0, failed: 0, cannot: 2 })).toBe(0)
    expect(exitCode({ attempted: 0, mirrored: 0, failed: 0, cannot: 0 })).toBe(0)
    expect(exitCode({ attempted: 389, mirrored: 0, failed: 0, cannot: 2 })).toBe(0)
    // A failure is counted against what was tried, never diluted by what was already complete or cannot be done.
    expect(exitCode({ attempted: 3933, mirrored: 8, failed: 2, cannot: 0 })).toBe(1)
    expect(exitCode({ attempted: 3933, mirrored: 0, failed: 1, cannot: 2 })).toBe(1)
    expect(exitCode({ attempted: 3933, mirrored: 100, failed: 5, cannot: 0 })).toBe(0)
    expect(exitCode({ attempted: 3933, mirrored: 100, failed: 6, cannot: 0 })).toBe(1)
    // 78 of 3,933 is 1.98 %, 79 is 2.01 %.
    expect(exitCode({ attempted: 3933, mirrored: 8, failed: 0, cannot: 78 })).toBe(0)
    expect(exitCode({ attempted: 3933, mirrored: 8, failed: 0, cannot: 79 })).toBe(1)
  })

  describe("a whole run", () => {
    const id = (tag: string) => tag.padEnd(43, "x")
    const [IMG, VID, HUGE] = [id("img"), id("vid"), id("huge")]
    const done = Array.from({ length: 100 }, (_, i) => id(`done${i}`))
    const covers = [...done.slice(0, 50), IMG, VID, HUGE, ...done.slice(50)]
    /** A real PNG whose header claims 10,000 x 10,000: sharp refuses it at the limit without decoding anything. */
    const overLimitPng = async () => {
      const b = Buffer.from(await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer())
      b.writeUInt32BE(10_000, 16)
      b.writeUInt32BE(10_000, 20)
      b.writeUInt32BE(zlib.crc32(b.subarray(12, 29)), 29)
      return b
    }
    async function run({ videoFirstGateway = video, imageGateway, uploadStatus = 200 }: { videoFirstGateway?: Handler; imageGateway?: Handler; uploadStatus?: number } = {}) {
      const s = await load()
      const small = await png()
      const huge = await overLimitPng()
      const uploads: string[] = []
      const gateways: Record<string, Handler> = {
        [`${ARWEAVE_GATEWAYS[0]}${IMG}`]: imageGateway ?? ok(small),
        [`${ARWEAVE_GATEWAYS[1]}${IMG}`]: imageGateway ?? ok(small),
        [`${ARWEAVE_GATEWAYS[0]}${VID}`]: videoFirstGateway,
        [`${ARWEAVE_GATEWAYS[1]}${VID}`]: video,
        [`${ARWEAVE_GATEWAYS[0]}${HUGE}`]: ok(huge),
      }
      fetchMock.mockImplementation(async (u: unknown, init?: RequestInit) => {
        const url = String(u)
        if (url === `${SB}/rest/v1/rpc/get_candy_collection_index`) return Response.json({ collections: covers.map((c) => ({ cover: `https://arweave.net/${c}` })) })
        if (url === `${SB}/storage/v1/object/list/${ARWEAVE_THUMB_MIRROR_BUCKET}`) {
          const prefix = String(JSON.parse(String(init?.body)).prefix).replace("/", "")
          return Response.json(done.includes(prefix) ? s.WIDTHS.map((w: number) => ({ name: `${w}.webp` })) : [])
        }
        if (url.startsWith(`${SB}/storage/v1/object/${ARWEAVE_THUMB_MIRROR_BUCKET}/`)) { uploads.push(url.slice(url.indexOf(ARWEAVE_THUMB_MIRROR_BUCKET))); return new Response("{}", { status: uploadStatus }) }
        const h = gateways[url]
        if (!h) throw new Error(`unexpected fetch ${url}`)
        return h(init)
      })
      const lines: string[] = []
      const log = vi.spyOn(console, "log").mockImplementation((m?: unknown) => { lines.push(String(m)) })
      try {
        const code = await s.main(["--covers-only"])
        const summary = JSON.parse(lines.find((l) => l.trimStart().startsWith("{"))!)
        return { code, summary, uploads: uploads.sort(), lines }
      } finally {
        log.mockRestore()
      }
    }

    it("one image, one video, one over-limit image among 100 already mirrored: mirrors the one, names the other two, and is green", async () => {
      const r = await run()
      expect(r.code).toBe(0)
      expect(r.summary).toMatchObject({ attempted: 103, already_complete: 100, mirrored: 1, failed: 0, cannot_mirror: { video: 1, over_pixel_limit: 1 }, not_attempted: 0 })
      expect(r.uploads).toEqual(s_keys(IMG))
      expect(r.lines.some((l) => l.includes(VID) && l.includes("cannot be mirrored: a video"))).toBe(true)
      expect(r.lines.some((l) => l.includes(HUGE) && l.includes("cannot be mirrored: over the pixel limit"))).toBe(true)
      expect(r.lines.some((l) => l.includes("✗"))).toBe(false)
    })

    it("the 12-25 afternoon run: the first gateway times out for the video and the second says video, and the run is still green", async () => {
      const r = await run({ videoFirstGateway: dead })
      expect(r.summary).toMatchObject({ mirrored: 1, failed: 0, cannot_mirror: { video: 1, over_pixel_limit: 1 } })
      expect(r.lines.some((l) => l.includes("✗"))).toBe(false)
      expect(r.code).toBe(0)
    })

    it("an image no gateway will serve is a FAILURE and a red run", async () => {
      for (const down of [dead, gone, html]) {
        const r = await run({ imageGateway: down })
        expect(r.summary).toMatchObject({ mirrored: 0, failed: 1, cannot_mirror: { video: 1, over_pixel_limit: 1 } })
        expect(r.lines.some((l) => l.includes("✗") && l.includes(IMG))).toBe(true)
        expect(r.code).toBe(1)
      }
    })

    it("an upload the mirror refuses is a FAILURE too, never 'cannot be mirrored'", async () => {
      const r = await run({ uploadStatus: 500 })
      expect(r.summary).toMatchObject({ mirrored: 0, failed: 1, cannot_mirror: { video: 1, over_pixel_limit: 1 } })
      expect(r.code).toBe(1)
    })

    const s_keys = (i: string) => [320, 640].map((w) => `${ARWEAVE_THUMB_MIRROR_BUCKET}/${i}/${w}.webp`)
  })
})

