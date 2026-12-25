// lib/concierge/pinnacle-scarcity.ts
//
// Concierge reader for the Disney Pinnacle scarcity board (2026-12-24): get_insight_board board 'pinnacle_scarcity',
// over the same query the page uses (lib/insights/pinnacle-scarcity-board.ts). Before it, the concierge got the 50
// scarcest rows: asked how many copies of one pin were left it could not say, and asked which pins had lost most of
// their mint it answered from the burns board, which starts 2026-12-10, and named a pin at 18 % when others are past 70 %.

import { fetchPinnacleScarcityBoard } from "@/lib/insights/pinnacle-scarcity-board"

const HOW_TO_READ =
  "copies_left is minted minus every copy burned so far: Disney Pinnacle's own all-time count, read daily, plus the burns RPC has read from the chain since. It includes copies that are locked or not released yet, so never call it the number for sale, and never say who burned them or why. null means Disney Pinnacle's count is not known for that pin: say so, never 0. scarcer_than_finish_average_pct compares the MINT, not the copies left, with the average mint of pins in the same finish; negative means the mint is larger than average. fmv_usd is RPC's value and lowest_ask_usd the cheapest listing. Never predict a price from scarcity. Two printings of one character are different pins: name the finish and the set."

const LISTS: Record<string, string> = { most_burned: "burned", fewest_left: "left" }

export async function readPinnacleScarcityForConcierge(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  base: string,
  opts: { pin?: string | null; list?: string | null; limit?: number | null } = {},
): Promise<string> {
  const page_url = `${base}/insights/pinnacle-scarcity`
  const limit = Math.min(25, Math.max(1, Math.floor(opts.limit ?? 10) || 10))
  const pin = opts.pin?.trim() || null
  const sort = LISTS[opts.list ?? ""] ?? "scarcity"
  const { data, error } = await fetchPinnacleScarcityBoard({ words: pin, sort, limit }, db)
  if (error) {
    return JSON.stringify({ status: "error", board: "pinnacle_scarcity", page_url, message: "The scarcity read failed. Say the check failed; never that the pin does not exist or that none were burned." })
  }
  const rows = (data ?? []) as Record<string, unknown>[]
  return JSON.stringify({
    status: rows.length ? "ok" : "no_results",
    board: "pinnacle_scarcity",
    page_url,
    how_to_read: HOW_TO_READ,
    sorted_by: sort === "burned" ? "share of the mint burned" : sort === "left" ? "fewest copies left" : "mint against the finish average",
    pin_searched: pin,
    ...(rows.length ? {} : { message: "No pin on the board matches those words. A search miss, not proof the pin doesn't exist." }),
    pins: rows.map((r) => ({
      pin: r.character_name, finish: r.variant_type, set: r.set_name, minted: r.mint_count, burned: r.burned_count, copies_left: r.copies_left, pct_of_mint_burned: r.pct_burned,
      scarcer_than_finish_average_pct: r.scarcity_vs_variant_pct, fmv_usd: r.fmv_usd, lowest_ask_usd: r.floor_ask, url: `${base}/pinnacle/moment/${encodeURIComponent(String(r.render_id))}`,
    })),
  })
}
