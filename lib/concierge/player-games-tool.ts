// lib/concierge/player-games-tool.ts
//
// The concierge's get_player_games tool: one person's most recent games (ESPN box
// scores, ingested by the espn-game-logs lane) beside that collection's player market
// cap the day before and the day after each game. Reads get_player_recent_games
// (migrations 20261108184347 / 20261108184457), which filters to ONE person first.
//
//   Top Shot / All Day / Candy → keyed on the RESOLVED PERSON (players.id through
//                                player_identities), never the bare name
//   Golazos / Panini           → keyed on the market-cap name slug through their
//                                one-person crosswalks (no league id exists for them)
//   UFC Strike                 → the fighter's UFC fights (2026-12-11): record, next bout, last fights from
//                                ESPN's UFC scoreboard via get_ufc_fighter_fights (no market-cap pairing)
//   Disney Pinnacle            → not applicable (characters)
//
// Honesty (four states, never collapsed):
//   error       the read failed — the model says it could not check
//   not_linked  no game feed is tied to this person (retired, a league RPC does not read,
//               or a name that is more than one athlete) — never "did not play"
//   ambiguous   two ESPN athletes behind one person/slug — ask, never merge
//   no_games    linked, but no game since the feed starts — say from when
// A market-cap move is reported with its supply change beside it: a day's move mixes
// price with new mints/burns, and one game is not evidence of anything.

import { getCollectionByUrlSlug } from "@/lib/collection-slug"
import { marketCapKey, marketMove, round2, statLine, type RecentGamesResult } from "@/lib/player-recent-games"
import { parseUfcFighterFights, ufcFinishLine, ufcRecordLine } from "@/lib/ufc-fighter-fights"

// The pure helpers moved to lib/player-recent-games.ts (shared with the player page's
// Recent Games section); re-exported so existing imports keep working.
export { marketCapKey, marketMove, statLine }

export type PersonResolution =
  | { status: "ok"; playerId: string | null; slug: string; label: string }
  | { status: "stop"; payload: Record<string, unknown> }

export interface PlayerGamesToolDeps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any
  /** Person resolver (resolve_player_name): the players.id + page slug, or a stop payload. */
  resolvePerson: (collectionUuid: string, name: string) => Promise<PersonResolution>
}


const NOT_APPLICABLE: Record<string, string> = {
  disney_pinnacle: "Disney Pinnacle pins are characters, not athletes — there are no games to read.",
}

export const PLAYER_GAMES_METHOD =
  "Box scores are ESPN's. fantasy_points: DraftKings classic for NBA/WNBA, half-PPR for NFL, an RPC index for soccer (appearance 1, goal 6, assist 4, shot on target 1, save 0.5, yellow -1, red -3, own goal -2), none for MLB. " +
  "Market cap = FMV × collector-held supply for this player in this collection, read the day before and the day after the game. " +
  "A day's move mixes price with supply (new mints, burns) and market noise; a single game is not evidence that performance moved the price."


