// lib/chains/panini/discovery-sports.ts
//
// Which marketplace sport grids the Panini runner scans for new products. The list was hand-typed, and a drop under a
// sport nobody had typed was invisible until someone noticed: The Rolling Stones ("Entertainment", 11-08), the NWSL
// ("Womens Soccer", 0 cards two days after a sellout, 11-22), Combat Anthology ("Combat", found 2026-12-24, three days
// after its drop). Each time RPC already KNEW the sport: the runner opens the drop's pack page a week early and stores
// Panini's own word for it in panini_pack_state.sport. So the list is now the hand-typed base plus every sport a pack
// page has named. Pure; the route does the read.

/** At most this many grids beyond the base: each costs up to ~4 minutes of a full run. */
export const PANINI_EXTRA_SPORT_CAP = 4

const fold = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim()
/** "WOMENS SOCCER" → "Womens Soccer", the spelling the marketplace filter was verified with. Acronyms stay as typed. */
const title = (s: string) => {
  const t = s.replace(/\s+/g, " ").trim()
  return /^(WWE|UFC|PFL|NBA|NFL|MLB|NHL)$/i.test(t) ? t.toUpperCase() : t.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase())
}

export function discoverySportsWithPacks(base: readonly string[], packSports: readonly unknown[], cap = PANINI_EXTRA_SPORT_CAP): { sports: string[]; added: string[] } {
  const known = new Set(base.map(fold))
  const added: string[] = []
  for (const raw of packSports) {
    // Letters, spaces and a few joiners only: this goes into a marketplace URL.
    if (typeof raw !== "string" || !/^[a-z][a-z '&-]{1,30}$/i.test(raw.trim())) continue
    const k = fold(raw)
    if (known.has(k) || added.length >= cap) continue
    known.add(k)
    added.push(title(raw))
  }
  return { sports: [...base, ...added], added }
}
