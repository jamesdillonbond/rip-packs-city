/**
 * Card scan — read the printed set code + card number off a trading card (2026-12-22, Trevor: "I really like the
 * 'scan your cards to claim them into your profile' type of approach").
 *
 * The scanner never recognises artwork: every game it covers prints a short identity line, and that line plus the
 * TCGCSV catalogue is enough to name the card (or a handful of candidates the person taps by picture):
 *   Pokémon   "SSP EN 122/191"  (older cards print only "122/191" — number-only candidates)   tcg_singles.set_code SSP
 *   Pokémon Japan "s8b E 036/184", "G sv1S 019/078 C"  (the regulation mark is before or after the code)
 *   One Piece "OP01-002"        (the number carries its set)
 *   Lorcana   "158/204 • EN • 1" (the trailing 1 is the set number = TCGCSV abbreviation)
 *   Riftbound "OGN • 001/298"
 * The text comes from the on-device reader (text-reader.ts; the photo never leaves the phone) or from typing; this module
 * only parses it.
 * Pure — no network.
 */

export type ScanGame = "pokemon" | "pokemon_jp" | "one_piece" | "lorcana" | "riftbound"
/** Japanese Pokémon is a game of its own: its sets reuse English numbers (019/078 is in both), so "any game" leaves it out
 *  unless the card's own Japanese set code was read. */
export const SCAN_GAMES: readonly ScanGame[] = ["pokemon", "pokemon_jp", "one_piece", "lorcana", "riftbound"]

export type ScanCandidate = {
  game: ScanGame | null // null = any game
  setCode: string | null
  number: string // as it should match tcg_singles.card_number (normalised by numberKey on both sides)
  how: "one_piece" | "set_en" | "lorcana" | "set_code" | "special" | "number_only" | "slash_guess"
}

/** OCR digit confusions, applied only inside digit positions. */
function digits(s: string): string {
  return s.replace(/[Oo]/g, "0").replace(/[Il|!]/g, "1").replace(/[Ss]/g, "5").replace(/[B]/g, "8").replace(/[Z]/g, "2")
}

/** The normalisation tcg_singles.number_key applies (keep these two in step). */
export function numberKey(n: string): string {
  return n.replace(/ /g, "").toLowerCase().replace(/(^|\/|-)0+([0-9])/g, "$1$2")
}

const D = "[0-9OoIl|!SB]"

/**
 * Parse OCR or typed text into match candidates, most specific first, de-duplicated. Up to 6.
 * A game hint drops candidates of other games (number-only ones stay, as that game).
 */
