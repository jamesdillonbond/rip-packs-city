// lib/concierge/pulls-board.ts
//
// The concierge's read of the public Pulls feed (/insights/pulls, 2026-12-20; Trevor: "Keep going").
// Answers "what's the best rip this week / today", "did anyone hit big on <collection>", "what came out
// of Panini packs this week" from the same precomputed snapshot the page reads (public_pulls_board).
//
// ── HONESTY ────────────────────────────────────────────────────────────────
//   · A failed read is an ERROR payload, never an empty feed (fetchPullsBoard throws on a failed read
//     AND on a missing snapshot).
//   · Openers: the board's username only. A rip without one is "a collector" — the raw wallet the page
//     shortens is never handed to the model.
//   · No FMV confidence reaches the model (concierge rule 3); values are today's FMV, not value at open.
//   · Candy has no rips: no pack is burned on open and no transaction ties a pack to its cards — refuse
//     with that reason, never an empty list read as "nobody opened a Candy pack".
//   · Panini has no rips either: its block is cards SEEN pulled between two readings of Panini's
//     pulled counts, each with its window. No opener, no pack.

import { fetchPullsBoard } from "@/lib/insights/pulls-fetch"
import { hitHref, packHref, paniniHitHref, ripPageHref, pullsCollectionLabel, type PullRow, type PullsList } from "@/lib/insights/pulls-board"
import { fromDbSlug } from "@/lib/collections"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

const URL_TO_DB: Record<string, string> = {
  "nba-top-shot": "nba_top_shot",
  "nfl-all-day": "nfl_all_day",
  "disney-pinnacle": "disney_pinnacle",
  "laliga-golazos": "laliga_golazos",
}

function rowOut(r: PullRow) {
  const urlSlug = fromDbSlug(r.collection)
  return {
    collection: pullsCollectionLabel(r.collection),
    pack: r.pack,
    opened_at: r.opened_at,
    opened_by: r.username ?? "a collector",
    value_usd: r.value_usd,
    pulls: r.pulls,
    rank_share_beaten: r.pct,
    ranked_against_opens: r.pct == null ? null : r.drop_opens,
    pack_price_usd: r.price_usd,
    pack_price_kind: r.price_kind,
    multiple_of_pack_price: r.mult,
    best_pull: r.hit
      ? { name: r.hit.name, set: r.hit.set, tier: r.hit.tier, serial: r.hit.serial, mint: r.hit.circ, fmv_usd: r.hit.fmv_usd, url: hitHref(r.collection, r.hit) }
      : null,
    rip_url: urlSlug ? ripPageHref(urlSlug, r.pack_nft_id) : null,
    pack_url: packHref(r),
  }
}

export async function readPullsForConcierge(
  db: Db,
  opts: { collectionUrlSlug?: string | null; list?: string | null; limit: number },
): Promise<string> {
  const limit = Math.min(Math.max(Math.trunc(opts.limit) || 10, 1), 30)
  const slug = (opts.collectionUrlSlug ?? "").trim().toLowerCase().replace(/_/g, "-")
  if (slug === "candy-mlb") {
    return JSON.stringify({
      status: "not_applicable",
      board: "pulls",
      message:
        "Candy has no rips on Pulls: Candy never burns a pack when it is opened, and no transaction moves a pack and delivers its cards together, so nothing ties a pack to what came out of it. Say so; never read this as 'nobody opened a Candy pack'.",
    })
  }
  const panini = slug === "panini-blockchain"
  const dbSlug = panini ? null : slug ? URL_TO_DB[slug] ?? "unsupported" : null
  if (dbSlug === "unsupported") {
    return JSON.stringify({ status: "not_applicable", board: "pulls", message: "Pulls covers NBA Top Shot, NFL All Day, Disney Pinnacle, LaLiga Golazos and (as cards seen pulled) Panini. This collection is not on it — say so." })
  }

  let board
  try {
    board = await fetchPullsBoard(db)
  } catch (err) {
    return JSON.stringify({
      status: "error",
      board: "pulls",
      message: `The Pulls feed could not be read (${err instanceof Error ? err.message : "unknown error"}). Say the check failed; never say there were no rips.`,
    })
  }

  if (panini) {
    const p = board.panini
    if (!p) return JSON.stringify({ status: "error", board: "pulls", message: "The Pulls snapshot carries no Panini block yet. Say the check failed; never say no Panini cards were pulled." })
    return JSON.stringify({
      status: "ok",
      board: "pulls",
      collection: "Panini",
      url: "/insights/pulls",
      computed_at: board.computed_at,
      cards_pulled_7d: p.cards_7d,
      different_cards_7d: p.editions_7d,
      pulled_value_7d_usd: p.value_7d_usd,
      most_valuable: p.hits.slice(0, limit).map((h) => ({
        name: h.name, set: h.set, product: h.product, tier: h.tier, mint: h.circ, copies_pulled: h.pulled, fmv_usd: h.fmv_usd,
        seen_between: [h.since, h.seen], url: paniniHitHref(h),
      })),
      how_to_read:
        "Panini publishes no opener and no pack contents, only how many of each card have come out of packs. RPC reads those counts every few days; each card here rose between two readings, and seen_between gives both ends (convert to PT). Never name who pulled it or say exactly when. Values are today's FMV. Cards, never 'Moments'.",
    })
  }

  const listKey: PullsList = opts.list === "biggest" || opts.list === "best_24h" || opts.list === "best_roi" ? opts.list : "latest"
  const rows = (board.lists[listKey] ?? []).filter((r) => !dbSlug || r.collection === dbSlug)
  const sorted = rows.slice().sort((a, b) =>
    listKey === "latest" ? b.opened_at.localeCompare(a.opened_at)
      : listKey === "biggest" ? (b.value_usd ?? -1) - (a.value_usd ?? -1)
      : listKey === "best_roi" ? (b.mult ?? -1) - (a.mult ?? -1) || (b.value_usd ?? -1) - (a.value_usd ?? -1)
      : (b.pct ?? -1) - (a.pct ?? -1) || (b.value_usd ?? -1) - (a.value_usd ?? -1),
  )
  const stats = Object.entries(board.stats)
    .filter(([c]) => !dbSlug || c === dbSlug)
    .map(([c, s]) => ({ collection: pullsCollectionLabel(c), packs_opened_24h: s.rips_24h, packs_opened_7d: s.rips_7d, pulled_value_7d_usd: s.value_7d_usd, best_rip_7d_usd: s.best_usd }))
  return JSON.stringify({
    status: "ok",
    board: "pulls",
    list: listKey,
    url: "/insights/pulls",
    computed_at: board.computed_at,
    stats,
    rows_total: sorted.length,
    rows: sorted.slice(0, limit).map(rowOut),
    how_to_read:
      "Each row is one opened pack. value_usd = what its pulls are worth at today's FMV, not at open. rank_share_beaten = the share of that drop's valued openings this rip beat (ties count half; 0.98 = 'Top 2%'); null means unranked (under 20 openings, or every opening pulls the same value) — never call it a top or bottom rip. pack_price_kind 'drop' = the drop's price, 'market' = the pack's price NOW, so say which. Lists: latest = top 5% of its drop or 3× the pack price (and $5+), newest first; best_24h = best-ranked in 24 hours; biggest = most valuable in 7 days; best_roi = highest multiple of the pack price in 7 days (packs priced $1+) — a market multiple is against the pack price NOW, say so. A collection absent from stats had no valued opening in 7 days — say that, not that the collection is dead. Only opened packs appear. Disney Pinnacle counts Pins; the others Moments.",
  })
}
