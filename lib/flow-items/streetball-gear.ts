// lib/flow-items/streetball-gear.ts
//
// What a Sneaker adds to a Baller in Streetball, the BALLERZ community's on-chain games (2026-12-11).
// Pure, no imports, so client modules (the binder) and server pages share it.
//
// A transcription of three functions in the deployed `Streetball` contract on 0xaf49000bf75fe955,
// read from mainnet 2026-12-11 (`gearBoost`, `getSneakerTeam`, `teamMatch`; `suitUp` applies them):
//   * dunks      + (jump − 60) ÷ 13 (whole numbers, jump above 60 only); "Drive the Lane" +2 more
//   * shooting   "Bullseye" 3; "Stopping on a Dime" 1
//   * playmaking dripfactor ÷ 2 (whole numbers), or −1 when the drip factor is negative; "Ankle Breaker" 2 (set, before drip)
//   * defense    by rarity: Uncommon / Rare / Custom 1, Legendary 2, Iconic 3; "Stopping on a Dime" +1
//   * a Sneaker in its Baller's team colors adds playmaking +1 and defense +1. Team Flow and Team Dapper
//     Ballerz carry " (M)" / " (W)" after the team name; a Sneaker's team matches either.
// The game clamps each skill to its own maximum after adding; this module gives the boost only.
// If the contract changes, `__tests__/lib-flow-items-streetball-gear.test.ts` pins the transcription.

export interface GearSneaker {
  jump: number | null
  rarity: string | null
  enhancement: string | null
  dripfactor: number | null
}

export interface GearBoost { dunks: number; shooting: number; playmaking: number; defense: number }

const RARITY_DEFENSE: Record<string, number> = { Uncommon: 1, Rare: 1, Custom: 1, Legendary: 2, Iconic: 3 }

/** Cadence integer division truncates toward zero. */
const idiv = (a: number, b: number): number => Math.trunc(a / b)

/** The contract's `gearBoost`: what a Sneaker adds, before any team match. */
export function gearBoost(s: GearSneaker): GearBoost {
  let dunks = 0, shooting = 0, playmaking = 0, defense = 0
  const jump = s.jump ?? 0
  if (jump > 60) dunks = idiv(jump - 60, 13)
  defense = RARITY_DEFENSE[s.rarity ?? ""] ?? 0
  switch (s.enhancement) {
    case "Bullseye": shooting = 3; break
    case "Ankle Breaker": playmaking = 2; break
    case "Drive the Lane": dunks = dunks + 2; break
    case "Stopping on a Dime": shooting = 1; defense = defense + 1; break
  }
  const drip = s.dripfactor ?? 0
  if (drip < 0) playmaking = playmaking - 1
  else playmaking = playmaking + idiv(drip, 2)
  return { dunks, shooting, playmaking, defense }
}

/** The contract's `teamMatch`: a Baller team equals the Sneaker's team, or starts with "<team> (". */
export function teamMatch(ballerTeam: string | null | undefined, sneakerTeam: string | null | undefined): boolean {
  if (!ballerTeam || !sneakerTeam) return false
  if (ballerTeam === sneakerTeam) return true
  const prefix = `${sneakerTeam} (`
  return ballerTeam.length > prefix.length && ballerTeam.startsWith(prefix)
}

/** A Baller team as Sneakerz name it: "Team Flow (M)" → "Team Flow"; every other team unchanged. */
export function sneakerTeamFor(ballerTeam: string): string {
  return ballerTeam.replace(/\s\((?:M|W)\)$/, "")
}

/** The boost on one Baller, team match included. */
export function boostOn(ballerTeam: string | null | undefined, s: GearSneaker & { team: string | null }): GearBoost & { teamMatch: boolean; total: number } {
  const b = gearBoost(s)
  const match = teamMatch(ballerTeam, s.team)
  const out = { ...b, playmaking: b.playmaking + (match ? 1 : 0), defense: b.defense + (match ? 1 : 0) }
  return { ...out, teamMatch: match, total: out.dunks + out.shooting + out.playmaking + out.defense }
}

/** "Dunks +2 · Defense +1" — the non-zero parts, in the game's order; "" when it adds nothing. */
export function boostLine(b: GearBoost): string {
  const parts: Array<[string, number]> = [["Dunks", b.dunks], ["Shooting", b.shooting], ["Playmaking", b.playmaking], ["Defense", b.defense]]
  return parts.filter(([, v]) => v !== 0).map(([k, v]) => `${k} ${v > 0 ? "+" : "−"}${Math.abs(v)}`).join(" · ")
}

// ── The daily Shootout (StreetballShootout.rack, read 2026-12-11) ──
// Ten shots: 2 dunks (1 point, chance dunks − 15 %), 3 midrange (2 points, shooting − 30 %),
// 3 threes (3 points, shooting − 42 %), 2 trick shots (4 points, playmaking − 50 %). A chance never
// goes below 0; each skill is capped at 99 (parseSkill, clampSkill). Defense plays no part here.
// Same formula as ballerz_templates.shootout_xp (migration 20261212031252).

export interface Skills { dunks: number | null; shooting: number | null; playmaking: number | null; defense?: number | null }

const cap = (v: number): number => Math.max(0, Math.min(99, v))

/** Expected points of one Shootout rack (max 14.87), or null when a needed rating is unknown. */
export function shootoutExpected(sk: Skills): number | null {
  if (sk.dunks == null || sk.shooting == null || sk.playmaking == null) return null
  const d = cap(sk.dunks), sh = cap(sk.shooting), p = cap(sk.playmaking)
  const pts = 2 * Math.max(d - 15, 0) + 6 * Math.max(sh - 30, 0) + 9 * Math.max(sh - 42, 0) + 8 * Math.max(p - 50, 0)
  return Math.round(pts) / 100
}

/** A Baller's skills with a Sneaker's boost added, each clamped to 0–99 as the game does. */
export function withBoost(sk: Skills, b: GearBoost): Skills {
  const add = (v: number | null | undefined, x: number) => (v == null ? null : cap(v + x))
  return { dunks: add(sk.dunks, b.dunks), shooting: add(sk.shooting, b.shooting), playmaking: add(sk.playmaking, b.playmaking), defense: add(sk.defense, b.defense) }
}

/**
 * The weekly Rumble's power (StreetballRumble, read 2026-12-11): the four skills added up, each
 * capped at 99, so 240 to 396 — the game then adds a random roll. Null when a rating is unknown.
 */
export function rumblePower(sk: Skills): number | null {
  if (sk.dunks == null || sk.shooting == null || sk.playmaking == null || sk.defense == null) return null
  return cap(sk.dunks) + cap(sk.shooting) + cap(sk.playmaking) + cap(sk.defense)
}

