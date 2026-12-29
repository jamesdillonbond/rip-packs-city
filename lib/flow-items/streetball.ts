// lib/flow-items/streetball.ts
//
// BALLERZ Streetball (2026-12-11): the on-chain games the BALLERZ community launched on Flow on
// 2026-10-05 (ballerz.com/streetball). Six contracts on 0xaf49000bf75fe955 — Streetball (shared
// rules), StreetballPickup (3v3 pickup), StreetballHorse (H-O-R-S-E), StreetballShootout (a daily
// rack of shots), StreetballRumble (a weekly draw) and StreetballSeason (team standings). Every
// result comes from the chain's own randomness, and every record is public contract state, so RPC
// reads it with scripts — no event walk, no table, no lane. Read 2026-12-11: 300 Shootout racks,
// 26 Pickup games, 15 HORSE challenges; the daily Shootout boards hold racks from 2026-10-05 to
// 2026-11-09 and none since.
//
// ⚠ Records are keyed by the PLAYER address, and a Dapper wallet plays through its HybridCustody
// parent (Streetball.controls: player == holder, or the holder has REDEEMED the player as a
// parent). A binder opens the Dapper wallet, so readStreetballRecord reads the holder AND every
// parent it redeemed — verified 2026-12-11: holder 0xf5dac02e7209e709 has no record of its own,
// its parent 0x2d03fb6a06690a82 holds 10-6 Pickup, 5-2 HORSE, 45 racks (best 21), 1 Rumble title.
//
// ⚠ The daily Shootout board keeps the TOP 10 racks of each day (boardSize = 10), not every rack:
// a Baller's board appearances are its best days, never its full Shootout history. Every reader
// says "on the daily boards".
//
// Three states: a failed script THROWS (callers render "couldn't read"); a read that succeeded
// with no games is a real zero.

import { keptReader } from "@/lib/analytics/kept-read"
import { runScript } from "@/lib/flow-items/chain"

export const STREETBALL_ADDRESS = "0xaf49000bf75fe955"
const HYBRID_CUSTODY_ADDRESS = "0xd8a7e05a7ac670c0"
/** 2026-10-05 UTC as a Streetball day (unix seconds / 86400): the first Shootout board. */
export const STREETBALL_FIRST_DAY = 20731

const RECORD_SCRIPT = `import HybridCustody from ${HYBRID_CUSTODY_ADDRESS}
import StreetballPickup from ${STREETBALL_ADDRESS}
import StreetballShootout from ${STREETBALL_ADDRESS}
import StreetballHorse from ${STREETBALL_ADDRESS}
import StreetballRumble from ${STREETBALL_ADDRESS}

access(all) struct Line {
  access(all) let player: Address
  access(all) let pickup: StreetballPickup.Record?
  access(all) let horse: StreetballHorse.Record?
  access(all) let shootout: StreetballShootout.Career?
  access(all) let rumbleTitles: UInt64
  init(player: Address) {
    self.player = player
    self.pickup = StreetballPickup.getRecord(player: player)
    self.horse = StreetballHorse.getRecord(player: player)
    self.shootout = StreetballShootout.getCareer(player: player)
    self.rumbleTitles = StreetballRumble.getTitles(player: player)
  }
}

access(all) fun main(holder: Address): [Line] {
  let out: [Line] = [Line(player: holder)]
  if let owned = getAccount(holder).capabilities.borrow<&{HybridCustody.OwnedAccountPublic}>(HybridCustody.OwnedAccountPublicPath) {
    if owned.getType() == Type<@HybridCustody.OwnedAccount>() {
      for p in owned.getParentAddresses() {
        if owned.getRedeemedStatus(addr: p) == true && p != holder { out.append(Line(player: p)) }
      }
    }
  }
  return out
}`

