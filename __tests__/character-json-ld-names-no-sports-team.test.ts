import { describe, it, expect } from "vitest"
import { playerJsonLd } from "@/lib/seo"
import { publishedCollections } from "@/lib/collections"

// 2026-12-23 (SEO audit, read live): /disney-pinnacle/character/figaro published
//   {"@type":"Person","name":"Figaro","affiliation":{"@type":"SportsTeam","name":"Pinocchio"}}
// — a film presented to every structured-data reader as a sports team. The
// builder typed every "team" as a SportsTeam, and on Pinnacle the "team" column
// holds the franchise.
//
// 2026-12-24: Panini is a MIXED catalogue and its page already knows which line
// a subject is on (lib/panini/label-set.ts → `labelSet`). That night the 177
// music "players" (songs, albums, tours and four band members) were each a
// Person; the builder now takes the label set. The affiliation cases below pin a
// DEFENSIVE guard: the live payload carries no `team` for these subjects, so no
// page printed a SportsTeam for them — the test supplies one to prove none would.
//
// ⚠ Not covered here, and still open: Candy is mixed too (sport lines beside DC,
// WWE …) and nothing in its player payload says which kind a subject is. That
// needs a per-entity field.

type Node = { "@type": string; name: string; affiliation?: { "@type": string; name: string } }
const subject = (ld: unknown) => (ld as { "@graph": Node[] })["@graph"][0]

describe("playerJsonLd — a character is not affiliated with a sports team", () => {
  it("a Pinnacle character carries NO SportsTeam anywhere in its JSON-LD", () => {
    const ld = playerJsonLd({ name: "Figaro", team: "Pinocchio" }, "disney-pinnacle", "figaro")
    expect(subject(ld).name).toBe("Figaro")
    expect(subject(ld).affiliation).toBeUndefined()
    expect(JSON.stringify(ld)).not.toContain("SportsTeam")
  })

  it("a sports collection's player keeps the affiliation (the rule did not widen)", () => {
    const ld = playerJsonLd({ name: "Damian Lillard", team: "Portland Trail Blazers" }, "nba-top-shot", "damian-lillard")
    expect(subject(ld).affiliation).toEqual({ "@type": "SportsTeam", name: "Portland Trail Blazers" })
  })

  it("a Panini music subject is a Thing with no sports team: a song is not a Person", () => {
    const ld = playerJsonLd({ name: "(I Can't Get No) Satisfaction", team: "The Rolling Stones" }, "panini-blockchain", "i-cant-get-no-satisfaction", "music")
    expect(subject(ld)["@type"]).toBe("Thing")
    expect(subject(ld).name).toBe("(I Can't Get No) Satisfaction")
    expect(subject(ld).affiliation).toBeUndefined()
    expect(JSON.stringify(ld)).not.toContain("SportsTeam")
    expect(JSON.stringify(ld)).not.toContain('"Person"')
  })

  it("a Panini entertainment character carries no sports team", () => {
    const ld = playerJsonLd({ name: "Arthur", team: "Moonbirds" }, "panini-blockchain", "arthur", "entertainment")
    expect(subject(ld).affiliation).toBeUndefined()
    expect(JSON.stringify(ld)).not.toContain("SportsTeam")
  })

  it("a Panini music subject named like its band is still not a SportsTeam", () => {
    // isTeamSubject() types a row whose name is its team as a SportsTeam; on a music line that is the band.
    const ld = playerJsonLd({ name: "The Rolling Stones", team: "The Rolling Stones", team_slug: "the-rolling-stones" }, "panini-blockchain", "the-rolling-stones", "music")
    expect(JSON.stringify(ld)).not.toContain("SportsTeam")
  })

  it.each([["sports" as const], [null], [undefined]])(
    "CONTROL: a Panini sports player (label set %s) keeps Person + its SportsTeam",
    (labelSet) => {
      const ld = playerJsonLd({ name: "Patrick Mahomes II", team: "Kansas City Chiefs" }, "panini-blockchain", "patrick-mahomes-ii", labelSet)
      expect(subject(ld)["@type"]).toBe("Person")
      expect(subject(ld).affiliation).toEqual({ "@type": "SportsTeam", name: "Kansas City Chiefs" })
    },
  )

  it("the registry still has exactly the entertainment collection this keys on", () => {
    // If a second all-entertainment collection is published, or Pinnacle's label
    // changes, this fails here instead of silently restoring the SportsTeam.
    const ent = publishedCollections().filter((c) => c.sport === "Entertainment").map((c) => c.id)
    expect(ent).toEqual(["disney-pinnacle"])
  })
})
