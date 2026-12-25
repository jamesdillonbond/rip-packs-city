// The pictures the card scanner reads: where the guide is, cutting a camera frame or photo down to the part that holds the
// card line, and starting the reader. Shared by the one-card scanner and the stack.

import { underGuide } from "./text-lines"
import type { TextReader } from "./text-reader"

export type Crop = { x: number; y: number; w: number; h: number }
/** The guide box: the bottom strip of a card held to fill the frame. */
export const GUIDE: Crop = { x: 0.06, y: 0.62, w: 0.88, h: 0.22 }
/** Slab mode: the label at the top of a PSA slab held to fill the frame. */
export const GUIDE_SLAB: Crop = { x: 0.04, y: 0.05, w: 0.92, h: 0.28 }
/** The widest picture worth reading; a phone photo is three times that and the reader works from this size anyway. */
const WIDEST = 1600

/** Cut the part to read out of the camera frame or photo. */
export function cut(source: CanvasImageSource, sw: number, sh: number, crop: Crop): HTMLCanvasElement {
  const x = Math.max(0, crop.x * sw), y = Math.max(0, crop.y * sh)
  const w = Math.min(sw - x, crop.w * sw), h = Math.min(sh - y, crop.h * sh)
  const k = Math.min(1, WIDEST / Math.max(1, w))
  const c = document.createElement("canvas")
  c.width = Math.max(1, Math.round(w * k))
  c.height = Math.max(1, Math.round(h * k))
  c.getContext("2d")!.drawImage(source, x, y, w, h, 0, 0, c.width, c.height)
  return c
}
/** A hand is never exact: read a little past the drawn guide, above, below and to the sides. */
const around = (g: Crop): Crop => ({ x: 0, y: Math.max(0, g.y - 0.06), w: 1, h: Math.min(1, g.h + 0.12) })

/** What is under the guide right now. The preview hides the edges of the frame, so the guide is mapped to the frame itself. */
export function frameUnderGuide(v: HTMLVideoElement, guide: Crop): HTMLCanvasElement {
  return cut(v, v.videoWidth, v.videoHeight, underGuide({ w: v.videoWidth, h: v.videoHeight }, { w: v.clientWidth, h: v.clientHeight }, around(guide)))
}

/** The half of the frame above the guide, where the card's name is. All of the frame, not only the part the preview shows. */
export const aboveGuide = (v: HTMLVideoElement): HTMLCanvasElement => cut(v, v.videoWidth, v.videoHeight, UPPER)
const UPPER: Crop = { x: 0, y: 0, w: 1, h: 0.5 }

/**
 * The looks to take at a photo, in order. Every covered game prints its line at the foot of the card, so the lower half
 * first. A close-up of the line, or a card high in the picture, is found by the second look at all of it.
 * upper is only for the name, when several cards carry the number.
 */
export function photoLooks(img: HTMLImageElement): { whole: () => HTMLCanvasElement; lower: () => HTMLCanvasElement; upper: () => HTMLCanvasElement } {
  const at = (crop: Crop) => () => cut(img, img.naturalWidth, img.naturalHeight, crop)
  return { whole: at({ x: 0, y: 0, w: 1, h: 1 }), lower: at({ x: 0, y: 0.5, w: 1, h: 0.5 }), upper: at(UPPER) }
}

/** Opens a photo for reading. The address it is read from is freed either way. */
export async function withPhoto<T>(file: File, work: (img: HTMLImageElement) => Promise<T>): Promise<T> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return await work(img)
  } finally {
    URL.revokeObjectURL(url)
  }
}

export const READER_LOADING = "Loading the card reader (about 7 MB the first time)…"
/** Starts the reader. A browser that refuses the engine can wait for good instead of failing, so the wait has an end. */
export async function startReader(): Promise<TextReader> {
  const { createTextReader } = await import("./text-reader")
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([
    createTextReader(),
    new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("reader did not start")), 120_000) }),
  ]).finally(() => clearTimeout(timer))
}
