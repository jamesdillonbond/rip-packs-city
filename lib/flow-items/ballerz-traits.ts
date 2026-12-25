// lib/flow-items/ballerz-traits.ts
//
// BALLERZ stats and traits (2026-12-24, Trevor: "Figure out how we can incorporate Ballerz stats and
// traits"): what every trait value is worth knowing about — how many Ballerz have it, how they rate, who
// holds them — plus the spread of each rating and a Baller's look-alikes. All of it but the
// face is Gaia's own on-chain template metadata. Faces are the project's published list, checked against
// the art (docs/reference/ballerz-faces/README.md). ballerz.com's off-chain "sim ratings" are NOT used. Pure: the binder
// (client) shares it. The reads are in ballerz-traits-read.ts.

export const BALLER_TRAITS = ["body", "hair", "face", "accessory", "jersey", "role", "team"] as const
export type BallerTrait = (typeof BALLER_TRAITS)[number]
export const RATING_KEYS = ["overall", "shooting", "playmaking", "defense", "dunks"] as const
export type RatingKey = (typeof RATING_KEYS)[number]

export interface TraitLine {
  trait: BallerTrait
  value: string
  n: number
  /** Averages over the Ballerz with this value. */
  overall: number | null
  shooting: number | null
  playmaking: number | null
  defense: number | null
  dunks: number | null
  best: number | null
  bestTemplate: number | null
  bestNumber: number | null
  captains: number
  /** Of those Ballerz, how many RPC has found in a collector's wallet, and in how many wallets. */
  located: number
  holders: number
}
export interface RatingSpread { min: number; p10: number; p50: number; p90: number; p99: number; max: number; n90: number }
export interface TraitBoard { total: number; traits: TraitLine[]; ratings: Record<RatingKey, RatingSpread> }

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))

/** Pure: get_ballerz_trait_board's answer → the board. Throws on a misshapen answer (never an empty board). */
export function parseTraitBoard(raw: unknown): TraitBoard {
  const d = (raw && typeof raw === "object" ? raw : {}) as { total?: unknown; traits?: unknown; ratings?: unknown }
  const total = num(d.total)
  if (total === null || total <= 0 || !Array.isArray(d.traits) || d.traits.length === 0 || !d.ratings || typeof d.ratings !== "object") throw new Error("trait board: unexpected shape")
  const traits = (d.traits as Array<Record<string, unknown>>).filter((t) => (BALLER_TRAITS as readonly string[]).includes(String(t.trait))).map((t): TraitLine => ({
    trait: t.trait as BallerTrait, value: String(t.value), n: Number(t.n),
    overall: num(t.overall), shooting: num(t.shooting), playmaking: num(t.playmaking), defense: num(t.defense), dunks: num(t.dunks),
    best: num(t.best), bestTemplate: num(t.best_template), bestNumber: num(t.best_number),
    captains: Number(t.captains ?? 0), located: Number(t.located ?? 0), holders: Number(t.holders ?? 0),
  }))
  const ratings = {} as Record<RatingKey, RatingSpread>
  for (const k of RATING_KEYS) {
    const r = (d.ratings as Record<string, Record<string, unknown>>)[k]
    if (!r) throw new Error(`trait board: no ${k} spread`)
    const v = (f: string) => { const x = num(r[f]); if (x === null) throw new Error(`trait board: ${k}.${f}`); return x }
    ratings[k] = { min: v("min"), p10: v("p10"), p50: v("p50"), p90: v("p90"), p99: v("p99"), max: v("max"), n90: v("n90") }
  }
  return { total, traits, ratings }
}

/** A trait's values, rarest first (ties by name). */
export function traitLines(b: TraitBoard, trait: BallerTrait): TraitLine[] {
  return b.traits.filter((t) => t.trait === trait).sort((x, y) => x.n - y.n || x.value.localeCompare(y.value))
}

/** Teams by average overall, best first (ties: more Ballerz, then name). */
export function teamRanking(b: TraitBoard): TraitLine[] {
  return traitLines(b, "team").sort((x, y) => (y.overall ?? 0) - (x.overall ?? 0) || y.n - x.n || x.value.localeCompare(y.value))
}

/** "Headband, 3D Glasses" → ["Headband", "3D Glasses"]; "None" → []. Split as Gaia writes it (comma + space). */
export function accessoriesOf(raw: string | null | undefined): string[] {
  return (raw ?? "").split(",").map((x) => x.trim()).filter((x) => x !== "" && x !== "None")
}

/** The team's page slug: "D.C. Dobermans" → "d-c-dobermans", "Team Flow (M)" → "team-flow-m". */
export function ballerzTeamSlug(team: string): string {
  return team.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
}
export const ballerzTeamHref = (team: string): string => `/ballerz/team/${ballerzTeamSlug(team)}`

/** The team a slug names, or null when no team has it. */
export function teamForSlug(teams: string[], slug: string): string | null {
  return teams.find((t) => ballerzTeamSlug(t) === slug) ?? null
}

/** Catalog links for one trait value. */
export function traitHref(trait: BallerTrait, value: string): string {
  if (trait === "team") return ballerzTeamHref(value)
  return `/ballerz/market?${new URLSearchParams({ [trait]: value, sort: "overall" }).toString()}`
}

/**
 * What a wallet holds of each trait, and what it is missing (the binder's trait checklist). Pure.
 * "None" is not an accessory to collect, and team and kit are left to their own sections.
 */
export type LookTrait = "body" | "hair" | "face" | "accessory" | "role"
export interface TraitProgress { trait: LookTrait; held: number; of: number; missing: string[] }
export function traitProgress(ballerz: Array<Record<string, unknown> | null | undefined>, catalog: Partial<Record<LookTrait, string[]>>): TraitProgress[] {
  const have: Record<string, Set<string>> = { body: new Set(), hair: new Set(), face: new Set(), accessory: new Set(), role: new Set() }
  for (const t of ballerz) {
    if (!t) continue
    for (const k of ["body", "hair", "face", "role"] as const) if (typeof t[k] === "string") have[k].add(t[k] as string)
    for (const a of accessoriesOf(typeof t.accessories === "string" ? t.accessories : null)) have.accessory.add(a)
  }
  return (["body", "hair", "face", "accessory", "role"] as const).flatMap((trait) => {
    const all = (catalog[trait] ?? []).filter((v) => v !== "None")
    if (all.length === 0) return []
    const missing = all.filter((v) => !have[trait].has(v))
    return [{ trait, held: all.length - missing.length, of: all.length, missing }]
  })
}
