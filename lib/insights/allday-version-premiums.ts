// lib/insights/allday-version-premiums.ts
//
// NFL All Day Version Premiums (2026-12-11) — Top Shot's Parallel Premiums, brought to All Day from REAL SALES.
// All Day's versions of a play (a Rare /300 beside a Legendary /30; parallels /299 · /50 · /25) are separate
// numeric editions sharing play_id_onchain inside one on-chain set. get_allday_version_premiums (migration
// 20261212032739) prices each scarcer version by the median of its sales over 180 days against the median of the
// WIDEST version's sales; both sides need 3 sales. Realized prices, so no FMV confidence is involved — and since
// All Day's catalogue closed on 2026-05-13 these ladders are final.
//
// HONESTY: a failed read THROWS (the page renders "couldn't load", the API a 503); a row missing a key or a
// price is dropped, never coerced to 0. The per-comparison summary is a median over the qualifying rows only.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

export const ALLDAY_VERSION_PREMIUMS_DAYS = 180
export const ALLDAY_VERSION_PREMIUMS_MIN_SALES = 3

export const ALLDAY_VERSION_PREMIUMS_METHOD =
  "A version is one NFL All Day edition of a play; the versions of a play share its on-chain play and set (a Rare /300 beside a Legendary /30, or parallels /299 · /50 · /25). Each scarcer version is priced by the median of its own sales in the last 180 days against the median of the widest-mint version's sales over the same days. Both need at least 3 sales; versions that do not qualify are left out, never shown as 1×. These are prices that were paid, not estimates."

export interface AllDayVersionPremiumRow {
  edition_id: string
  external_id: string
  player_name: string | null
  team_name: string | null
  set_name: string | null
  tier: string | null
  circulation: number
  thumbnail_url: string | null
  version_sales: number
  version_median_usd: number
  widest_external_id: string
  widest_tier: string | null
  widest_circulation: number
  widest_sales: number
  widest_median_usd: number
  premium_mult: number
}

export interface AllDayVersionPremiumSummary {
  /** e.g. "/25 vs /299" or "Legendary /30 vs Rare /300". */
  label: string
  rows: number
  median_mult: number
}

export interface AllDayVersionPremiumsPayload {
  rows: AllDayVersionPremiumRow[]
  summary: AllDayVersionPremiumSummary[]
  fetchedAt: string | null
}

export const EMPTY_ALLDAY_VERSION_PREMIUMS: AllDayVersionPremiumsPayload = { rows: [], summary: [], fetchedAt: null }

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec => (v && typeof v === "object" ? (v as Rec) : {})
function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}
function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null
}

/** One DB row → a board row, or null when a key, mint or price is missing (never coerced to 0). */
export function toAllDayVersionPremiumRow(raw: unknown): AllDayVersionPremiumRow | null {
  const r = rec(raw)
  const edition_id = str(r.edition_id)
  const external_id = str(r.external_id)
  const widest_external_id = str(r.widest_external_id)
  const circulation = num(r.circulation)
  const widest_circulation = num(r.widest_circulation)
  const version_sales = num(r.version_sales)
  const widest_sales = num(r.widest_sales)
  const version_median_usd = num(r.version_median_usd)
  const widest_median_usd = num(r.widest_median_usd)
  const premium_mult = num(r.premium_mult)
  if (
    !edition_id || !external_id || !widest_external_id || circulation == null || widest_circulation == null ||
    version_sales == null || widest_sales == null || version_median_usd == null || widest_median_usd == null ||
    premium_mult == null || widest_median_usd <= 0
  ) return null
  return {
    edition_id, external_id, player_name: str(r.player_name), team_name: str(r.team_name), set_name: str(r.set_name),
    tier: str(r.tier), circulation, thumbnail_url: str(r.thumbnail_url), version_sales, version_median_usd,
    widest_external_id, widest_tier: str(r.widest_tier), widest_circulation, widest_sales, widest_median_usd, premium_mult,
  }
}

function titleTier(t: string | null): string {
  if (!t) return ""
  const s = t.trim().toLowerCase()
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : ""
}

/** "/25 vs /299" when both sides share a tier, else "Legendary /30 vs Rare /300". */
export function comparisonLabel(r: Pick<AllDayVersionPremiumRow, "tier" | "circulation" | "widest_tier" | "widest_circulation">): string {
  const a = titleTier(r.tier)
  const b = titleTier(r.widest_tier)
  if (a && a === b) return `/${r.circulation} vs /${r.widest_circulation}`
  return `${a ? `${a} ` : ""}/${r.circulation} vs ${b ? `${b} ` : ""}/${r.widest_circulation}`
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Median multiple per comparison, for comparisons with at least `minRows` rows; most rows first. */
export function summarizeVersionPremiums(rows: AllDayVersionPremiumRow[], minRows = 3): AllDayVersionPremiumSummary[] {
  const by = new Map<string, number[]>()
  for (const r of rows) {
    const k = comparisonLabel(r)
    const list = by.get(k) ?? []
    list.push(r.premium_mult)
    by.set(k, list)
  }
  return [...by.entries()]
    .filter(([, xs]) => xs.length >= minRows)
    .map(([label, xs]) => ({ label, rows: xs.length, median_mult: Math.round(median(xs) * 100) / 100 }))
    .sort((a, b) => b.rows - a.rows || b.median_mult - a.median_mult)
}

/** The whole board (a few dozen rows), highest premium first. Throws on a failed read. */
export async function fetchAllDayVersionPremiums(db: Db): Promise<AllDayVersionPremiumsPayload> {
  const fetchedAt = new Date().toISOString()
  const { data, error } = await db.rpc("get_allday_version_premiums", {
    p_days: ALLDAY_VERSION_PREMIUMS_DAYS,
    p_min_sales: ALLDAY_VERSION_PREMIUMS_MIN_SALES,
  })
  if (error) throw new Error(`get_allday_version_premiums: ${error.message}`)
  if (!Array.isArray(data)) throw new Error("get_allday_version_premiums: no rows array")
  const rows = (data as unknown[]).map(toAllDayVersionPremiumRow).filter((r): r is AllDayVersionPremiumRow => r !== null)
  rows.sort((a, b) => b.premium_mult - a.premium_mult || a.external_id.localeCompare(b.external_id))
  return { rows, summary: summarizeVersionPremiums(rows), fetchedAt }
}