const SUMMARY_SCRIPT = `import Streetball from ${STREETBALL_ADDRESS}
import StreetballSeason from ${STREETBALL_ADDRESS}
import StreetballPickup from ${STREETBALL_ADDRESS}
import StreetballShootout from ${STREETBALL_ADDRESS}
import StreetballHorse from ${STREETBALL_ADDRESS}
import StreetballRumble from ${STREETBALL_ADDRESS}

access(all) struct Rack {
  access(all) let day: UInt64
  access(all) let player: Address
  access(all) let ballerID: UInt64
  access(all) let ballerNumber: String
  access(all) let points: UInt8
  init(day: UInt64, s: StreetballShootout.Score) {
    self.day = day
    self.player = s.player
    self.ballerID = s.ballerID
    self.ballerNumber = s.ballerNumber
    self.points = s.points
  }
}

access(all) struct Champ {
  access(all) let week: UInt64
  access(all) let player: Address
  access(all) let ballerID: UInt64
  access(all) let ballerNumber: String
  access(all) let team: String
  access(all) let entrants: Int
  init(week: UInt64, e: StreetballRumble.Entrant, entrants: Int) {
    self.week = week
    self.player = e.player
    self.ballerID = e.ballerID
    self.ballerNumber = e.ballerNumber
    self.team = e.team
    self.entrants = entrants
  }
}

access(all) struct RumbleEntry {
  access(all) let week: UInt64
  access(all) let index: Int
  access(all) let player: Address
  access(all) let ballerID: UInt64
  access(all) let ballerNumber: String
  access(all) let team: String
  access(all) let sneakerID: UInt64?
  access(all) let power: UInt16
  access(all) let score: UInt16?
  init(week: UInt64, index: Int, e: StreetballRumble.Entrant, score: UInt16?) {
    self.week = week
    self.index = index
    self.player = e.player
    self.ballerID = e.ballerID
    self.ballerNumber = e.ballerNumber
    self.team = e.team
    self.sneakerID = e.sneakerID
    self.power = e.power
    self.score = score
  }
}

access(all) struct Gear {
  access(all) let player: Address
  access(all) let ballerID: UInt64
  access(all) let ballerNumber: String
  access(all) let team: String
  access(all) let sneakerID: UInt64?
  init(player: Address, h: Streetball.Hooper) {
    self.player = player
    self.ballerID = h.baller.nftID
    self.ballerNumber = h.baller.number
    self.team = h.baller.team
    self.sneakerID = h.sneaker?.nftID
  }
}

access(all) struct HorseGame {
  access(all) let challengeID: UInt64
  access(all) let challenger: Gear
  access(all) let defender: Gear
  access(all) let challengerWon: Bool
  access(all) let letters: [UInt8]
  init(r: StreetballHorse.Result) {
    self.challengeID = r.challengeID
    self.challenger = Gear(player: r.challenger.player, h: r.challenger.hooper)
    self.defender = Gear(player: r.defender.player, h: r.defender.hooper)
    self.challengerWon = r.challengerWon
    self.letters = r.lettersAgainst
  }
}

access(all) struct OpenChallenge {
  access(all) let challengeID: UInt64
  access(all) let side: Gear
  access(all) let targetBallerID: UInt64?
  access(all) let expires: UFix64
  init(c: StreetballHorse.Challenge) {
    self.challengeID = c.challengeID
    self.side = Gear(player: c.challenger.player, h: c.challenger.hooper)
    self.targetBallerID = c.targetBallerID
    self.expires = c.expires
  }
}

access(all) struct TeamLine {
  access(all) let season: UInt64
  access(all) let team: String
  access(all) let wins: UInt64
  access(all) let losses: UInt64
  access(all) let points: UInt64
  init(season: UInt64, team: String, r: StreetballSeason.TeamRecord) {
    self.season = season
    self.team = team
    self.wins = r.wins
    self.losses = r.losses
    self.points = r.points
  }
}

access(all) fun main(fromDay: UInt64): {String: AnyStruct} {
  let today = Streetball.today()
  let racks: [Rack] = []
  var d = fromDay
  while d <= today {
    for s in StreetballShootout.getBoard(day: d) { racks.append(Rack(day: d, s: s)) }
    d = d + 1
  }
  let champs: [Champ] = []
  let entries: [RumbleEntry] = []
  let week = StreetballRumble.currentWeek()
  var w: UInt64 = 0
  while w <= week {
    let field = StreetballRumble.getEntrants(week: w)
    let r = StreetballRumble.getResult(week: w)
    if r != nil && r!.winner >= 0 && r!.winner < field.length { champs.append(Champ(week: w, e: field[r!.winner], entrants: field.length)) }
    var i = 0
    while i < field.length {
      var score: UInt16? = nil
      if r != nil && i < r!.scores.length { score = r!.scores[i] }
      entries.append(RumbleEntry(week: w, index: i, e: field[i], score: score))
      i = i + 1
    }
    w = w + 1
  }
  let horse: [HorseGame] = []
  for r in StreetballHorse.getRecent() { horse.append(HorseGame(r: r)) }
  let open: [OpenChallenge] = []
  for c in StreetballHorse.getOpenChallenges() { open.append(OpenChallenge(c: c)) }
  let waiting: [Gear] = []
  if let sq = StreetballPickup.getWaiting() {
    for h in sq.hoopers { waiting.append(Gear(player: sq.player, h: h)) }
  }
  let season = StreetballSeason.currentSeason()
  let teams: [TeamLine] = []
  let seasonChamps: {UInt64: String} = {}
  var sn: UInt64 = 0
  while sn <= season {
    let table = StreetballSeason.getStandings(season: sn)
    for t in table.keys { teams.append(TeamLine(season: sn, team: t, r: table[t]!)) }
    if let c = StreetballSeason.getChampion(season: sn) { seasonChamps[sn] = c }
    sn = sn + 1
  }
  return {
    "season": season,
    "seasonStart": StreetballSeason.genesis,
    "seasonLength": StreetballSeason.seasonLength,
    "seasonMinGames": StreetballSeason.minGames,
    "seasonTeams": teams,
    "seasonChamps": seasonChamps,
    "pickupSalaryCap": StreetballPickup.salaryCap,
    "today": today,
    "pickupGames": StreetballPickup.nextGameID - 1,
    "horseChallenges": StreetballHorse.nextChallengeID - 1,
    "shootoutRacks": StreetballShootout.nextEntryID - 1,
    "racks": racks,
    "champs": champs,
    "rumble": entries,
    "rumbleWeek": week,
    "horseRecent": horse,
    "horseOpen": open,
    "pickupWaiting": waiting
  }
}`

