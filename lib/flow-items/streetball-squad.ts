// lib/flow-items/streetball-squad.ts
//
// Streetball's Pickup squad (2026-12-24): three Ballerz from one account under a salary cap. Pure, no
// imports beyond the gear rules, so the binder (client) and the server pages share it.
//
// A transcription of the deployed contracts on 0xaf49000bf75fe955, read from mainnet 2026-12-24:
//   * Streetball.salary      a Baller counts 1–20 against the cap by its four skills added up, BAREFOOT;
//   * StreetballPickup.buildSquad   exactly three different Ballerz, one Sneaker (or none) each, no
//     Sneaker worn twice, payroll ≤ salaryCap (21 on that date; Sneakerz cost nothing);
//   * StreetballPickup.gameSkills   three Ballerz of ONE team add +1 to every skill of all three; a
//     Captain adds +1 playmaking and +1 defense to each of the OTHER two; every skill stops at 99.
//
// bestPickupSquad picks the three Ballerz with the most skill points under the cap, lifts included,
// then laces the wallet's Sneakerz that add most to them.
// ⚠ That is a measure, not a forecast: the game rolls every possession with the chain's randomness,
// so the page says "highest total skills", never "best odds" or "will win".

import { boostOn, withBoost, type GearSneaker } from "@/lib/flow-items/streetball-gear"

/** Exactly three a side (StreetballPickup.squadSize). */
export const SQUAD_SIZE = 3
/** The cap on 2026-12-24; the contract's own value (StreetballSummary.pickupSalaryCap) wins when it was read. */
export const DEFAULT_SALARY_CAP = 21

export interface FullSkills { dunks: number; shooting: number; playmaking: number; defense: number }
export interface SquadBaller extends FullSkills { nftId: string; templateId: number | null; name: string; team: string | null; role: string | null }
export interface SquadSneaker extends GearSneaker { nftId: string; templateId: number | null; name: string; team: string | null }
export interface SquadPick { baller: SquadBaller; salary: number; sneaker: SquadSneaker | null; skills: FullSkills }
export interface Squad { picks: SquadPick[]; payroll: number; cap: number; total: number; sameTeam: string | null; captains: number }

const cap99 = (v: number) => Math.max(0, Math.min(99, v))
const sum = (s: FullSkills) => s.dunks + s.shooting + s.playmaking + s.defense
const capped = (s: FullSkills): FullSkills => ({ dunks: cap99(s.dunks), shooting: cap99(s.shooting), playmaking: cap99(s.playmaking), defense: cap99(s.defense) })

/** Streetball.salary: [least total skills, salary]. */
const TIERS: ReadonlyArray<readonly [number, number]> = [[396, 20], [380, 15], [368, 13], [360, 10], [352, 8], [340, 7], [328, 6], [320, 5], [312, 4], [300, 3], [280, 2]]

/** What a Baller counts against the cap, or null when a rating is unknown. */
export function pickupSalary(s: { dunks: number | null; shooting: number | null; playmaking: number | null; defense?: number | null }): number | null {
  if (s.dunks == null || s.shooting == null || s.playmaking == null || s.defense == null) return null
  const total = sum(capped(s as FullSkills))
  return TIERS.find(([min]) => total >= min)?.[1] ?? 1
}

/** StreetballPickup.gameSkills: the squad lifts, applied after gear. */
export function withLifts(skills: FullSkills[], ballerz: Array<Pick<SquadBaller, "team" | "role">>): FullSkills[] {
  const sameTeam = ballerz.every((b) => b.team !== null && b.team === ballerz[0].team) ? 1 : 0
  return skills.map((s, i) => {
    const lift = ballerz.some((b, j) => j !== i && b.role === "Captain") ? 1 : 0
    return capped({ dunks: s.dunks + sameTeam, shooting: s.shooting + sameTeam, playmaking: s.playmaking + sameTeam + lift, defense: s.defense + sameTeam + lift })
  })
}

