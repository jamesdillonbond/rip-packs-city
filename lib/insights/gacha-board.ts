// lib/insights/gacha-board.ts
//
// Shared read for the public /insights/gacha board (page + /api/public route).
//
// Vaulted-card GACHA machines (Courtyard's "Vending Machine" first; Collector Crypt, Beezie and Phygitals later) sell a
// random pull for a fixed price, show their own expected value and odds bands, and offer an instant SELL-BACK at a set
// share of their own card value. Most pulls are sold straight back. This board puts those numbers side by side:
//
//   • price, the platform's STATED EV (labelled as theirs — never RPC's), and the BUYBACK RATIO (Courtyard: 0.846 =
//     a 90 % offer less its 6 % fee);
//   • SELL-BACK RETURN = buyback ratio × stated EV ÷ price — what a ripper gets back, on average, by selling every pull
//     back. This is arithmetic on the platform's own numbers;
//   • the EV RANGE the published odds bands allow (Σ p·band low .. Σ p·band high) and whether the stated EV sits inside it;
//   • the CHANCE a pull is worth the price, from the bands (a range when a band straddles the price);
//   • pulls and spend (pulls × price) over 24 h / 30 d, from the platform's own pull counts.
//
// No RPC FMV yet (Phase 2: cert-matched comps) and no confidence. Source: public.v_insights_gacha_machines over
// public.gacha_machines, written every 15 min from Courtyard's public API (migration 20261214003645).

export type GachaRow = {
  platform: string
  machine_id: string
  title: string
  category: string | null
  category_title: string | null
  tier: string | null
  price_usd: number
  stated_ev_usd: number | null
  buyback_ratio: number | null
  stated_ev_pct: number | null
  sellback_return_pct: number | null
  sellback_cost_per_pull: number | null
  ev_low: number | null
  ev_high: number | null
  stated_ev_within_bands: boolean | null
  chance_at_price_low: number | null
  chance_at_price_high: number | null
  typical_min: number | null
  typical_max: number | null
  pulls_24h: number | null
  pulls_30d: number | null
  spend_24h_usd: number | null
  spend_30d_usd: number | null
  out_of_stock: boolean
  low_stock: boolean
  source_url: string
  top_card_fmv_usd: number | null
  cards_shown: number
  cards_gone_7d: number
  terms_changes_7d: number
  last_seen_at: string | null
}

export type GachaBand = { min: number; max: number; pct: number }
export type GachaCard = { collectible_id: string; grader: string | null; cert: string | null; title: string | null; platform_fmv_usd: number | null; listed: boolean; last_seen_at: string | null }
export type GachaMachineDetail = { row: GachaRow; bands: GachaBand[]; cards: GachaCard[]; gone: GachaCard[] }

export const GACHA_SORTS = ["sellback", "chance", "pulls", "price"] as const
export type GachaSort = (typeof GACHA_SORTS)[number]

export const GACHA_PLATFORM_LABEL: Record<string, string> = { courtyard: "Courtyard" }

const COLS = [
  "platform", "machine_id", "title", "category", "category_title", "tier", "price_usd", "stated_ev_usd", "buyback_ratio",
  "stated_ev_pct", "sellback_return_pct", "sellback_cost_per_pull", "ev_low", "ev_high", "stated_ev_within_bands",
  "chance_at_price_low", "chance_at_price_high", "typical_min", "typical_max", "pulls_24h", "pulls_30d",
  "spend_24h_usd", "spend_30d_usd", "out_of_stock", "low_stock", "source_url", "top_card_fmv_usd", "cards_shown",
  "cards_gone_7d", "terms_changes_7d", "last_seen_at",
].join(", ")

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null
}

