/**
 * Scanning a stack of cards (2026-12-24): hold them up one after another, or pick a handful of photos, then save them all
 * at once. This is the part with no camera and no network: when a card has really changed in front of the camera, which
 * match can be trusted without asking, and what is left to save.
 */

import { numberKey, parseCardText } from "./card-scan"

export type StackCard = {
  single_id: string
  game: string
  name: string
  set_name: string
  card_number: string | null
  image_url: string | null
  market_usd: number | null
  set_match: boolean
  set_code?: string | null
  released_on?: string | null
  fuzzy?: boolean
  printings?: string[] | null
}
export type StackItem = {
  key: string
  /** What was read, as shown: "SSP EN 122/191". */
  line: string
  cards: StackCard[]
  /** The card it is; null until the collector says which. */
  picked: string | null
  /** The card the scanner chose by itself, if it did. */
  auto?: string | null
  printing: string | null
  /** The collector was asked which printing and said they are not sure. Unset = not answered yet. */
  unsure?: boolean
  quantity: number
  /** Copies already on the profile, so a second try saves only the rest. */
  saved: number
  error?: string
}

/** Holds what the camera has been seeing, so one card in view counts once. */
export type Sight = { inView: string | null; seen: string | null; times: number; blank: number }
export const NOTHING_SEEN: Sight = { inView: null, seen: null, times: 0, blank: 0 }
/** The same line this many reads running before it counts: one read can slip, two rarely slip the same way. */
export const AGREE = 2
/** Reads with no card in them before the same card shown again is another copy. */
export const GONE = 2

/** The same card in view, read with or without its set code ("SSP EN 122/191", then "122/191"). */
export function sameCard(a: string, b: string): boolean {
  if (a === b) return true
  const x = parseCardText(a)[0], y = parseCardText(b)[0]
  if (!x || !y || numberKey(x.number) !== numberKey(y.number)) return false
  return !x.setCode || !y.setCode || x.setCode === y.setCode
}

/** One more read from the camera ("" = no card line in it). found = a card to add now. */
export function look(s: Sight, line: string): { sight: Sight; found: string | null } {
  if (!line) {
    const blank = s.blank + 1
    return { sight: blank >= GONE ? { ...NOTHING_SEEN, blank } : { ...s, seen: null, times: 0, blank }, found: null }
  }
  if (s.inView && sameCard(s.inView, line)) return { sight: { ...s, seen: null, times: 0, blank: 0 }, found: null }
  const times = s.seen && sameCard(s.seen, line) ? s.times + 1 : 1
  // Of two agreeing reads, the one that names its set says more.
  const best = times > 1 && s.seen && s.seen.length > line.length ? s.seen : line
  if (times >= AGREE) return { sight: { inView: best, seen: null, times: 0, blank: 0 }, found: best }
  return { sight: { ...s, seen: best, times, blank: 0 }, found: null }
}

/** The card, when there is nothing to ask: one exact match, or the only one from the set the card names. */
export function certain(cards: StackCard[]): string | null {
  if (cards.length === 0 || cards.some((c) => c.fuzzy)) return null
  if (cards.length === 1) return cards[0].single_id
  const ofSet = cards.filter((c) => c.set_match)
  return ofSet.length === 1 ? ofSet[0].single_id : null
}

/**
 * picked: the card the scanner settled on, null to ask. Newest first. Another copy of a card that needed no asking raises its count. One that did need asking is a new line: the
 * second Luffy with that number can be a different picture. So is another copy of a card that comes several ways: one can
 * be the reverse holo.
 */
export function addToStack(items: StackItem[], line: string, cards: StackCard[], key: string, picked: string | null = certain(cards)): StackItem[] {
  const only = cards.find((c) => c.single_id === picked)?.printings
  const printing = only?.length === 1 ? only[0] : null
  const have = picked && (only?.length ?? 0) <= 1 ? items.find((i) => i.picked === picked && i.auto === picked && i.printing === printing) : undefined
  if (have) return [{ ...have, quantity: Math.min(999, have.quantity + 1), error: undefined }, ...items.filter((i) => i !== have)]
  return [{ key, line, cards, picked, auto: picked, printing, quantity: 1, saved: 0 }, ...items]
}

export const leftToSave = (i: StackItem) => (i.picked ? Math.max(0, i.quantity - i.saved) : 0)
/** The printings still to choose from: the card comes several ways, none of it is saved, and nobody has said which it is. */
export function printingsToAsk(i: StackItem): string[] {
  if (!i.picked || i.printing || i.unsure || i.saved > 0) return []
  const p = i.cards.find((c) => c.single_id === i.picked)?.printings ?? []
  return p.length > 1 ? p : []
}
/** One answer for every line still waiting. null = not sure. A card that does not come that way keeps waiting. */
export const answerAll = (items: StackItem[], printing: string | null): StackItem[] =>
  items.map((i) => {
    const p = printingsToAsk(i)
    if (p.length === 0 || (printing != null && !p.includes(printing))) return i
    return { ...i, printing, unsure: printing == null }
  })
export const toAsk = (items: StackItem[]) => items.filter((i) => !i.picked).length

/** A stack kept for this tab, read back. Anything that is not a stack is an empty one. */
export function readStack(raw: string | null): StackItem[] {
  try {
    const v: unknown = JSON.parse(raw ?? "[]")
    if (!Array.isArray(v)) return []
    return v.filter((i): i is StackItem =>
      !!i && typeof i.key === "string" && typeof i.line === "string" && Array.isArray(i.cards) && i.cards.length > 0 && Number.isInteger(i.quantity) && i.quantity > 0 && Number.isInteger(i.saved)
      && (i.picked === null || i.cards.some((c: StackCard) => c?.single_id === i.picked)))
  } catch {
    return []
  }
}
