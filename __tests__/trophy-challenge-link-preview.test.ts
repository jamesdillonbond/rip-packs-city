import { describe, it, expect, vi, beforeEach } from "vitest"

// A trophy challenge's own link preview (2026-11-07, Trevor: challenges "should
// have their own special link preview"). Three parts: the crawler routing, the
// card's data + copy (never a zero we did not read), and the board's metadata
// pointing at its own card.

import { challengePreviewTarget, isLinkPreviewBot } from "@/lib/routing/link-preview-bot"
import { challengeBoardToken, challengeDescription } from "@/lib/trophy/challenge-copy"

const rpc = vi.fn()
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) }, supabaseAdmin: {} }))
const artUrls: string[][] = []
vi.mock("@/lib/og/img-data", () => ({
  ogImageDataUriSlots: async (urls: (string | null)[]) => {
    artUrls.push(urls.map(String))
    return urls.map(() => "data:image/png;base64,AAAA")
  },
}))

import { challengeCardData, closesLine, entryLine, renderChallengeCard, ruleLine, showcaseEntry } from "@/app/api/og/trophy-challenge/[slug]/route"
import { generateMetadata } from "@/app/trophy-challenges/[slug]/page"

const payload = (n: number) => ({
  challenge: { title: "Dame Time", tagline: "Six Dame pieces." },
  entry_count: n,
  entries: Array.from({ length: n }, (_, i) => ({
    username: "c" + i,
    slabs: [
      { slot: 2, thumbnail_url: `https://img/c${i}-s2.png`, tier: "RARE" },
      { slot: 1, thumbnail_url: `https://img/c${i}-s1.png`, tier: "LEGENDARY" },
    ],
  })),
})

beforeEach(() => {
  rpc.mockReset()
  artUrls.length = 0
})

describe("crawler routing", () => {
  it("only link-preview crawlers, only /dashboard, only a valid challenge", () => {
    const D = "Mozilla/5.0 (compatible; Discordbot/2.0)"
    expect(isLinkPreviewBot(D)).toBe(true)
    expect(isLinkPreviewBot("Twitterbot/1.0")).toBe(true)
    expect(isLinkPreviewBot("Mozilla/5.0 (Macintosh) Safari/605")).toBe(false)
    expect(challengePreviewTarget("/dashboard", "?tab=trophy&challenge=dame-time", D)).toBe("/trophy-challenges/dame-time")
    expect(challengePreviewTarget("/dashboard", "?tab=trophy&challenge=dame-time", "Safari")).toBeNull()
    expect(challengePreviewTarget("/dashboard", "?tab=trophy", D)).toBeNull()
    expect(challengePreviewTarget("/dashboard/packs", "?challenge=dame-time", D)).toBeNull()
    expect(challengePreviewTarget("/dashboard", "?challenge=../x", D)).toBeNull()
  })
})

describe("the card", () => {
  it("takes one piece per entry (the lowest slot), at most six, and the true entry count", () => {
    const c = challengeCardData({ ...payload(8), entry_count: 8 })
    expect(c.kind).toBe("ok")
    if (c.kind !== "ok") return
    expect(c.entries).toHaveLength(6)
    expect(c.entries[0].slab?.thumbnail_url).toBe("https://img/c0-s1.png")
    expect(c.entryCount).toBe(8)
  })
  it("never draws a close time, even when the challenge has one (Trevor, 2026-12-12)", () => {
    const c = challengeCardData({ ...payload(3), challenge: { title: "3J", ends_at: "2026-12-15T02:00:00+00:00" } })
    expect(c.kind).toBe("ok")
    if (c.kind !== "ok") return
    expect(c.closesLine).toBeNull()
  })
  it("an unknown challenge is `missing`; an unreadable payload is `failed` — neither draws a count", () => {
    expect(challengeCardData(null).kind).toBe("missing")
    expect(challengeCardData({ entries: [] }).kind).toBe("failed")
  })
  it("the entry line invites at a READ zero and never says '0 collectors'", () => {
    expect(entryLine(0)).toBe("No entries yet — be the first")
    expect(entryLine(1)).toBe("1 collector entered")
    expect(entryLine(5)).toBe("5 collectors entered")
  })
  it("renders the entries' art and is stored only as a FULL card", async () => {
    rpc.mockResolvedValue({ data: payload(3), error: null })
    const res = await renderChallengeCard("dame-time")
    expect(res.headers.get("content-type")).toBe("image/png")
    expect(res.headers.get("x-og-card")).toBe("full")
    expect(artUrls.flat().join(" ")).toContain("c0-s1")
  })
  it("⚠ a FAILED read draws the neutral fallback — not marked full, so never stored", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "timeout", code: "57014" } })
    const res = await renderChallengeCard("dame-time")
    expect(res.headers.get("x-og-card")).toBeNull()
    expect(artUrls).toHaveLength(0)
  })
})

