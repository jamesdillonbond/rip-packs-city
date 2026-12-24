// lib/panini/challenges.ts — Panini's collecting challenges (2026-12-24): the runner's payload → rows, the stored
// read → types, and the sums the page shows. Pure: no I/O, client-safe.
//
// A Panini challenge asks a collector to HOLD one of each required card when its timer ends; Panini then mints them
// the reward card. Honesty rules:
//  - cost to finish = the lowest ask confirmed in 7 days on each card still needed. Cards with none are COUNTED as
//    not for sale, never priced, and a challenge with any cannot be finished from the market today;
//  - a challenge whose card list was not read whole has no cost at all;
//  - what a username holds is a floor unless RPC has read that collector's profile.

const PSKU = /^packcard-\d+(_\d+){2,4}$/
const MEDIA = /^https:\/\/assets\.paniniamerica\.net\/[A-Za-z0-9_./-]+$/

export interface PaniniChallengeRow {
  challenge_id: number
  title: string
  step: number | null
  steps: number | null
  cards_required: number
  ends_at: string
  reward_media_url: string | null
  /** null = the list was not read whole this time; the stored one is left alone. */
  cards: string[] | null
}

const int = (v: unknown, max: number): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= max ? v : null)

/** body.challenges → rows. A row that does not hold together is dropped and counted, never repaired. */
export function parseChallengePayload(body: unknown): { rows: PaniniChallengeRow[]; rejected: number } {
  const raw = body && typeof body === "object" && Array.isArray((body as { rows?: unknown }).rows) ? (body as { rows: unknown[] }).rows : []
  const rows: PaniniChallengeRow[] = []
  let rejected = 0
  for (const x of raw.slice(0, 200)) {
    const r = (x ?? {}) as Record<string, unknown>
    const id = int(r.id, 10_000_000)
    const required = int(r.cards_required, 300)
    const title = typeof r.title === "string" ? r.title.trim().slice(0, 200) : ""
    const ends = typeof r.ends_at === "string" ? Date.parse(r.ends_at) : NaN
    if (!id || !required || !title || !Number.isFinite(ends) || rows.some((y) => y.challenge_id === id)) { rejected++; continue }
    const cards = Array.isArray(r.cards) ? [...new Set(r.cards.filter((c): c is string => typeof c === "string" && PSKU.test(c)))] : null
    rows.push({
      challenge_id: id,
      title,
      step: int(r.step, 99),
      steps: int(r.steps, 99),
      cards_required: required,
      ends_at: new Date(ends).toISOString(),
      reward_media_url: typeof r.reward_media_url === "string" && MEDIA.test(r.reward_media_url) ? r.reward_media_url : null,
      cards: cards && cards.length === required ? cards : null,
    })
  }
  return { rows, rejected }
}

// ── The stored read ────────────────────────────────────────────────────────────────────────────────────

export interface PaniniChallengeCard {
  external_id: string
  player_name: string | null
  set_name: string | null
  parallel: string | null
  mint_cap: number | null
  thumbnail_url: string | null
  product_name: string | null
  fmv_usd: number | null
  low_ask_usd: number | null
  /** Copies the username holds; null when no username was asked for. */
  owned: number | null
}
export interface PaniniChallenge {
  id: number
  title: string
  step: number | null
  steps: number | null
  cards_required: number
  ends_at: string
  cards: PaniniChallengeCard[]
}
export interface PaniniChallengesRead {
  /** When RPC last read Panini's challenges; null = never. */
  read_at: string | null
  username: string | null
  source: "profile" | "seen" | null
  username_seen: boolean | null
  challenges: PaniniChallenge[]
}

const num = (v: unknown): number | null => { if (v === null || v === undefined || v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null }
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null)

/** The RPC's answer → the read; null when it is not one (a failed read, never "no challenges"). */
export function toChallengesRead(json: unknown): PaniniChallengesRead | null {
  const j = json as Record<string, unknown> | null
  if (!j || typeof j !== "object" || !Array.isArray(j.challenges)) return null
  const challenges: PaniniChallenge[] = []
  for (const x of j.challenges as Record<string, unknown>[]) {
    const id = num(x?.id), required = num(x?.cards_required), title = str(x?.title), ends = str(x?.ends_at)
    if (!id || !required || !title || !ends || !Array.isArray(x.cards)) return null
    challenges.push({
      id, title, step: num(x.step), steps: num(x.steps), cards_required: required, ends_at: ends,
      cards: (x.cards as Record<string, unknown>[]).map((c) => ({
        external_id: String(c.external_id), player_name: str(c.player_name), set_name: str(c.set_name), parallel: str(c.parallel),
        mint_cap: num(c.mint_cap), thumbnail_url: str(c.thumbnail_url), product_name: str(c.product_name),
        fmv_usd: num(c.fmv_usd), low_ask_usd: num(c.low_ask_usd), owned: num(c.owned),
      })),
    })
  }
  return {
    read_at: str(j.read_at), username: str(j.username),
    source: j.source === "profile" || j.source === "seen" ? j.source : null,
    username_seen: typeof j.username_seen === "boolean" ? j.username_seen : null, challenges,
  }
}

export interface ChallengeCost {
  /** False = the card list was not read whole, so nothing below is a statement about the challenge. */
  known: boolean
  have: number | null
  need: number
  /** Sum of the lowest asks on needed cards that have one. */
  cost: number
  notForSale: number
  complete: boolean
}
export function challengeCost(c: PaniniChallenge): ChallengeCost {
  const known = c.cards.length === c.cards_required
  const asked = c.cards.some((k) => k.owned !== null)
  const needed = c.cards.filter((k) => !(k.owned !== null && k.owned > 0))
  const priced = needed.filter((k) => k.low_ask_usd !== null && k.low_ask_usd > 0)
  return {
    known,
    have: known && asked ? c.cards.length - needed.length : null,
    need: needed.length,
    cost: Math.round(priced.reduce((s, k) => s + (k.low_ask_usd as number), 0) * 100) / 100,
    notForSale: needed.length - priced.length,
    complete: known && asked && needed.length === 0,
  }
}

/** "2026 Panini NFT Prizm WNBA - Rainbow - Lime Green - Gabriela Jaquez" → the product, and the reward. */
export function challengeNames(title: string): { product: string; reward: string } {
  const short = title.replace(/\bPanini NFT\s+/i, "").replace(/\s+/g, " ").trim()
  const i = short.indexOf(" - ")
  return i < 0 ? { product: "", reward: short } : { product: short.slice(0, i), reward: short.slice(i + 3).replace(/ - /g, " · ") }
}

/** A read older than this is not "live now": full scans run every 8 hours, so 30 h is three missed in a row. */
export const CHALLENGES_STALE_MS = 30 * 3_600_000
export function challengesAreStale(readAt: string | null, now: number): boolean {
  const t = readAt ? Date.parse(readAt) : NaN
  return !Number.isFinite(t) || now - t > CHALLENGES_STALE_MS
}
