// lib/candy/pack-odds.ts
//
// Which sealed pack a Candy card comes from, and how often (2026-12-24): the card page's "Found in These Packs".
// A count, not a guess: copies minted ÷ packs made, for the packs whose size and contents Candy published and whose
// minted cards add up to them (lib/candy/pack-pull-model.ts). Pure and client-safe.
//
// NOT here, on purpose: the Gold Series. Its 216 packs come in six themes and RPC has not tied each player to a theme,
// so copies ÷ 216 would name odds no real pack has. Older packs have no published contents.

import { CANDY_PACK_SPECS } from "@/lib/candy/pack-pull-model"

export interface CandyCardPack {
  name: string
  setSlug: string
  packs: number
  slots: number
  priceUsd: number
  /** Average copies of this card in one pack. */
  perPack: number
}

/** 2,500 packs of ten made the set's 25,000 regular cards; the 375 Rainbows are the 15 % bonus card (candy_pack_ev_model). */
const BASE_2026 = {
  setSlug: "2026-mlb-base-series-icons",
  name: "2026 MLB Base Series ICONs",
  packs: 2500,
  slots: 10,
  priceUsd: 10,
} as const

/** null = RPC cannot say which pack holds this card, or how often. */
export function candyCardPack(setSlug: string | null, supply: number | null, insertSetSlugs: Readonly<Record<string, string>> = INSERT_SET_PACK): CandyCardPack | null {
  if (!setSlug || supply === null || !(supply > 0)) return null
  const packSlug = insertSetSlugs[setSlug] ?? setSlug
  const spec = [BASE_2026, ...CANDY_PACK_SPECS].find((s) => s.setSlug === packSlug)
  if (!spec || supply >= spec.packs * spec.slots) return null
  return { name: spec.name, setSlug: spec.setSlug, packs: spec.packs, slots: spec.slots, priceUsd: spec.priceUsd, perPack: supply / spec.packs }
}

/** An insert set with its own page that ships only inside another set's pack. */
const INSERT_SET_PACK: Readonly<Record<string, string>> = { "2026-mlb-award-winners": "2026-mlb-postseason-icons" }
