/** ["NFL All Day", "Disney Pinnacle", "UFC Strike"] → "NFL All Day, Disney Pinnacle and UFC Strike". */
export function nameList(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
}
