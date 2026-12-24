import { describe, it, expect, vi, beforeEach } from "vitest"

// 2026-12-24 — a Panini sports product is not always about "players". Its league
// (panini_products.property_slug → publisher_properties.subject_word) says DRIVER for
// Racing and SUPERSTAR for WWE, and the league's own page already used that word while
// 137 driver pages and 326 superstar pages were headed "Player" and described as
// "(Player)". A player page now takes its league's word when every product it shows
// sits under one league.
//
// The property the tests pin: the word comes from the registry row of the ONE league
// the page's products share, and anything short of that (two leagues, a product with no
// league, a product the registry does not hold, a failed read, a word the site cannot
// spell) keeps "Player". It never guesses.

const st = vi.hoisted(() => ({
  editions: { data: [] as any, error: null as any },
  products: { data: [] as any, error: null as any },
  properties: { data: [] as any, error: null as any },
  reads: [] as string[],
  propertyFilters: [] as Array<[string, unknown]>,
}))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    from: (t: string) => {
      st.reads.push(t)
      const b: any = {}
      for (const m of ["select", "in", "limit"]) b[m] = () => b
      b.eq = (col: string, val: unknown) => {
        if (t === "publisher_properties") st.propertyFilters.push([col, val])
        return b
      }
      b.then = (resolve: any) => resolve(t === "editions" ? st.editions : t === "panini_products" ? st.products : st.properties)
      return b
    },
  },
}))

import { getEntityLabels, ogPlayerNoun } from "@/lib/entity-labels"
import { subjectSingular } from "@/lib/property-words"
import { paniniPageNounsFor, paniniLabelSetFor, singlePropertySlug } from "@/lib/panini/label-set"
import { playerPageMetadata } from "@/lib/seo"

const sports = (property_slug: string | null) => ({ label_set: null, last_grid_sport: "Racing", property_slug })

beforeEach(() => {
  st.editions = { data: [{ external_id: "packcard-700_1_1" }, { external_id: "packcard-701_9_1" }], error: null }
  st.products = { data: [sports("racing"), sports("racing")], error: null }
  st.properties = { data: [{ subject_word: "driver" }], error: null }
  st.reads.length = 0
  st.propertyFilters.length = 0
})

