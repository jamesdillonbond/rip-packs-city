import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

/**
 * 2026-12-19: on 12-19, every fmv-recalc run from 4:28 to 6:48 AM PT hit `statement timeout`
 * on Step 2a-quater's 90d widening read (one 500-edition slice). Those thin editions were
 * then priced on their bare 30d set, written at liquidity 1, and published as LOW, about 300
 * per run. The next clean daytime pass promoted them back. That was the diurnal Top Shot
 * HIGH+MEDIUM swing (−600 / +600): 454 of the 625 MEDIUM→LOW editions that night had 6+
 * market sales in 90 days. The run read ok=true and recorded nothing.
 *
 * The property: an edition whose widening read failed is NOT written. It keeps its previous
 * snapshot, and the run records how many were skipped, paired with the error.
 */
const src = readFileSync(join(process.cwd(), "app/api/fmv-recalc/route.ts"), "utf8")
const step2aq = src.slice(
  src.indexOf("// ── Step 2a-quater:"),
  src.indexOf("// ── Step 3:"),
)
const step4 = src.slice(src.indexOf("// ── Step 4:"), src.indexOf("const CHUNK_SIZE = 100"))

describe("fmv-recalc — a failed 90d widening read must not publish a thin-set price", () => {
  it("guards the slices (both steps found)", () => {
    expect(step2aq.length).toBeGreaterThan(1000)
    expect(step4.length).toBeGreaterThan(1000)
  })

  it("a failed slice records its editions instead of only skipping the adoption", () => {
    expect(step2aq).toMatch(/if \(extSliceFailed\) \{\s*for \(const id of slice\) extWidenFailedIds\.add\(id\)/)
  })

  it("Step 4 skips those editions before pricing them", () => {
    const skip = step4.indexOf("if (extWidenFailedIds.has(editionId)) { extWidenSkipped++; continue }")
    const price = step4.indexOf("dampenGrailSpike(edEntry.sales")
    expect(skip).toBeGreaterThan(-1)
    expect(price).toBeGreaterThan(skip)
  })

  it("the run record carries the skip count paired with its error", () => {
    expect(src).toContain("ext_widen_skipped: extWidenSkipped,")
    expect(src).toContain("ext_widen_error: extWidenError,")
    expect(step2aq).toContain("extWidenError ??= `90d extension read failed")
  })

  it("slices are small enough to finish cold (≤ 100 editions), and a failed page is retried", () => {
    const m = /const EXT_IN_CHUNK = (\d+)/.exec(step2aq)
    expect(m).not.toBeNull()
    expect(Number(m![1])).toBeLessThanOrEqual(100)
    expect(step2aq).toMatch(/for \(let attempt = 0; attempt < 2; attempt\+\+\)/)
  })
})
