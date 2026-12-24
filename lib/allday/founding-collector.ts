// lib/allday/founding-collector.ts
//
// NFL All Day Founding Collector on RPC profiles (2026-12-24). Dapper gives the badge to anyone who held an All Day Moment
// on May 13, 2026, the day issuance ended. RPC shows it only where its own records PROVE it (migration 20261224163556);
// "no proof" is not "did not qualify", so nothing is ever said about a profile without one.

export type Founding = { proven: true; since: string | null } | { proven: false }

/** null for anything that is not the route's answer (a failed read), never `proven: false`. */
export function parseFounding(raw: unknown): Founding | null {
  if (!raw || typeof raw !== "object") return null
  const o = raw as { proven?: unknown; since?: unknown }
  if (o.proven === false) return { proven: false }
  if (o.proven !== true) return null
  const since = typeof o.since === "string" && !Number.isNaN(Date.parse(o.since)) ? o.since : null
  return { proven: true, since }
}

/** The proof rows of the profile's own wallets → the answer: any row is proof; `since` is the earliest arrival on record. */
export function foundingFromRows(rows: Array<{ first_arrival_at?: unknown }>): Founding {
  if (rows.length === 0) return { proven: false }
  const dates = rows
    .map((r) => (typeof r.first_arrival_at === "string" ? r.first_arrival_at : ""))
    .filter((d) => !Number.isNaN(Date.parse(d)))
    .sort((x, y) => Date.parse(x) - Date.parse(y))
  return { proven: true, since: dates[0] ?? null }
}

/** "Dec 2021" in Pacific Time, or null. */
export function foundingSince(since: string | null): string | null {
  return since ? new Date(since).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "America/Los_Angeles" }) : null
}
