/** ["NFL All Day", "Disney Pinnacle", "UFC Strike"] → "NFL All Day, Disney Pinnacle and UFC Strike". */
export function nameList(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
}

/** Under an account total whose locked All Day Moments Dapper would not show us (lib/wallet-search/account-read.ts). */
export const LOCKED_ALL_DAY_NOTE = "Locked NFL All Day Moments couldn’t be checked, so this may be missing some."
