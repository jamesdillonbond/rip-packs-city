// The Underpriced #1s board states its population ("editions whose #1 is estimated at
// $N or more"). N lives in four places; this file reds when the two that cannot import
// the constant — the GitHub workflow's input default and the runner script's FLOOR
// default — drift from it, so the board never describes a population the ingest does
// not walk. (2026-12-05: the copy claimed "every Top Shot headline serial currently
// listed" over a walk of ~260 editions above a $100 #1 estimate.)
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { UNDERPRICED_SERIALS_TARGET_FLOOR_USD } from "@/lib/insights/underpriced-serials-scope"

const root = join(__dirname, "..")
const read = (p: string) => readFileSync(join(root, p), "utf8")

describe("underpriced serials scope floor", () => {
  it("the workflow's floor input default equals the constant", () => {
    const yml = read(".github/workflows/topshot-active-listings-ingest.yml")
    const m = yml.match(/floor:\s*\n(?:\s+[a-z_]+:.*\n)*?\s+default:\s*"(\d+)"/)
    expect(m, "floor input default not found").not.toBeNull()
    expect(Number(m![1])).toBe(UNDERPRICED_SERIALS_TARGET_FLOOR_USD)
  })

  it("the runner script's FLOOR default equals the constant", () => {
    const src = read("scripts/ingest-topshot-active-listings.mjs")
    const m = src.match(/const FLOOR = [^\n]*: (\d+);/)
    expect(m, "FLOOR default not found").not.toBeNull()
    expect(Number(m![1])).toBe(UNDERPRICED_SERIALS_TARGET_FLOOR_USD)
  })

  it("the ingest route and the board copy read the constant, not a literal", () => {
    expect(read("app/api/cron/topshot-active-listings-ingest/route.ts")).toMatch(
      /const DEFAULT_FLOOR = UNDERPRICED_SERIALS_TARGET_FLOOR_USD;/,
    )
    const client = read("app/insights/underpriced-serials/UnderpricedSerialsBoardClient.tsx")
    expect(client).toMatch(/estimated at \$\$\{SCOPE_FLOOR\} or more/)
    // The market-wide claims this replaced must not return.
    expect(client).not.toMatch(/For every Top Shot <strong>headline serial<\/strong> currently listed/)
    expect(client).not.toMatch(/the board is empty when nothing's listed below value/)
  })
})