/** A machine without a positive price is dropped, never rendered as a $0 pack. Missing platform figures stay null. */
export function normalizeGachaRow(raw: Record<string, unknown>): GachaRow | null {
  const price = num(raw.price_usd)
  const id = str(raw.machine_id)
  if (price == null || price <= 0 || !id) return null
  return {
    platform: str(raw.platform) ?? "courtyard",
    machine_id: id,
    title: str(raw.title) ?? id,
    category: str(raw.category),
    category_title: str(raw.category_title),
    tier: str(raw.tier),
    price_usd: price,
    stated_ev_usd: num(raw.stated_ev_usd),
    buyback_ratio: num(raw.buyback_ratio),
    stated_ev_pct: num(raw.stated_ev_pct),
    sellback_return_pct: num(raw.sellback_return_pct),
    sellback_cost_per_pull: num(raw.sellback_cost_per_pull),
    ev_low: num(raw.ev_low),
    ev_high: num(raw.ev_high),
    stated_ev_within_bands: typeof raw.stated_ev_within_bands === "boolean" ? raw.stated_ev_within_bands : null,
    chance_at_price_low: num(raw.chance_at_price_low),
    chance_at_price_high: num(raw.chance_at_price_high),
    typical_min: num(raw.typical_min),
    typical_max: num(raw.typical_max),
    pulls_24h: num(raw.pulls_24h),
    pulls_30d: num(raw.pulls_30d),
    spend_24h_usd: num(raw.spend_24h_usd),
    spend_30d_usd: num(raw.spend_30d_usd),
    out_of_stock: raw.out_of_stock === true,
    low_stock: raw.low_stock === true,
    source_url: str(raw.source_url) ?? "",
    top_card_fmv_usd: num(raw.top_card_fmv_usd),
    cards_shown: num(raw.cards_shown) ?? 0,
    cards_gone_7d: num(raw.cards_gone_7d) ?? 0,
    terms_changes_7d: num(raw.terms_changes_7d) ?? 0,
    last_seen_at: str(raw.last_seen_at),
  }
}

/** The platform's odds bands as published; a malformed band is skipped, never read as 0 %. */
export function parseGachaBands(odds: unknown): GachaBand[] {
  const buckets = odds && typeof odds === "object" ? (odds as { buckets?: unknown }).buckets : null
  if (!Array.isArray(buckets)) return []
  return buckets
    .map((b): GachaBand | null => {
      const o = (b ?? {}) as Record<string, unknown>
      const min = num(o.minValueUsd)
      const max = num(o.maxValueUsd)
      const pct = num(o.oddsPercent)
      return min == null || max == null || pct == null ? null : { min, max, pct }
    })
    .filter((b): b is GachaBand => b !== null)
    .sort((a, b) => a.min - b.min)
}

/** Sorts in place-free fashion; nulls always last, then a stable machine_id tiebreak. */
export function sortGachaRows(rows: GachaRow[], sort: GachaSort): GachaRow[] {
  const key = (r: GachaRow): number | null => {
    switch (sort) {
      case "chance":
        return r.chance_at_price_high
      case "pulls":
        return r.pulls_24h
      case "price":
        return -r.price_usd // cheapest first
      default:
        return r.sellback_return_pct
    }
  }
  return [...rows].sort((a, b) => {
    const ka = key(a)
    const kb = key(b)
    if (ka == null && kb == null) return a.machine_id.localeCompare(b.machine_id)
    if (ka == null) return 1
    if (kb == null) return -1
    if (kb !== ka) return kb - ka
    return a.machine_id.localeCompare(b.machine_id)
  })
}

export type GachaSummary = {
  machines: number
  sellbackMin: number | null
  sellbackMax: number | null
  statedMin: number | null
  statedMax: number | null
  spend24h: number | null
  spend30d: number | null
}

