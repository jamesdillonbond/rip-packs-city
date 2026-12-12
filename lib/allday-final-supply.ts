// lib/allday-final-supply.ts
//
// NFL All Day is a CLOSED catalogue. Dapper ended primary issuance on 2026-05-13
// (blog.nflallday.com/posts/nfl-all-day-changes; the 2026-09-11 update confirms the
// marketplace stays open). RPC's own catalogue agrees: 0 All Day editions created
// after 2026-05-13 (6,190 editions, read 2026-12-11 PT).
//
// What that means for supply, and what this copy may claim:
//   · minted counts are final — nothing new is minted;
//   · burns can only shrink them;
//   · Moments still SEALED IN PACKS are already minted — they reach collectors as
//     packs are opened (~500 opens a month in Oct–Nov 2026), so collector-held can
//     still rise. Never say "collector-held can only fall".
//
// One source for the date and the wording: the Market Cap tile (overview + every
// entity page) and the concierge read it from here.

export const ALLDAY_ISSUANCE_ENDED_ISO = "2026-05-13"
export const ALLDAY_ISSUANCE_ENDED_LABEL = "May 13, 2026"

/** The All Day collection's slugs in both vocabularies. */
export function isAllDaySlug(slug: string | null | undefined): boolean {
  return slug === "nfl_all_day" || slug === "nfl-all-day"
}

/** One sentence for the Market Cap tile's footnote on every All Day grain. */
export const ALLDAY_FINAL_SUPPLY_NOTE =
  `Supply is final: Dapper stopped issuing NFL All Day Moments on ${ALLDAY_ISSUANCE_ENDED_LABEL}, so minted counts no longer grow and burns only shrink them. ` +
  `Issuer-held All Day Moments are the ones still sealed in packs; they reach collectors as packs are opened.`

/** The concierge's common-question line. */
export const ALLDAY_FINAL_SUPPLY_CONCIERGE =
  `NFL All Day is a closed catalogue: Dapper stopped issuing new All Day Moments on ${ALLDAY_ISSUANCE_ENDED_LABEL} and the marketplace stays open, so every edition's minted supply is final and only burns reduce it. ` +
  `Never promise, predict or describe an upcoming All Day drop or new All Day pack from Dapper; existing sealed packs can still be bought and opened. ` +
  `Dapper has said it is working on a next NFL product but has announced nothing concrete — say that, never speculate on its date or shape.`