export interface StreetballLine {
  player: string
  pickup: { wins: number; losses: number; pointsFor: number; pointsAgainst: number; streak: number } | null
  horse: { wins: number; losses: number } | null
  shootout: { racks: number; points: number; best: number } | null
  rumbleTitles: number
}

/** A wallet's Streetball record: the wallet itself, then each HybridCustody parent it redeemed. Throws on a failed read. */
export async function readStreetballRecord(holder: string): Promise<StreetballLine[]> {
  const raw = (await runScript(RECORD_SCRIPT, [{ type: "Address", value: holder }], 15_000)) as unknown
  if (!Array.isArray(raw)) throw new Error("streetball record: unexpected shape")
  return raw.map((r) => parseLine(r as Record<string, unknown>))
}

const n = (v: unknown): number => {
  const x = Number(v)
  if (!Number.isFinite(x)) throw new Error(`streetball: not a number: ${String(v)}`)
  return x
}

export function parseLine(r: Record<string, unknown>): StreetballLine {
  const p = r.pickup as Record<string, unknown> | null
  const h = r.horse as Record<string, unknown> | null
  const s = r.shootout as Record<string, unknown> | null
  return {
    player: String(r.player),
    pickup: p ? { wins: n(p.wins), losses: n(p.losses), pointsFor: n(p.pointsFor), pointsAgainst: n(p.pointsAgainst), streak: n(p.streak) } : null,
    horse: h ? { wins: n(h.wins), losses: n(h.losses) } : null,
    shootout: s ? { racks: n(s.racks), points: n(s.points), best: n(s.best) } : null,
    rumbleTitles: n(r.rumbleTitles ?? 0),
  }
}

