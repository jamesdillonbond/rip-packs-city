// The Whale Watch OG card is what X shows under @RipPacksCity's whale posts, and the
// account never names a collector there (Trevor, 2026-12-13). The card used to print
// "Top spender this week: <username> · $NK" in its footer. Pin the property: the route
// reads no leader / username field and calls no name formatter.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

const src = stripComments(
  readFileSync(join(__dirname, "..", "app/api/og/insights/whales/route.tsx"), "utf8"),
)

describe("Whale Watch OG card names no collector", () => {
  it("never reads the leaders list or a username", () => {
    expect(src).not.toMatch(/\bleaders\b/)
    expect(src).not.toMatch(/\busername\b/)
    expect(src).not.toMatch(/\bwhaleName\b/)
    expect(src).not.toMatch(/Top spender/i)
  })
  it("still renders the three headline stats", () => {
    for (const label of ["Whales tracked", "Active this week", "Spent this week"]) expect(src).toContain(label)
  })
})
