import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"

/**
 * 2026-12-12 (Top Shot roadmap, Trevor: "Keep going"): the concierge reads Big Nights by name. Pins, read from the
 * route source: the board is offered; another named collection is refused (never Top Shot's rows under its name);
 * a malformed date is an error, never the latest night; a failed read is an error, never an empty night; a player
 * with no Moment and an open 24-hour window are explained, and a reaction is never called a price move.
 */
const src = readFileSync("app/api/support-chat/route.ts", "utf8")
const block = src.slice(src.indexOf('if (toolInput.board === "big_nights") {'), src.indexOf('if (toolInput.board === "panini_pack_market")'))

describe("concierge — big_nights board", () => {
  it("is offered in the enum, described, and accepted by the dispatcher", () => {
    // 2026-12-20 re-pin: 'pulls' joined the enum after big_nights, so pin membership in the board
    // enum (the property), not its position at the end of the array (the spelling).
    expect(src).toMatch(/board: \{ type: "string", enum: \[[^\]]*"big_nights"[^\]]*\]/)
    expect(src).toContain("'big_nights' (NBA Top Shot BIG NIGHTS")
    expect(block.length).toBeGreaterThan(200)
  })
  it("refuses another named collection and a malformed date", () => {
    expect(block).toContain('status: "unsupported_collection"')
    expect(block).toContain('getCollectionUuid("nba-top-shot")')
    expect(block).toContain("if (rawDate && !date)")
  })
  it("a failed read is an error, never an empty night; the reading rules are stated", () => {
    // 2026-12-26: the throw keeps the error's code (lib/error-keeping-code.ts); it is still a throw on no data.
    expect(block).toMatch(/if \(!r\.data\) throw (?:new Error|errorKeepingCode)\(/)
    expect(block).toContain('status: "error"')
    expect(block).toContain("no Top Shot Moment yet")
    expect(block).toContain("say 'so far'")
    expect(block).toContain("Never call a reaction a price move")
    expect(block).not.toMatch(/confidence|proj_/i)
  })
})
