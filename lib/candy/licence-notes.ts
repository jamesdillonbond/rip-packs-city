// lib/candy/licence-notes.ts
//
// Where Candy's licence for a brand stands, when it changes the reading of a brand page (2026-12-11).
// Shown on /candy-mlb/property/<slug> and handed to the concierge, so neither implies new releases are coming
// for a brand Candy no longer licenses.
//
// ⛔ A note here is a CLAIM WITH A SOURCE. Add one only from something Candy said (its CEO, its blog, a press
// release), name the source and the month, and never infer a licence's end from a quiet release calendar.
//
// DC (Trevor approved the note, "Do it all", 12-11 7:26 PM PT): Candy CEO Tad Smith told TokenPost in
// December 2026 that Candy's DC Comics licence "ended recently" and that it keeps offering the comics already
// minted. The May 2026 acquisition release still listed DC among the licences Smith's company took on, so the
// end falls between May and December 2026 — the note says "has ended", never a date.

export interface CandyLicenceNote {
  /** One sentence a collector reads on the brand page. */
  text: string
  /** Where it comes from, in words (rendered beside the note). */
  source: string
  sourceUrl: string
  /** Month the source said it, "YYYY-MM". */
  asOf: string
}

export const CANDY_LICENCE_NOTES: Readonly<Record<string, CandyLicenceNote>> = {
  dc: {
    text: "Candy's DC Comics licence has ended, so no new DC releases are coming. The comics already minted stay on the chain and keep trading.",
    source: "Candy CEO Tad Smith, TokenPost, December 2026",
    sourceUrl: "https://www.tokenpost.com/news/business/69443",
    asOf: "2026-12",
  },
}

export function candyLicenceNote(propertySlug: string | null | undefined): CandyLicenceNote | null {
  if (!propertySlug) return null
  return Object.prototype.hasOwnProperty.call(CANDY_LICENCE_NOTES, propertySlug) ? CANDY_LICENCE_NOTES[propertySlug] : null
}
