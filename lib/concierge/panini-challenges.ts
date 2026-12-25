// lib/concierge/panini-challenges.ts — get_challenges on Panini (2026-12-24): the page's own read and the page's own
// sums (lib/panini/challenges.ts). Until now the tool said Panini has no challenges, which is false.

import { timeAgo } from "@/lib/flow-items/format"
import { fmtEndsPt } from "@/lib/challenges/board"
import { challengeCost, challengeNames, challengesAreStale } from "@/lib/panini/challenges"
import { fetchPaniniChallenges } from "@/lib/panini/challenges-read"
import { normalizePaniniUsernameClient } from "@/lib/panini/username-storage"

export async function readPaniniChallengesForConcierge(base: string, rawUsername: string): Promise<string> {
  const page = `${base}/panini-blockchain/challenges`
  const typed = rawUsername.trim().replace(/^@/, "")
  const username = typed ? normalizePaniniUsernameClient(typed) : null
  if (typed && !username) {
    return JSON.stringify({ status: "bad_username", message: "That doesn't look like a Panini username. Ask the user to check it, or answer without one. A Panini collector is a username, not a wallet." })
  }
  const read = await fetchPaniniChallenges(username)
  if (!read) return JSON.stringify({ status: "error", message: "The Panini challenge read failed. Say the check failed; never say Panini has no challenges.", page })
  if (read.read_at === null) {
    return JSON.stringify({ status: "not_read_yet", message: "RPC has not read Panini's challenges yet. Say that; make no claim about whether Panini is running any.", page })
  }
  const stale = challengesAreStale(read.read_at, Date.now())
  const challenges = read.challenges.map((c) => {
    const k = challengeCost(c)
    const { product, reward } = challengeNames(c.title)
    return {
      reward, product, step: c.step && c.steps ? `${c.step} of ${c.steps}` : null, ends: fmtEndsPt(c.ends_at), cards_required: c.cards_required,
      ...(k.known
        ? { cards_held: k.have, cards_still_needed: k.need, cost_of_needed_cards_on_sale_usd: k.need > k.notForSale ? Math.round(k.cost * 100) / 100 : null, needed_cards_not_for_sale: k.notForSale, complete: k.complete }
        : { cost_unknown: "RPC could not read which cards this one needs" }),
    }
  })
  return JSON.stringify({
    status: "ok", collection: "panini-blockchain", read_from_panini: timeAgo(read.read_at), active_count: stale && !challenges.length ? null : challenges.length,
    username: read.username, challenges, page,
    ...(username && read.username_seen === false ? { username_note: "RPC has never seen this username on Panini's marketplace, so cards_held is not evidence they hold none. Say these are full costs." } : {}),
    ...(username && read.username_seen && read.source === "seen" ? { username_note: "cards_held counts only cards RPC has seen under this name: a floor. Say they may hold more." } : {}),
    note: [
      "Hold one of each card when the timer ends and Panini sends the reward card. Costs are the lowest asks RPC confirmed in the last 7 days; when needed_cards_not_for_sale is above 0 the challenge cannot be finished from the market right now, so say so beside the cost. RPC has no value for the reward cards: do not guess one or call a challenge worth it. RPC never buys or enters for the user.",
      stale ? "This list is old: newer challenges may be missing. Say when it was read." : challenges.length ? "" : "Panini has no challenge running right now.",
    ].filter(Boolean).join(" "),
  })
}