export function parseCardText(raw: string, gameHint?: ScanGame | null): ScanCandidate[] {
  const text = ` ${String(raw ?? "").replace(/[\u2022\u00b7\u2219]/g, "•").replace(/\s+/g, " ").trim()} `
  const out: ScanCandidate[] = []
  const push = (c: ScanCandidate) => {
    if (gameHint && c.game && c.game !== gameHint) return
    const cc = { ...c, game: c.game ?? gameHint ?? null }
    if (!out.some((o) => o.game === cc.game && o.setCode === cc.setCode && numberKey(o.number) === numberKey(cc.number))) out.push(cc)
  }

  // Pokémon Japan: s8b E 036/184, sv1S 019/078. No English card prints a code with a digit in it beside its number, so this
  // is read whatever game is picked. With Japan picked, codes with no digit (svK) and digits read as letters (svIS) count too.
  // The code never runs into the number's digits: "M037/159" is an English mark stuck to 037/159 (2 of 768 test reads).
  const jpNumber = `\\s*[•.\\-]?\\s*(?:[D-K]\\s*)?(${D}{1,3})\\s*/\\s*(${D}{2,3})(?![0-9])`
  for (const m of text.matchAll(new RegExp(`(?<![A-Za-z0-9])((?:SV|SM|XY|BW|CP|S|M)[1-9][0-9]?(?![0-9OoIl|!])[A-Z+]{0,2})${jpNumber}`, "gi"))) {
    const code = m[1].toUpperCase()
    const number = `${digits(m[2])}/${digits(m[3])}`
    push({ game: "pokemon_jp", setCode: code, number, how: "set_code" })
    // The regulation mark run into the code ("s8bE"): the code without it is tried next.
    if (/[D-K]$/.test(code)) push({ game: "pokemon_jp", setCode: code.slice(0, -1), number, how: "set_code" })
  }
  if (gameHint === "pokemon_jp") {
    for (const m of text.matchAll(new RegExp(`(?<![A-Za-z0-9])((?:SV|SM|XY|BW|CP|S|M)[A-Z]{1,3})${jpNumber}`, "gi"))) {
      const code = m[1].toUpperCase()
      const number = `${digits(m[2])}/${digits(m[3])}`
      push({ game: "pokemon_jp", setCode: code, number, how: "set_code" })
      const asDigit = code.replace(/^(SV|SM|XY|BW|CP|S|M)[IL]/, (_x, a: string) => `${a}1`).replace(/^(SV|SM|XY|BW|CP|S|M)O/, (_x, a: string) => `${a}0`)
      if (asDigit !== code) push({ game: "pokemon_jp", setCode: asDigit, number, how: "set_code" })
    }
  }
  // One Piece: OP01-002, ST10-001, EB02-061, PRB01-001, P-001. The rarity mark is printed right after the number, so a
  // read runs on ("OP02-105GO", "OP08-047R2"), and a word can run into it ("PiratesOP05-059"). The shape is enough.
  for (const m of text.matchAll(/((?:[O0]P|ST|EB|PRB)\s?[0-9OoIl]{2}|(?<![A-Za-z0-9])P)\s*-\s*([0-9OoIl|]{3})/gi)) {
    const prefix = m[1].toUpperCase().replace(/\s/g, "").replace(/^0P/, "OP").replace(/^(OP|ST|EB|PRB)(.+)$/, (_x, a: string, b: string) => a + digits(b))
    push({ game: "one_piece", setCode: null, number: `${prefix}-${digits(m[2])}`, how: "one_piece" })
  }
  // Lorcana promos: 25/P3 • EN • 10, 3/C2 • EN • 2. The catalogue files these under the promo set by the first number alone.
  for (const m of text.matchAll(new RegExp(`(?<![A-Za-z0-9/])(${D}{1,3})\\s*/\\s*[A-Z]{1,2}[0-9]{1,2}\\s*[•.\\-]?\\s*EN`, "g"))) {
    push({ game: "lorcana", setCode: "DLPC", number: String(Number(digits(m[1]))), how: "lorcana" })
  }
  // Lorcana: 158/204 • EN • 1
  for (const m of text.matchAll(new RegExp(`\\b(${D}{1,3})\\s*/\\s*(${D}{2,3})\\s*[•.\\-]?\\s*EN\\s*[•.\\-]?\\s*(${D}{1,2})\\b`, "g"))) {
    push({ game: "lorcana", setCode: String(Number(digits(m[3]))), number: `${digits(m[1])}/${digits(m[2])}`, how: "lorcana" })
  }
  // Pokémon (modern): SSP EN 122/191. The code and its small "EN" are one box, so they read as one word ("TEFEN159/162").
  for (const m of text.matchAll(new RegExp(`(?<![A-Za-z])([A-Z]{3})\\s*[Ee][NnMmH]\\s*(${D}{1,3})\\s*/\\s*(${D}{2,3})`, "g"))) {
    push({ game: "pokemon", setCode: m[1], number: `${digits(m[2])}/${digits(m[3])}`, how: "set_en" })
  }
  // Pokémon promos with no set total: SVP EN 045, MEP EN 012; and SM211, SWSH050, XY111, BW28, DP16, HGSS18.
  for (const m of text.matchAll(/(?<![A-Za-z])(SVP|MEP)\s*[Ee][NnMmH]\s*([0-9]{3})(?![0-9]?\s*\/)/g)) {
    push({ game: "pokemon", setCode: m[1], number: m[2], how: "set_en" })
  }
  for (const m of text.matchAll(/(?<![A-Za-z])(SWSH|HGSS|SM|XY|BW|DP)\s?([0-9]{2,3})(?![0-9]|\s*\/)/gi)) {
    push({ game: "pokemon", setCode: null, number: `${m[1].toUpperCase()}${m[2]}`, how: "special" })
  }
  // Pokémon special numbering: TG01/TG30, GG01/GG70, SV001/SV122, RC1/RC32
  for (const m of text.matchAll(/(TG|GG|SV|RC)\s*([0-9OoIl]{1,3})\s*\/\s*(TG|GG|SV|RC)\s*([0-9OoIl]{1,3})/gi)) {
    push({ game: "pokemon", setCode: null, number: `${m[1].toUpperCase()}${digits(m[2])}/${m[3].toUpperCase()}${digits(m[4])}`, how: "special" })
  }
  // A set code next to a number with no language mark: Riftbound "OGN • 001/298", "SFD • 232*/221", "RAD • 112a/167", or
  // a Pokémon line read without its EN.
  for (const m of text.matchAll(new RegExp(`(?<![A-Za-z])([A-Z]{3})\\s*[•.\\-]?\\s*(${D}{1,3})([ab*]?)\\s*/\\s*(${D}{2,3})`, "g"))) {
    push({ game: m[3] ? "riftbound" : null, setCode: m[1], number: `${digits(m[2])}${m[3]}/${digits(m[4])}`, how: "set_code" })
  }
  // Riftbound runes have no total: RAD • R02 • EN
  for (const m of text.matchAll(/(?<![A-Za-z])([A-Z]{3})\s*[•.\-]\s*(R[0-9]{2}[ab]?)(?![A-Za-z0-9])/g)) {
    push({ game: "riftbound", setCode: m[1], number: m[2], how: "set_code" })
  }
  // The slash read as 1, 7 or 0, where the words around it say what the line is: "681204-EN-6", "PREEN 1170131".
  if (!out.some((c) => c.setCode)) {
    for (const m of text.matchAll(/(?<![0-9/])([0-9]{1,3})[17]([0-9]{3})\s*[•.\-]\s*EN\s*[•.\-]\s*([0-9]{1,2})(?![0-9])/g)) {
      push({ game: "lorcana", setCode: String(Number(m[3])), number: `${m[1]}/${m[2]}`, how: "lorcana" })
    }
    for (const m of text.matchAll(/(?<![A-Za-z])([A-Z]{3})\s*[Ee][NnMmH]\s*([0-9]{3})[170]([0-9]{3})(?![0-9])/g)) {
      push({ game: "pokemon", setCode: m[1], number: `${m[2]}/${m[3]}`, how: "set_en" })
    }
  }
  // Number only (older Pokémon, or a set code the read missed): 122/191. Plain digits first, wherever they sit ("J033/034");
  // then letters that look like digits, in a word of their own.
  const numberOnly = [/(?<![0-9/])([0-9]{1,3})\s*\/\s*([0-9]{2,})/g, new RegExp(`(?<![A-Za-z0-9])(${D}{1,3})\\s*/\\s*(${D}{2,3})(?![0-9])`, "g")]
  for (const re of numberOnly) {
    for (const m of text.matchAll(re)) {
      const a = digits(m[1])
      // No set has a thousand cards: a fourth digit is the rarity dot or star read as one ("62/1240" for 62/124 ●).
      const b = digits(m[2]).slice(0, 3)
      if (!/^\d+$/.test(a) || !/^\d+$/.test(b) || Number(a) === 0 || Number(b) === 0) continue
      push({ game: null, setCode: null, number: `${a}/${b}`, how: "number_only" })
    }
  }
  // Last resort: a slash OCR'd as 7 or 1 ("0397182" for "039/182"), only when nothing above found a number.
  if (out.length === 0) {
    for (const m of text.matchAll(/(?<![0-9])([0-9]{3})[71]([0-9]{3})(?![0-9])/g)) {
      push({ game: null, setCode: null, number: `${m[1]}/${m[2]}`, how: "slash_guess" })
    }
  }
  return out.slice(0, 6)
}