/** True when any line holds any game played. */
export function hasPlayed(lines: StreetballLine[]): boolean {
  return lines.some((l) => (l.pickup && l.pickup.wins + l.pickup.losses > 0) || (l.horse && l.horse.wins + l.horse.losses > 0) || (l.shootout && l.shootout.racks > 0) || l.rumbleTitles > 0)
}

/** The lines summed — one record for the person behind the wallet. */
export function combineLines(lines: StreetballLine[]): Omit<StreetballLine, "player"> {
  const out: Omit<StreetballLine, "player"> = { pickup: null, horse: null, shootout: null, rumbleTitles: 0 }
  for (const l of lines) {
    if (l.pickup) out.pickup = out.pickup
      ? { wins: out.pickup.wins + l.pickup.wins, losses: out.pickup.losses + l.pickup.losses, pointsFor: out.pickup.pointsFor + l.pickup.pointsFor, pointsAgainst: out.pickup.pointsAgainst + l.pickup.pointsAgainst, streak: 0 }
      : { ...l.pickup }
    if (l.horse) out.horse = out.horse ? { wins: out.horse.wins + l.horse.wins, losses: out.horse.losses + l.horse.losses } : { ...l.horse }
    if (l.shootout) out.shootout = out.shootout
      ? { racks: out.shootout.racks + l.shootout.racks, points: out.shootout.points + l.shootout.points, best: Math.max(out.shootout.best, l.shootout.best) }
      : { ...l.shootout }
    out.rumbleTitles += l.rumbleTitles
  }
  return out
}

export interface StreetballRack { day: number; player: string; ballerId: number; ballerNumber: number | null; points: number }
export interface StreetballChamp { week: number; player: string; ballerId: number; ballerNumber: number | null; team: string; entrants: number }
/**
 * One Baller's entry in a weekly Rumble (2026-12-11), read from StreetballRumble.getEntrants /
 * getResult: the Sneaker it laced (Gaia NFT id, or null), its power, and — once the week is
 * resolved — its score and finishing place (1 = last Baller standing; a tie goes to the earlier entry).
 */
export interface StreetballRumbleEntry {
  week: number; index: number; player: string; ballerId: number; ballerNumber: number | null; team: string
  sneakerId: number | null; power: number; score: number | null; place: number | null; entrants: number
}
export interface StreetballSummary {
  readAt: string
  today: number
  pickupGames: number
  horseChallenges: number
  shootoutRacks: number
  /** Every rack on a daily Shootout board (each day's top 10), newest day first. */
  racks: StreetballRack[]
  champs: StreetballChamp[]
  /** Every Rumble entry of every week, newest week first. */
  rumble: StreetballRumbleEntry[]
  /** The Rumble's current week (null when the answer did not carry it). */
  rumbleWeek: number | null
  /** HORSE's recent results as the contract keeps them (newest last on chain; newest first here). */
  horseRecent: StreetballHorseGame[]
  /** HORSE challenges open right now. */
  horseOpen: StreetballOpenChallenge[]
  /** The Pickup squad waiting on the court right now (empty: nobody is). */
  pickupWaiting: StreetballGear[]
  /** Team standings by season (2026-12-24, StreetballSeason); null when the answer did not carry them. */
  season: StreetballSeasonTable | null
  /** The Pickup salary cap the contract enforces now; null when the answer did not carry it. */
  pickupSalaryCap: number | null
}

/**
 * One team's season: a win or a loss for every Baller of the team that played in a decided Pickup
 * game (three Ballerz a side), and the points those Ballerz scored.
 */
export interface StreetballTeamLine { season: number; team: string; wins: number; losses: number; points: number }
export interface StreetballSeasonTable {
  /** The season being played now, 0-based as the contract counts. */
  current: number
  /** Unix seconds: season 0's start, and each season's length. */
  startsAt: number
  lengthSeconds: number
  /** Below this many results a team ranks behind every team that has them. */
  minGames: number
  teams: StreetballTeamLine[]
  /** Champions crowned on chain, by season. A finished season with none was never crowned. */
  champions: Array<{ season: number; team: string }>
}