describe("the board's preview metadata", () => {
  it("points at the challenge's OWN card, canonical and twitter alike", async () => {
    rpc.mockResolvedValue({ data: payload(4), error: null })
    const m: any = await generateMetadata({ params: Promise.resolve({ slug: "dame-time" }) })
    // `?s=` = what the card draws: the challenge itself (static since 12-12).
    expect(m.openGraph.images[0].url).toBe(`https://www.rippackscity.com/api/og/trophy-challenge/dame-time?s=${challengeBoardToken(payload(4))}`)
    expect(m.twitter.images[0].url).toBe(m.openGraph.images[0].url)
    expect(m.twitter.card).toBe("summary_large_image")
    expect(m.openGraph.url).toBe(m.alternates.canonical)
    expect(m.description).toBe("Six Dame pieces. Enter free on Rip Packs City.")
  })
  it("the description never states how many have entered (Trevor 12-12), read or not", () => {
    for (const n of [null, 0, 1, 27]) {
      const d = challengeDescription({ tagline: "Six Dame pieces.", entryCount: n })
      expect(d).toBe("Six Dame pieces. Enter free on Rip Packs City.")
      expect(d).not.toMatch(/\d+ collector|entered|be the first/)
    }
  })
})

describe("board card token — static since 12-12", () => {
  it("does NOT change with entries or pins; changes when the challenge itself changes; null when unreadable", () => {
    const base = { ...payload(3), challenge: { title: "Dame Time", tagline: "Six Dame pieces.", rules: { player_names: ["Damian Lillard"] } } }
    const t = challengeBoardToken(base)
    expect(t).toBeTruthy()
    expect(challengeBoardToken({ ...payload(4), challenge: base.challenge })).toBe(t)
    const repinned = JSON.parse(JSON.stringify(base))
    repinned.entries[0].slabs[0].slot = 5
    expect(challengeBoardToken(repinned)).toBe(t)
    expect(challengeBoardToken({ ...base, challenge: { ...base.challenge, title: "Dame Time 2" } })).not.toBe(t)
    expect(challengeBoardToken({ ...base, challenge: { ...base.challenge, rules: { player_names: ["CJ McCollum"] } } })).not.toBe(t)
    expect(challengeBoardToken(null)).toBeNull()
    expect(challengeBoardToken({ challenge: {} })).toBeNull()
  })
  it("with a showcase case, only that case's pins move it", () => {
    const ch = { title: "3J", rules: { card_showcase_username: "host" } }
    const host = { username: "host", slabs: [{ slot: 1, moment_id: "h1" }] }
    const t = challengeBoardToken({ challenge: ch, entries: [host] })
    expect(challengeBoardToken({ challenge: ch, entries: [{ username: "new", slabs: [{ slot: 1, moment_id: "n1" }] }, host] })).toBe(t)
    expect(challengeBoardToken({ challenge: ch, entries: [{ ...host, slabs: [{ slot: 1, moment_id: "h9" }] }] })).not.toBe(t)
  })
})

describe("the empty card's rule and close lines (12-12)", () => {
  it("states the one-player rule and the team minimum", () => {
    expect(ruleLine({ player_names: ["CJ McCollum"], team_minimum: { count: 3, team_names: ["Portland Trail Blazers"], label: "his Blazers years" } }))
      .toBe("6 CJ McCollum pieces · 3 from his Blazers years")
    expect(ruleLine({ player_names: ["Damian Lillard"] })).toBe("6 Damian Lillard pieces")
    expect(ruleLine({})).toBeNull()
  })
  it("says the close time in Pacific", () => {
    expect(closesLine("2026-12-15T02:00:00+00:00")).toBe("Closes Mon, Dec 14 · 6:00 PM PT")
    expect(closesLine(null)).toBeNull()
  })
  it("the card's showcase is the named case, in slot order — never whoever entered first", () => {
    const d = { challenge: { title: "3J", rules: { card_showcase_username: "Host" } }, entries: [
      { username: "first", slabs: [{ slot: 1, moment_id: "f1", thumbnail_url: "https://img/f1.png" }] },
      { username: "host", slabs: [{ slot: 2, moment_id: "h2", thumbnail_url: "https://img/h2.png" }, { slot: 1, moment_id: "h1", thumbnail_url: "https://img/h1.png" }] },
    ] }
    const sc = showcaseEntry(d)
    expect(sc?.username).toBe("host")
    expect(sc?.slabs.map((s: any) => s.moment_id)).toEqual(["h1", "h2"])
    expect(showcaseEntry({ ...d, challenge: { title: "3J", rules: {} } })).toBeNull()
    expect(showcaseEntry({ ...d, entries: [d.entries[0]] })).toBeNull()
    const card = challengeCardData({ ...d, entry_count: 2 })
    expect(card.kind === "ok" && card.showcase?.username).toBe("host")
  })
})
