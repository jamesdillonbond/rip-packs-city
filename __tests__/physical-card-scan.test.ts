import { describe, it, expect } from "vitest"
import { cardFound, cardLine, confusableNumbers, numberKey, parseCardText } from "@/lib/physical/card-scan"

// 2026-12-22 card scanner: the printed identity line → match candidates. Examples are the real formats read from
// TCGCSV that day (Surging Sparks SSP 122/191, Romance Dawn OP01-002, The First Chapter 158/204 set "1", Origins OGN 001/298).

describe("parseCardText", () => {
  it("Pokémon modern line gives set code + number first", () => {
    const c = parseCardText("G SSP EN 122/191 ©2024 Pokémon")
    expect(c[0]).toEqual({ game: "pokemon", setCode: "SSP", number: "122/191", how: "set_en" })
  })
  it("a Japanese set code is read whatever game is picked, with the regulation mark on either side or run into it", () => {
    const sobble = { game: "pokemon_jp", setCode: "S8B", number: "036/184", how: "set_code" }
    for (const t of ["s8b E 036/184", "s8b 036/184", "s8bE 036/184", "S8B • 036/184"]) {
      expect(parseCardText(t).some((c) => JSON.stringify(c) === JSON.stringify(sobble))).toBe(true)
      expect(parseCardText(t, "pokemon_jp").some((c) => JSON.stringify(c) === JSON.stringify(sobble))).toBe(true)
    }
    expect(parseCardText("G sv1S 019/078 C ©2023 Pokémon")[0]).toMatchObject({ game: "pokemon_jp", setCode: "SV1S", number: "019/078" })
    // What the page shows and sends for the lookup reads back as the same card.
    expect(parseCardText(cardLine("G sv1S 019/078 C"))[0]).toEqual(parseCardText("G sv1S 019/078 C")[0])
  })
  it("a code read as letters counts only when Japan was picked; a bare number stays with the game picked", () => {
    expect(parseCardText("G svIS 019/078", "pokemon_jp").map((c) => c.setCode)).toEqual(["SVIS", "SV1S", null])
    expect(parseCardText("svIS 019/078").some((c) => c.game === "pokemon_jp")).toBe(false)
    expect(parseCardText("019/078", "pokemon_jp")).toEqual([{ game: "pokemon_jp", setCode: null, number: "019/078", how: "number_only" }])
    expect(parseCardText("019/078")[0].game).toBeNull()
  })
  it("no English line is taken for a Japanese one", () => {
    for (const t of ["G SSP EN 122/191 ©2024 Pokémon", "J CRI EN 025/086", "SV001/SV122", "SV49/SV94", "TG01/TG30", "SM211", "SWSH050", "XY111", "OP05-059", "158/204 • EN • 1", "OGN • 001/298", "4/102", "MEE EN 006", "M037/159 When your", "M012/159 itssweet", "S1O2/189"]) {
      expect(parseCardText(t).filter((c) => c.game === "pokemon_jp")).toEqual([])
    }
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

// Read off simulated phone photos of real cards on 2026-12-24: each text is what the reader returned, each card is what it was.
describe("what the reader really returns", () => {
  it.each([
    ["Tashigi Navy OP02-105GO", { game: "one_piece", number: "OP02-105" }],
    ["TrafalgarLaw ST03-008C1 EO", { game: "one_piece", number: "ST03-008" }],
    ["AnimalKingdomPiratesOP05-059", { game: "one_piece", number: "OP05-059" }],
    ["illus.ShinNagasowo 62/1240 02012Pokemon", { number: "62/124" }],
    ["CLB J033/034 O2023Pokemon", { number: "033/034" }],
    ["PK. TEFEM159/162 D2O24", { game: "pokemon", setCode: "TEF", number: "159/162" }],
    ["PREEN 1170131 C2025Pokemon", { game: "pokemon", setCode: "PRE", number: "117/131" }],
    ["HimenoRC19/RC25", { game: "pokemon", number: "RC19/RC25" }],
    ["GWorks SM211 WhenyourPokimon-GXis", { game: "pokemon", number: "SM211" }],
    ["SVP EN 172 aims", { game: "pokemon", setCode: "SVP", number: "172" }],
    ["LisaParfenova Disney Lorcana 25/P3·EN·10", { game: "lorcana", setCode: "DLPC", number: "25" }],
    ["LadyShalirin 3/CC2-EN-2", { game: "lorcana", setCode: "DLPC", number: "3" }],
    ["Kristen Kalubs 681204-EN-6 Disney", { game: "lorcana", setCode: "6", number: "68/204" }],
    ["alltheesame SFD·232*/221 AndieTong", { game: "riftbound", setCode: "SFD", number: "232*/221" }],
    ["RAD·112a/167·EN TUTU", { game: "riftbound", setCode: "RAD", number: "112a/167" }],
    ["RAD·R02·EN GregGhielmetti", { game: "riftbound", setCode: "RAD", number: "R02" }],
  ])("%s", (text, card) => {
    expect(parseCardText(text)[0]).toMatchObject(card)
    // The line shown and sent is short, holds no other print, and reads back as the same card.
    const line = cardLine(text)
    expect(line.length).toBeLessThanOrEqual(24)
    expect(parseCardText(line)[0]).toMatchObject(card)
  })
  it("rules text, artists and copyright are not card numbers", () => {
    for (const t of ["weakness x2 resistance -30 retreat", "©2025 Pokémon / Nintendo / Creatures / GAME FREAK", "LV.28 #148 HP 120", "This card gains +2000 power", "MAP-1234 POP 5"]) {
      expect(cardLine(t)).toBe("")
    }
  })
  it("typed in small letters still works", () => {
    expect(parseCardText("op01-002")[0].number).toBe("OP01-002")
    expect(parseCardText("sm211")[0].number).toBe("SM211")
  })
  it("a two-digit total with the rarity mark stuck to it is the first retry", () => {
    expect(confusableNumbers("14/830")[0]).toBe("14/83")
  })
  it("bare numbers keep up to three, because any of them may be the card", () => {
    expect(cardLine("20/100 then 13/109")).toBe("20/100 13/109")
  })
})

describe("cardFound: when to stop reading upward", () => {
  it("at once for a line that names its set, after two more rows for a bare number, never without one", () => {
    expect(cardFound()("SSP EN 122/191 ©2024")).toBe(true)
    expect(cardFound()("OP02-105GO")).toBe(true)
    const f = cardFound()
    expect([f("©2024"), f("62/124 ©2024"), f("Illus. 62/124 ©2024"), f("retreat Illus. 62/124 ©2024")]).toEqual([false, false, false, true])
  })
})
