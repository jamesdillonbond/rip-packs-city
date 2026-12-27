import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  isSealed,
  isSealedGroup,
  productType,
  isStoreExclusive,
  num,
  daysSince,
  groupReleaseDate,
  singlesGroupEligible,
  singlesToday,
  walkGroupToday,
  priceRow,
  suggestCategoryNames,
  pickTarget,
  PRODUCT_TYPES,
  singleFields,
  singlePriceRow,
  SINGLES_GAMES,
  type IngestState,
} from "../supabase/functions/_shared/tcgcsv-sealed"

// The ingest-tcgcsv-sealed edge function imports this module; these pin the decisions
// that would publish a wrong number: what counts as sealed, that an unknown price never
// becomes 0, and that a failing game cannot starve the rest.

const ROOT = path.resolve(__dirname, "..")

describe("isSealed", () => {
  it("a product with a card Number is a single, not sealed", () => {
    expect(isSealed({ productId: 1, groupId: 1, name: "Pikachu ex", extendedData: [{ name: "Number", value: "063/191" }] })).toBe(false)
  })
  it("a product with no Number is sealed", () => {
    expect(isSealed({ productId: 1, groupId: 1, name: "Booster Box", extendedData: [{ name: "Description", value: "36 packs" }] })).toBe(true)
    expect(isSealed({ productId: 1, groupId: 1, name: "Booster Box", extendedData: null })).toBe(true)
  })
  it("a blank Number does not make it a single", () => {
    expect(isSealed({ productId: 1, groupId: 1, name: "Booster Box", extendedData: [{ name: "Number", value: "  " }] })).toBe(true)
  })
  it("code cards are excluded", () => {
    expect(isSealed({ productId: 1, groupId: 1, name: "Code Card - Booster Pack", extendedData: [] })).toBe(false)
  })
  it("a single with a Rarity but no collector Number is not sealed (old Magic sets; live run 12-13)", () => {
    expect(isSealed({ productId: 1, groupId: 1, name: "Sea Serpent", extendedData: [{ name: "Rarity", value: "C" }] })).toBe(false)
    expect(isSealed({ productId: 1, groupId: 1, name: "Mana Vault", extendedData: [{ name: "Rarity", value: "R" }] })).toBe(false)
  })
  it.each([
    "Ursula - Sea Witch Queen Puzzle Insert (Top Middle)",
    "Reign of Jafar Lore Card (5 of 19)",
    "Whispers in the Well Case File Cards (1 of 18)",
    "Reign of Jafar Puzzle Insert (Version 2 of 2) (Top Left)",
  ])("Lorcana insert %s is not sealed (live run 12-13)", (name) => {
    expect(isSealed({ productId: 1, groupId: 1, name, extendedData: [] })).toBe(false)
  })
  it("real Lorcana sealed product still is", () => {
    for (const name of [
      "Disney Lorcana: The First Chapter Illumineer's Trove Case",
      "Disney Lorcana: Whispers in the Well Starter Deck [Set of 2]",
      "Disney Lorcana: Hyperia City Booster Box",
    ]) expect(isSealed({ productId: 1, groupId: 1, name, extendedData: [] })).toBe(true)
  })
})

describe("productType", () => {
  it.each([
    ["Scarlet & Violet Booster Box Case", "booster_box_case"],
    ["Teenage Mutant Ninja Turtles - Collector Booster Display MasterCase", "booster_box_case"],
    ["Pokemon Center Elite Trainer Box", "etb"],
    ["Booster Box", "booster_box"],
    ["Legacy Booster Display", "booster_box"],
    ["Booster Bundle", "booster_bundle"],
    ["Legacy Vault", "vault_bundle"],
    ["Build & Battle Box", "build_battle"],
    ["Pikachu Tin", "tin"],
    ["3-Pack Blister", "blister"],
    ["Ultra Premium Collection", "collection"],
    ["Starter Deck", "deck"],
    ["Alara Reborn - Intro Pack - Rumbler", "deck"],
    ["Sleeved Booster", "booster_pack"],
    ["Booster Pack", "booster_pack"],
    ["Playmat", "other"],
  ])("%s → %s", (name, want) => {
    expect(productType(name)).toBe(want)
  })

  it("every bucket is allowed by the sealed_products CHECK", () => {
    const sql = readFileSync(
      path.join(ROOT, "supabase/migrations/20261213223755_audit_20261213_sealed_products_tcgcsv.sql"),
      "utf8",
    )
    const check = sql.match(/product_type IN\s*\(([^)]*)\)/)
    expect(check).not.toBeNull()
    const allowed = new Set([...check![1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]))
    expect([...PRODUCT_TYPES].filter((t) => !allowed.has(t))).toEqual([])
    expect([...allowed].filter((t) => !(PRODUCT_TYPES as readonly string[]).includes(t))).toEqual([])
  })
})

