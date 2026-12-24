// __tests__/lib-team-link-builders-refuse-exhibition-rosters.test.ts
//
// 2026-12-24, found by TYPING in the header search on the live site: "lebron"
// offered "Team LeBron — TEAM · NBA Top Shot · 26 editions", and following it
// landed on PAGE NOT FOUND. /[collection]/team/[slug] 404s the 12 All-Star /
// exhibition rosters in lib/team-denylist.ts; three link builders in lib/ did
// not know that:
//
//   · lib/search/href.ts           buildSearchHref   — the search result row
//   · lib/insights/market-cap-board.ts  rowHref      — the Market Cap board's
//       team view, which ranks all 12 rosters (measured live that morning:
//       12 of 73 Top Shot team rows)
//   · lib/entity-href.ts           momentSubjectHref — a roster's own team
//       Moment (player_name === team_name; 2 editions that morning)
//
// The existing guard (team-hub-links-respect-the-exhibition-denylist) walked
// app/ and components/ only, and two of these three do not even spell the path
// `/team/${`, so a text walk could not have seen them. This file pins the
// BEHAVIOUR: for every denylisted slug, none of the three returns a link.
//
// Each block carries a no-change control the fix must not move: real franchises
// still link, and a PLAYER or SET that merely shares a roster's words still links.

import { describe, expect, it } from "vitest"
import { EXHIBITION_TEAM_SLUGS } from "@/lib/team-denylist"
import { buildSearchHref } from "@/lib/search/href"
import { rowHref, type MarketCapRow } from "@/lib/insights/market-cap-board"
import { momentSubjectHref } from "@/lib/entity-href"
import { slugifyName } from "@/lib/entity-labels"

const SLUGS = [...EXHIBITION_TEAM_SLUGS]

// The names as the catalog spells them (get_market_cap_board, 2026-12-24).
const ROSTER_NAMES = [
  "Team LeBron", "Team Durant", "Team Giannis", "Team Wilson", "Team Stewart",
  "Eastern Conference All-Stars", "Western Conference All-Stars",
  "Young Stars", "OGs", "Global Stars", "Rookie Team", "Sophomore Team",
]

const row = (group_label: string): MarketCapRow => ({
  collection_slug: "nba_top_shot",
  group_label,
  set_name: null,
  edition_external_id: null,
} as unknown as MarketCapRow)

describe("the population under test is the denylist itself", () => {
  it("NOT VACUOUS — 12 slugs, and every catalog spelling slugifies into the denylist", () => {
    expect(SLUGS.length).toBe(12)
    expect(ROSTER_NAMES.length).toBe(SLUGS.length)
    for (const name of ROSTER_NAMES) expect(EXHIBITION_TEAM_SLUGS.has(slugifyName(name))).toBe(true)
    expect(new Set(ROSTER_NAMES.map((n) => slugifyName(n))).size).toBe(SLUGS.length)
  })
})

describe("buildSearchHref offers no row for a roster with no page", () => {
  it.each(SLUGS)("team %s → null, in every collection", (slug) => {
    expect(buildSearchHref("team", "nba-top-shot", slug)).toBeNull()
    expect(buildSearchHref("team", "nfl-all-day", slug)).toBeNull()
  })

  it("NO-CHANGE CONTROL — a real franchise, and a set or player sharing a roster's slug, still link", () => {
    expect(buildSearchHref("team", "nba-top-shot", "los-angeles-lakers")).toBe("/nba-top-shot/team/los-angeles-lakers")
    expect(buildSearchHref("set", "nba-top-shot", "young-stars")).toBe("/nba-top-shot/set/young-stars")
    expect(buildSearchHref("player", "nba-top-shot", "ogs")).toBe("/nba-top-shot/player/ogs")
    expect(buildSearchHref("edition", "nba-top-shot", "rookie-team")).toBe("/nba-top-shot/edition/rookie-team")
  })
})

describe("the Market Cap board keeps a roster's row and drops its link", () => {
  it.each(ROSTER_NAMES)("team view: %s → no href", (name) => {
    expect(rowHref(row(name), "team")).toBeNull()
  })

  it("NO-CHANGE CONTROL — a franchise still links, and a PLAYER row of the same words still links", () => {
    expect(rowHref(row("Los Angeles Lakers"), "team")).toBe("/nba-top-shot/team/los-angeles-lakers")
    expect(rowHref(row("Seattle SuperSonics"), "team")).toBe("/nba-top-shot/team/seattle-supersonics")
    expect(rowHref(row("Young Stars"), "player")).toMatch(/^\/nba-top-shot\/player\//)
    expect(rowHref(row(""), "team")).toBeNull()
  })
})

describe("momentSubjectHref does not send a roster's own team Moment to a 404", () => {
  it.each(ROSTER_NAMES)("%s / %s → null", (name) => {
    expect(momentSubjectHref("nba-top-shot", name, name)).toBeNull()
  })

  it("NO-CHANGE CONTROL — a franchise's team Moment, and a PLAYER on a roster, still link", () => {
    expect(momentSubjectHref("nba-top-shot", "Sacramento Kings", "Sacramento Kings")).toBe("/nba-top-shot/team/sacramento-kings")
    expect(momentSubjectHref("nfl-all-day", "Denver", "Denver Broncos")).toBe("/nfl-all-day/team/denver-broncos")
    expect(momentSubjectHref("nba-top-shot", "LeBron James", "Team LeBron")).toBe("/nba-top-shot/player/lebron-james")
  })
})
