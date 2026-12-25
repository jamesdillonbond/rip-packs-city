// Reads the text in a picture on the collector's own device (2026-12-24). Replaces tesseract.js, which is made for scanned
// pages: on 94 simulated phone photos of real cards it found 33, this finds 80 or more (docs/physical/scan-to-claim.md). The
// networks and the runtime come from /ocr/ on our own origin (scripts/physical/copy-ocr-assets.mjs); nothing is sent.

import { FIND_MEAN, FIND_STD, findLines, finderSize, lettersFrom, planar, READ_HALF, rowsOf, type TextLine } from "./text-lines"

type Tensor = { data: Float32Array; dims: readonly number[] }
type Session = { inputNames: readonly string[]; outputNames: readonly string[]; run: (feeds: Record<string, unknown>) => Promise<Record<string, Tensor>>; release: () => Promise<void> }
type Runtime = {
  env: { wasm: { wasmPaths?: string; numThreads?: number; proxy?: boolean } }
  Tensor: new (type: "float32", data: Float32Array, dims: number[]) => Tensor
  InferenceSession: { create: (url: string, o: { executionProviders: string[] }) => Promise<Session> }
}
/**
 * read: every line, top to bottom. With `enough`, rows are read from the bottom up and it stops once `enough` says so: a
 * card's number is at its foot, and the dozen lines of rules text above it cost most of the time.
 */
export type TextReader = { read: (picture: HTMLCanvasElement, enough?: (text: string) => boolean) => Promise<string>; close: () => void }

const BASE = "/ocr/"
/** The reader takes lines 48 px tall. */
const TALL = 48
/** Longer than any identity line; a paragraph of rules text is cut, not squeezed. */
const LONGEST = 1200
const MIN_SURE = 0.5
/** A card's bottom third holds about a dozen lines. */
const MOST_LINES = 24

export async function createTextReader(): Promise<TextReader> {
  const url = `${BASE}ort.wasm.min.mjs`
  const ort = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url)) as Runtime
  ort.env.wasm.wasmPaths = BASE
  ort.env.wasm.numThreads = 1
  // Runs in a worker, so the page stays alive while a card is read.
  ort.env.wasm.proxy = true
  const open = (f: string) => ort.InferenceSession.create(`${BASE}${f}`, { executionProviders: ["wasm"] })
  const [res, find] = await Promise.all([fetch(`${BASE}letters.txt`), open("text-find.onnx")])
  if (!res.ok) throw new Error(`letters.txt HTTP ${res.status}`)
  const letters = (await res.text()).split("\n")
  const read = await open("text-read.onnx")

  const pixels = (w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) => {
    const c = document.createElement("canvas")
    c.width = w
    c.height = h
    const ctx = c.getContext("2d", { willReadFrequently: true })!
    ctx.imageSmoothingQuality = "high"
    draw(ctx)
    return ctx.getImageData(0, 0, w, h).data
  }
  const run = async (s: Session, data: Float32Array, w: number, h: number) =>
    (await s.run({ [s.inputNames[0]]: new ort.Tensor("float32", data, [1, 3, h, w]) }))[s.outputNames[0]]

  const readLine = async (picture: HTMLCanvasElement, l: TextLine, sx: number, sy: number): Promise<string> => {
    const hw = l.hw * sx, hh = l.hh * sy
    const w = Math.min(LONGEST, Math.max(16, Math.round((hw / hh) * TALL)))
    const k = TALL / (hh * 2)
    const px = pixels(w, TALL, (ctx) => {
      ctx.scale(k, k)
      ctx.translate(hw, hh)
      ctx.rotate(-l.angle)
      ctx.drawImage(picture, -l.cx * sx, -l.cy * sy)
    })
    const out = await run(read, planar(px, w, TALL, READ_HALF, READ_HALF), w, TALL)
    const got = lettersFrom(out.data, out.dims[1], out.dims[2], letters)
    return got.sure >= MIN_SURE ? got.text : ""
  }

  return {
    async read(picture, enough) {
      const s = finderSize(picture.width, picture.height, 480, 1280)
      const px = pixels(s.w, s.h, (ctx) => ctx.drawImage(picture, 0, 0, s.w, s.h))
      const map = await run(find, planar(px, s.w, s.h, FIND_MEAN, FIND_STD), s.w, s.h)
      const sx = picture.width / s.w, sy = picture.height / s.h
      let text = ""
      for (const row of rowsOf(findLines(map.data, s.w, s.h).slice(-MOST_LINES)).reverse()) {
        const parts: string[] = []
        for (const l of row) parts.push(await readLine(picture, l, sx, sy))
        text = [...parts, text].filter(Boolean).join(" ")
        if (enough?.(text)) break
      }
      return text
    },
    close() {
      void find.release().catch(() => undefined)
      void read.release().catch(() => undefined)
    },
  }
}