describe("isStoreExclusive", () => {
  it("matches Pokémon Center with or without the accent", () => {
    expect(isStoreExclusive("Pokemon Center Elite Trainer Box")).toBe(true)
    expect(isStoreExclusive("Pokémon Center Elite Trainer Box")).toBe(true)
    expect(isStoreExclusive("Elite Trainer Box")).toBe(false)
  })
})

describe("num / daysSince", () => {
  it("num never turns a missing value into 0", () => {
    expect(num(null)).toBeNull()
    expect(num(undefined)).toBeNull()
    expect(num("12.5")).toBeNull()
    expect(num(Number.NaN)).toBeNull()
    expect(num(0)).toBe(0)
    expect(num(12.5)).toBe(12.5)
  })
  it("daysSince treats a missing or bad date as old", () => {
    const now = Date.parse("2026-12-13T00:00:00Z")
    expect(daysSince(null, now)).toBe(Number.POSITIVE_INFINITY)
    expect(daysSince("garbage", now)).toBe(Number.POSITIVE_INFINITY)
    expect(daysSince("2026-12-03T00:00:00", now)).toBeCloseTo(10, 0)
  })
})

describe("priceRow", () => {
  const ids = new Map([[100, "uuid-100"]])
  it("writes no row for a product outside the sealed catalogue", () => {
    expect(priceRow({ productId: 999, marketPrice: 10 }, ids, "2026-12-13", "tcgcsv_daily")).toBeNull()
  })
  it("writes no row — never a zero — when TCGCSV carries no price", () => {
    expect(priceRow({ productId: 100, marketPrice: null, lowPrice: null, midPrice: null, highPrice: 50 }, ids, "2026-12-13", "tcgcsv_daily")).toBeNull()
  })
  it("keeps a missing market price NULL beside a known low", () => {
    const r = priceRow({ productId: 100, marketPrice: null, lowPrice: 120 }, ids, "2026-12-13", "tcgcsv_archive")
    expect(r).not.toBeNull()
    expect(r!.market_usd).toBeNull()
    expect(r!.low_usd).toBe(120)
    expect(r!.source).toBe("tcgcsv_archive")
  })
  it("defaults a blank sub-type to Normal", () => {
    expect(priceRow({ productId: 100, marketPrice: 5, subTypeName: "" }, ids, "2026-12-13", "tcgcsv_daily")!.sub_type).toBe("Normal")
    expect(priceRow({ productId: 100, marketPrice: 5, subTypeName: "Holofoil" }, ids, "2026-12-13", "tcgcsv_daily")!.sub_type).toBe("Holofoil")
  })
})

describe("suggestCategoryNames", () => {
  const live = ["Pokemon", "Pokemon Japan", "Lorcana", "Riftbound", "Magic"]
  it("names the real categories sharing a word with an unmatched seed", () => {
    expect(suggestCategoryNames("Lorcana TCG", live)).toEqual(["Lorcana"])
    expect(suggestCategoryNames("Riftbound: League of Legends Trading Card Game", live)).toEqual(["Riftbound"])
  })
  it("ranks the best match first, not the first match in TCGCSV order (live run 12-13)", () => {
    // The first live run listed five names sharing only "card"/"game" for Riftbound, because
    // it took the first five matches in category order.
    const many = [
      "Boardgames", "Cardfight Vanguard", "Future Card BuddyFight", "Card Sleeves", "Card Storage Tins",
      "Weiss Schwarz", "Riftbound League of Legends TCG",
    ]
    expect(suggestCategoryNames("Riftbound: League of Legends Trading Card Game", many)[0]).toBe(
      "Riftbound League of Legends TCG",
    )
  })
  it("suggests nothing rather than something arbitrary", () => {
    expect(suggestCategoryNames("Zzz", live)).toEqual([])
    expect(suggestCategoryNames("Weiss Schwarz", live)).toEqual([])
  })
})

describe("pickTarget", () => {
  const cats = [
    { game: "pokemon", category_id: 3 },
    { game: "one_piece", category_id: 68 },
    { game: "riftbound", category_id: null },
  ]
  const st = (game: string, snapshot_date: string, status: string): [string, IngestState] => [game, { game, snapshot_date, status }]

  it("picks the first game with no state", () => {
    expect(pickTarget(cats, new Map(), "2026-12-13")?.game).toBe("pokemon")
  })
  it("skips games done today and unresolved categories", () => {
    const m = new Map([st("pokemon", "2026-12-13", "done"), st("one_piece", "2026-12-13", "done")])
    expect(pickTarget(cats, m, "2026-12-13")).toBeNull()
  })
  it("a game done YESTERDAY is pending today", () => {
    const m = new Map([st("pokemon", "2026-12-12", "done")])
    expect(pickTarget(cats, m, "2026-12-13")?.game).toBe("pokemon")
  })
  it("an errored game goes after the others, so it cannot starve them", () => {
    const m = new Map([st("pokemon", "2026-12-13", "error")])
    expect(pickTarget(cats, m, "2026-12-13")?.game).toBe("one_piece")
  })
  it("an errored game is retried once nothing else is pending", () => {
    const m = new Map([st("pokemon", "2026-12-13", "error"), st("one_piece", "2026-12-13", "done")])
    expect(pickTarget(cats, m, "2026-12-13")?.game).toBe("pokemon")
  })
})

