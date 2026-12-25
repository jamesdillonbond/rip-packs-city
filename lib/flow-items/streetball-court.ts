// lib/flow-items/streetball-court.ts
//
// A wallet's best squad against the one waiting on the Pickup court (2026-12-24). Pure. The squad with
// the most skill points is not always the one with the best odds: the wallet's strongest squads are each
// played against the waiting one by the contract's rules (streetball-pickup-odds.ts) and the likeliest
// winner is kept. ⚠ Only the COURT_TRIES strongest squads are tried, so the page says so.

import { pickupOdds } from "@/lib/flow-items/streetball-pickup-odds"
import { topPickupSquads, type FullSkills, type Squad, type SquadBaller, type SquadSneaker } from "@/lib/flow-items/streetball-squad"

export const COURT_TRIES = 60

export interface CourtPick { chance: number; squad: Squad; /** How many squads were tried. */ tried: number }

export function bestSquadAgainst(rival: FullSkills[], ballerz: SquadBaller[], sneakerz: SquadSneaker[], cap: number): CourtPick | null {
  const squads = topPickupSquads(ballerz, sneakerz, cap, COURT_TRIES)
  let best: CourtPick | null = null
  for (const squad of squads) {
    const odds = pickupOdds(squad.picks.map((p) => p.skills), rival)
    if (odds && (best === null || odds.chanceA > best.chance)) best = { chance: odds.chanceA, squad, tried: squads.length }
  }
  return best
}

/** What the binder's answer carries: the pick, and who is waiting. */
export interface CourtAnswer extends CourtPick { rival: Array<{ name: string; templateId: number }> }
