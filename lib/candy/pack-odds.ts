// lib/candy/pack-odds.ts
//
// Which sealed pack a Candy card comes from, and how often (2026-12-24): the card page's "Found in These Packs".
// A count, not a guess: copies minted ÷ packs made, and only where the pack's contents are known AND the minted cards
// add up to them exactly. Pure and client-safe. Three kinds of pack:
//
//   · 2026 Base, All-Star Game, Postseason: Candy published the count and size (lib/candy/pack-pull-model.ts).
//   · 2026 Gold Series: 216 packs in six themes of 36. The theme is on the pack, not on the card; what ties them is the
//     mint. Read on chain 12-24: one Rare of each of the 36 players carries one of six "Created" times, six players to
//     each, and five themes' packs carry the same time to the second as their six players (5 Tool is the one left over).
//     Every player has 25 + 10 + 1 = 36 copies, one for each pack of the theme.
//   · DC3 Super Power Packs: Candy says three comics a pack (blog.candy.io, "Intro to DC Collectible Comics & Super
//     Power Packs"), so packs = comics ÷ 3. The packs seen on chain say "/5000", and 15,000 comics ÷ 3 agrees.
//
// NOT here: older MLB packs (no published contents; 2022 Hall of Fame was checked and its cards do not add up to its two
// pack sizes), and "Series Superman" (11,690 comics do not divide by three).

import { CANDY_PACK_SPECS } from "@/lib/candy/pack-pull-model"

export interface CandyCardPack {
  name: string
  setSlug: string
  packs: number
  slots: number
  /** What Candy charged; null when it went to auction or no price was recorded. */
  priceUsd: number | null
  /** Average copies of this card in one pack. */
  perPack: number
}

interface Spec { name: string; setSlug: string; packs: number; slots: number; priceUsd: number | null }

/** 2,500 packs of ten made the set's 25,000 regular cards; the 375 Rainbows are the 15 % bonus card (candy_pack_ev_model). */
const BASE_2026: Spec = { setSlug: "2026-mlb-base-series-icons", name: "2026 MLB Base Series ICONs", packs: 2500, slots: 10, priceUsd: 10 }

const GOLD_SET = "2026-mlb-gold-series-icons"
/** Theme → its six players, as the player part of the card's key (`gold26:<player>-<printing>`). */
export const GOLD_THEMES: Readonly<Record<string, readonly string[]>> = {
  Power: ["freddie-freeman", "juan-soto", "kyle-schwarber", "manny-machado", "shohei-ohtani", "vladimir-guerrero-jr"],
  "Next Gen": ["elly-de-la-cruz", "gunnar-henderson", "jackson-chourio", "james-wood", "junior-caminero", "pete-crow-armstrong"],
  Rookies: ["jj-wetherholt", "kevin-mcgonigle", "konnor-griffin", "munetaka-murakami", "nolan-mclean", "samuel-basallo"],
  Aces: ["cam-schlittler", "cristopher-snchez", "jacob-misiorowski", "paul-skenes", "tarik-skubal", "yoshinobu-yamamoto"],
  "5 Tool": ["bobby-witt-jr", "corbin-carroll", "fernando-tatis-jr", "jos-ramrez", "mike-trout", "sal-stewart"],
  "Award Winners": ["aaron-judge", "bryce-harper", "julio-rodrguez", "mookie-betts", "ronald-acua-jr", "yordan-lvarez"],
}

const DC3_PREFIX = "dc3-super-power-packs-"
/** Slug after the prefix → packs made (comics ÷ 3). `not` = a sixth comic the packs do not account for. */
const DC3: Readonly<Record<string, { title: string; packs: number; not?: number }>> = {
  "nightwing-legacy-300": { title: "Nightwing Legacy #300", packs: 5000 },
  "series-1-crisis-on-infinite-earths": { title: "Series 1 Crisis on Infinite Earths", packs: 5000 },
  "series-2-crisis-on-infinite-earths": { title: "Series 2 Crisis on Infinite Earths", packs: 5000 },
  "series-3-crisis-on-infinite-earths": { title: "Series 3 Crisis on Infinite Earths", packs: 5000 },
  "series-absolute-power": { title: "Series Absolute Power", packs: 5000 },
  "series-aquaman": { title: "Series Aquaman", packs: 5000 },
  "series-batman-year-two": { title: "Series Batman: Year Two", packs: 5000 },
  "series-gotham-city-sirens": { title: "Series Gotham City Sirens", packs: 5000 },
  "series-jla-the-nail": { title: "Series JLA: The Nail", packs: 5000 },
  "series-justice-league-vs-suicide-squad": { title: "Series Justice League vs. Suicide Squad", packs: 5000, not: 181 },
  "series-sweater-weather": { title: "Series Sweater Weather", packs: 5000 },
  "series-titans-beast-world": { title: "Series Titans: Beast World", packs: 5000, not: 152 },
  "series-batman": { title: "Series Batman", packs: 2329 },
  "series-dawn-of-dc": { title: "Series Dawn of DC", packs: 2389 },
  "series-dawn-of-dc-2": { title: "Series Dawn of DC 2", packs: 1054 },
  "series-knight-terrors": { title: "Series Knight Terrors", packs: 9684 },
  "series-villains": { title: "Series Villains", packs: 1479 },
}

/** An insert set with its own page that ships only inside another set's pack. */
const INSERT_SET_PACK: Readonly<Record<string, string>> = { "2026-mlb-award-winners": "2026-mlb-postseason-icons" }

function specFor(setSlug: string, supply: number, cardKey: string | null): Spec | null {
  if (setSlug === GOLD_SET) {
    const key = cardKey?.startsWith("gold26:") ? cardKey.slice(7) : null
    const theme = key ? Object.keys(GOLD_THEMES).find((t) => GOLD_THEMES[t].some((p) => key.startsWith(`${p}-`))) : undefined
    return theme ? { name: `2026 MLB Gold Series: ${theme}`, setSlug, packs: 36, slots: 6, priceUsd: null } : null
  }
  if (setSlug.startsWith(DC3_PREFIX)) {
    const p = DC3[setSlug.slice(DC3_PREFIX.length)]
    return p && p.not !== supply ? { name: `DC3 Super Power Packs: ${p.title}`, setSlug, packs: p.packs, slots: 3, priceUsd: null } : null
  }
  const slug = INSERT_SET_PACK[setSlug] ?? setSlug
  return [BASE_2026, ...CANDY_PACK_SPECS].find((s) => s.setSlug === slug) ?? null
}

/** null = RPC cannot say which pack holds this card, or how often. */
export function candyCardPack(setSlug: string | null, supply: number | null, cardKey: string | null = null): CandyCardPack | null {
  if (!setSlug || supply === null || !(supply > 0)) return null
  const spec = specFor(setSlug, supply, cardKey)
  if (!spec || supply >= spec.packs * spec.slots) return null
  return { name: spec.name, setSlug: spec.setSlug, packs: spec.packs, slots: spec.slots, priceUsd: spec.priceUsd, perPack: supply / spec.packs }
}
