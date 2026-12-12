// lib/ufc-fight-card.ts
//
// UFC Strike "Fight Card" (2026-12-11): the next UFC card (or the one that started in the last 30 hours) with,
// for every fighter on it, how many UFC Strike editions RPC holds of them and the cheapest live Aptos ask.
// Source: public.get_ufc_fight_card() (migration 20261212003000) over ESPN's scoreboard lane, read by
// /api/ufc/fight-card with the service role.
//
// WHY: UFC Strike now runs on the UFC calendar (a free pick'em every event), so in fight week a collector's
// question is "who on this card do I own, and what does one of them cost?" — answered from data RPC already
// keeps, in one panel on /ufc/overview.
//
// THREE STATES (CLAUDE.md "Honesty"): a failed read is the route's 5xx and the panel says it couldn't load;
// `card: null` from a successful read means ESPN lists no card in the window (the panel renders nothing, a
// quiet week is not an error); a card with bouts renders them. A malformed payload is treated as a failed read,
// never as an empty card.

export type UfcFightCardFighter = {
  name: string
  winner: boolean | null
  rpcName: string | null
  editions: number
  editionsListed: number
  minAskUsd: number | null
  cheapestEditionKey: string | null
  cheapestSetName: string | null
  topFmvUsd: number | null
  topFmvEditionKey: string | null
  topFmvSetName: string | null
  /** UFC record coming INTO this card (ESPN; get_ufc_fight_card v2, 20261212032902). null = not in the payload. */
  ufcFights: number | null
  ufcWins: number | null
  ufcLosses: number | null
}

export type UfcFightCardBout = {
  competitionId: string
  rounds: number | null
  weightClass: string | null
  completed: boolean
  endPeriod: number | null
  endClock: string | null
  fighters: [UfcFightCardFighter, UfcFightCardFighter]
}

export type UfcFightCard = {
  eventId: string
  eventName: string
  eventAt: string | null
  cardReadAt: string | null
  bouts: UfcFightCardBout[]
}

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null)

function parseFighter(raw: unknown): UfcFightCardFighter | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  const name = str(r.name)
  if (!name) return null
  const editions = num(r.editions)
  if (editions == null || editions < 0) return null
  return {
    name,
    winner: typeof r.winner === "boolean" ? r.winner : null,
    rpcName: str(r.rpc_name),
    editions,
    editionsListed: num(r.editions_listed) ?? 0,
    minAskUsd: num(r.min_ask_usd),
    cheapestEditionKey: str(r.cheapest_edition_key),
    cheapestSetName: str(r.cheapest_set_name),
    topFmvUsd: num(r.top_fmv_usd),
    topFmvEditionKey: str(r.top_fmv_edition_key),
    topFmvSetName: str(r.top_fmv_set_name),
    ufcFights: num(r.ufc_fights),
    ufcWins: num(r.ufc_wins),
    ufcLosses: num(r.ufc_losses),
  }
}

/**
 * The RPC's jsonb → a typed card. `null` in → `{ ok: true, card: null }` (no card in the window).
 * Anything malformed → `{ ok: false }`: a shape we cannot read is a failed read, never "no fights".
 */
export function parseUfcFightCard(raw: unknown): { ok: true; card: UfcFightCard | null } | { ok: false } {
  if (raw == null) return { ok: true, card: null }
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false }
  const r = raw as Record<string, unknown>
  const eventId = str(r.event_id)
  const eventName = str(r.event_name)
  if (!eventId || !eventName || !Array.isArray(r.bouts)) return { ok: false }
  const bouts: UfcFightCardBout[] = []
  for (const b of r.bouts) {
    if (!b || typeof b !== "object") return { ok: false }
    const br = b as Record<string, unknown>
    const fighters = Array.isArray(br.fighters) ? br.fighters.map(parseFighter) : []
    if (fighters.length !== 2 || fighters.some((f) => f == null)) return { ok: false }
    const competitionId = str(br.competition_id)
    if (!competitionId) return { ok: false }
    bouts.push({
      competitionId,
      rounds: num(br.rounds),
      weightClass: str(br.weight_class),
      completed: br.completed === true,
      endPeriod: num(br.end_period),
      endClock: str(br.end_clock),
      fighters: fighters as [UfcFightCardFighter, UfcFightCardFighter],
    })
  }
  return { ok: true, card: { eventId, eventName, eventAt: str(r.event_at), cardReadAt: str(r.card_read_at), bouts } }
}

/** A finished bout's winner, or null (not finished, a draw / no contest, or ESPN names none). */
export function boutWinner(b: UfcFightCardBout): UfcFightCardFighter | null {
  if (!b.completed) return null
  const w = b.fighters.filter((f) => f.winner === true)
  return w.length === 1 ? w[0] : null
}

/** Fighters on the card with at least one UFC Strike edition. */
export function fightersWithMoments(card: UfcFightCard): number {
  return card.bouts.reduce((n, b) => n + b.fighters.filter((f) => f.editions > 0).length, 0)
}

/**
 * "Sat, Dec 12 · 2:00 PM PST" in the viewer's own zone (the panel renders only after a client fetch, so there is
 * no server/client mismatch to avoid — the Fast Break slate's reason for ET does not apply). `timeZone` is for tests.
 */
export function fightCardWhen(iso: string | null, timeZone?: string): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return null
  const day = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone })
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZoneName: "short", timeZone })
  return `${day} · ${time}`
}

/**
 * A fighter name as a comparable key — the TS twin of public.ufc_name_key(): accents folded, "." and apostrophes
 * dropped, every other non-alphanumeric run a single space ("José Aldo" = "Jose Aldo", "T.J. Dillashaw" = "TJ Dillashaw").
 */
export function ufcNameKey(name: string | null | undefined): string {
  return (name ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[.'’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

/** The name keys of the card's fighters who have UFC Strike editions (the sniper's "on this card" filter). */
export function cardFighterKeys(card: UfcFightCard): Set<string> {
  const keys = new Set<string>()
  for (const b of card.bouts) for (const f of b.fighters) if (f.editions > 0) keys.add(ufcNameKey(f.rpcName ?? f.name))
  return keys
}

/** Short event label for a chip: "UFC 335" from "UFC 335: Oliveira vs. Lopes"; the whole name when there is no colon. */
export function fightCardShortName(eventName: string): string {
  const i = eventName.indexOf(":")
  return (i > 0 ? eventName.slice(0, i) : eventName).trim()
}

/**
 * "UFC 25–11–1" (third number = draws and no contests), "UFC debut" for 0 fights, or null when the payload does
 * not carry a record or it is inconsistent (a record we cannot read is not shown, never shown as 0–0).
 */
export function fighterRecordLine(f: Pick<UfcFightCardFighter, "ufcFights" | "ufcWins" | "ufcLosses">): string | null {
  const { ufcFights: n, ufcWins: w, ufcLosses: l } = f
  if (n == null || w == null || l == null || n < 0 || w < 0 || l < 0 || w + l > n) return null
  if (n === 0) return "UFC debut"
  const other = n - w - l
  return `UFC ${w}–${l}${other > 0 ? `–${other}` : ""}`
}