describe("groupReleaseDate", () => {
  const now = Date.parse("2026-12-13T22:07:00Z")
  it("drops the SNAPSHOT's date too — a run after midnight UTC must not store yesterday's stamp (2026-12-20)", () => {
    const afterMidnight = Date.parse("2026-12-21T04:55:00Z")
    expect(groupReleaseDate("2026-12-20T00:00:00", "2026-12-20", afterMidnight)).toBeNull()
    expect(groupReleaseDate("2026-11-06T00:00:00", "2026-12-20", afterMidnight)).toBe("2026-11-06")
  })
  it("singles: only a group with a REAL release date in the window", () => {
    const t = Date.parse("2026-12-21T04:55:00Z")
    expect(singlesGroupEligible("2026-12-20T00:00:00", "2026-12-20", t, 730)).toBe(false) // catch-all stamp
    expect(singlesGroupEligible("2004-08-01T00:00:00", "2026-12-20", t, 730)).toBe(false)
    expect(singlesGroupEligible("2025-01-17T00:00:00", "2026-12-20", t, 730)).toBe(true)
    expect(singlesGroupEligible(null, "2026-12-20", t, 730)).toBe(false)
  })
  it("drops a date equal to today (UTC) — TCGCSV's stamp on an undated catch-all group", () => {
    expect(groupReleaseDate("2026-12-13T00:00:00", "2026-12-13", now)).toBeNull()
  })
  it("keeps a real past or future release date", () => {
    expect(groupReleaseDate("2027-02-06T00:00:00", "2026-12-13", now)).toBe("2027-02-06")
    expect(groupReleaseDate("2004-08-01T00:00:00", "2026-12-13", now)).toBe("2004-08-01")
  })
  it("returns null for a missing or unparseable date, never a fabricated one", () => {
    expect(groupReleaseDate(null, "2026-12-13", now)).toBeNull()
    expect(groupReleaseDate("not a date", "2026-12-13", now)).toBeNull()
  })
})

describe("isSealedGroup / card attribute fields", () => {
  it("skips the Pokémon JP Quick Starter Gift Set groups (deck contents listed as singles)", () => {
    expect(isSealedGroup("Quick Starter Gift Set (Green Deck)")).toBe(false)
    expect(isSealedGroup("Quick Starter Gift Set (Red Deck)")).toBe(false)
  })
  it("keeps real set and product groups", () => {
    expect(isSealedGroup("SV2a: Pokemon Card 151")).toBe(true)
    expect(isSealedGroup("SV: ex Starter Set Pikachu ex & Pawmot")).toBe(true)
  })
  it("treats a product with a card's own attributes as a single even without Number/Rarity", () => {
    expect(isSealed({ productId: 1, groupId: 1, name: "Charmander", extendedData: [{ name: "HP", value: "50" }] })).toBe(false)
    expect(isSealed({ productId: 2, groupId: 1, name: "Charmander", extendedData: [{ name: "Card Type", value: "Pokemon" }] })).toBe(false)
  })
  it("an empty card field does not disqualify a sealed product", () => {
    expect(isSealed({ productId: 3, groupId: 1, name: "Starter Set ex Eevee ex", extendedData: [{ name: "HP", value: "" }] })).toBe(true)
  })
})

describe("productType — boxes of boosters named without \"Booster Box\"", () => {
  it("classes One Piece Extra Booster boxes and Magic booster-pack boxes as booster_box", () => {
    expect(productType("Extra Booster: East Blue Box")).toBe("booster_box")
    expect(productType("Extra Booster: Anime 25th Collection Box")).toBe("booster_box")
    expect(productType("Shards of Alara - Premium Foil Booster Pack Box")).toBe("booster_box")
  })
  it("leaves a case, a booster pack and a non-booster box alone", () => {
    expect(productType("Extra Booster: East Blue Box Case")).toBe("booster_box_case")
    expect(productType("Extra Booster: East Blue Pack")).toBe("booster_pack")
    expect(productType("Oinkologne ex Box")).toBe("other")
  })
})


