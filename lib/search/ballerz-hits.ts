// lib/search/ballerz-hits.ts
//
// BALLERZ in site search (2026-12-24): MFL Players and Clubs were findable, a Baller was not. Item
// grain, so rpc_search_catalog never sees them; these rows are APPENDED after the catalog's.
//   a number    "baller 1769", "ballerz #1769", "sneaker 6374" (a bare "1769" only inside BALLERZ)
//   a team      the whole name or its nickname ("seattle scream", "scream"), never a bare city: a
//               "portland" search is for the Trail Blazers
//   a look      "zombie ballerz", or "zombie" inside BALLERZ → the catalog filtered to it
//   "ballerz"   the catalog itself
// A failed read: with ?collection=ballerz it is the whole answer, so the route says search is
// unavailable; on an all-collections search it adds nothing and meta.searches omits BALLERZ.

import { textIncludes } from "@/lib/filter-match"
import { formatCount } from "@/lib/format"
import { ballerHref, sneakerHref } from "@/lib/flow-items/format"
import { BALLERZ_COLLECTION_ID } from "@/lib/flow-items/registry"
import { ballerzTeamHref, traitHref, traitLines, type TraitBoard } from "@/lib/flow-items/ballerz-traits"
import { readBallerzTraitBoard } from "@/lib/flow-items/ballerz-traits-read"
import { readBallerz, type Read } from "@/lib/flow-items/read"
import { readSneakerz } from "@/lib/flow-items/sneakerz-read"
import type { SearchResult } from "@/lib/search/player-hub-hits"

export { BALLERZ_COLLECTION_ID }
export const BALLERZ_SEARCH_HITS = 5

export interface BallerzAsk { kind: "baller" | "sneaker" | null; number: number | null; words: string; named: boolean }

/** What a query asks of BALLERZ, or null when it asks nothing of it. */
export function parseBallerzQuery(q: string, collectionParam: string | null): BallerzAsk | null {
  if (collectionParam !== null && collectionParam !== "ballerz") return null
  const scoped = collectionParam === "ballerz"
  const text = q.toLowerCase().replace(/\s+/g, " ").trim()
  const named = /\bballerz?\b|\bballers\b/.test(text)
  const sneaker = /\bsneakerz?\b/.test(text)
  const rest = text.replace(/\bballerz?\b|\bballers\b|\bsneakerz?\b/g, " ").replace(/\s+/g, " ").trim()
  const m = /^#?\s*(\d{1,5})$/.exec(rest)
  if (m) return named || sneaker || scoped ? { kind: sneaker ? "sneaker" : "baller", number: Number(m[1]), words: "", named: true } : null
  if (sneaker && !named && !scoped) return null
  const words = rest.replace(/[^a-z0-9 .()'-]/g, "").trim()
  if (words === "" ? !named : words.length < 3) return null
  return { kind: sneaker ? "sneaker" : null, number: null, words, named: named || scoped }
}

/** Teams a query names: the whole name or a nickname (its closing words); any part of the name once BALLERZ is named. */
export function matchTeams(board: TraitBoard, ask: Pick<BallerzAsk, "words" | "named">): Array<{ team: string; n: number }> {
  if (ask.words === "") return []
  return traitLines(board, "team").filter((t) => {
    const name = t.value.toLowerCase()
    return ask.named ? textIncludes(name, ask.words) : name === ask.words || name.endsWith(` ${ask.words}`)
  }).map((t) => ({ team: t.value, n: t.n })).sort((a, b) => a.team.localeCompare(b.team))
}

const row = (kind: string, label: string, sublabel: string, href: string, thumbnailUrl: string | null = null): SearchResult => ({
  kind, label, sublabel, href, collection: "ballerz", collectionName: "BALLERZ", thumbnailUrl, editionCount: null,
})

export async function ballerzHits(ask: BallerzAsk): Promise<Read<SearchResult[]>> {
  if (ask.number !== null) {
    if (ask.kind === "sneaker") {
      const r = await readSneakerz({ number: ask.number, limit: BALLERZ_SEARCH_HITS })
      return r.ok ? { ok: true, value: r.value.rows.map((s) => row("sneaker", `Sneaker #${s.sneaker_number}`, [s.rarity, s.design].filter(Boolean).join(" "), sneakerHref(s.template_id), s.image_url)) } : r
    }
    const r = await readBallerz({ number: ask.number, limit: BALLERZ_SEARCH_HITS })
    return r.ok ? { ok: true, value: r.value.rows.map((b) => row("baller", `Baller #${b.baller_number}`, [b.team, b.overall !== null ? `${b.overall.toFixed(1)} OVR` : null].filter(Boolean).join(" · "), ballerHref(b.template_id), b.image_url)) } : r
  }
  if (ask.words === "") {
    return { ok: true, value: [ask.kind === "sneaker"
      ? row("ballerz_page", "Sneakerz catalog", "Every Sneaker, with its traits", "/ballerz/market?kind=sneaker")
      : row("ballerz_page", "BALLERZ catalog", "Every minted Baller, by team, look and rating", "/ballerz/market")] }
  }
  const board = await readBallerzTraitBoard()
  if (!board.ok) return board
  const teams = matchTeams(board.value, ask).map((t) => row("ballerz_team", t.team, `${formatCount(t.n)} Ballerz`, ballerzTeamHref(t.team)))
  const looks = ask.named
    ? (["body", "hair", "face", "accessory"] as const).flatMap((trait) => traitLines(board.value, trait)
      .filter((t) => t.value !== "None" && textIncludes(t.value, ask.words))
      .map((t) => row("ballerz_look", t.value, `${formatCount(t.n)} Ballerz have this ${trait === "accessory" ? "accessory" : trait === "hair" ? "hairstyle" : trait}`, traitHref(trait, t.value))))
    : []
  return { ok: true, value: [...teams, ...looks].slice(0, BALLERZ_SEARCH_HITS) }
}