/** One side as a game records it (2026-12-11): the Baller and the Sneaker it laced. */
export interface StreetballGear { player: string; ballerId: number; ballerNumber: number | null; team: string; sneakerId: number | null }
/** A finished HORSE game; `letters` = [challenger's, defender's] letters at the end (HORSE spells out at 5). */
export interface StreetballHorseGame { challengeId: number; challenger: StreetballGear; defender: StreetballGear; challengerWon: boolean; letters: [number, number] }
export interface StreetballOpenChallenge { challengeId: number; side: StreetballGear; targetBallerId: number | null; expiresAt: string | null }

const intOrNull = (v: unknown): number | null => (typeof v === "string" && /^\d{1,7}$/.test(v) ? Number(v) : null)

export function parseSummary(raw: unknown, readAt: string): StreetballSummary {
  if (!raw || typeof raw !== "object") throw new Error("streetball summary: unexpected shape")
  const d = raw as Record<string, unknown>
  if (!Array.isArray(d.racks) || !Array.isArray(d.champs)) throw new Error("streetball summary: missing racks/champs")
  const racks = (d.racks as Array<Record<string, unknown>>).map((r) => ({
    day: n(r.day), player: String(r.player), ballerId: n(r.ballerID), ballerNumber: intOrNull(r.ballerNumber), points: n(r.points),
  }))
  racks.sort((a, b) => b.day - a.day || b.points - a.points)
  const champs = (d.champs as Array<Record<string, unknown>>).map((c) => ({
    week: n(c.week), player: String(c.player), ballerId: n(c.ballerID), ballerNumber: intOrNull(c.ballerNumber), team: String(c.team ?? ""), entrants: n(c.entrants),
  }))
  champs.sort((a, b) => b.week - a.week)
  const rumble = rumbleEntries(Array.isArray(d.rumble) ? (d.rumble as Array<Record<string, unknown>>) : [])
  return { readAt, today: n(d.today), pickupGames: n(d.pickupGames), horseChallenges: n(d.horseChallenges), shootoutRacks: n(d.shootoutRacks), racks, champs, rumble, rumbleWeek: d.rumbleWeek == null ? null : n(d.rumbleWeek),
    horseRecent: (Array.isArray(d.horseRecent) ? (d.horseRecent as Array<Record<string, unknown>>) : []).map((g) => ({
      challengeId: n(g.challengeID), challenger: gearOf(g.challenger), defender: gearOf(g.defender), challengerWon: g.challengerWon === true,
      letters: [Number((g.letters as unknown[] | undefined)?.[0] ?? 0), Number((g.letters as unknown[] | undefined)?.[1] ?? 0)] as [number, number],
    })).reverse(),
    horseOpen: (Array.isArray(d.horseOpen) ? (d.horseOpen as Array<Record<string, unknown>>) : []).map((c) => ({
      challengeId: n(c.challengeID), side: gearOf(c.side), targetBallerId: c.targetBallerID == null ? null : n(c.targetBallerID),
      expiresAt: Number.isFinite(Number(c.expires)) && Number(c.expires) > 0 ? new Date(Number(c.expires) * 1000).toISOString() : null,
    })),
    pickupWaiting: (Array.isArray(d.pickupWaiting) ? (d.pickupWaiting as Array<Record<string, unknown>>) : []).map(gearOf),
    season: seasonOf(d),
    pickupSalaryCap: d.pickupSalaryCap == null ? null : n(d.pickupSalaryCap),
  }
}

function seasonOf(d: Record<string, unknown>): StreetballSeasonTable | null {
  if (d.season == null || !Array.isArray(d.seasonTeams)) return null
  const champs = (d.seasonChamps && typeof d.seasonChamps === "object" ? d.seasonChamps : {}) as Record<string, unknown>
  return {
    current: n(d.season), startsAt: n(d.seasonStart), lengthSeconds: n(d.seasonLength), minGames: n(d.seasonMinGames),
    teams: (d.seasonTeams as Array<Record<string, unknown>>).map((t) => ({ season: n(t.season), team: String(t.team), wins: n(t.wins), losses: n(t.losses), points: n(t.points) })),
    champions: Object.entries(champs).map(([k, v]) => ({ season: Number(k), team: String(v) })).sort((a, b) => b.season - a.season),
  }
}

