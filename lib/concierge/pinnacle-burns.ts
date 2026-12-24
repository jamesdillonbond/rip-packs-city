// lib/concierge/pinnacle-burns.ts
//
// Concierge reader for Disney Pinnacle burns (2026-12-24): get_insight_board board 'pinnacle_burns', over the same read
// the page uses (lib/insights/pinnacle-burns.ts).

import { fetchPinnacleBurns } from "@/lib/insights/pinnacle-burns"
import { lockTimePT } from "@/lib/pinnacle/set-locks-view"

const HOW_TO_READ =
  "Pins permanently destroyed on the Flow blockchain since December 10, 2026. The chain records that a pin was burned, not why: the burns took off the week Disney Pinnacle announced The Forge (a pin given up for Prisms), and that is all you may say about the reason. Never call a burned pin recast, and never say RPC knows what a collector got for it. When complete is false RPC is still reading history: call every count 'so far' and do not give a last-24-hours figure. pct_of_mint_burned counts only these burns; null means the mint count is not known. disney_pinnacle_all_time_count is the issuer's own figure and includes burns before December 10. fmv values are today's, only for priced pins. Never predict a price from a burn."

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readPinnacleBurnsForConcierge(db: any, base: string, opts: { limit?: number | null } = {}): Promise<string> {
  const page_url = `${base}/insights/pinnacle-burns`
  const limit = Math.min(25, Math.max(1, Math.floor(opts.limit ?? 10) || 10))
  let d
  try {
    d = await fetchPinnacleBurns(db, limit)
  } catch {
    return JSON.stringify({ status: "error", board: "pinnacle_burns", page_url, message: "The burn read failed. Say the check failed; never that no pin was burned." })
  }
  return JSON.stringify({
    status: d.burned > 0 ? "ok" : "no_results",
    board: "pinnacle_burns",
    page_url,
    how_to_read: HOW_TO_READ,
    complete: d.caught_up,
    counted_up_to: d.caught_up ? (d.read_at ? lockTimePT(d.read_at) : null) : d.last_burn_at ? lockTimePT(d.last_burn_at) : null,
    burned: d.burned,
    burned_last_24h: d.burned_24h,
    wallets: d.wallets,
    fmv_usd_of_priced: d.fmv_usd,
    burned_pins_without_a_price: d.burned - d.priced,
    disney_pinnacle_all_time_count: d.issuer_burned_all_time,
    by_day_pt: d.days,
    by_finish: d.finishes.slice(0, 10),
    most_burned: d.rows.slice(0, limit).map((r) => ({ pin: r.name, finish: r.variant, set: r.set_name, burned: r.burned, minted: r.minted, pct_of_mint_burned: r.pct_burned, fmv_usd: r.fmv_usd, lowest_ask_usd: r.floor_ask_usd })),
  })
}
