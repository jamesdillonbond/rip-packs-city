// lib/allday/big-weeks-href.ts
//
// The link into /insights/allday-big-weeks. Its own file because the player page imports it: the board's module also holds
// the board's database reads, and a server page must not be able to reach those unbounded.

/** The board opened on the week of a game, filtered to one player (any day of the week names it). */
export function bigWeeksHref(gameDate: string, player: string): string {
  return `/insights/allday-big-weeks?week=${encodeURIComponent(gameDate)}&player=${encodeURIComponent(player)}`
}

/** The board's latest week, filtered to one team ("KC"). */
export function bigWeeksTeamHref(abbreviation: string): string {
  return `/insights/allday-big-weeks?player=${encodeURIComponent(abbreviation)}`
}
