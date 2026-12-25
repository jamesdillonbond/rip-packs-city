import { describe, it, expect } from "vitest"
import fs from "node:fs"
import { findLines, finderSize, inReadingOrder, lettersFrom, planar, READ_HALF, rowsOf, underGuide } from "@/lib/physical/text-lines"

// 2026-12-24: the arithmetic around the card scanner's reader. The networks themselves were measured in Chrome on
// simulated phone photos (docs/physical/scan-to-claim.md); here every step has an answer that can be worked out by hand.

const paint = (w: number, h: number, on: (x: number, y: number) => number) => Float32Array.from({ length: w * h }, (_, i) => on(i % w, Math.floor(i / w)))

describe("findLines", () => {
  it("a level bar: centred on it, grown back by area x 1.6 / perimeter", () => {
    const [l, ...rest] = findLines(paint(200, 60, (x, y) => (x >= 40 && x < 140 && y >= 20 && y < 30 ? 0.9 : 0)), 200, 60)
    expect(rest).toEqual([])
    const grow = (100 * 10 * 1.6) / 220
    expect(l.cx).toBeCloseTo(90, 5)
    expect(l.cy).toBeCloseTo(25, 5)
    expect(l.hw).toBeCloseTo(50 + grow, 5)
    expect(l.hh).toBeCloseTo(5 + grow, 5)
    expect(l.angle).toBeCloseTo(0, 5)
  })
  it("a tilted bar keeps its tilt, either way", () => {
    for (const a of [0.08, -0.08]) {
      const [l] = findLines(paint(300, 120, (x, y) => {
        const u = (x - 150) * Math.cos(a) + (y - 60) * Math.sin(a), v = -(x - 150) * Math.sin(a) + (y - 60) * Math.cos(a)
        return Math.abs(u) < 90 && Math.abs(v) < 7 ? 0.9 : 0
      }), 300, 120)
      expect(l.angle).toBeCloseTo(a, 2)
      expect(l.hh).toBeLessThan(20)
    }
  })
  it("specks and faint patches are not text; nothing is an empty list", () => {
    expect(findLines(paint(100, 50, (x, y) => (x < 3 && y < 3 ? 1 : 0)), 100, 50)).toEqual([])
    expect(findLines(paint(100, 50, (x, y) => (x > 10 && x < 80 && y > 10 && y < 20 ? 0.4 : 0)), 100, 50)).toEqual([])
    expect(findLines(new Float32Array(5000), 100, 50)).toEqual([])
  })
})

describe("the rest of the arithmetic", () => {
  it("reads top to bottom, then left to right on one line even when it slopes", () => {
    const l = (cx: number, cy: number) => ({ cx, cy, hw: 20, hh: 8, angle: 0, score: 1 })
    expect(inReadingOrder([l(150, 50), l(40, 90), l(30, 54), l(90, 10)]).map((x) => [x.cx, x.cy])).toEqual([[90, 10], [30, 54], [150, 50], [40, 90]])
  })
  it("a set code and its number in two boxes are one row", () => {
    const l = (cx: number, cy: number) => ({ cx, cy, hw: 20, hh: 8, angle: 0, score: 1 })
    expect(rowsOf([l(150, 90), l(40, 92), l(90, 10)]).map((r) => r.map((x) => x.cx))).toEqual([[90], [40, 150]])
  })
  it("letters: repeats collapse, a blank between two lets a letter double, the last class is a space", () => {
    const letters = ["1", "2", "/"], classes = 5
    const steps = [1, 1, 0, 1, 2, 3, 4, 2, 0]
    const scores = steps.flatMap((s) => Array.from({ length: classes }, (_, c) => (c === s ? 0.9 : 0.02)))
    const got = lettersFrom(scores, steps.length, classes, letters)
    expect(got.text).toBe("112/ 2")
    expect(got.sure).toBeCloseTo(0.9, 5)
    expect(lettersFrom([0.9, 0.1], 1, 2, letters)).toEqual({ text: "", sure: 0 })
  })
  it("pixels: blue plane first, scaled to -1..1, alpha dropped", () => {
    expect([...planar([255, 0, 127.5, 9], 1, 1, READ_HALF, READ_HALF)]).toEqual([0, -1, 1])
  })
  it("the finder's picture is a multiple of 32 on both sides, small ones grown, long ones capped", () => {
    expect(finderSize(1000, 460, 480, 1280)).toEqual({ w: 1056, h: 480 })
    expect(finderSize(1600, 300, 480, 1280)).toEqual({ w: 1280, h: 256 })
    for (const [w, h] of [[37, 900], [1600, 1067], [900, 1200]]) for (const v of Object.values(finderSize(w, h, 480, 1280))) expect(v % 32).toBe(0)
  })
  it("the guide: same fractions when the shapes match, shifted when the preview crops, untouched when the size is unknown", () => {
    const g = { x: 0.1, y: 0.6, w: 0.8, h: 0.2 }
    const same = underGuide({ w: 900, h: 1200 }, { w: 300, h: 400 }, g)
    for (const k of ["x", "y", "w", "h"] as const) expect(same[k]).toBeCloseTo(g[k], 9)
    // A sideways webcam frame loses its sides instead of its top and bottom.
    const wide = underGuide({ w: 1600, h: 1200 }, { w: 300, h: 400 }, g)
    expect(wide.y).toBeCloseTo(0.6, 9)
    // Shown at 533 x 400 in a 300-wide box: 117 px hang over each side, and the guide starts 30 px in.
    expect(wide.x).toBeCloseTo((350 / 3 + 30) / (1600 / 3), 9)
    expect(wide.w).toBeCloseTo(240 / (1600 / 3), 9)
    expect(underGuide({ w: 1, h: 1 }, { w: 0, h: 0 }, g)).toEqual(g)
  })
})

describe("the files a phone downloads", () => {
  const script = fs.readFileSync("scripts/physical/copy-ocr-assets.mjs", "utf8")
  it("the build copies every file the reader asks for, and every source exists", () => {
    const reader = fs.readFileSync("lib/physical/text-reader.ts", "utf8")
    const wanted = [...reader.matchAll(/(?:open\("|\$\{BASE\})([\w.-]+\.(?:onnx|txt|mjs))/g)].map((m) => m[1])
    expect(new Set(wanted)).toEqual(new Set(["ort.wasm.min.mjs", "letters.txt", "text-find.onnx", "text-read.onnx"]))
    for (const f of wanted) expect(script).toContain(`"${f}"]`)
    const from = [...script.matchAll(/^ {2}\["([^"]+)", "/gm)].map((m) => m[1])
    expect(from.length).toBeGreaterThanOrEqual(6)
    for (const f of from) expect(fs.existsSync(f), f).toBe(true)
  })
  it("one letter per line, as many as the reader can answer, and the licence travels with the models", () => {
    const letters = fs.readFileSync("assets/ocr/letters.txt", "utf8").split("\n")
    expect(letters).toHaveLength(6623)
    for (const c of "ABCOPSTVXYZ0123456789/*-") expect(letters).toContain(c)
    expect(fs.readFileSync("assets/ocr/LICENSE", "utf8")).toContain("Apache License")
  })
})
