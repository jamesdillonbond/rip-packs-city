import { describe, expect, it, vi } from "vitest"
import { settle, whichCard, type TiedCard } from "@/lib/physical/card-tie"
import { addToStack, type StackCard } from "@/lib/physical/scan-stack"

const card = (single_id: string, name: string, set_code: string | null, released_on: string, set_name = set_code ?? "Prize Pack Series Cards", more: Partial<TiedCard> = {}): StackCard =>
  ({ single_id, game: "pokemon", name, set_name, set_code, released_on, set_match: false, card_number: null, image_url: null, market_usd: null, ...more })

const floragato = card("flo", "Floragato", "JTG", "2025-03-28", "SV09: Journey Together")
const calyrex = card("cal", "Calyrex", "CRZ", "2023-01-20", "SWSH: Crown Zenith")
const tadbulb = card("tad", "Iono's Tadbulb", "JTG", "2025-03-28", "SV09: Journey Together")
const zeraora = card("zer", "Zeraora", "CRZ", "2023-01-20", "SWSH: Crown Zenith")
const hooh = card("hoo", "Ho-Oh", "SSP", "2024-11-08", "SV08: Surging Sparks")
const hoohStamped = card("hop", "Ho-Oh - 019/191", null, "2022-11-30")

// The texts are what the reader returned for photos of these cards.
describe("two cards, one number", () => {
  it("takes the set code even with the Pokédex text between it and the number", () => {
    expect(settle([tadbulb, zeraora], { foot: "JTG Ifitsensesdanger,itwillmakeitshead 052/159 blinkonandofftoalertitsallies.", upper: "" })).toBe("tad")
    expect(settle([floragato, calyrex], { foot: "HJTGEN flowerbudagainst itsopponents 017/159", upper: "" })).toBe("flo")
  })

  it("takes the name, with the letters a reader mixes up", () => {
    expect(settle([floragato, calyrex], { foot: "x2 017/159", upper: "SIAG Floragato 900 Magical Leaf 30+" })).toBe("flo")
    expect(settle([tadbulb, zeraora], { foot: "052/159", upper: "BASIC lono'sTadbulb Tiny Charge 30" })).toBe("tad")
    expect(settle([card("d", "Drilbur", "SSP", "2024-11-08"), calyrex], { foot: "108/191", upper: "Driibur Burrow" })).toBe("d")
  })

  it("does not take the Pokémon it evolves from, or a name inside a longer one", () => {
    const magneton = card("ton", "Magneton", "CRZ", "2023-01-20"), magnezone = card("zone", "Magnezone", "SSP", "2024-11-08")
    expect(settle([magneton, magnezone], { foot: "060/191", upper: "STAGE2 Magnezone EvolvesfromMagneton" })).toBe("zone")
    const pikachu = card("p", "Pikachu", "JTG", "2025-03-28"), surfing = card("s", "Surfing Pikachu", "CRZ", "2023-01-20")
    expect(settle([pikachu, surfing], { foot: "1/159", upper: "BASIC Surfing Pikachu HP60" })).toBe("s")
  })

  it("reads a short name only as a word of its own", () => {
    const mew = card("m", "Mew V", "DAA", "2020-08-14"), wyrdeer = card("w", "Wyrdeer", "ASR", "2022-05-27")
    expect(settle([mew, wyrdeer], { foot: "069/189", upper: "BASIC MewV HP 180" })).toBe("m")
    expect(settle([mew, wyrdeer], { foot: "069/189", upper: "somewhatmewling" })).toBeNull()
  })

  it("prefers the card's own set to a stamped reprint of it", () => {
    expect(settle([hooh, hoohStamped], { foot: "019/191", upper: "" })).toBe("hoo")
  })

  it("asks when nothing tells them apart, and when two readings disagree", () => {
    expect(settle([floragato, calyrex], { foot: "017/159", upper: "" })).toBeNull()
    expect(settle([floragato, calyrex], { foot: "JTGEN 017/159", upper: "BASIC Calyrex HP 110" })).toBeNull()
  })

  it("never decides on the year alone: a misread number has wrong cards from the right year too", () => {
    expect(settle([floragato, calyrex], { foot: "017/159 02025Pokemon/Nintendo", upper: "" })).toBeNull()
  })

  it("uses the year to split a name two sets share", () => {
    const a = card("a", "Pidgey", "MEW", "2023-09-22"), b = card("b", "Pidgey", "OBF", "2024-08-11")
    expect(settle([a, b], { foot: "016/165 O20Z3Pokemon/Nintendo", upper: "Pidgey" })).toBe("a")
    expect(settle([a, b], { foot: "016/165", upper: "Pidgey" })).toBeNull()
  })

  it("asks about two patterns of one card, which only an eye can tell", () => {
    const plain = card("n", "Metapod", "WHT", "2025-07-18"), ball = card("b", "Metapod (Poke Ball Pattern)", "WHT", "2025-07-18")
    expect(settle([plain, ball], { foot: "WHTEN 002/086 02025Pokemon", upper: "Metapod" })).toBeNull()
  })

  it("does not look for a set code on cards that never print one", () => {
    expect(settle([calyrex, zeraora], { foot: "CRZ 017/159", upper: "" })).toBeNull()
  })

  it("leaves a number that was itself a guess to the collector", () => {
    expect(settle([{ ...floragato, fuzzy: true }, calyrex], { foot: "JTGEN 017/159", upper: "Floragato" })).toBeNull()
  })
})

