// lib/concierge/pinnacle-burns.ts
//
// Concierge reader for Disney Pinnacle burns (2026-12-24): get_insight_board board 'pinnacle_burns', over the same read
// the page uses (lib/insights/pinnacle-burns.ts).

import { burnDelayLabel, fetchPinnacleBurnMarket } from "@/lib/insights/pinnacle-burn-market"
import { fetchPinnacleBurns } from "@/lib/insights/pinnacle-burns"
import { lockTimePT } from "@/lib/pinnacle/set-locks-view"

const HOW_TO_READ =
  "Pins permanently destroyed on the Flow blockchain since December 10, 2026. The chain records that a pin was burned, not why: the burns took off the week Disney Pinnacle announced The Forge (a pin given up for Prisms), and that is all you may say about the reason. Never call a burned pin recast, and never say RPC knows what a collector got for it. When complete is false RPC is still reading history: call every count 'so far' and do not give a last-24-hours figure. pct_of_mint_burned counts only these burns; null means the mint count is not known. disney_pinnacle_all_time_count is the issuer's own figure and includes burns before December 10. fmv values are today's, only for priced pins. Never predict a price from a burn. cheap_pins says what happened to lowest asks after the burning took off: state the timing, never that burning caused it. bought_then_burned counts pins burned by the same wallet that bought them. cheapest_by_finish is what each group The Forge's rules allow costs today; Disney Pinnacle publishes no Prism values and decides eligibility pin by pin, so never say which pin is the best to give up. your_spares_url is where a collector sees the extra copies in their own wallet and what each is worth: point there when they ask which of their pins to recast or give up. most_burned and by_day_pt start December 10, 2026: for the share of a mint burned in all, or how many copies of a pin are left, read board 'pinnacle_scarcity' (list 'most_burned', or pin) instead, and never rank pins all-time from this one. When cheap_pins is 'unavailable' say that part couldn't be checked."

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readPinnacleBurnsForConcierge(db: any, base: string, opts: { limit?: number | null } = {}): Promise<string> {
  const page_url = `${base}/insights/pinnacle-burns`
  const limit = Math.min(25, Math.max(1, Math.floor(opts.limit ?? 10) || 10))
  let d
  // A failed second read costs only its own part of the answer.
  const marketRead = fetchPinnacleBurnMarket(db).catch(() => null)
  try {
    d = await fetchPinnacleBurns(db, limit)
  } catch {
    return JSON.stringify({ status: "error", board: "pinnacle_burns", page_url, message: "The burn read failed. Say the check failed; never that no pin was burned." })
  }
  const m = await marketRead
  return JSON.stringify({
    status: d.burned > 0 ? "ok" : "no_results",
    board: "pinnacle_burns",
    page_url,
    your_spares_url: `${page_url}#your-spares`,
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
    cheap_pins: m
      ? {
          compared_with: lockTimePT(m.before_at),
          lowest_asks_by_starting_price: m.bands.map((b) => ({ ask_then: b.label, pins: b.pins, ask_more_now: b.up, same: b.same, ask_less_now: b.down, no_copy_listed: b.unlisted })),
          pins_with_a_1_dollar_ask_by_day_pt: m.days,
          bought_then_burned: { pins: m.bought_and_burned.pins, spent_usd: m.bought_and_burned.spent_usd, median_price_usd: m.bought_and_burned.median_price_usd, median_time_to_burn: burnDelayLabel(m.bought_and_burned.median_minutes) },
          purchases_at_2_dollars_or_less: m.cheap_buys,
          cheapest_by_finish: m.shelf.slice(0, 8).map((x) => ({ finish: x.finish, edition_type: x.edition_type, lowest_ask_usd: x.lowest_usd, listed_at_2_or_less: x.at_2_or_less, listed: x.listings })),
          asks_read: m.asks_read_at ? lockTimePT(m.asks_read_at) : null,
        }
      : "unavailable",
    most_burned: d.rows.slice(0, limit).map((r) => ({ pin: r.name, finish: r.variant, set: r.set_name, burned: r.burned, minted: r.minted, pct_of_mint_burned: r.pct_burned, fmv_usd: r.fmv_usd, lowest_ask_usd: r.floor_ask_usd })),
  })
}