/**
 * The identity line alone, out of everything read off a card. The reader returns rules text, artist and copyright too; only
 * this is shown to the collector and sent for the lookup. Reading it back gives the same first candidate. "" = no card number.
 */
export function cardLine(raw: string, gameHint?: ScanGame | null): string {
  const found = parseCardText(raw, gameHint)
  const say = (c: ScanCandidate) =>
    c.how === "set_en" ? `${c.setCode} EN ${c.number}`
      : c.how === "lorcana" ? (c.setCode === "DLPC" ? `${c.number}/P1 • EN` : `${c.number} • EN • ${c.setCode}`)
        : c.how === "set_code" ? `${c.setCode} • ${c.number}`
          : c.number
  // A line that names its set is the card. Bare numbers can be anything with a slash in it, so up to three are kept.
  if (found.length === 0) return ""
  return found[0].setCode || found[0].how === "one_piece" ? say(found[0]) : [...new Set(found.map(say))].slice(0, 3).join(" ")
}

/**
 * For one picture read from the foot up: has the card been found? A line that names its set (or a One Piece number) is the
 * card. A bare "62/124" is probably it, so two more rows are read first in case its set is printed just above.
 */
export function cardFound(gameHint?: ScanGame | null): (text: string) => boolean {
  let bare = 0
  return (text) => {
    const c = parseCardText(text, gameHint)[0]
    if (!c) return false
    return c.setCode != null || c.how === "one_piece" || ++bare > 2
  }
}

/**
 * Measured 2026-12-22 on real card images: OCR reads the card number right far more often than the set TOTAL
 * ("156/182" → "156/152", "170/182" → "170/752"). The total is a set size, so when an exact read matches nothing the
 * route retries the total's look-alike variants (at most two swaps from the confusion pairs below) and the catalogue
 * keeps only totals that exist. The numerator is never varied: a wrong numerator would be a different card in the
 * same set, which a picture check could miss. Up to 40 variants, the read itself excluded.
 */
const CONFUSABLE: Record<string, string> = { "0": "86", "1": "7", "2": "7", "3": "8", "5": "86", "6": "58", "7": "12", "8": "3560" }
export function confusableNumbers(number: string, max = 40): string[] {
  const m = number.match(/^(\d{1,3})\/(\d{2,3})$/)
  if (!m) return []
  const [, a, b] = m
  // A three-digit total can be a two-digit one with the rarity mark stuck to it ("14/830" for 14/83 ●), so that is first.
  const out = new Set<string>(b.length === 3 ? [`${a}/${b.slice(0, 2)}`] : [])
  const one = (s: string) => {
    const r: string[] = []
    for (let i = 0; i < s.length; i++) for (const c of CONFUSABLE[s[i]] ?? "") r.push(s.slice(0, i) + c + s.slice(i + 1))
    return r
  }
  for (const v1 of one(b)) {
    out.add(`${a}/${v1}`)
    for (const v2 of one(v1)) if (v2 !== b) out.add(`${a}/${v2}`)
  }
  out.delete(number)
  return [...out].slice(0, max)
}