/** Up to this many Ballerz every trio is tried (82,160 of them); a bigger wallet is shortlisted first. */
export const EXHAUSTIVE_MAX = 80
/**
 * Per salary, the Ballerz with the most skill points. A cheaper-or-equal Baller with fewer points can
 * only win a seat when the 99 ceiling eats a lift (at most 6 points), so the list is kept wider than the seats.
 */
const PER_SALARY = 6
function shortlist(rows: Array<{ b: SquadBaller; salary: number }>): Array<{ b: SquadBaller; salary: number }> {
  const per = new Map<number, Array<{ b: SquadBaller; salary: number }>>()
  for (const r of rows) per.set(r.salary, [...(per.get(r.salary) ?? []), r])
  return [...per.values()].flatMap((g) => g.sort((x, y) => sum(capped(y.b)) - sum(capped(x.b)) || Number(x.b.nftId) - Number(y.b.nftId)).slice(0, PER_SALARY))
}

function trios<T>(rows: T[], visit: (t: [T, T, T]) => void): void {
  for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) for (let k = j + 1; k < rows.length; k++) visit([rows[i], rows[j], rows[k]])
}

type LaceOption = { s: SquadSneaker | null; gain: number }
/** The Sneakerz that add most to one Baller, and none. At most two can be taken by the other two seats. */
function laceOptions(b: SquadBaller, sneakerz: SquadSneaker[]): LaceOption[] {
  return [
    ...sneakerz
      .map((s) => ({ s, gain: sum(withBoost(b, boostOn(b.team, s)) as FullSkills) - sum(capped(b)) }))
      .filter((x) => x.gain > 0)
      .sort((x, y) => y.gain - x.gain || Number(x.s.nftId) - Number(y.s.nftId))
      .slice(0, SQUAD_SIZE),
    { s: null, gain: 0 },
  ]
}

/** The best three different Sneakerz for these three Ballerz (each worn once), by skill points gained. */
function lace(options: LaceOption[][]): Array<SquadSneaker | null> {
  let best: Array<SquadSneaker | null> = [null, null, null]
  let bestGain = 0
  for (const a of options[0]) for (const b of options[1]) for (const c of options[2]) {
    const worn = [a.s, b.s, c.s].filter((x): x is SquadSneaker => x !== null).map((x) => x.nftId)
    if (new Set(worn).size !== worn.length) continue
    if (a.gain + b.gain + c.gain > bestGain) { bestGain = a.gain + b.gain + c.gain; best = [a.s, b.s, c.s] }
  }
  return best
}

/**
 * The `count` squads with the most skill points this wallet can field under the cap (squad lifts
 * counted), most first, each laced with the wallet's best Sneakerz. Empty when no three Ballerz fit.
 */
export function topPickupSquads(ballerz: SquadBaller[], sneakerz: SquadSneaker[], cap: number = DEFAULT_SALARY_CAP, count = 1): Squad[] {
  type Seat = { b: SquadBaller; salary: number }
  const rows: Seat[] = ballerz.map((b) => ({ b, salary: pickupSalary(b) as number }))
  if (rows.length < SQUAD_SIZE) return []
  const kept: Array<{ t: Seat[]; total: number; key: string }> = []
  const consider = (t: Seat[]) => {
    if (t.reduce((a, x) => a + x.salary, 0) > cap) return
    const total = withLifts(t.map((x) => capped(x.b)), t.map((x) => x.b)).reduce((a, s) => a + sum(s), 0)
    if (kept.length === count && total <= kept[count - 1].total) return
    // The shortlists overlap, so one trio can come by twice.
    const key = t.map((x) => x.b.nftId).sort().join(",")
    if (kept.some((k) => k.key === key)) return
    let at = kept.length
    while (at > 0 && kept[at - 1].total < total) at--
    kept.splice(at, 0, { t: [...t], total, key })
    if (kept.length > count) kept.pop()
  }
  if (rows.length <= EXHAUSTIVE_MAX) trios(rows, consider)
  else {
    // Shortlists: overall, with Captains kept in, and — for the one-team lift — within each team.
    trios([...new Set([...shortlist(rows), ...shortlist(rows.filter((r) => r.b.role === "Captain"))])], consider)
    const teams = new Map<string, Array<{ b: SquadBaller; salary: number }>>()
    for (const r of rows) if (r.b.team) teams.set(r.b.team, [...(teams.get(r.b.team) ?? []), r])
    for (const group of teams.values()) if (group.length >= SQUAD_SIZE) trios(group.length <= EXHAUSTIVE_MAX ? group : shortlist(group), consider)
  }
  const options = new Map<string, LaceOption[]>()
  const optionsFor = (b: SquadBaller) => { const o = options.get(b.nftId) ?? laceOptions(b, sneakerz); options.set(b.nftId, o); return o }
  return kept.map((k) => fieldSquad(k.t, cap, optionsFor))
}