describe("singles (2026-12-20)", () => {
  const card = { productId: 7, name: "Pikachu ex", groupId: 1, extendedData: [{ name: "Number", value: "057/191" }, { name: "Rarity", value: "Double Rare" }] }
  it("a card with a rarity or number is a single; sealed product and inserts are not", () => {
    expect(singleFields(card)).toEqual({ card_number: "057/191", rarity: "Double Rare" })
    expect(singleFields({ productId: 8, name: "Booster Box", groupId: 1, extendedData: [] })).toBeNull()
    expect(singleFields({ productId: 9, name: "Code Card - Booster", groupId: 1, extendedData: [{ name: "Rarity", value: "Code Card" }] })).toBeNull()
    expect(singleFields({ productId: 10, name: "Old card", groupId: 1, extendedData: [{ name: "Rarity", value: "Rare" }] })).toEqual({ card_number: null, rarity: "Rare" })
  })
  it("an unknown price is no row, never 0; the sub-type defaults to Normal", () => {
    const ids = new Map([[7, "s7"]])
    expect(singlePriceRow({ productId: 7, marketPrice: null, lowPrice: null, midPrice: null }, ids, "2026-12-20")).toBeNull()
    expect(singlePriceRow({ productId: 99, marketPrice: 3 }, ids, "2026-12-20")).toBeNull()
    expect(singlePriceRow({ productId: 7, marketPrice: 12.5, subTypeName: "" }, ids, "2026-12-20")).toMatchObject({ single_id: "s7", sub_type: "Normal", market_usd: 12.5, low_usd: null, priced_on: "2026-12-20" })
  })
  it("keeps singles for the games the card scanner reads (2026-12-22); Magic held back on volume", () => {
    expect([...SINGLES_GAMES]).toEqual(["pokemon", "pokemon_jp", "one_piece", "lorcana", "riftbound"])
    expect(SINGLES_GAMES).not.toContain("magic")
  })
  it("singlesToday: recent sets nightly, older dated sets on Sundays, undated catch-alls never", () => {
    const t = Date.parse("2026-12-22T12:00:00Z")
    expect(singlesToday("2025-01-17T00:00:00", "2026-12-22", t, 730, false)).toBe(true)
    expect(singlesToday("2004-08-01T00:00:00", "2026-12-22", t, 730, false)).toBe(false)
    expect(singlesToday("2004-08-01T00:00:00", "2026-12-22", t, 730, true)).toBe(true)
    expect(singlesToday("2026-12-22T00:00:00", "2026-12-22", t, 730, true)).toBe(false)
    expect(singlesToday(null, "2026-12-22", t, 730, true)).toBe(false)
  })
  it("the ingest writes the set code printed on the card (group abbreviation)", () => {
    const src = readFileSync(path.join(process.cwd(), "supabase/functions/ingest-tcgcsv-sealed/index.ts"), "utf8")
    expect(src).toMatch(/set_code: \(g\.abbreviation \?\? ""\)\.trim\(\) \|\| null/)
    expect(src).toMatch(/singlesToday\(g\.publishedOn, snapshotDate, Date\.now\(\), RECENT_DAYS, walkAllEras\)/)
  })
  it("?all_eras=1 widens the walk like a Sunday and nothing else (2026-12-22 one-off catalogue fill)", () => {
    const src = readFileSync(path.join(process.cwd(), "supabase/functions/ingest-tcgcsv-sealed/index.ts"), "utf8")
    expect(src).toMatch(/const walkAllEras = isSunday \|\| new URL\(req\.url\)\.searchParams\.get\("all_eras"\) === "1"/)
    expect(src).toMatch(/walkGroupToday\(recent, walkAllEras, trackedGroups\.has\(g\.groupId\)\)/)
    // The cron gate still runs before anything reads the param.
    expect(src.indexOf("cronGate(req")).toBeGreaterThan(-1)
    expect(src.indexOf("cronGate(req")).toBeLessThan(src.indexOf("all_eras"))
  })
})

describe("walkGroupToday (2026-12-21)", () => {
  it("recent groups and Sundays always; an older group on a weekday only when it holds a tracked product", () => {
    expect(walkGroupToday(true, false, false)).toBe(true)
    expect(walkGroupToday(false, true, false)).toBe(true)
    expect(walkGroupToday(false, false, true)).toBe(true)
    expect(walkGroupToday(false, false, false)).toBe(false)
  })
  it("the ingest uses it and reads the tracked groups paged, failing loudly", () => {
    const src = readFileSync(path.join(process.cwd(), "supabase/functions/ingest-tcgcsv-sealed/index.ts"), "utf8")
    expect(src).toMatch(/walkGroupToday\(recent, walkAllEras, trackedGroups\.has\(g\.groupId\)\)/)
    expect(src).not.toMatch(/!recent && !(isSunday|walkAllEras)/)
    expect(src).toMatch(/read tracked groups/)
  })
})

