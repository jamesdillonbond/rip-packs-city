// The arithmetic around the card scanner's two networks (assets/ocr/README.md): picture → numbers, "where is text" map →
// line boxes, letter scores → a string. No browser and no network here; text-reader.ts does those.

/** A line of text in the picture: centre, half-length along the line, half-height across it, and its angle in radians. */
export type TextLine = { cx: number; cy: number; hw: number; hh: number; angle: number; score: number }

/** Both sides must be a multiple of 32 for the finder. The short side is brought to `short` and the long side capped. */
export function finderSize(w: number, h: number, short: number, long: number): { w: number; h: number } {
  const k = Math.min(short / Math.min(w, h), long / Math.max(w, h))
  const r = (n: number) => Math.max(32, Math.round((n * k) / 32) * 32)
  return { w: r(w), h: r(h) }
}

/** RGBA pixels → the planar blue, green, red floats the networks were trained on. */
export function planar(rgba: ArrayLike<number>, w: number, h: number, mean: readonly number[], std: readonly number[]): Float32Array {
  const n = w * h
  const out = new Float32Array(n * 3)
  for (let c = 0; c < 3; c++) {
    const from = 2 - c
    for (let i = 0; i < n; i++) out[c * n + i] = (rgba[i * 4 + from] / 255 - mean[c]) / std[c]
  }
  return out
}
export const FIND_MEAN = [0.485, 0.456, 0.406] as const
export const FIND_STD = [0.229, 0.224, 0.225] as const
export const READ_HALF = [0.5, 0.5, 0.5] as const

/**
 * The finder's map (0..1 per pixel) → line boxes, in map pixels. Each connected patch above 0.3 is one line; its long axis
 * gives the tilt. The network marks a shrunken core of the text, so the box is grown back by the same rule it was trained
 * with (area × 1.6 ÷ perimeter). Patches too small or too faint to be text are dropped.
 */
export function findLines(map: ArrayLike<number>, w: number, h: number): TextLine[] {
  const seen = new Uint8Array(w * h)
  const stack = new Int32Array(w * h)
  const out: TextLine[] = []
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || map[start] <= 0.3) continue
    let top = 0
    stack[top++] = start
    seen[start] = 1
    const px: number[] = []
    let sum = 0, sx = 0, sy = 0
    while (top > 0) {
      const p = stack[--top]
      px.push(p)
      sum += map[p]
      const x = p % w, y = (p - x) / w
      sx += x
      sy += y
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const q = ny * w + nx
        if (!seen[q] && map[q] > 0.3) { seen[q] = 1; stack[top++] = q }
      }
    }
    const n = px.length
    const score = sum / n
    if (n < 12 || score < 0.5) continue
    const mx = sx / n, my = sy / n
    let xx = 0, yy = 0, xy = 0
    for (const p of px) { const x = p % w - mx, y = (p - (p % w)) / w - my; xx += x * x; yy += y * y; xy += x * y }
    // Text on a card held upright is never steep; a short, blocky patch has no reliable axis, so it counts as level.
    let angle = 0.5 * Math.atan2(2 * xy, xx - yy)
    if (Math.abs(angle) > 0.6 || xx < yy * 4) angle = 0
    const cos = Math.cos(angle), sin = Math.sin(angle)
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity
    for (const p of px) {
      const x = p % w - mx, y = (p - (p % w)) / w - my
      const a = x * cos + y * sin, b = -x * sin + y * cos
      if (a < a0) a0 = a
      if (a > a1) a1 = a
      if (b < b0) b0 = b
      if (b > b1) b1 = b
    }
    const lw = a1 - a0 + 1, lh = b1 - b0 + 1
    if (lw < 4 || lh < 3) continue
    const grow = (lw * lh * 1.6) / (2 * (lw + lh))
    const ca = (a0 + a1) / 2, cb = (b0 + b1) / 2
    out.push({ cx: mx + ca * cos - cb * sin + 0.5, cy: my + ca * sin + cb * cos + 0.5, hw: lw / 2 + grow, hh: lh / 2 + grow, angle, score })
  }
  return inReadingOrder(out)
}

/** Top to bottom, then left to right among boxes that sit on the same line. */
export const inReadingOrder = (lines: TextLine[]): TextLine[] => rowsOf(lines).flat()

/** The printed rows, top to bottom; a set code and its number are often two boxes in one row. */
export function rowsOf(lines: TextLine[]): TextLine[][] {
  const rows: TextLine[][] = []
  for (const l of [...lines].sort((a, b) => a.cy - b.cy)) {
    const row = rows.find((r) => Math.abs(r[0].cy - l.cy) < Math.min(r[0].hh, l.hh) * 0.8)
    if (row) row.push(l)
    else rows.push([l])
  }
  return rows.map((r) => r.sort((a, b) => a.cx - b.cx))
}

/** Per step, the likeliest letter; repeats collapse and class 0 is "nothing here". The last class is a space. */
export function lettersFrom(scores: ArrayLike<number>, steps: number, classes: number, letters: readonly string[]): { text: string; sure: number } {
  let text = "", last = 0, sum = 0, n = 0
  for (let t = 0; t < steps; t++) {
    let best = 0, v = -Infinity
    for (let c = 0; c < classes; c++) if (scores[t * classes + c] > v) { v = scores[t * classes + c]; best = c }
    if (best !== 0 && best !== last) { text += best === classes - 1 ? " " : (letters[best - 1] ?? ""); sum += v; n++ }
    last = best
  }
  return { text: text.trim(), sure: n ? sum / n : 0 }
}

/**
 * The part of the camera frame under a guide drawn over the preview. The preview fills its box the way `object-fit: cover`
 * does, so whatever hangs over is hidden; a guide in the box is not the same fraction of the frame.
 */
export function underGuide(frame: { w: number; h: number }, box: { w: number; h: number }, guide: { x: number; y: number; w: number; h: number }): { x: number; y: number; w: number; h: number } {
  if (!(box.w > 0 && box.h > 0)) return guide
  const k = Math.max(box.w / frame.w, box.h / frame.h)
  const dw = frame.w * k, dh = frame.h * k
  return { x: ((dw - box.w) / 2 + guide.x * box.w) / dw, y: ((dh - box.h) / 2 + guide.y * box.h) / dh, w: (guide.w * box.w) / dw, h: (guide.h * box.h) / dh }
}
