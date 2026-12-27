/**
 * Two cards, one number (2026-12-25). Pokémon reuses numbers from set to set: 017/159 is Floragato in Journey Together and
 * Calyrex in Crown Zenith. When the lookup answers with several cards, this looks for what else was read off the card that
 * tells them apart: its set code (often read, but with the Pokédex text between it and the number), its name, and the
 * year in the copyright line. No camera and no network here. Anything short of one clear answer is null, and the page asks: a question is better than a wrong card.
 */

import { certain, type StackCard } from "./scan-stack"

export type TiedCard = { single_id: string; game: string; name: string; set_name: string; set_code?: string | null; released_on?: string | null; set_match: boolean; fuzzy?: boolean }
/** foot: what was read around the card line. upper: what was read above it, where the name is ("" = not looked at). */
export type CardText = { foot: string; upper: string }

/** Groups that hold copies of another set's card: a stamp, a deck mark, a different back. They print that set's number and name. */
const REPRINT = /prize pack|trick or trade|battle academy|southeast asia|world championship|league & championship|deck exclusives|professor program|jumbo cards/i
/** Pokémon cards print their set code from Scarlet & Violet on. Before that, three capitals in the text are not a set. */
const CODES_FROM = "2023-03"

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
/** Letters a reader mixes up are made the same on both sides; spaces and marks go. */
const flat = (s: string) => plain(s).toLowerCase().replace(/[^a-z0-9]/g, "").replace(/[1il]/g, "l").replace(/0/g, "o").replace(/5/g, "s").replace(/8/g, "b")