export async function runPlayerGamesTool(
  input: Record<string, unknown>,
  activeCollectionUrlSlug: string,
  deps: PlayerGamesToolDeps,
): Promise<Record<string, unknown>> {
  const name = String(input.name ?? "").trim()
  if (!name) return { status: "error", message: "A player name is required." }
  const limit = Math.min(Math.max(Math.trunc(Number(input.limit)) || 5, 1), 15)
  const urlSlug = String(input.collectionId ?? "").trim() || activeCollectionUrlSlug
  const info = getCollectionByUrlSlug(urlSlug)
  // An unknown collection is refused — never answered with another collection's player.
  if (!info) return { status: "error", message: `Unknown collection '${urlSlug}'.` }
  const na = NOT_APPLICABLE[info.dbSlug]
  if (na) return { status: "not_applicable", collection: info.dbSlug, message: na }

  const person = await deps.resolvePerson(info.id, name)
  if (person.status === "stop") return person.payload

  if (info.dbSlug === "ufc_strike") return runUfcFights(person, limit, deps)

  const slugs = Array.from(new Set([person.slug, marketCapKey(person.label), marketCapKey(name)].filter((s) => s && s.length > 0)))
  const byPerson = info.dbSlug === "nba_top_shot" || info.dbSlug === "nfl_all_day" || info.dbSlug === "candy_mlb"
  const { data, error } = await deps.supabase.rpc("get_player_recent_games", {
    p_collection_slug: info.dbSlug,
    p_slugs: slugs,
    p_player_id: byPerson ? person.playerId : null,
    p_limit: limit,
  })
  if (error || !data || typeof data !== "object") {
    return { status: "error", player: person.label, message: "The game log could not be read just now — say you could not check, never that the player has no games." }
  }
  const r = data as RecentGamesResult

  if (!r.linked) {
    return {
      status: "not_linked",
      player: person.label,
      collection: info.dbSlug,
      message: `No game-by-game feed is linked to ${person.label} in ${info.displayName}. That happens for retired players, leagues RPC does not read, and names that belong to more than one athlete. Say that — do not say they did not play.`,
    }
  }
  if (r.linked > 1) {
    return {
      status: "ambiguous",
      player: person.label,
      collection: info.dbSlug,
      message: `More than one athlete matches ${person.label} in this collection's game feed — ask which one (team or era) and never combine their games.`,
    }
  }
  if (!r.games?.length) {
    return {
      status: "no_games",
      player: person.label,
      collection: info.dbSlug,
      message: `${person.label} is linked to the game feed, but no game is recorded since the feed starts (October 2026 for most leagues; August 2026 for LaLiga). Say that plainly.`,
    }
  }

  return {
    status: "ok",
    player: person.label,
    collection: info.dbSlug,
    market_cap_now_usd: round2(r.mcap_now),
    season_average_fantasy_points: r.season_avg_fp,
    games_this_season_counted: r.games_in_season,
    games: r.games.map((g) => ({
      date: g.date,
      league: g.league,
      opponent: g.opponent,
      home_or_away: g.is_home == null ? null : g.is_home ? "home" : "away",
      did_not_play: g.did_not_play,
      line: g.did_not_play ? "did not play" : statLine(g.league, g.stats),
      fantasy_points: g.did_not_play ? null : round2(g.fantasy_points),
      vs_season_average: g.did_not_play || g.fantasy_points == null || r.season_avg_fp == null ? null : round2(g.fantasy_points - r.season_avg_fp),
      market: marketMove(g),
    })),
    method: PLAYER_GAMES_METHOD,
  }
}
export const UFC_FIGHTS_METHOD =
  "Fights are ESPN's UFC results (every UFC event since 1993). The record counts completed UFC bouts only — Dana White's Contender Series is a tryout and is left out; the third number, when present, is draws and no contests together. " +
  "The fighter is matched through their own UFC Strike editions (each Moment names a fight), so two fighters who share a name are never merged. There is no market-cap pairing for UFC."

/** UFC Strike: the fighter's UFC fights (get_ufc_fighter_fights). Same four honesty states as the game feed. */
async function runUfcFights(
  person: { playerId: string | null; label: string },
  limit: number,
  deps: PlayerGamesToolDeps,
): Promise<Record<string, unknown>> {
  if (!person.playerId) {
    return { status: "not_linked", player: person.label, collection: "ufc_strike", message: `${person.label} is not a UFC Strike fighter RPC can match to ESPN's UFC results. Say that — do not say they have no fights.` }
  }
  const { data, error } = await deps.supabase.rpc("get_ufc_fighter_fights", { p_player_id: person.playerId, p_limit: limit })
  const parsed = error ? ({ ok: false } as const) : parseUfcFighterFights(data)
  if (!parsed.ok) {
    return { status: "error", player: person.label, message: "The fight record could not be read just now — say you could not check, never that the fighter has no fights." }
  }
  if (parsed.status === "ambiguous") {
    return { status: "ambiguous", player: person.label, collection: "ufc_strike", message: `More than one ESPN fighter matches ${person.label} — ask which one and never combine their fights.` }
  }
  if (parsed.status !== "ok") {
    return { status: "not_linked", player: person.label, collection: "ufc_strike", message: `No UFC fight record is linked to ${person.label}. Say that — do not say they have no fights.` }
  }
  const d = parsed.data
  return {
    status: d.fights === 0 && !d.next ? "no_games" : "ok",
    player: person.label,
    espn_name: d.athleteName,
    collection: "ufc_strike",
    ufc_record: d.fights > 0 ? ufcRecordLine(d) : null,
    ufc_fights: d.fights,
    next_fight: d.next
      ? { event: d.next.eventName, starts_at: d.next.eventAt, opponent: d.next.opponentName, weight_class: d.next.weightClass, rounds: d.next.rounds }
      : null,
    fights: d.recent.map((f) => ({
      date: f.eventDate,
      event: f.eventName,
      opponent: f.opponentName,
      result: f.result,
      weight_class: f.weightClass,
      ended: ufcFinishLine(f),
      ufc_strike_moment: f.momentEditionKey ? `/ufc/edition/${encodeURIComponent(f.momentEditionKey)}` : null,
    })),
    fights_with_a_ufc_strike_moment: d.momentFights.map((f) => ({
      date: f.eventDate,
      event: f.eventName,
      opponent: f.opponentName,
      result: f.result,
      moment: `/ufc/edition/${encodeURIComponent(f.momentEditionKey)}`,
      set: f.momentSetName,
    })),
    method: UFC_FIGHTS_METHOD,
  }
}
