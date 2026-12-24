// lib/concierge/pinnacle-set-locks.ts
//
// Concierge reader for Disney Pinnacle set locks (2026-12-24): get_insight_board board 'pinnacle_set_locks', over the
// same read the page uses (lib/pinnacle/set-locks.ts). No wallet: the page does that check, and the model must not
// guess at one. Trimmed: every open or upcoming event with its cheapest route per reward and its cheapest sets.

import { fetchSetLocks } from "@/lib/pinnacle/set-locks"
import { LOCK_REWARD_LABEL, lockTimePT, type LockReward } from "@/lib/pinnacle/set-locks-view"
import { textIncludes } from "@/lib/filter-match"

const HOW_TO_READ =
  "Disney Pinnacle lets a collector lock a complete set, all in ONE finish, for a year to earn draw entries or a pinbook background. Sets, rewards and times are Disney Pinnacle's official rules; quote them as such. buy_whole_set_usd = one of every design at its lowest live listing at listings_as_of; null means at least one design is not listed, so the set cannot be bought whole right now (say designs_listed of designs; never estimate a price). cheapest_way_to_each_reward was worked out over EVERY qualifying set, not only the ones in sets, so state it as the cheapest, never 'of the ones shown'. Always say with a cost: a locked pin cannot be sold, listed, traded or unlocked for one year; a lock earns an entry, not a pack; the collector must also submit a request in the Disney Pinnacle app before requests close. sets_locked_at_most = the most whole sets that could already be locked, from Disney Pinnacle's own daily count, earlier events included (null = not read); say 'up to'. RPC cannot see which pins any person has locked. Never say whether locking is worth it: give the numbers and let the collector decide. For 'which of these do I hold', send them to page_url, where they can add a wallet."

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readPinnacleSetLocksForConcierge(db: any, base: string, opts: { set?: string | null; now?: number } = {}): Promise<string> {
  const page_url = `${base}/insights/pinnacle-set-locks`
  let p
  try {
    p = await fetchSetLocks(db, { now: opts.now })
  } catch {
    return JSON.stringify({ status: "error", board: "pinnacle_set_locks", page_url, message: "The set-lock read failed. Say the check failed; never that no set qualifies." })
  }
  const q = opts.set?.trim() || null
  const events = p.events
    .filter((e) => e.state !== "closed")
    .map((e) => {
      const rows = q ? e.rows.filter((r) => textIncludes(`${r.set} ${r.variant}`, q)) : e.rows
      return {
        event: e.title,
        state: e.state,
        locks_open: lockTimePT(e.opens),
        locks_close: lockTimePT(e.closes),
        rewards: Object.fromEntries(Object.entries(e.rewards).map(([k, v]) => [LOCK_REWARD_LABEL[k as LockReward], v])),
        cheapest_way_to_each_reward: Object.fromEntries(Object.entries(e.cheapest).map(([k, v]) => [LOCK_REWARD_LABEL[k as LockReward], v])),
        qualifying_sets: e.rows.length,
        sets_shown: q ? "sets matching the question" : "the cheapest to buy whole",
        sets: rows.slice(0, q ? 12 : 6).map((r) => ({
          set: r.set,
          finish: r.variant,
          designs: r.designs,
          designs_listed: r.listed,
          buy_whole_set_usd: r.buy_usd,
          sets_locked_at_most: r.locked_max,
          earns: r.earns.map((w) => LOCK_REWARD_LABEL[w]),
        })),
        official_rules: e.source,
      }
    })
    .filter((e) => !q || e.sets.length > 0)
  return JSON.stringify({
    status: events.length ? "ok" : "no_results",
    board: "pinnacle_set_locks",
    page_url,
    listings_as_of: p.listings_seen_at ? lockTimePT(p.listings_seen_at) : null,
    how_to_read: HOW_TO_READ,
    ...(events.length ? {} : { message: q ? "That set does not qualify for any open or announced lock event RPC has on record." : "No lock event is open or announced on RPC's record." }),
    events,
  })
}
