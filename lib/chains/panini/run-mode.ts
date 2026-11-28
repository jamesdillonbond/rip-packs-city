// Which kind of run the residential Panini runner should do (2026-10-03, Trevor chose "more runs").
//
// The walk refreshes ~290-370 editions a run against ~15.7k catalogue editions (~8-day rotation). The
// task moves from every 4 h to every 2 h, but every run also re-enumerates the sport grids first (~45
// min, measured 10-03) — so doubling FULL runs would add as much grid time as card time. Instead the
// runs alternate:
//   "full" — grids (discovery of new cards/products), the secondary pack grid and pack pages, then cards.
//   "walk" — cards only: priority (aged + held) and the stalest known editions, for the whole run.
// 2026-11-28 (Trevor): FULL only every 8 h — 2 AM, 10 AM and 6 PM PT; every other even hour (12, 4, 6,
// 8 AM; 12, 2, 4, 8, 10 PM PT) is WALK. Was: the 4-hourly slots (2, 6, 10 AM/PM PT) FULL. Expected (forecast, not yet measured):
// ~1,000 more editions priced a day (~14 %), so a full pass ~7 days instead of ~8; new cards, products
// and pack pages are discovered every 8 h instead of 4. A late start (a missed run caught up) at any
// odd hour is FULL. Revert: `return ptHour(at) % 4 === 0 ? "walk" : "full"`.
// `PANINI_RUN_MODE` = "full" | "walk" pins it (unset/"auto" = by the clock).

export type PaniniRunMode = "full" | "walk"

/** The America/Los_Angeles hour (0-23) of `at`. */
export function ptHour(at: Date): number {
  const h = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hourCycle: "h23" }).format(at)
  return Number(h) % 24
}

export function paniniRunMode(at: Date, override: string | undefined = process.env.PANINI_RUN_MODE): PaniniRunMode {
  if (override === "full" || override === "walk") return override
  const h = ptHour(at)
  if (h % 2 === 1) return "full"
  return (h + 6) % 8 === 0 ? "full" : "walk" // 2, 10, 18
}
