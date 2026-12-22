import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import { SEALED_DISCLOSURE } from "@/lib/sealed/public-board-shape"

// Trevor, 2026-12-22: every public /sealed page carries the conflict-of-interest line from the 2026-12-13 plan,
// in the approved wording. Pins the wording and that each page renders the constant.

describe("sealed pages carry the LLC disclosure", () => {
  it("keeps the approved wording", () => {
    expect(SEALED_DISCLOSURE).toBe("Rip Packs City LLC sometimes buys and sells sealed product. Our prices and pack values are calculated the same way whether or not we hold a product.")
  })
  it.each(["components/sealed/SealedPublicBoard.tsx", "app/sealed/[id]/page.tsx", "app/sealed/set/[groupId]/page.tsx", "app/sealed/sets/page.tsx"])("%s renders it", (f) => {
    expect(readFileSync(path.join(process.cwd(), f), "utf8")).toMatch(/\{SEALED_DISCLOSURE\}/)
  })
})