/**
 * A season's teams in the contract's own order (StreetballSeason.leader / ranksAbove): teams with the
 * minimum results first, then win share, then wins, then points; an even tie falls back to the name.
 */
export function seasonStandings(s: StreetballSeasonTable, season: number): StreetballTeamLine[] {
  const qualifies = (t: StreetballTeamLine) => t.wins + t.losses >= s.minGames
  return s.teams.filter((t) => t.season === season).sort((a, b) =>
    Number(qualifies(b)) - Number(qualifies(a))
    || b.wins * (a.wins + a.losses) - a.wins * (b.wins + b.losses)
    || b.wins - a.wins || b.points - a.points || a.team.localeCompare(b.team))
}

/** The latest season anyone has played in, or null when none has a result. */
export function latestPlayedSeason(s: StreetballSeasonTable): number | null {
  return s.teams.length > 0 ? Math.max(...s.teams.map((t) => t.season)) : null
}

/** One team's line in every season it played, newest first. */
export function seasonLinesForTeam(s: StreetballSeasonTable, team: string): StreetballTeamLine[] {
  return s.teams.filter((t) => t.team === team).sort((a, b) => b.season - a.season)
}

function gearOf(raw: unknown): StreetballGear {
  const g = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  return { player: String(g.player ?? ""), ballerId: n(g.ballerID), ballerNumber: intOrNull(g.ballerNumber), team: String(g.team ?? ""), sneakerId: g.sneakerID == null ? null : n(g.sneakerID) }
}

/** Pure: raw entries → entries with their place in a resolved week (score high to low, earlier entry first on a tie). */
export function rumbleEntries(raw: Array<Record<string, unknown>>): StreetballRumbleEntry[] {
  const rows: StreetballRumbleEntry[] = raw.map((e) => ({
    week: n(e.week), index: n(e.index), player: String(e.player), ballerId: n(e.ballerID), ballerNumber: intOrNull(e.ballerNumber), team: String(e.team ?? ""),
    sneakerId: e.sneakerID == null ? null : n(e.sneakerID), power: n(e.power), score: e.score == null ? null : n(e.score), place: null, entrants: 0,
  }))
  const byWeek = new Map<number, StreetballRumbleEntry[]>()
  for (const r of rows) byWeek.set(r.week, [...(byWeek.get(r.week) ?? []), r])
  for (const field of byWeek.values()) {
    for (const r of field) r.entrants = field.length
    if (field.some((r) => r.score === null)) continue
    const order = [...field].sort((a, b) => (b.score as number) - (a.score as number) || a.index - b.index)
    order.forEach((r, i) => { r.place = i + 1 })
  }
  return rows.sort((a, b) => b.week - a.week || a.index - b.index)
}

async function readSummaryUncached(): Promise<StreetballSummary> {
  const raw = await runScript(SUMMARY_SCRIPT, [{ type: "UInt64", value: String(STREETBALL_FIRST_DAY) }], 20_000)
  return parseSummary(raw, new Date().toISOString())
}

// 30 minutes: the boards move at most a few racks a day. A failed read THROWS, so it is never kept.
// 2026-12-28: a kept summary past STREETBALL_MAX_AGE_MS is read again before it is served. `unstable_cache` alone
// handed back one of ANY age to a request-time caller (the concierge, the holdings route) and refreshed behind it,
// so after a quiet night the first question got yesterday's champions as today's.
export const STREETBALL_MAX_AGE_MS = 2 * 60 * 60_000
const keptSummary = keptReader<StreetballSummary>({
  // Bump when StreetballSummary changes shape: nothing else retires a kept copy.
  cacheKey: "ballerz-streetball-summary-v5",
  label: "flow-items/streetball-summary",
  keepSeconds: 1800,
  maxAgeMs: STREETBALL_MAX_AGE_MS,
  read: () => readSummaryUncached(),
  readAtMs: (s) => { const t = Date.parse(s?.readAt ?? ""); return Number.isFinite(t) ? t : null },
})

