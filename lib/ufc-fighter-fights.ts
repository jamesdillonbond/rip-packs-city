// lib/ufc-fighter-fights.ts
//
// UFC Strike fighter page "UFC Fights" (2026-12-11): the fighter's UFC record, the next bout on the card
// (when ESPN lists one) and the last completed UFC bouts. Source: public.get_ufc_fighter_fights(player_id)
// (migration 20261212024424) over ESPN's UFC scoreboard lane, read server-side with the service role.
//
// WHY: Recent Games exists for Top Shot / All Day / Candy / Golazos / Panini; UFC had nothing — a fighter page
// could not say who this fighter fights next or how the last fights went, the questions a UFC collector asks.
//
// FOUR STATES (CLAUDE.md "Honesty"): a failed read → the section says it couldn't load; status `unmatched` /
// `ambiguous` → no section (an absence is not a claim; two ESPN athletes behind one name are never merged);
// `ok` with no completed fights and no next bout → no section; otherwise the record and rows.
// A malformed payload is a failed read, never "no fights".

export type UfcFightResult = "W" | "L" | "D/NC"

export type UfcFighterFight = {
  eventName: string
  eventDate: string // YYYY-MM-DD, US Eastern (ESPN's card date)
  opponentName: string | null
  weightClass: string | null
  result: UfcFightResult
  endPeriod: number | null
  endClock: string | null
  /** The fighter's UFC Strike Moment from this fight, when one exists (v2, 20261212034722). */
  momentEditionKey: string | null
  momentSetName: string | null
}

/** A UFC bout of this fighter that has a UFC Strike Moment (v2). */
export type UfcMomentFight = {
  eventName: string
  eventDate: string
  opponentName: string | null
  result: UfcFightResult
  momentEditionKey: string
  momentSetName: string | null
  moments: number
}

export type UfcFighterNext = {
  eventName: string
  eventAt: string
  opponentName: string | null
  weightClass: string | null
  rounds: number | null
}

export type UfcFighterFights = {
  athleteName: string | null
  fights: number
  wins: number
  losses: number
  next: UfcFighterNext | null
  recent: UfcFighterFight[]
  /** Every UFC bout with a Moment, newest first (≤ 20). [] when the payload predates v2. */
  momentFights: UfcMomentFight[]
}

export type UfcFighterFightsParse =
  | { ok: true; status: "ok"; data: UfcFighterFights }
  | { ok: true; status: "unmatched" | "ambiguous" | "none" }
  | { ok: false }

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null)

function parseFight(raw: unknown): UfcFighterFight | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  const eventName = str(r.event_name)
  const eventDate = str(r.event_date)
  const result = r.result
  if (!eventName || !eventDate || (result !== "W" && result !== "L" && result !== "D/NC")) return null
  return {
    eventName,
    eventDate,
    opponentName: str(r.opponent_name),
    weightClass: str(r.weight_class),
    result,
    endPeriod: num(r.end_period),
    endClock: str(r.end_clock),
    momentEditionKey: str(r.moment_edition_key),
    momentSetName: str(r.moment_set_name),
  }
}

function parseMomentFight(raw: unknown): UfcMomentFight | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  const eventName = str(r.event_name)
  const eventDate = str(r.event_date)
  const key = str(r.moment_edition_key)
  const result = r.result
  if (!eventName || !eventDate || !key || (result !== "W" && result !== "L" && result !== "D/NC")) return null
  return { eventName, eventDate, opponentName: str(r.opponent_name), result, momentEditionKey: key, momentSetName: str(r.moment_set_name), moments: num(r.moments) ?? 1 }
}

/** The RPC's jsonb → typed. `null` (no such UFC fighter) → status `none`. Anything malformed → `{ ok: false }`. */
export function parseUfcFighterFights(raw: unknown): UfcFighterFightsParse {
  if (raw == null) return { ok: true, status: "none" }
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false }
  const r = raw as Record<string, unknown>
  if (r.status === "unmatched" || r.status === "ambiguous") return { ok: true, status: r.status }
  if (r.status !== "ok") return { ok: false }
  const fights = num(r.fights)
  const wins = num(r.wins)
  const losses = num(r.losses)
  if (fights == null || wins == null || losses == null || fights < 0 || wins + losses > fights) return { ok: false }
  if (!Array.isArray(r.recent)) return { ok: false }
  const recent: UfcFighterFight[] = []
  for (const f of r.recent) {
    const p = parseFight(f)
    if (!p) return { ok: false }
    recent.push(p)
  }
  const momentFights: UfcMomentFight[] = []
  if (r.moment_fights != null) {
    if (!Array.isArray(r.moment_fights)) return { ok: false }
    for (const f of r.moment_fights) {
      const p = parseMomentFight(f)
      if (!p) return { ok: false }
      momentFights.push(p)
    }
  }
  let next: UfcFighterNext | null = null
  if (r.next != null) {
    const n = r.next as Record<string, unknown>
    const eventName = str(n.event_name)
    const eventAt = str(n.event_at)
    if (!eventName || !eventAt) return { ok: false }
    next = { eventName, eventAt, opponentName: str(n.opponent_name), weightClass: str(n.weight_class), rounds: num(n.rounds) }
  }
  return { ok: true, status: "ok", data: { athleteName: str(r.athlete_name), fights, wins, losses, next, recent, momentFights } }
}

/** "25–11" or "25–11–1" (the third number counts draws and no contests together, as ESPN does not split them here). */
export function ufcRecordLine(d: Pick<UfcFighterFights, "fights" | "wins" | "losses">): string {
  const other = d.fights - d.wins - d.losses
  return other > 0 ? `${d.wins}–${d.losses}–${other}` : `${d.wins}–${d.losses}`
}

/** "R1 4:12" when ESPN gives the finish, else null (a decision ends in the last round at 5:00). */
export function ufcFinishLine(f: Pick<UfcFighterFight, "endPeriod" | "endClock">): string | null {
  if (f.endPeriod == null) return null
  return f.endClock ? `R${f.endPeriod} ${f.endClock}` : `R${f.endPeriod}`
}

/** A card date ("2026-12-12") → "Dec 12, 2026". Deterministic (no clock, no viewer zone). */
export function ufcFightDate(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`)
  return Number.isNaN(d.getTime()) ? ymd : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
}

/** The next bout's ISO start → its card date in US Eastern (ESPN's convention), "Dec 12, 2026". */
export function ufcNextFightDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" })
}
