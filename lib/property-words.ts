// lib/property-words.ts
//
// Client-safe words for the league / brand level (2026-11-26). No DB imports — lib/panini/properties.ts and
// lib/candy/properties.ts are server-only (service role) and re-use these.

const SUBJECT_PLURALS: Record<string, string> = {
  player: "Players",
  driver: "Drivers",
  character: "Characters",
  artist: "Artists",
  superstar: "Superstars",
  // 2026-12-24: Combat Anthology mixes boxers, wrestlers and MMA fighters.
  fighter: "Fighters",
  // 2026-12-06: The Rolling Stones' cards are named for songs, albums, tours and shows (173 of 177 names; four are
  // band members), so "Artists" was false on its product and brand pages ("177 artists", "Top Artists").
  subject: "Subjects",
}

/** "Players" / "Characters" / "Artists" … — the word a league or brand uses for who is on its cards. */
export function subjectPlural(word: string | null | undefined): string {
  return SUBJECT_PLURALS[(word ?? "").toLowerCase()] ?? "Players"
}

/**
 * "Driver" / "Superstar" / "Fighter" … for a word this file knows; null for a word it does not, so a caller keeps
 * its own default rather than printing an unknown registry value (2026-12-24: 137 Panini drivers and 326 WWE
 * superstars were headed "Player" while publisher_properties already held the right word).
 */
export function subjectSingular(word: string | null | undefined): string | null {
  const k = (word ?? "").toLowerCase()
  if (!Object.prototype.hasOwnProperty.call(SUBJECT_PLURALS, k)) return null
  return k.charAt(0).toUpperCase() + k.slice(1)
}

const GROUP_PLURALS: Record<string, string> = {
  team: "Teams",
  nation: "Nations",
  club: "Clubs",
  clan: "Clans",
  school: "Schools",
}

/** "Teams" / "Nations" / "Clubs" / "Clans" — what a league or brand groups its cards by; null when it has none. */
export function groupPlural(word: string | null | undefined): string | null {
  return GROUP_PLURALS[(word ?? "").toLowerCase()] ?? null
}