export type StreetballRead = { ok: true; value: StreetballSummary } | { ok: false; error: string }

/** The Streetball summary (counts, every daily-board rack, Rumble champions), cached 30 min. Never throws. */
export async function readStreetballSummary(): Promise<StreetballRead> {
  try {
    return { ok: true, value: await keptSummary("all") }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** A Streetball day (unix days) as a calendar date string, UTC (the contract's own day). */
export function streetballDayLabel(day: number): string {
  return new Date(day * 86_400_000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
}

/** One Baller's racks on the daily boards (by Gaia NFT id), best first. */
export function racksForBaller(s: StreetballSummary, nftId: number): StreetballRack[] {
  return s.racks.filter((r) => r.ballerId === nftId).sort((a, b) => b.points - a.points || b.day - a.day)
}

/** The best racks ever posted on a daily board, best first (ties: earliest day first). */
export function topRacks(s: StreetballSummary, limit = 10): StreetballRack[] {
  return [...s.racks].sort((a, b) => b.points - a.points || a.day - b.day).slice(0, limit)
}

/** One Baller's Rumble entries (by Gaia NFT id), newest week first. */
export function rumbleForBaller(s: StreetballSummary, nftId: number): StreetballRumbleEntry[] {
  return s.rumble.filter((r) => r.ballerId === nftId)
}

/** The Rumble entries that laced this Sneaker (by Gaia NFT id), newest week first. */
export function rumbleForSneaker(s: StreetballSummary, nftId: number): StreetballRumbleEntry[] {
  return s.rumble.filter((r) => r.sneakerId === nftId)
}

/**
 * "won, 7 in the field", "finished 2nd of 7", "entered, 2 in the field so far" (this week), or — a
 * past week nobody resolved on chain — "entered; that week was never decided on chain".
 */
export function rumblePlaceLabel(e: StreetballRumbleEntry, currentWeek: number | null = null): string {
  if (e.place === null) {
    return currentWeek !== null && e.week < currentWeek
      ? `entered with ${e.entrants} in the field; that week was never decided on chain`
      : `entered, ${e.entrants} in the field so far`
  }
  if (e.place === 1) return `won, ${e.entrants} in the field`
  const suf = (k: number) => (k % 100 >= 11 && k % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][k % 10] ?? "th")
  return `finished ${e.place}${suf(e.place)} of ${e.entrants}`
}

/** One side's view of a HORSE game: who it played, whether it won, its letters and the opponent's. */
export interface HorseLine { game: StreetballHorseGame; me: StreetballGear; opp: StreetballGear; won: boolean; myLetters: number; oppLetters: number }

function horseLines(s: StreetballSummary, pick: (g: StreetballGear) => boolean): HorseLine[] {
  const out: HorseLine[] = []
  for (const g of s.horseRecent) {
    if (pick(g.challenger)) out.push({ game: g, me: g.challenger, opp: g.defender, won: g.challengerWon, myLetters: g.letters[0], oppLetters: g.letters[1] })
    if (pick(g.defender)) out.push({ game: g, me: g.defender, opp: g.challenger, won: !g.challengerWon, myLetters: g.letters[1], oppLetters: g.letters[0] })
  }
  return out
}

/** A Baller's games among HORSE's recent results (the contract keeps the latest few only). */
export function horseForBaller(s: StreetballSummary, nftId: number): HorseLine[] {
  return horseLines(s, (g) => g.ballerId === nftId)
}

/** HORSE games among the recent results in which this Sneaker was laced. */
export function horseForSneaker(s: StreetballSummary, nftId: number): HorseLine[] {
  return horseLines(s, (g) => g.sneakerId === nftId)
}

const LETTERS = "HORSE"
/** 3 → "H-O-R", 0 → "no letters". */
export function horseLetters(k: number): string {
  return k <= 0 ? "no letters" : LETTERS.slice(0, Math.min(k, 5)).split("").join("-")
}