/** The one squad with the most skill points, or null when no three of the wallet's Ballerz fit. */
export const bestPickupSquad = (ballerz: SquadBaller[], sneakerz: SquadSneaker[], cap: number = DEFAULT_SALARY_CAP): Squad | null => topPickupSquads(ballerz, sneakerz, cap, 1)[0] ?? null

function fieldSquad(t: Array<{ b: SquadBaller; salary: number }>, cap: number, optionsFor: (b: SquadBaller) => LaceOption[]): Squad {
  const chosen = [...t].sort((a, b) => b.salary - a.salary || Number(a.b.nftId) - Number(b.b.nftId))
  const worn = lace(chosen.map((x) => optionsFor(x.b)))
  const geared = chosen.map((x, i) => (worn[i] ? withBoost(x.b, boostOn(x.b.team, worn[i] as SquadSneaker)) as FullSkills : capped(x.b)))
  const final = withLifts(geared, chosen.map((x) => x.b))
  return {
    picks: chosen.map((x, i) => ({ baller: x.b, salary: x.salary, sneaker: worn[i], skills: final[i] })),
    payroll: chosen.reduce((a, x) => a + x.salary, 0),
    cap,
    total: final.reduce((a, s) => a + sum(s), 0),
    sameTeam: chosen.every((x) => x.b.team !== null && x.b.team === chosen[0].b.team) ? chosen[0].b.team : null,
    captains: chosen.filter((x) => x.b.role === "Captain").length,
  }
}

const numOf = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))
const strOf = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null)

/** A wallet's read items → squad candidates. A Baller with an unread rating is left out, never rated 0. */
export function squadCandidates(items: Array<{ kind: string; nft_id: string; read: boolean; name: string | null; template_id?: number | null; traits?: Record<string, unknown> | null }>): { ballerz: SquadBaller[]; sneakerz: SquadSneaker[] } {
  const ballerz: SquadBaller[] = []
  const sneakerz: SquadSneaker[] = []
  for (const it of items) {
    if (!it.read || !it.traits) continue
    const t = it.traits
    if (it.kind === "baller") {
      const s = { dunks: numOf(t.dunks), shooting: numOf(t.shooting), playmaking: numOf(t.playmaking), defense: numOf(t.defense) }
      if (Object.values(s).some((v) => v === null)) continue
      ballerz.push({ ...(s as FullSkills), nftId: it.nft_id, templateId: it.template_id ?? null, name: it.name ?? `Gaia NFT #${it.nft_id}`, team: strOf(t.team), role: strOf(t.role) })
    } else if (it.kind === "sneaker") {
      const style = strOf(t.style)
      // A team colorway's style is "<team> <code>" (Gaia's metadata); any other style names no team.
      const team = t.teamcolor === "Yes" && style && /\s\d+$/.test(style) ? style.replace(/\s+\d+$/, "").trim() : null
      sneakerz.push({ nftId: it.nft_id, templateId: it.template_id ?? null, name: it.name ?? `Gaia NFT #${it.nft_id}`, jump: numOf(t.jump), rarity: strOf(t.rarity), enhancement: strOf(t.enhancement), dripfactor: numOf(t.dripfactor), team })
    }
  }
  return { ballerz, sneakerz }
}
