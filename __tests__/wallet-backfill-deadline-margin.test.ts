// 2026-12-02 — /api/wallet-backfill stops its walk at SOFT_DEADLINE_MS and then
// runs a final upsert, a wallet-wide metadata post-pass, a stamp, its run row and
// the continuation dispatch. Those steps took ~50 s at p99 (RPC peaks 56 s and
// 117 s), and with a 40 s margin (260 s deadline, 300 s wall) the tail was killed
// by Vercel: no run row, no continuation. This pins the margin from the SOURCE so
// a later "give the walk a bit more time" cannot quietly put it back.
import { describe, it, expect } from "vitest"
import { readFileSync } from "fs"
import { resolve } from "path"

const MIN_POST_LOOP_MARGIN_MS = 60_000

function readConstants(src: string) {
  const deadline = src.match(/^const SOFT_DEADLINE_MS = ([\d_]+)\s*$/m)
  const wall = src.match(/^export const maxDuration = (\d+)\s*$/m)
  return {
    deadlineMs: deadline ? Number(deadline[1].replace(/_/g, "")) : NaN,
    wallMs: wall ? Number(wall[1]) * 1000 : NaN,
  }
}

describe("wallet-backfill leaves room after its soft deadline", () => {
  it("SOFT_DEADLINE_MS sits at least 60 s under maxDuration", () => {
    const src = readFileSync(resolve(__dirname, "../app/api/wallet-backfill/route.ts"), "utf8")
    const { deadlineMs, wallMs } = readConstants(src)
    expect(Number.isFinite(deadlineMs)).toBe(true)
    expect(Number.isFinite(wallMs)).toBe(true)
    expect(wallMs - deadlineMs).toBeGreaterThanOrEqual(MIN_POST_LOOP_MARGIN_MS)
  })

  it("CONTROL: the old 260 s deadline under a 300 s wall fails the margin", () => {
    const { deadlineMs, wallMs } = readConstants(
      "const SOFT_DEADLINE_MS = 260_000\nexport const maxDuration = 300\n"
    )
    expect(wallMs - deadlineMs).toBeLessThan(MIN_POST_LOOP_MARGIN_MS)
  })
})