/** Board headline. Computed from the rows shown; a null figure stays null (never a fabricated 0). */
export function summarizeGacha(rows: GachaRow[]): GachaSummary {
  const vals = (f: (r: GachaRow) => number | null) => rows.map(f).filter((v): v is number => v != null)
  const sb = vals((r) => r.sellback_return_pct)
  const st = vals((r) => r.stated_ev_pct)
  const s24 = vals((r) => r.spend_24h_usd)
  const s30 = vals((r) => r.spend_30d_usd)
  return {
    machines: rows.length,
    sellbackMin: sb.length ? Math.min(...sb) : null,
    sellbackMax: sb.length ? Math.max(...sb) : null,
    statedMin: st.length ? Math.min(...st) : null,
    statedMax: st.length ? Math.max(...st) : null,
    spend24h: s24.length ? s24.reduce((a, b) => a + b, 0) : null,
    spend30d: s30.length ? s30.reduce((a, b) => a + b, 0) : null,
  }
}

type Res<T> = { data: T | null; error: { message?: string } | null }
type Q = {
  select: (cols: string) => Q
  eq: (col: string, value: string | boolean) => Q
  order: (col: string, opts: { ascending: boolean }) => Q
  limit: (n: number) => PromiseLike<Res<Array<Record<string, unknown>>>>
}
export type GachaBoardClient = { from: (t: string) => Q }

export function cleanGachaCategory(raw: string | null | undefined): string {
  return String(raw ?? "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 40)
}

export async function fetchGachaBoard(
  db: GachaBoardClient,
  opts: { platform?: string; category?: string | null; limit: number },
): Promise<{ data: GachaRow[] | null; error: { message?: string } | null }> {
  let q = db.from("v_insights_gacha_machines").select(COLS)
  if (opts.platform) q = q.eq("platform", opts.platform)
  const cat = cleanGachaCategory(opts.category)
  if (cat) q = q.eq("category", cat)
  const { data, error } = await q.order("price_usd", { ascending: true }).order("machine_id", { ascending: true }).limit(opts.limit)
  if (error) return { data: null, error }
  return { data: (data ?? []).map(normalizeGachaRow).filter((r): r is GachaRow => r !== null), error: null }
}

function normalizeCard(raw: Record<string, unknown>): GachaCard | null {
  const id = str(raw.collectible_id)
  if (!id) return null
  return {
    collectible_id: id,
    grader: str(raw.grader),
    cert: str(raw.cert),
    title: str(raw.title),
    platform_fmv_usd: num(raw.platform_fmv_usd),
    listed: raw.listed === true,
    last_seen_at: str(raw.last_seen_at),
  }
}

/** One machine: its row, its odds bands and its showcase cards (listed, plus those gone in the last 7 days). */
export async function fetchGachaMachine(
  db: GachaBoardClient,
  platform: string,
  machineId: string,
): Promise<{ data: GachaMachineDetail | null; error: { message?: string } | null; notFound?: boolean }> {
  const [rowRes, oddsRes, cardsRes] = await Promise.all([
    db.from("v_insights_gacha_machines").select(COLS).eq("platform", platform).eq("machine_id", machineId).order("machine_id", { ascending: true }).limit(1),
    db.from("gacha_machines").select("odds").eq("platform", platform).eq("machine_id", machineId).order("machine_id", { ascending: true }).limit(1),
    db.from("gacha_machine_cards").select("collectible_id, grader, cert, title, platform_fmv_usd, listed, last_seen_at").eq("platform", platform).eq("machine_id", machineId).order("platform_fmv_usd", { ascending: false }).limit(120),
  ])
  const err = rowRes.error ?? oddsRes.error ?? cardsRes.error
  if (err) return { data: null, error: err }
  const row = rowRes.data?.[0] ? normalizeGachaRow(rowRes.data[0]) : null
  if (!row) return { data: null, error: null, notFound: true }
  const cards = (cardsRes.data ?? []).map(normalizeCard).filter((c): c is GachaCard => c !== null)
  const weekAgo = Date.now() - 7 * 86_400_000
  return {
    data: {
      row,
      bands: parseGachaBands(oddsRes.data?.[0]?.odds),
      cards: cards.filter((c) => c.listed).slice(0, 12),
      gone: cards.filter((c) => !c.listed && c.last_seen_at != null && Date.parse(c.last_seen_at) > weekAgo).slice(0, 12),
    },
    error: null,
  }
}
