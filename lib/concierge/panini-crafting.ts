// lib/concierge/panini-crafting.ts — get_panini_crafting (2026-12-24): the Crafting page's own read and sums
// (lib/panini/crafting.ts) for "should I burn these?", "what is a burned card worth?", "which of my cards can burn?".

import { timeAgo } from "@/lib/flow-items/format"
import { fmtEndsPt } from "@/lib/challenges/board"
import { challengesAreStale } from "@/lib/panini/challenges"
import { burnBeatsSelling, burnValue, type PaniniCraftCard } from "@/lib/panini/crafting"
import { fetchPaniniCrafting } from "@/lib/panini/crafting-read"
import { normalizePaniniUsernameClient } from "@/lib/panini/username-storage"

const usd = (n: number) => Math.round(n * 100) / 100

export async function readPaniniCraftingForConcierge(base: string, rawUsername: string): Promise<string> {
  const page = `${base}/panini-blockchain/challenges#crafting`
  const typed = rawUsername.trim().replace(/^@/, "")
  const username = typed ? normalizePaniniUsernameClient(typed) : null
  if (typed && !username) {
    return JSON.stringify({ status: "bad_username", message: "That doesn't look like a Panini username. Ask the user to check it, or answer without one. A Panini collector is a username, not a wallet." })
  }
  const read = await fetchPaniniCrafting(username)
  if (!read) return JSON.stringify({ status: "error", message: "The Panini crafting read failed. Say the check failed; never say nothing can be burned.", page })
  if (read.read_at === null) return JSON.stringify({ status: "not_read_yet", message: "RPC has not read Panini's crafting page yet. Say that; make no claim about what a burn pays.", page })
  const v = burnValue(read)
  const stale = challengesAreStale(read.read_at, Date.now())
  const card = (c: PaniniCraftCard) => ({
    player: c.player_name, set: c.set_name, parallel: c.parallel, product: c.product_name, print_run: c.mint_cap, copies_held: c.owned,
    fmv_usd: c.fmv_usd, lowest_ask_usd: c.low_ask_usd, burn_pays_more_than_fmv: v && c.fmv_usd !== null ? burnBeatsSelling(c, v) : null,
  })
  const asks = read.events.map((e) => e.low_ask_usd).filter((n): n is number => n !== null && n > 0)
  return JSON.stringify({
    status: "ok", collection: "panini-blockchain", read_from_panini: timeAgo(read.read_at), username: read.username, page,
    points_per_burned_card: read.points_per_card,
    burned_card_value_usd: v ? usd(v.perCard) : null,
    value_basis: v ? { pack: v.pack.name, price_points: v.pack.price_points, cards_to_burn: v.cardsPerPack, pack_last_sale_usd: v.pack.last_sale_usd } : null,
    cheapest_burnable_card_ask_usd: asks.length ? Math.min(...asks) : null,
    packs_for_points: read.packs.map((p) => ({ pack: p.name, price_points: p.price_points, last_sale_usd: p.last_sale_usd, lowest_ask_usd: p.low_ask_usd, left_in_store: p.remaining })),
    products_with_burns_left: stale && !read.events.length ? null : read.events.map((e) => ({ product: e.name, rarity: e.rarity, burns_left: e.remaining, ends: fmtEndsPt(e.ends_at), cheapest_burnable_ask_usd: e.low_ask_usd })),
    ...(read.mine && read.username_seen ? {
      my_burnable_copies: read.mine.copies,
      my_burnable_cards: read.mine.cards.slice(0, 20).map(card),
      my_cards_better_burned: v ? read.mine.cards.filter((c) => burnBeatsSelling(c, v)).length : null,
      ...(read.mine.cards.length > 20 ? { my_cards_note: `Showing 20 of ${read.mine.cards.length}; the page lists the rest.` } : {}),
    } : {}),
    ...(username && read.username_seen === false ? { username_note: "RPC has never seen this username on Panini's marketplace, so it cannot say which cards they hold. Never say they hold none." } : {}),
    ...(username && read.username_seen && read.source === "seen" ? { username_note: "Counts only cards RPC has seen under this name: a floor. Say they may hold more." } : {}),
    note: [
      "Burning is permanent: say so before any suggestion. The value is the best points pack's LAST SALE divided by the cards it takes, before any selling fee; it is a pack to open or resell, not cash.",
      v ? "Compare burned_card_value_usd with a card's fmv_usd, never with its ask: a holder does better burning only when FMV is lower. If cheapest_burnable_card_ask_usd is higher than burned_card_value_usd, buying cards to burn loses money." : "burned_card_value_usd is not known yet (RPC measures points per card from two reads): give no value and no verdict.",
      "Panini lets at most half of each card's print run burn, so a card not listed here may be used up. RPC never burns anything for the user.",
      stale ? "This read is old: say when it was taken." : "",
    ].filter(Boolean).join(" "),
  })
}
