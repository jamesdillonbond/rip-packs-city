import { describe, it, expect } from "vitest"
import { confusableNumbers, numberKey, parseCardText } from "@/lib/physical/card-scan"

// 2026-12-22 card scanner: the printed identity line → match candidates. Examples are the real formats read from
// TCGCSV that day (Surging Sparks SSP 122/191, Romance Dawn OP01-002, The First Chapter 158/204 set "1", Origins OGN 001/298).

describe("parseCardText", () => {
  it("Pokémon modern line gives set code + number first", () => {
    const c = parseCardText("G SSP EN 122/191 ©2024 Pokémon")
    expect(c[0]).toEqual({ game: "pokemon", setCode: "SSP", number: "122/191", how: "set_en" })
  })
  it("One Piece code carries its set", () => {
    expect(parseCardText("OP01-002 SR")[0]).toEqual({ game: "one_piece", setCode: null, number: "OP01-002", how: "one_piece" })
    expect(parseCardText("OPO1-OO2")[0].number).toBe("OP01-002")
  })
  it("Lorcana trailing set number becomes the set code", () => {
    expect(parseCardText("158/204 • EN • 1")[0]).toEqual({ game: "lorcana", setCode: "1", number: "158/204", how: "lorcana" })
  })
  it("Riftbound set code with no language mark", () => {
    expect(parseCardText("OGN • 001/298")[0]).toMatchObject({ game: null, setCode: "OGN", number: "001/298" })
  })
  it("an older card's bare number is a number-only candidate; OCR letter confusions are fixed in digit places", () => {
    expect(parseCardText("4/102")[0]).toEqual({ game: null, setCode: null, number: "4/102", how: "number_only" })
    expect(parseCardText("SSP EN l22/l9l")[0]).toMatchObject({ setCode: "SSP", number: "122/191" })
  })
  it("special numbering", () => {
    expect(parseCardText("TG05/TG30")[0]).toMatchObject({ game: "pokemon", number: "TG05/TG30", how: "special" })
  })
  it("a game hint drops other games' candidates and types the number-only ones", () => {
    const c = parseCardText("OP01-002 and 122/191", "pokemon")
    expect(c.every((x) => x.game === "pokemon")).toBe(true)
    expect(c[0]).toMatchObject({ number: "122/191", how: "number_only" })
  })
  it("nothing card-like gives nothing; a /0 is not a number", () => {
    expect(parseCardText("hello world")).toEqual([])
    expect(parseCardText("12/0")).toEqual([])
  })
  it("dedupes: the same card read two ways appears once, most specific first", () => {
    const c = parseCardText("SSP EN 122/191")
    expect(c.filter((x) => x.number === "122/191" && x.setCode === "SSP")).toHaveLength(1)
  })
})

describe("numberKey mirrors tcg_singles.number_key", () => {
  it.each([["036/191", "36/191"], ["001/086", "1/86"], ["100/086", "100/86"], ["OP01-002", "op01-2"], ["TG05/TG30", "tg05/tg30"]])("%s → %s", (a, b) => {
    expect(numberKey(a)).toBe(b)
  })
})

describe("the build ships the OCR engine (2026-12-22)", () => {
  it("runs the copy inside `build` and `dev` — not as an npm pre-hook, which Vercel's build skipped", async () => {
    const { readFileSync } = await import("node:fs")
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }
    expect(pkg.scripts.build).toMatch(/^node scripts\/physical\/copy-ocr-assets\.mjs && next build$/)
    expect(pkg.scripts.dev).toMatch(/^node scripts\/physical\/copy-ocr-assets\.mjs && next dev/)
    expect(pkg.scripts.prebuild).toBeUndefined()
  })
})

describe("OCR misreads measured on real cards (2026-12-22)", () => {
  it("the set total's look-alikes include the real total, within two swaps; the numerator is never varied", () => {
    expect(confusableNumbers("156/152")).toContain("156/182")
    expect(confusableNumbers("170/752")).toContain("170/182")
    expect(confusableNumbers("156/152").every((n) => n.startsWith("156/"))).toBe(true)
    expect(confusableNumbers("156/152")).not.toContain("156/152")
    expect(confusableNumbers("156/152").length).toBeLessThanOrEqual(40)
    expect(confusableNumbers("OP01-002")).toEqual([])
  })
  it("a slash read as 7 is a last-resort guess, only when nothing else was found", () => {
    expect(parseCardText("IEE 0397152 M")).toEqual([{ game: null, setCode: null, number: "039/152", how: "slash_guess" }])
    expect(parseCardText("1234567 and 4/102").every((c) => c.how !== "slash_guess")).toBe(true)
  })
})