describe("Japanese cards", () => {
  const jp = (id: string, name: string, code: string) => card(id, name, code, "2021-12-03", code, { game: "pokemon_jp" })
  it("tells two sets apart by the code, in any case and with look-alike letters", () => {
    const two = [jp("a", "Sobble", "S8b"), jp("b", "Scorbunny", "SV1S")]
    for (const [foot, id] of [["s8b E 036/184", "a"], ["S88 036/184", "a"], ["s8bE 036/184", "a"], ["G svIS 036/184", "b"]]) expect(settle(two, { foot, upper: "" })).toBe(id)
    expect(settle(two, { foot: "036/184", upper: "" })).toBeNull()
  })
  it("asks about the mirror foil, which prints the same line", () => {
    expect(settle([jp("n", "Sobble", "S8b"), jp("m", "Sobble (Mirror Holofoil)", "S8b")], { foot: "s8b E 036/184", upper: "" })).toBeNull()
  })
})

describe("whichCard", () => {
  it("reads the name only when the foot has not settled it", async () => {
    const upper = vi.fn(async () => "Floragato")
    expect(await whichCard([floragato], "017/159", upper)).toBe("flo")
    expect(await whichCard([floragato, calyrex], "JTGEN flower 017/159", upper)).toBe("flo")
    expect(upper).not.toHaveBeenCalled()
    expect(await whichCard([floragato, calyrex], "017/159", upper)).toBe("flo")
    expect(upper).toHaveBeenCalledTimes(1)
  })

  it("does not read the name when every card has the same one", async () => {
    const upper = vi.fn(async () => "Pidgey")
    expect(await whichCard([card("a", "Pidgey", "MEW", "2023-09-22"), card("b", "Pidgey", "OBF", "2024-08-11")], "016/165", upper)).toBeNull()
    expect(upper).not.toHaveBeenCalled()
  })
})

describe("a stack line the scanner settled", () => {
  it("counts a second copy on the same line, but not once the collector has changed it", () => {
    const both = [floragato, calyrex]
    let items = addToStack([], "017/159", both, "1", "flo")
    expect(items[0]).toMatchObject({ picked: "flo", auto: "flo", quantity: 1 })
    items = addToStack(items, "017/159", both, "2", "flo")
    expect(items).toHaveLength(1)
    expect(items[0].quantity).toBe(2)
    items = addToStack([{ ...items[0], picked: "cal" }], "017/159", both, "3", "flo")
    expect(items).toHaveLength(2)
  })
})
