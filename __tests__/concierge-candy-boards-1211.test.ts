import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { CANDY_LICENCE_NOTES, candyLicenceNote } from "@/lib/candy/licence-notes"

/**
 * 2026-12-11 night (Candy roadmap, Trevor: "Do it all"):
 *  - the concierge can read Candy Set Completers and the ICON buyback board by name;
 *  - on a Candy question the Top-Shot-only set_completers board is refused AND names Candy's own board
 *    (before: a bare refusal, though Candy had the board);
 *  - the buyback board never calls a still-held count the total ever sold back;
 *  - the concierge is told Candy's DC licence has ended, from the same source the DC page shows.
 */
const src = readFileSync("app/api/support-chat/route.ts", "utf8")

describe("concierge — Candy boards added 12-11", () => {
  it("offers and routes candy_set_completers and candy_buyback", () => {
    expect(src).toMatch(/"candy_serial_premiums", "candy_set_completers", "candy_buyback", "candy_printing_premiums", "candy_squeeze", "pinnacle_capsules"(, "[a-z_]+")*\]/)
    expect(src).toContain('candy_set_completers: "candy-set-completers",')
    expect(src).toContain('if (toolInput.board === "candy_buyback") {')
    expect(src).toContain('.from("candy_buyback_board")')
  })
  it("names Candy's own set-completers board when the Top Shot one is refused on Candy", () => {
    expect(src).toContain(': onCandy && path === "set-completers" ? "candy_set_completers" : "";')
    // onCandy must be declared before the Top-Shot-only refusal reads it.
    expect(src.indexOf("const onCandy =")).toBeLessThan(src.indexOf('onCandy && path === "set-completers"'))
  })
  it("the buyback answer says the cards are still held, never 'ever sold back' as a total", () => {
    const block = src.slice(src.indexOf('if (toolInput.board === "candy_buyback") {'), src.indexOf('if (toolInput.board === "panini_pack_market")'))
    expect(block).toContain("cards_still_held")
    expect(block).toContain("Never call a count the total ever sold back")
    // A failed read is an error, never an empty board.
    expect(block).toMatch(/if \(error\) throw error/)
    expect(block).toContain('status: "error"')
  })
  it("the concierge's Candy line carries the DC licence note and forbids promising new DC drops", () => {
    // The prompt literal is cached, so it carries the note's text verbatim (no interpolation) — and must
    // stay identical to what the DC page shows.
    expect(src).toContain(`${CANDY_LICENCE_NOTES.dc.text} (source: ${CANDY_LICENCE_NOTES.dc.source}) — never say new DC drops are coming;`)
    expect(candyLicenceNote("dc")).toBe(CANDY_LICENCE_NOTES.dc)
    expect(CANDY_LICENCE_NOTES.dc.sourceUrl).toMatch(/^https:\/\//)
  })
  it("routes candy_printing_premiums to the set-page reader; a failure is an error and empty is never 'no premium'", () => {
    const block = src.slice(src.indexOf('if (toolInput.board === "candy_printing_premiums") {'), src.indexOf('if (toolInput.board === "candy_buyback") {'))
    expect(block).toContain("fetchCandyPrintingPremiums(supabase, [setName])")
    expect(block).toContain('status: "error"')
    expect(block).toContain("never say the printings carry no premium")
    expect(block).toContain("not an FMV")
    expect(block).not.toMatch(/confidence/i)
  })
})
