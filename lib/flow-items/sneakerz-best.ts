// lib/flow-items/sneakerz-best.ts
//
// The Sneakerz that would add most to one Baller in Streetball, out of all 20,735 (2026-12-24). Pure.
// The database groups Sneakerz by what the contract looks at (get_sneakerz_gear_groups, 20261225041803);
// every Sneaker of a group gives the same boost, and the boost itself comes from streetball-gear.ts.
// A skill stops at 99, so what a Sneaker adds depends on the Baller: the points past 99 are not counted.

import { boostOn, withBoost, type GearBoost, type Skills } from "@/lib/flow-items/streetball-gear"

export interface GearGroup {
  rarity: string | null
  enhancement: string | null
  team: string | null
  jump: number | null
  dripfactor: number | null
  /** How many Sneakerz are in the group, and the first three by number. */
  n: number
  ids: number[]
  numbers: Array<number | null>
}
export interface GearGroups { total: number; groups: GearGroup[] }

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null)

/** Pure: get_sneakerz_gear_groups' answer. Throws on a misshapen or empty answer. */
export function parseGearGroups(raw: unknown): GearGroups {
  const d = (raw && typeof raw === "object" ? raw : {}) as { total?: unknown; groups?: unknown }
  const total = num(d.total)
  if (total === null || total <= 0 || !Array.isArray(d.groups) || d.groups.length === 0) throw new Error("sneakerz gear groups: unexpected shape")
  const groups = (d.groups as Array<Record<string, unknown>>).map((g): GearGroup => ({
    rarity: str(g.rarity), enhancement: str(g.enhancement), team: str(g.team), jump: num(g.jump), dripfactor: num(g.dripfactor), n: Number(g.n),
    ids: Array.isArray(g.ids) ? g.ids.map(Number) : [], numbers: Array.isArray(g.numbers) ? g.numbers.map(num) : [],
  }))
  return { total, groups }
}

export interface BestSneaker { templateId: number; number: number | null; rarity: string | null; boost: GearBoost & { teamMatch: boolean; total: number }; gain: number }
export interface BestSneakerz { picks: BestSneaker[]; /** Sneakerz that add as much as the first pick, itself included. */ sameAsTop: number; total: number; /** The best ones in this Baller's team colors not already in picks, and how many add as much. */ team: { picks: BestSneaker[]; same: number } | null }

const points = (s: Skills): number => (s.dunks ?? 0) + (s.shooting ?? 0) + (s.playmaking ?? 0) + (s.defense ?? 0)
const BAREFOOT: GearBoost = { dunks: 0, shooting: 0, playmaking: 0, defense: 0 }

/** The best few Sneakerz for a Baller by skill points added, or null when a rating is unknown or none adds anything. */
export function bestSneakerz(b: Skills & { team: string | null }, g: GearGroups, limit = 3): BestSneakerz | null {
  if (b.dunks == null || b.shooting == null || b.playmaking == null || b.defense == null) return null
  const base = points(withBoost(b, BAREFOOT))
  const rows = g.groups.map((x) => { const boost = boostOn(b.team, x); return { x, boost, gain: points(withBoost(b, boost)) - base } })
  const top = Math.max(0, ...rows.map((r) => r.gain))
  if (top <= 0) return null
  const list = (from: typeof rows) => from.filter((r) => r.gain > 0)
    .flatMap((r) => r.x.ids.map((id, i): BestSneaker => ({ templateId: id, number: r.x.numbers[i] ?? null, rarity: r.x.rarity, boost: r.boost, gain: r.gain })))
    .sort((p, q) => q.gain - p.gain || (p.number ?? Infinity) - (q.number ?? Infinity) || p.templateId - q.templateId)
  const as = (from: typeof rows, gain: number) => from.filter((r) => r.gain === gain).reduce((n, r) => n + r.x.n, 0)
  const picks = list(rows).slice(0, limit)
  // The same few Iconic Sneakerz lead for nearly every Baller; a team match is what is this Baller's own.
  const own = rows.filter((r) => r.boost.teamMatch)
  const mine = list(own).filter((p) => !picks.some((q) => q.templateId === p.templateId)).slice(0, 2)
  return { picks, sameAsTop: as(rows, top), total: g.total, team: mine.length > 0 ? { picks: mine, same: as(own, mine[0].gain) } : null }
}
