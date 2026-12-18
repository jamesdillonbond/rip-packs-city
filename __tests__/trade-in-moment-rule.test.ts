import { describe, it, expect } from "vitest"
import { readdirSync, readFileSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { stripComments } from "../scripts/lib/strip-comments.mjs"
import { TRADE_IN_MOMENT_RULE } from "@/lib/insights/trade-in-moment-rule"

// lib/insights/trade-in-moment-rule.ts — Top Shot's published rule for which Moments can be bid in a
// trade-in auction (2026-12-18). Three surfaces used to say it was "decided in the Top Shot app
// (locked, or still in a pack)". Top Shot's support article answers it: locked counts, listed does not
// until delisted. One constant, so the sentence cannot be corrected on one surface and missed on two —
// the /analytics/listings defect of the same day.

describe("TRADE_IN_MOMENT_RULE", () => {
  it("says a locked Moment can be bid, a listed one must be delisted, and whose rule it is", () => {
    expect(TRADE_IN_MOMENT_RULE).toMatch(/locked Moment can be bid/)
    expect(TRADE_IN_MOMENT_RULE).toMatch(/listed for sale has to be delisted first/)
    expect(TRADE_IN_MOMENT_RULE).toMatch(/^Per Top Shot's auction rules/)
  })

  it("does not imply a check RPC does not make: it says listings are not checked", () => {
    expect(TRADE_IN_MOMENT_RULE).toMatch(/RPC does not check listings\.$/)
  })

  it("says 'Moment', never 'NFT' (Top Shot's word, and the builder page's)", () => {
    expect(TRADE_IN_MOMENT_RULE).not.toMatch(/NFT/i)
  })
})

function* walk(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name === ".next") continue
      yield* walk(full)
    } else if (/\.tsx?$/.test(e.name)) yield full
  }
}
const rel = (f: string) => relative(process.cwd(), f).split(sep).join("/")

describe("one rule, one constant", () => {
  const files = ["app", "components", "lib"].flatMap((r) => [...walk(join(process.cwd(), r))])

  it("the walk inspected the tree (a guard that reads nothing passes too)", () => {
    expect(files.length).toBeGreaterThan(1500)
  })

  it("no surface still says an AUCTION Moment's eligibility is undecided ('whether a particular Moment can be committed…')", () => {
    // Scoped to the auction sentence. The concierge's Top Shot This tool also says "Eligibility is decided
    // in the Top Shot app" — a different trade-in programme whose rules this change did not read; it stays.
    const OLD = /(?:accepts a particular Moment|particular Moment can be committed)/
    const stale = files.filter((f) => OLD.test(stripComments(readFileSync(f, "utf8")))).map(rel)
    expect(stale).toEqual([])
  })

  it("the edition page, the wallet arm and the concierge all state it through the constant", () => {
    for (const f of [
      "components/entity/TradeInOfficialValue.tsx",
      "app/insights/trade-in-auctions/TradeInAuctionsClient.tsx",
      "app/api/support-chat/route.ts",
    ]) {
      const src = stripComments(readFileSync(join(process.cwd(), f), "utf8"))
      expect(src, f).toMatch(/import \{ TRADE_IN_MOMENT_RULE \} from "@\/lib\/insights\/trade-in-moment-rule"/)
      // Imported AND used: an import alone would pass a presence check.
      expect((src.match(/TRADE_IN_MOMENT_RULE/g) ?? []).length, f).toBeGreaterThanOrEqual(2)
    }
  })

  it("the sentence itself is written in exactly one file", () => {
    const holders = files.filter((f) => /a locked Moment can be bid/.test(stripComments(readFileSync(f, "utf8")))).map(rel)
    expect(holders).toEqual(["lib/insights/trade-in-moment-rule.ts"])
  })
})
