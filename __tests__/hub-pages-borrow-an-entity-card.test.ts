// A cross-collection hub's link preview shows the player or team, not the site's
// default card (2026-12-10).
//
// Measured live with a link-preview fetcher: every /players/<slug> (2,406 in the
// sitemap) and /teams/<league>/<slug> (107) carried the hub's own title and URL
// and the DEFAULT image, because "a hub spans every collection, so there is no
// per-collection card to point at". The per-collection entity cards already draw
// the right picture, so the hub borrows one and asks for it dressed as a hub
// (`hub=1`: HUB eyebrow, no collection-scoped figures).
//
// Pins:
//   - which collection is borrowed from, and that the slug is THAT collection's;
//   - ⛔ a name spanning more than one sport borrows nothing (a NAME is not a
//     PERSON — the same rule that removes the page's portrait);
//   - a hub with nothing to borrow from keeps the default card (the control);
//   - the metadata builders carry the image into og:image and twitter:image.

import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

import { franchiseHubMetadata, hubCardImage, playerHubMetadata } from "@/lib/seo"
import { playerHubCardSource, type PlayerHubCollection } from "@/lib/player-hub"
import { franchiseHubCardSource } from "@/lib/franchise-hub"

const TOP_SHOT = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
const ALL_DAY = "dee28451-5d62-409e-a1ad-a83f763ac070"
const PANINI = "d1a0a7f5-609a-49f4-a1a7-4eaac55b020b"
const BASE = "https://www.rippackscity.com"

const entry = (collection_slug: string, collection_id: string, n: number, sports: string[], player_slug: string): PlayerHubCollection => ({
  collection_id,
  collection_slug,
  name: "x",
  player_slug,
  edition_count: n,
  headshot_url: null,
  sports,
})

type Og = { images?: { url: string }[]; url?: string; title?: string }
type Tw = { images?: string[] }

describe("hubCardImage", () => {
  it("asks the collection's own card for the hub dressing", () => {
    expect(hubCardImage("player", "nba-top-shot", "damian-lillard")).toBe(
      `${BASE}/api/og/player?collection=nba-top-shot&slug=damian-lillard&hub=1`,
    )
    expect(hubCardImage("team", "nfl-all-day", "detroit-lions")).toBe(
      `${BASE}/api/og/team?collection=nfl-all-day&slug=detroit-lions&hub=1`,
    )
  })

  it("encodes a slug that is not URL-safe (Panini slugs can end in a dash; Candy keys carry colons)", () => {
    expect(hubCardImage("player", "candy-mlb", "a b&c=d")).toContain("slug=a%20b%26c%3Dd&hub=1")
  })
})

describe("playerHubCardSource", () => {
  it("borrows from the first routable collection, with that collection's own slug", () => {
    const hub = {
      collections: [
        entry("nba_top_shot", TOP_SHOT, 300, ["basketball"], "steph-curry"),
        entry("panini_blockchain", PANINI, 40, ["basketball"], "stephen-curry"),
      ],
    }
    expect(playerHubCardSource(hub)).toEqual({ collectionUrlSlug: "nba-top-shot", playerSlug: "steph-curry" })
  })

  it("skips a collection the registry cannot route to", () => {
    const hub = {
      collections: [
        entry("not_a_collection", "00000000-0000-0000-0000-000000000000", 900, ["basketball"], "ghost"),
        entry("panini_blockchain", PANINI, 40, ["basketball"], "stephen-curry"),
      ],
    }
    expect(playerHubCardSource(hub)).toEqual({ collectionUrlSlug: "panini-blockchain", playerSlug: "stephen-curry" })
  })

  it("⛔ borrows NOTHING when the name spans more than one sport: one face would say two athletes are one person", () => {
    const hub = {
      collections: [
        entry("nba_top_shot", TOP_SHOT, 12, ["basketball"], "larry-johnson"),
        entry("nfl_all_day", ALL_DAY, 5, ["football"], "larry-johnson"),
      ],
    }
    expect(playerHubCardSource(hub)).toBeNull()
  })

  it("control: nothing routable, or no slug, is null (the default card)", () => {
    expect(playerHubCardSource({ collections: [] })).toBeNull()
    expect(playerHubCardSource({ collections: [entry("not_a_collection", "x", 3, ["basketball"], "ghost")] })).toBeNull()
    expect(playerHubCardSource({ collections: [entry("nba_top_shot", TOP_SHOT, 3, ["basketball"], "")] })).toBeNull()
  })
})

describe("franchiseHubCardSource", () => {
  it("borrows from the first routable collection, keyed by the hub's route_slug", () => {
    const hub = {
      route_slug: "portland-trail-blazers",
      collections: [
        { collection_id: "00000000-0000-0000-0000-000000000000", collection_slug: "not_a_collection" },
        { collection_id: TOP_SHOT, collection_slug: "nba_top_shot" },
      ],
    }
    expect(franchiseHubCardSource(hub)).toEqual({ collectionUrlSlug: "nba-top-shot", teamSlug: "portland-trail-blazers" })
  })

  it("control: no routable collection, or no route_slug, is null (the default card)", () => {
    expect(franchiseHubCardSource({ route_slug: "portland-thorns-fc", collections: [] })).toBeNull()
    expect(franchiseHubCardSource({ route_slug: "", collections: [{ collection_id: TOP_SHOT, collection_slug: "nba_top_shot" }] })).toBeNull()
  })
})

describe("the hub metadata builders carry the borrowed card", () => {
  const image = hubCardImage("team", "nba-top-shot", "portland-trail-blazers")

  it("franchise hub: og:image and twitter:image are the borrowed card; title and URL stay the hub's", () => {
    const m = franchiseHubMetadata({ name: "Portland Trail Blazers Collectibles Hub | NBA", description: "d", canonical: `${BASE}/teams/nba/blazers`, image })
    expect((m.openGraph as Og).images?.[0]?.url).toBe(image)
    expect((m.twitter as Tw).images?.[0]).toBe(image)
    expect((m.openGraph as Og).url).toBe(`${BASE}/teams/nba/blazers`)
    expect((m.openGraph as Og).title).toMatch(/Portland Trail Blazers Collectibles Hub/)
  })

  it("player hub: the same", () => {
    const img = hubCardImage("player", "nba-top-shot", "damian-lillard")
    const m = playerHubMetadata({ name: "Damian Lillard Digital Collectibles", description: "d", canonical: `${BASE}/players/damian-lillard`, image: img })
    expect((m.openGraph as Og).images?.[0]?.url).toBe(img)
    expect((m.twitter as Tw).images?.[0]).toBe(img)
  })

  it("control: without a card to borrow, both keep the default card", () => {
    for (const m of [
      franchiseHubMetadata({ name: "n", description: "d", canonical: `${BASE}/teams/nwsl/thorns` }),
      playerHubMetadata({ name: "n", description: "d", canonical: `${BASE}/players/x`, image: null }),
    ]) {
      expect((m.openGraph as Og).images?.[0]?.url).toBe("/api/og/default")
    }
  })
})
