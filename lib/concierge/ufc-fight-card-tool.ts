// lib/concierge/ufc-fight-card-tool.ts — the concierge's get_ufc_fight_card tool (2026-12-11).
//
// "Who's fighting this weekend?", "who on the UFC 335 card has UFC Strike Moments?", "who won tonight?" — the same
// read the /ufc/overview Fight Card panel makes (get_ufc_fight_card: ESPN's next UFC card or the one that started in
// the last 30 hours, each fighter joined to UFC Strike editions, their UFC record coming in, the cheapest Aptos ask).
//
// Three states, never collapsed: a failed or malformed read → `error` (say you could not check, never "no fights");
// a successful read with no card → `no_card` (ESPN lists no UFC event right now); otherwise the bouts.

import { momentSubjectHref } from "@/lib/entity-href"
import { boutWinner, fighterRecordLine, parseUfcFightCard, type UfcFightCardFighter } from "@/lib/ufc-fight-card"
import { errorKeepingCode } from "@/lib/error-keeping-code"

export interface UfcFightCardToolDeps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any
}

export const UFC_FIGHT_CARD_METHOD =
  "The card is ESPN's (its latest read; refreshed every 3 hours on fight day). UFC records count completed UFC bouts before this card (Contender Series excluded). " +
  "A fighter is joined to UFC Strike Moments by name; 'editions' is how many UFC Strike editions of them exist, and the ask is the cheapest live single listing on Aptos (Rarible), in USD. " +
  "Full card with links: /ufc/overview. Asks for every fighter on the card: /ufc/sniper?card=1."

function fighterOut(f: UfcFightCardFighter) {
  return {
    name: f.name,
    ufc_record: fighterRecordLine(f),
    winner: f.winner,
    ufc_strike_editions: f.editions,
    editions_listed_on_aptos: f.editionsListed,
    cheapest_aptos_ask_usd: f.minAskUsd,
    cheapest_edition: f.cheapestEditionKey ? `/ufc/edition/${encodeURIComponent(f.cheapestEditionKey)}` : null,
    fighter_page: f.editions > 0 && f.rpcName ? momentSubjectHref("ufc", f.rpcName, null) : null,
  }
}

export async function runUfcFightCardTool(deps: UfcFightCardToolDeps): Promise<Record<string, unknown>> {
  let data: unknown
  try {
    const r = await deps.supabase.rpc("get_ufc_fight_card")
    if (r.error) throw errorKeepingCode(r.error, "rpc failed")
    data = r.data
  } catch {
    return { status: "error", message: "The UFC fight card could not be read just now — say you could not check, never that there are no fights." }
  }
  const parsed = parseUfcFightCard(data)
  if (!parsed.ok) {
    return { status: "error", message: "The UFC fight card came back in a shape that could not be read — say you could not check." }
  }
  if (!parsed.card) {
    return { status: "no_card", message: "ESPN lists no UFC event starting soon or in the last 30 hours. Say that plainly." }
  }
  const c = parsed.card
  const finished = c.bouts.length > 0 && c.bouts.every((b) => b.completed)
  return {
    status: "ok",
    event: c.eventName,
    starts_at: c.eventAt,
    finished,
    bouts: c.bouts.map((b) => {
      const w = boutWinner(b)
      return {
        weight_class: b.weightClass,
        rounds: b.rounds,
        completed: b.completed,
        winner: b.completed ? (w ? w.name : "no winner listed") : null,
        ended: b.completed && b.endPeriod ? `R${b.endPeriod}${b.endClock && b.endClock !== "-" ? ` ${b.endClock}` : ""}` : null,
        fighters: b.fighters.map(fighterOut),
      }
    }),
    fighters_with_ufc_strike_moments: c.bouts.flatMap((b) => b.fighters).filter((f) => f.editions > 0).length,
    method: UFC_FIGHT_CARD_METHOD,
  }
}