/** "Ho-Oh - 019/191" → "Ho-Oh"; "Metapod (Poke Ball Pattern)" → "Metapod"; "Charizard ex" → "Charizard". */
const wholeName = (name: string) => name.replace(/\s*[([].*$/, "").replace(/\s+-\s+\S*\d.*$/, "").trim()
const baseName = (name: string) => wholeName(name).replace(/\s+(ex|EX|GX|V|VMAX|VSTAR|V-UNION|BREAK|LV\.X)$/, "").trim()

/** The fewest changes that turn `want` into some stretch of `text`. */
function nearest(want: string, text: string): number {
  let row = new Array<number>(text.length + 1).fill(0)
  for (let i = 1; i <= want.length; i++) {
    const next = [i]
    for (let j = 1; j <= text.length; j++) next[j] = Math.min(row[j - 1] + (want[i - 1] === text[j - 1] ? 0 : 1), row[j] + 1, next[j - 1] + 1)
    row = next
  }
  return Math.min(...row)
}

/** How many letters off this name is in what was read, or null when it is not there. A long name may have one or two wrong; a short one must stand as a word of its own. */
function reads(name: string, text: string): number | null {
  const want = flat(name)
  if (want.length < 3) return null
  // "MewV" is Mew V: the mark after a name is often read as part of it.
  if (want.length < 5) return plain(text).split(/[^A-Za-z0-9'’.-]+/).some((w) => flat(w.replace(/(ex|EX|GX|V|VMAX|VSTAR)$/, "")) === want) ? 0 : null
  const off = nearest(want, flat(text))
  return off <= (want.length < 7 ? 0 : want.length < 10 ? 1 : 2) ? off : null
}

/** The set codes among these cards that stand in the text by themselves: "JTG", "JTGEN", "SSPE 131/191", "HSSPEN" (H is the mark before it). */
function codesRead(cards: TiedCard[], text: string): Set<string> {
  const out = new Set<string>()
  for (const c of cards) {
    const code = c.set_code ?? ""
    // Japanese codes are mixed case with a digit ("sv1S", "s8b"), and the reader swaps 1/I, 5/S and 8/B: whole words only,
    // with the regulation mark after them at most ("s8bE").
    if (c.game === "pokemon_jp") {
      const want = flat(code)
      if (want.length >= 2 && text.split(/[^A-Za-z0-9+]+/).some((w) => flat(w) === want || flat(w.replace(/[D-K]$/, "")) === want)) out.add(code)
      continue
    }
    if (!/^[A-Z0-9]{3}$/.test(code) || !/[A-Z]/.test(code)) continue
    if (c.game === "pokemon" && !((c.released_on ?? "") >= CODES_FROM)) continue
    if (new RegExp(`(?<![A-Za-z0-9])[D-K]?${code}(?=\\s|$|[•.\\-]|[EeIa][NnMmHI]{0,2}(?![A-Za-z]))`).test(text)) out.add(code)
  }
  return out
}

/** The years in "©2025 Pokémon", with the letters small print is misread as. Right 257 times in 257 (test photos, 2026-12-25). */
function yearsRead(text: string): Set<string> {
  const out = new Set<string>()
  for (const m of text.matchAll(/2[0O]([0-9SZAOIl])([0-9SZAOIl])\s?[Pp][o0]k/g)) {
    out.add(`20${`${m[1]}${m[2]}`.replace(/S/g, "5").replace(/Z/g, "2").replace(/A/g, "4").replace(/O/g, "0").replace(/[Il]/g, "1")}`)
  }
  return out
}

/** The one card that fits everything read, or null: nothing told them apart, or two readings disagree. */
export function settle<T extends TiedCard>(cards: T[], text: CardText): string | null {
  if (cards.length < 2 || cards.some((c) => c.fuzzy)) return null
  const all = `${text.upper} ${text.foot}`.replace(/[Ee]?volves?\s*\.?\s*[Ff]rom\s*\S+/g, " ")

  // A name inside another candidate's name ("Mew" in "Mewtwo") says nothing once the longer one is there, and a name read
  // letter for letter beats one that is nearly there (Magnezone, one letter from Magneton).
  const hit = cards.flatMap((c) => { const name = flat(baseName(c.name)), off = reads(baseName(c.name), all); return off === null ? [] : [{ c, name, off }] })
  const outer = hit.filter((h) => !hit.some((o) => o.name.length > h.name.length && o.name.includes(h.name)))
  const best = Math.min(...outer.map((h) => h.off))
  const named = outer.filter((h) => h.off === best).map((h) => h.c)
  const codes = codesRead(cards, text.foot)
  const coded = codes.size === 1 ? cards.filter((c) => c.set_code != null && codes.has(c.set_code)) : []
  const years = yearsRead(text.foot)
  // A reprint carries the year of the card it copies, not of the group it is filed under.
  const dated = years.size === 1 ? cards.filter((c) => !REPRINT.test(c.set_name) && years.has((c.released_on ?? "").slice(0, 4))) : []

  let left = cards
  for (const say of [coded, named, dated]) {
    if (say.length === 0) continue
    const both = left.filter((c) => say.includes(c))
    if (both.length === 0) return null
    left = both
  }
  // The year alone is no answer: with one digit of the number misread, a wrong card from the right year fits it too.
  if (coded.length === 0 && named.length === 0) left = cards
  // The same card from its own set and from a stamped reprint: its own set, as when the set code is read.
  const own = left.filter((c) => !REPRINT.test(c.set_name))
  if (own.length > 0 && left.every((c) => flat(wholeName(c.name)) === flat(wholeName(own[0].name)))) left = own
  return left.length === 1 ? left[0].single_id : null
}

/**
 * Which of these cards was scanned, or null to ask. The name costs a second read, so it is looked for only when the card's
 * foot has not settled it and the cards have different names.
 */
export async function whichCard(cards: StackCard[], foot: string, readUpper: () => Promise<string>): Promise<string | null> {
  const soon = certain(cards) ?? settle(cards, { foot, upper: "" })
  if (soon || cards.length < 2 || cards.some((c) => c.fuzzy)) return soon
  if (new Set(cards.map((c) => flat(baseName(c.name)))).size < 2) return null
  return settle(cards, { foot, upper: await readUpper() })
}
