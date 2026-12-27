import { describe, it, expect } from "vitest"
import { mergeChosen, parseCollectionCsv, parseDelimited, planImport, SKIP_COPY, type ImportMatch } from "@/lib/physical/collection-import"

// 2026-12-24. The column names are the two apps' own export headers. Every line left out is counted with a reason; a
// line that could be two cards is never guessed; one card on two lines is one entry with both counts.

const TCGP = "Quantity,Name,Simple Name,Set,Card Number,Set Code,Printing,Condition,Language,Rarity,Product ID,SKU"
const COLLECTR = "Portfolio Name,Category,Set,Product Name,Card Number,Rarity,Variance,Grade,Card Condition,Average Cost Paid ,Quantity,Market Price (As of 2026-01-31) ,Price Override,Watchlist,Date Added,Notes"
const ok = (t: string, g: Parameters<typeof parseCollectionCsv>[1] = null) => {
  const r = parseCollectionCsv(t, g)
  if (!r.ok) throw new Error(r.error)
  return r
}
const match = (o: Partial<ImportMatch>): ImportMatch => ({ i: 0, candidates: 1, how: "product_id", set_match: true, single_id: "s1", game: "pokemon", name: "Caterpie", set_name: "SV09: Journey Together", card_number: "001/159", image_url: null, printing: "Normal", printing_known: true, ...o })