describe("paniniPageNounsFor — the league's word", () => {
  it("a page whose products all sit under Racing is a driver's, asked of Panini's own registry row", async () => {
    expect(await paniniPageNounsFor("player_name", "Chase Elliott")).toEqual({ labelSet: "sports", subjectWord: "driver" })
    expect(st.propertyFilters).toEqual([["publisher", "panini"], ["slug", "racing"]])
  })

  it("a WWE page is a superstar's", async () => {
    st.products = { data: [sports("wwe"), sports("wwe")], error: null }
    st.properties = { data: [{ subject_word: "superstar" }], error: null }
    expect((await paniniPageNounsFor("player_name", "Rhea Ripley")).subjectWord).toBe("superstar")
  })

  it("CONTROL: an NBA page reads its league's word and keeps Player", async () => {
    st.products = { data: [sports("nba"), sports("nba")], error: null }
    st.properties = { data: [{ subject_word: "player" }], error: null }
    expect(await paniniPageNounsFor("player_name", "Luka Doncic")).toEqual({ labelSet: "sports", subjectWord: null })
  })

  it("⚠ products under two leagues name no single word, and no league is asked", async () => {
    st.products = { data: [sports("racing"), sports("wwe")], error: null }
    expect((await paniniPageNounsFor("player_name", "Someone")).subjectWord).toBeNull()
    expect(st.reads).not.toContain("publisher_properties")
  })

  it("⚠ one product with no league keeps Player, even beside a product that has one", async () => {
    st.products = { data: [sports("racing"), sports(null)], error: null }
    expect((await paniniPageNounsFor("player_name", "Someone")).subjectWord).toBeNull()
    expect(st.reads).not.toContain("publisher_properties")
  })

  it("⚠ a product the registry does not hold has no league: the page keeps Player", async () => {
    st.products = { data: [sports("racing")], error: null } // two products shown, one row back
    expect((await paniniPageNounsFor("player_name", "Someone")).subjectWord).toBeNull()
    expect(st.reads).not.toContain("publisher_properties")
  })

  it("⚠ a failed league read keeps Player and the label set, and never throws", async () => {
    st.properties = { data: null, error: { message: "timeout" } }
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await paniniPageNounsFor("player_name", "Chase Elliott")).toEqual({ labelSet: "sports", subjectWord: null })
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it("⚠ a league row that is missing, or a word the site cannot spell, is not printed", async () => {
    st.properties = { data: [], error: null }
    expect((await paniniPageNounsFor("player_name", "Chase Elliott")).subjectWord).toBeNull()
    st.properties = { data: [{ subject_word: "pilot" }], error: null }
    expect((await paniniPageNounsFor("player_name", "Chase Elliott")).subjectWord).toBeNull()
  })

  it("a music or entertainment line is named by its label set alone: no league is asked", async () => {
    st.products = { data: [{ label_set: "music", last_grid_sport: "Entertainment", property_slug: "rolling-stones" }, { label_set: "music", last_grid_sport: "Entertainment", property_slug: "rolling-stones" }], error: null }
    st.properties = { data: [{ subject_word: "subject" }], error: null }
    expect(await paniniPageNounsFor("player_name", "Paint It, Black")).toEqual({ labelSet: "music", subjectWord: null })
    expect(st.reads).not.toContain("publisher_properties")
  })

  it("paniniLabelSetFor still answers the label set from the same reads", async () => {
    expect(await paniniLabelSetFor("player_name", "Chase Elliott")).toBe("sports")
  })

  it("singlePropertySlug: one shared league, else null", () => {
    expect(singlePropertySlug([sports("racing"), sports("racing")])).toBe("racing")
    expect(singlePropertySlug([sports("racing"), sports("nba")])).toBeNull()
    expect(singlePropertySlug([sports("racing"), sports(null)])).toBeNull()
    expect(singlePropertySlug([])).toBeNull()
  })
})

describe("the word reaches the heading, the description and the social card", () => {
  it("heading nouns: Driver / Drivers, Superstar / Superstars; the card unit stays Card", () => {
    const d = getEntityLabels("panini-blockchain", "sports", "driver")
    expect([d.player, d.players, d.unit, d.team]).toEqual(["Driver", "Drivers", "Card", "Team"])
    const s = getEntityLabels("panini-blockchain", "sports", "superstar")
    expect([s.player, s.players]).toEqual(["Superstar", "Superstars"])
  })

  it("CONTROL: no word, 'player' or an unknown word keeps Player / Players", () => {
    for (const w of [undefined, null, "player", "pilot", ""]) {
      const l = getEntityLabels("panini-blockchain", "sports", w)
      expect([l.player, l.players]).toEqual(["Player", "Players"])
    }
  })

  it("⚠ the word never overrides a label set, and never leaks into another collection", () => {
    expect(getEntityLabels("panini-blockchain", "music", "driver").player).toBe("Artist")
    expect(getEntityLabels("panini-blockchain", "entertainment", "driver").player).toBe("Character")
    expect(getEntityLabels("nba-top-shot", null, "driver").player).toBe("Player")
    expect(getEntityLabels("ufc-strike", null, "driver").player).toBe("Fighter")
    expect(getEntityLabels("disney-pinnacle", null, "driver").player).toBe("Character")
  })

  it("the description says (Driver), and does not say (Player)", () => {
    const m = playerPageMetadata({ name: "Chase Elliott", edition_count: 12 }, "panini-blockchain", "chase-elliott", "sports", "driver")
    expect(String(m.description)).toContain("Chase Elliott (Driver) on")
    expect(String(m.description)).not.toContain("(Player)")
  })

  it("CONTROL: with no word, or an unknown one, the description still says (Player)", () => {
    for (const w of [undefined, null, "pilot"]) {
      const m = playerPageMetadata({ name: "Luka Doncic", edition_count: 12 }, "panini-blockchain", "luka-doncic", "sports", w)
      expect(String(m.description)).toContain("Luka Doncic (Player) on")
    }
  })

  it("⚠ a team-subject row stays (Team) whatever the league's word", () => {
    const m = playerPageMetadata({ name: "Detroit Lions", team: "Detroit Lions", edition_count: 2 }, "nfl-all-day", "detroit-lions", null, "driver")
    expect(String(m.description)).not.toContain("(Driver)")
  })

  it("the social card eyebrow: DRIVER / SUPERSTAR, PLAYER without a known word", () => {
    expect(ogPlayerNoun({ isCharacter: false, teamSubject: false, labelSet: "sports", subjectWord: "driver" })).toBe("DRIVER")
    expect(ogPlayerNoun({ isCharacter: false, teamSubject: false, labelSet: "sports", subjectWord: "superstar" })).toBe("SUPERSTAR")
    expect(ogPlayerNoun({ isCharacter: false, teamSubject: false, labelSet: "sports", subjectWord: null })).toBe("PLAYER")
    expect(ogPlayerNoun({ isCharacter: false, teamSubject: false, labelSet: "sports", subjectWord: "pilot" })).toBe("PLAYER")
    expect(ogPlayerNoun({ isCharacter: false, teamSubject: false })).toBe("PLAYER")
  })

  it("⚠ the eyebrow's other rules win over the word: music has none, a team row is a TEAM", () => {
    expect(ogPlayerNoun({ isCharacter: false, teamSubject: false, labelSet: "music", subjectWord: "driver" })).toBeNull()
    expect(ogPlayerNoun({ isCharacter: false, teamSubject: true, labelSet: "sports", subjectWord: "driver" })).toBe("TEAM")
    expect(ogPlayerNoun({ isCharacter: true, teamSubject: false, subjectWord: "driver" })).toBe("CHARACTER")
  })

  it("subjectSingular knows the registry's words and nothing else", () => {
    expect(subjectSingular("driver")).toBe("Driver")
    expect(subjectSingular("SUPERSTAR")).toBe("Superstar")
    expect(subjectSingular("pilot")).toBeNull()
    expect(subjectSingular("constructor")).toBeNull()
    expect(subjectSingular(null)).toBeNull()
  })
})
