import { describe, it, expect } from "vitest"
import { playerJsonLd } from "@/lib/seo"
import { publishedCollections } from "@/lib/collections"

// 2026-12-23 (SEO audit, read live): /disney-pinnacle/character/figaro published
//   {"@type":"Person","name":"Figaro","affiliation":{"@type":"SportsTeam","name":"Pinocchio"}}
// — a film presented to every structured-data reader as a sports team. The
// builder typed every "team" as a SportsTeam, and on Pinnacle the "team" column
// holds the franchise.
//
// ⚠ Not covered here, and still open: Panini and Candy are MIXED catalogues
// (sport lines beside The Rolling Stones, DC, WWE …), and nothing in the player
// payload says which kind a given subject is. That needs a per-entity field.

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

  it("the registry still has exactly the entertainment collection this keys on", () => {
    // If a second all-entertainment collection is published, or Pinnacle's label
    // changes, this fails here instead of silently restoring the SportsTeam.
    const ent = publishedCollections().filter((c) => c.sport === "Entertainment").map((c) => c.id)
    expect(ent).toEqual(["disney-pinnacle"])
  })
})