describe("parseDelimited", () => {
  it("handles quotes, doubled quotes, newlines inside quotes, CRLF, a BOM, blank lines, semicolons and tabs", () => {
    expect(parseDelimited('\uFEFFa,b\r\n"x, ""y""","two\nlines"\r\n\r\n')).toEqual([["a", "b"], ['x, "y"', "two\nlines"]])
    expect(parseDelimited("a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]])
    expect(parseDelimited("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]])
  })
})

describe("parseCollectionCsv", () => {
  it("reads the TCGplayer app export by its product id", () => {
    const r = ok(`${TCGP}\n2,"Lillie's Clefairy ex - 184/159",Lillie's Clefairy ex,SV09: Journey Together,184/159,JTG,Holofoil,Near Mint,English,Special Illustration Rare,623611,8500001`)
    expect(r.source).toBe("tcgplayer")
    expect(r.rows).toEqual([{ product_id: 623611, game: null, set: "SV09: Journey Together", number: "184/159", name: "Lillie's Clefairy ex - 184/159", printing: "Holofoil", quantity: 2 }])
  })
  it("reads a Collectr export, and says why each other line was left out", () => {
    const r = ok([COLLECTR,
      "binders,Pokemon,Triumphant,Darkrai & Cresselia Legend (Top),99,Ultra Rare,Holofoil,Ungraded,Moderately Played,0,1,106.7,0,FALSE,2026-01-31,",
      "slabs,Pokemon,Base Set,Charizard,4,Holo Rare,Holofoil,PSA 9,,0,1,900,0,FALSE,2026-01-31,",
      "want,Pokemon,Base Set,Charizard,4,Holo Rare,Holofoil,Ungraded,,0,1,900,0,TRUE,2026-01-31,",
      "x,YuGiOh,Set,Dark Magician,1,Rare,Normal,Ungraded,,0,1,9,0,FALSE,2026-01-31,",
      "x,Pokemon Japan,Set,Pikachu,1,Rare,Normal,Ungraded,,0,1,9,0,FALSE,2026-01-31,",
      "x,Pokémon,Set,Pikachu,,Rare,Normal,Ungraded,,0,1,9,0,FALSE,2026-01-31,",
      "x,Pokemon,Set,Pikachu,5,Rare,Normal,Ungraded,,0,0,9,0,FALSE,2026-01-31,"].join("\n"))
    expect(r.source).toBe("collectr")
    expect(r.rows).toEqual([{ product_id: null, game: "pokemon", set: "Triumphant", number: "99", name: "Darkrai & Cresselia Legend (Top)", printing: "Holofoil", quantity: 1 }, { product_id: null, game: "pokemon_jp", set: "Set", number: "1", name: "Pikachu", printing: "Normal", quantity: 1 }])
    expect(r.skipped).toEqual({ graded: 1, watchlist: 1, game: 1, not_enough: 1, no_quantity: 1 })
    expect(r.rows.length + Object.values(r.skipped).reduce((a, b) => a + (b ?? 0), 0)).toBe(r.lines)
    for (const k of Object.keys(r.skipped)) expect(SKIP_COPY[k as keyof typeof SKIP_COPY]).toBeTruthy()
  })
  it("never reads the seller export's TCGplayer Id (a SKU) as a product id", () => {
    const r = parseCollectionCsv("TCGplayer Id,Product Line,Set Name,Product Name,Number,Rarity,Condition,Total Quantity\n8500001,Pokemon,X,Y,1/9,Rare,Near Mint,3")
    expect(r.ok).toBe(false)
  })
  it("a non-English copy is left out; the game hint fills in only when the file names none", () => {
    expect(ok(`${TCGP}\n1,A,A,S,1/9,X,Normal,Near Mint,Japanese,Rare,5,6`).skipped).toEqual({ language: 1 })
    // The collector can say the file is Japanese Pokémon; another language is still out.
    const jp = "Name,Set,Number,Quantity,Language\nSobble,VMAX Climax,036/184,1,Japanese\nSobble,VMAX Climax,036/184,1,Korean"
    expect(ok(jp, "pokemon_jp").rows.map((r) => r.game)).toEqual(["pokemon_jp"])
    expect(ok(jp, "pokemon_jp").skipped).toEqual({ language: 1 })
    expect(ok(jp, "pokemon").skipped).toEqual({ language: 2 })
    const t = "Name,Set,Number,Quantity\nNami,Two Legends,OP08-106,1"
    expect(ok(t).skipped).toEqual({ not_enough: 1 })
    expect(ok(t, "one_piece").rows[0].game).toBe("one_piece")
  })
  it("empty, header-only and unnamed columns are errors with copy, not an empty import", () => {
    for (const t of ["", "Name,Set,Number,Quantity", "Snivy,Black Bolt,1/86,1\nPikachu,Base,58/102,2"]) expect(parseCollectionCsv(t).ok).toBe(false)
  })
})

describe("planImport / mergeChosen", () => {
  const row = { product_id: 1, game: "pokemon" as const, set: "Journey Together", number: "1", name: "Caterpie", printing: "Normal", quantity: 2 }
  it("adds two lines of one card together, keeps printings apart, and never drops a line silently", () => {
    const p = planImport([row, row, row, row, row], new Map([[0, match({})], [1, match({ i: 1 })], [2, match({ i: 2, printing: "Reverse Holofoil" })], [3, match({ i: 3, single_id: null, candidates: 2 })]]))
    expect(p.ready.map((c) => [c.printing, c.quantity])).toEqual([["Normal", 4], ["Reverse Holofoil", 2]])
    expect(p.unmatched.map((u) => u.candidates)).toEqual([2, 0])
  })
  it("a set-name mismatch waits for a tick; a ticked one joins the exact card's count, sent once", () => {
    const p = planImport([row, row], new Map([[0, match({})], [1, match({ i: 1, how: "text", set_match: false })]]))
    expect(p.check).toHaveLength(1)
    expect(mergeChosen(p, new Set())).toEqual([{ single_id: "s1", printing: "Normal", quantity: 2 }])
    expect(mergeChosen(p, new Set([p.check[0].key]))).toEqual([{ single_id: "s1", printing: "Normal", quantity: 4 }])
  })
  it("counts a printing we do not list", () => {
    expect(planImport([row], new Map([[0, match({ printing: null, printing_known: false })]])).printingUnknown).toBe(1)
  })
})
