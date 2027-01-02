// lib/flow-items/read.ts
//
// Server reads for the item-grain pages (MFL, BALLERZ). Every read returns one of three
// states, never a fabricated value: { ok: false } (the read failed), { ok: true } with an
// empty list (read fine, nothing there), or { ok: true } with rows.

import { supabaseAdmin } from "@/lib/supabase"
// Every bounded read in this file is the LOGGED one: these readers hand a failure back as
// `{ ok: false }` and their callers do not log it (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead as boundedRead } from "@/lib/api/logged-bounded-read"
import { isPageBeyondTheEnd } from "@/lib/api/page-beyond-the-end"
import { sharedRead } from "@/lib/api/shared-read"
import { ageNow, type AgeNow } from "@/lib/flow-items/mfl-season"
import { BALLERZ_COLLECTION_ID, MFL_COLLECTION_ID, isTransferSale, type FlowItemKind } from "@/lib/flow-items/registry"
import { PLAYER_COMPS_STALE_CEILING_MS, PLAYER_COMPS_STORED_DAYS, readStoredPlayerComps, type StoredPlayerComps } from "@/lib/flow-items/player-comps-store"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as any

export type Read<T> = { ok: true; value: T } | { ok: false; error: string }

// ── Answers every MFL Player page shares (2027-01-01) ──────────────────────────────────────
// Each render asked for all three again, 76,500 requests a day apiece. None is about the Player: a season turns every
// few weeks, the listings walk finishes about once a day, and the rating tally is a stored table. lib/api/shared-read.ts
// keeps a good answer only; an empty or failed read is asked again by the next page.
export const MFL_SHARED_TTL_MS = 10 * 60_000
/** Shorter: the pages print this time beside listings read at that moment. An old stamp can only understate how fresh they are. */
export const MFL_WALK_TTL_MS = 5 * 60_000

const mflLastAgeTurn = () =>
  sharedRead("mfl-last-age-turn", MFL_SHARED_TTL_MS, () => boundedRead(db.rpc("get_mfl_last_age_turn", { p_min_players: 200 }), "flow-items/mfl-last-age-turn"), (d) => typeof d === "string")

const mflListingsWalk = () =>
  sharedRead(
    "mfl-listings-walk",
    MFL_WALK_TTL_MS,
    () => boundedRead(db.from("mfl_open_listings_cache").select("walk_finished_at").order("walk_finished_at", { ascending: false }).limit(1), "flow-items/mfl-listings-cache-walk"),
    (d) => Array.isArray(d) && typeof d[0]?.walk_finished_at === "string",
  )

/** One key per rating: a whole number from 0 to 100, or it is asked directly. */
const mflRatingRarity = (overall: number) => {
  const ask = () => boundedRead(db.rpc("get_mfl_rating_rarity", { p_overall: overall }), "flow-items/mfl-rating-rarity")
  if (!Number.isInteger(overall) || overall < 0 || overall > 100) return ask()
  return sharedRead(`mfl-rating-rarity:${overall}`, MFL_SHARED_TTL_MS, ask, (d) => d !== null && typeof d === "object" && Number((d as Record<string, unknown>).players_read) > 0)
}

// A counted range past the end is an empty page, not a failed read: lib/api/page-beyond-the-end.ts.
export { isPageBeyondTheEnd }

export function collectionIdForSlug(urlSlug: string): string | null {
  if (urlSlug === "mfl") return MFL_COLLECTION_ID
  if (urlSlug === "ballerz") return BALLERZ_COLLECTION_ID
  return null
}

export interface KindStats {
  sales: number
  volume_usd: number
  buyers: number
  primary_sales: number
  primary_volume_usd: number
  last_sale_at: string | null
  /** Secondary sales priced ≤ TRANSFER_MAX_USD (wallet-to-wallet moves): NOT in sales / volume_usd / buyers. Absent on a pre-12-06 function. */
  transfers?: number
}

export interface ItemOverview {
  days: number
  byKind: Partial<Record<FlowItemKind, KindStats>>
  buyers: number
  lastSaleAt: string | null
  firstSaleAt: string | null
}

export async function readItemOverview(collectionId: string, days = 30): Promise<Read<ItemOverview>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_flow_item_overview", { p_collection_id: collectionId, p_days: days }), "flow-items/overview")
    if (error || !data || typeof data !== "object") return { ok: false, error: String(error?.message ?? "no data") }
    const d = data as Record<string, unknown>
    return {
      ok: true,
      value: {
        days: Number(d.days),
        byKind: (d.by_kind ?? {}) as ItemOverview["byKind"],
        buyers: Number(d.buyers ?? 0),
        lastSaleAt: (d.last_sale_at as string | null) ?? null,
        firstSaleAt: (d.first_sale_at as string | null) ?? null,
      },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface CompRow {
  overall: number
  position_group: string | null
  sales: number
  median_usd: number
  p25_usd: number
  p75_usd: number
  last_sale_at: string
  mean_usd: number
  p10_usd: number
  p90_usd: number
}

export async function readCompLadder(days = 30, timeoutMs?: number): Promise<Read<CompRow[]>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_comp_ladder", { p_days: days }), "flow-items/comp-ladder", timeoutMs)
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    return {
      ok: true,
      value: (data as Array<Record<string, unknown>>).map((r) => ({
        overall: Number(r.overall),
        position_group: (r.position_group as string | null) ?? null,
        sales: Number(r.sales),
        median_usd: Number(r.median_usd),
        p25_usd: Number(r.p25_usd),
        p75_usd: Number(r.p75_usd),
        last_sale_at: String(r.last_sale_at),
        mean_usd: Number(r.mean_usd),
        p10_usd: Number(r.p10_usd),
        p90_usd: Number(r.p90_usd),
      })),
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

// ── MFL Clubs by division (2026-11-28, 20261129034500) ──────────────────────────────────────
export interface ClubRow {
  division: number
  sales: number
  median_usd: number
  p25_usd: number
  p75_usd: number
  mean_usd: number
  last_sale_at: string
}

export async function readClubLadder(days = 30): Promise<Read<ClubRow[]>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_club_ladder", { p_days: days }), "flow-items/club-ladder")
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    return {
      ok: true,
      value: (data as Array<Record<string, unknown>>).map((r) => ({
        division: Number(r.division),
        sales: Number(r.sales),
        median_usd: Number(r.median_usd),
        p25_usd: Number(r.p25_usd),
        p75_usd: Number(r.p75_usd),
        mean_usd: Number(r.mean_usd),
        last_sale_at: String(r.last_sale_at),
      })),
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** A Club gets a TYPICAL price (its division's median) only with this many comparable sales. */
export const CLUB_TYPICAL_MIN_SALES = 20

export type ClubValue =
  | { kind: "typical"; division: number; median_usd: number; p25_usd: number; p75_usd: number; mean_usd: number; sales: number }
  | { kind: "range"; division: number; p25_usd: number; p75_usd: number; mean_usd: number; sales: number }

/**
 * Pure: what a Club of a division sells for. ⚠ Backtest (walk-forward Aug 1 → Nov 28 2026,
 * sales ≥ $1 — Division 1–3 are mostly $0.01 transfers): with ≥ 20 comparable sales the
 * division median was within ±25 % of the sale 90 % of the time (978 sales), so it is shown as
 * the TYPICAL price; with 3–19 it was 46–64 %, so only the range (middle half) is shown, with
 * no 8-in-10 claim; under COMP_MIN_SALES, null ("no comparable sales").
 */
export function clubValueFor(ladder: ClubRow[], division: number | null): ClubValue | null {
  if (division === null) return null
  const r = ladder.find((x) => x.division === division)
  if (!r || r.sales < COMP_MIN_SALES) return null
  return r.sales >= CLUB_TYPICAL_MIN_SALES
    ? { kind: "typical", division, median_usd: r.median_usd, p25_usd: r.p25_usd, p75_usd: r.p75_usd, mean_usd: r.mean_usd, sales: r.sales }
    : { kind: "range", division, p25_usd: r.p25_usd, p75_usd: r.p75_usd, mean_usd: r.mean_usd, sales: r.sales }
}

/** Comparable sales are a value only with this many sales in the bucket. */
export const COMP_MIN_SALES = 3

/**
 * The "8 in 10 sold between p10 and p90" sentence is stated only with this many comparable sales.
 * Walk-forward 2026-12-06 (sales of the last 14 days, each priced from the 30 days before it,
 * transfers left out): p10–p90 caught 40–47 % of sales with 3–5 comparables, 58–62 % with 6–9,
 * 70–73 % with 10–19 and 77–81 % with 20+. Below this the page shows the middle half only — a
 * description of the sales, not a claim about the next one.
 */
export const COMP_CLAIM_MIN_SALES = 20

export interface CompValue {
  median_usd: number
  p25_usd: number
  p75_usd: number
  p10_usd: number
  p90_usd: number
  /** Average of the comparable sales — used ONLY to sum a squad (see below), never shown per Player. */
  mean_usd: number
  sales: number
  /** "rating_and_age" (2026-12-06) = recently pulled Players of the same rating and age-at-mint band (get_mfl_fresh_age_ladder). */
  basis: "rating_and_position" | "rating" | "rating_and_age"
  /** Set by compValueForPlayer: true = priced from recently PULLED Players only (see FRESH_DAYS). */
  fresh?: boolean
  /** Set by ageAdjusted: the multiplier (< 1) applied to the range for the Player's current age. */
  ageMultiplier?: number
}

/**
 * Pure: the comparable sales for a Player — recent secondary sales of Players with the same
 * rating AND position group; failing that, the same rating across groups (the bucket with the
 * most sales); null when neither has COMP_MIN_SALES sales ("no comparable sales").
 *
 * ⚠ HOW TO SHOW IT (backtest 2026-11-28, walk-forward on August 2026, 20261129000500): the
 * median is within ±25 % of the sale only 27.7 % of the time, so a Player gets a RANGE —
 * p25–p75 caught 55.7 % of sales, p10–p90 78.7 % — never a single price. A SQUAD total sums
 * `mean_usd` (0.959 of realised in aggregate; a sum of medians read 0.648).
 */
export function compValueFor(ladder: CompRow[], overall: number | null, group: string | null): CompValue | null {
  if (overall === null) return null
  const same = ladder.filter((r) => r.overall === overall)
  const pick = (r: CompRow, sales: number, basis: CompValue["basis"]): CompValue => ({
    median_usd: r.median_usd, p25_usd: r.p25_usd, p75_usd: r.p75_usd, p10_usd: r.p10_usd, p90_usd: r.p90_usd, mean_usd: r.mean_usd, sales, basis,
  })
  const exact = same.find((r) => r.position_group === group && group !== null)
  if (exact && exact.sales >= COMP_MIN_SALES) return pick(exact, exact.sales, "rating_and_position")
  const total = same.reduce((a, r) => a + r.sales, 0)
  if (total < COMP_MIN_SALES) return null
  const biggest = [...same].sort((a, b) => b.sales - a.sales)[0]
  return pick(biggest, total, "rating")
}

// ── Fresh pulls (2026-11-29, 20261129203000) ─────────────────────────────────────────────────
/**
 * A Player delivered from a Pack within this many days is a FRESH pull. Fresh pulls sold for a
 * median 2.0–3.7× other Players at the same rating + position (30 days to 2026-11-29), so they
 * get their own comparables. Walk-forward backtest (Oct 1 → Nov 28, 11,339 sales):
 *   fresh, all-sales comparables   → p10–p90 67.7 %, Σ sold ÷ Σ mean 2.00
 *   fresh, fresh-only comparables  → p10–p90 73.3 %, Σ 1.05
 *   other, all-sales comparables   → p10–p90 86.2 %, Σ 0.86
 *   other, non-fresh comparables   → p10–p90 80.1 %, Σ 1.03
 * Hence compValueForPlayer: fresh → fresh range + mean; other → all-sales RANGE + non-fresh MEAN.
 */
export const FRESH_DAYS = 90

export interface AgeCompRow extends Omit<CompRow, "position_group"> { age_band: number }

export interface PlayerComps {
  all: CompRow[]
  fresh: CompRow[]
  nonFresh: CompRow[]
  /**
   * Fresh pulls by rating × age-at-mint band (2026-12-06). Absent or empty = that ladder was not
   * read; fresh pulls then fall back to rating × position, which is what the page said before.
   */
  freshByAge?: AgeCompRow[]
}

/** Pure mirror of public.mfl_age_at_mint_band. */
export function ageAtMintBand(age: number | null | undefined): number | null {
  if (age === null || age === undefined || !Number.isInteger(age)) return null
  return age <= 18 ? 1 : age <= 21 ? 2 : age <= 24 ? 3 : age <= 27 ? 4 : 5
}

/** Pure mirror of public.mfl_current_age_band. */
export function currentAgeBand(age: number | null | undefined): number | null {
  if (age === null || age === undefined || !Number.isInteger(age)) return null
  return age <= 22 ? 1 : age <= 25 ? 2 : age <= 28 ? 3 : age <= 31 ? 4 : 5
}

// ── Ladder cache (2026-12-06) ──────────────────────────────────────────────────────────────
// The three ladders take no Player argument: every MFL page render, holdings read and concierge
// answer rebuilt the SAME collection-wide result. Measured 12-06 ~10:10 PM PT: ~38 calls/min of
// each ladder (pg_stat_statements delta, ~180 s of database time and ~7.4M buffers per 9 min) while
// usage_events saw 22 page views in 30 min, i.e. crawler renders. A ladder is 30 days of sales; a
// few minutes of age changes no range. So one instance keeps a COMPLETE read for PLAYER_COMPS_TTL_MS
// and shares one in-flight read between concurrent callers.
// ⚠ Only a complete read is kept: any failed ladder (including the age ladder, which readPlayerComps
// tolerates as []) is never cached — the next caller reads again, so a failure is never served twice.
export const PLAYER_COMPS_TTL_MS = 10 * 60_000
// `live` = this instance read the ladders from the database itself. An entry taken from the stored
// hourly copy (live: false) answers page reads only; the warm job and the board that stamps a read
// time (readPlayerCompsLive) never take it, or a stored copy would be re-stored under a new time.
const playerCompsCache = new Map<number, { at: number; value: PlayerComps; live: boolean }>()
// Keyed by window AND wait (`inflightKey`): a visitor's read never joins the warm job's longer one, nor the job a visitor's.
const playerCompsInflight = new Map<string, Promise<LivePlayerComps>>()
const inflightKey = (days: number, timeoutMs: number | undefined) => `${days}:${timeoutMs ?? "default"}`
let storedPlayerCompsInflight: Promise<StoredPlayerComps | null> | null = null

/** Tests only: forget cached ladders. */
export function __resetPlayerCompsCache(): void {
  playerCompsCache.clear()
  playerCompsInflight.clear()
  storedPlayerCompsInflight = null
}

export interface LivePlayerComps {
  read: Read<PlayerComps>
  /** Every ladder was read, the age ladder included. Only such a read is kept or stored. */
  complete: boolean
  /** When the database was asked (ms). */
  readAt: number
}

/** How long a live ladder read may take. Omitted = a visitor's wait (the bounded read's own default). */
export interface LiveLadderOptions {
  /**
   * The wait for EACH of the three ladders. Only the warm job passes one (it has nobody waiting on it):
   * __tests__/mfl-ladders-job-wait.test.ts walks the tree for any other caller. Measured 2026-12-27,
   * 10:34 AM PT, twelve minutes after the last read: the age ladder took 5.5 s, 5,282 of its 17,876
   * blocks from disk. The job reads it once an hour beside twenty-two other boards, and under a
   * visitor's 8 s it failed on 15 of 31 attempts in 19 hours.
   */
  timeoutMs?: number
}

/**
 * The ladders from the DATABASE: this instance's own read inside PLAYER_COMPS_TTL_MS, or a new one.
 * Never the stored hourly copy. For the warm job, which writes that copy, and for the board that
 * shows when its prices were read.
 */
export async function readPlayerCompsLiveDetailed(days = 30, now: () => number = Date.now, opts: LiveLadderOptions = {}): Promise<LivePlayerComps> {
  const hit = playerCompsCache.get(days)
  if (hit && hit.live && now() - hit.at < PLAYER_COMPS_TTL_MS) return { read: { ok: true, value: hit.value }, complete: true, readAt: hit.at }
  const key = inflightKey(days, opts.timeoutMs)
  const pending = playerCompsInflight.get(key)
  if (pending) return pending
  const readAt = now()
  const p = readPlayerCompsUncached(days, opts.timeoutMs)
    .then(({ read, complete }) => {
      if (read.ok && complete) playerCompsCache.set(days, { at: now(), value: read.value, live: true })
      return { read, complete, readAt }
    })
    .finally(() => playerCompsInflight.delete(key))
  playerCompsInflight.set(key, p)
  return p
}

/** Both ladders from the database, or ok:false if EITHER failed. See readPlayerCompsLiveDetailed. */
export async function readPlayerCompsLive(days = 30, now: () => number = Date.now, opts: LiveLadderOptions = {}): Promise<Read<PlayerComps>> {
  return (await readPlayerCompsLiveDetailed(days, now, opts)).read
}

function storedPlayerComps(): Promise<StoredPlayerComps | null> {
  if (storedPlayerCompsInflight) return storedPlayerCompsInflight
  const p = readStoredPlayerComps()
    .catch(() => null)
    .finally(() => {
      if (storedPlayerCompsInflight === p) storedPlayerCompsInflight = null
    })
  storedPlayerCompsInflight = p
  return p
}

/**
 * Both ladders, or ok:false if EITHER failed — a half-read would price fresh pulls as old ones.
 *
 * 2026-12-26: reads the stored hourly copy before the database (lib/flow-items/player-comps-store.ts
 * has the measurement). Order: this instance's kept answer, a FRESH stored copy, a live read, and
 * only when that live read failed a stored copy no older than PLAYER_COMPS_STALE_CEILING_MS.
 * ⚠ A live read that answered without the age ladder is returned as it is (fresh pulls then price by
 * rating and position): the stored copy replaces a FAILED read, not a narrower one.
 */
export async function readPlayerComps(days = 30, now: () => number = Date.now): Promise<Read<PlayerComps>> {
  const hit = playerCompsCache.get(days)
  if (hit && now() - hit.at < PLAYER_COMPS_TTL_MS) return { ok: true, value: hit.value }
  const stored = days === PLAYER_COMPS_STORED_DAYS ? await storedPlayerComps() : null
  if (stored && !stored.stale) {
    const cur = playerCompsCache.get(days)
    // Never replace this instance's own live read with the (older) stored copy.
    if (!(cur && cur.live && now() - cur.at < PLAYER_COMPS_TTL_MS)) playerCompsCache.set(days, { at: now(), value: stored.value, live: false })
    return { ok: true, value: stored.value }
  }
  const live = await readPlayerCompsLive(days, now)
  if (live.ok) return live
  if (stored && stored.ageMs <= PLAYER_COMPS_STALE_CEILING_MS) {
    // Not kept in this instance: the next caller asks the database again.
    console.warn(`[flow-items/player-comps] live read failed (${live.error}); answered from the stored copy, ${Math.round(stored.ageMs / 60_000)} min old`)
    return { ok: true, value: stored.value }
  }
  return live
}

async function readPlayerCompsUncached(days: number, timeoutMs?: number): Promise<{ read: Read<PlayerComps>; complete: boolean }> {
  const [all, split, byAge] = await Promise.all([readCompLadder(days, timeoutMs), readSplitCompLadder(days, timeoutMs), readFreshAgeLadder(days, timeoutMs)])
  if (!all.ok) return { read: all, complete: false }
  if (!split.ok) return { read: split, complete: false }
  return {
    complete: byAge.ok,
    read: {
      ok: true,
      value: {
        // The age ladder only SHARPENS a fresh pull's range; without it the rating × position rows still price it.
        freshByAge: byAge.ok ? byAge.value : [],
        all: all.value,
        fresh: split.value.filter((r) => r.fresh).map(({ fresh: _f, ...r }) => r),
        nonFresh: split.value.filter((r) => !r.fresh).map(({ fresh: _f, ...r }) => r),
      },
    },
  }
}

async function readFreshAgeLadder(days: number, timeoutMs?: number): Promise<Read<AgeCompRow[]>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_fresh_age_ladder", { p_days: days, p_fresh_days: FRESH_DAYS }), "flow-items/fresh-age-ladder", timeoutMs)
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    return {
      ok: true,
      value: (data as Array<Record<string, unknown>>).map((r) => ({
        overall: Number(r.overall), age_band: Number(r.age_band), sales: Number(r.sales),
        median_usd: Number(r.median_usd), p25_usd: Number(r.p25_usd), p75_usd: Number(r.p75_usd),
        last_sale_at: String(r.last_sale_at), mean_usd: Number(r.mean_usd), p10_usd: Number(r.p10_usd), p90_usd: Number(r.p90_usd),
      })),
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

async function readSplitCompLadder(days: number, timeoutMs?: number): Promise<Read<Array<CompRow & { fresh: boolean }>>> {
  try {
    const { data, error } = await boundedRead(
      db.rpc("get_mfl_comp_ladder_fresh", { p_days: days, p_fresh_days: FRESH_DAYS }),
      "flow-items/comp-ladder-fresh",
      timeoutMs,
    )
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    return {
      ok: true,
      value: (data as Array<Record<string, unknown>>).map((r) => ({
        overall: Number(r.overall),
        position_group: (r.position_group as string | null) ?? null,
        fresh: r.fresh === true,
        sales: Number(r.sales),
        median_usd: Number(r.median_usd),
        p25_usd: Number(r.p25_usd),
        p75_usd: Number(r.p75_usd),
        last_sale_at: String(r.last_sale_at),
        mean_usd: Number(r.mean_usd),
        p10_usd: Number(r.p10_usd),
        p90_usd: Number(r.p90_usd),
      })),
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Which of these Player ids are fresh pulls now. Chunked under the function's 2,000-id cap; any failed chunk fails the read. */
export async function readFreshPlayers(ids: number[]): Promise<Read<Set<number>>> {
  const out = new Set<number>()
  try {
    for (let i = 0; i < ids.length; i += 1000) {
      const chunk = ids.slice(i, i + 1000)
      const { data, error } = await boundedRead(
        db.rpc("mfl_fresh_players", { p_ids: chunk, p_fresh_days: FRESH_DAYS }),
        "flow-items/fresh-players",
      )
      if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
      for (const v of data as unknown[]) {
        const n = Number(typeof v === "object" && v !== null ? Object.values(v)[0] : v)
        if (Number.isFinite(n)) out.add(n)
      }
    }
    return { ok: true, value: out }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Pure: the comparable value for one Player, fresh-aware (see FRESH_DAYS for the backtest). */
/**
 * `ageAtMint` (2026-12-06): a FRESH pull is priced from recent pulls of the same rating and
 * age-at-mint band when that bucket has COMP_MIN_SALES sales. Walk-forward, fresh sales
 * 10-15 → 12-06 (2,504 priced both ways): the same p10–p90 hit rate (72.6 % vs 72.2 %) from a
 * range 42 % narrower, Σ sold ÷ Σ mean 0.98 vs 0.89, median error 33 % vs 50 %. Position is not
 * in that bucket; without an age or a deep enough bucket the rating × position rows price it.
 */
export function compValueForPlayer(comps: PlayerComps, overall: number | null, group: string | null, fresh: boolean, ageAtMint: number | null = null): CompValue | null {
  if (fresh) {
    const band = ageAtMintBand(ageAtMint)
    const byAge = band === null || overall === null ? undefined : comps.freshByAge?.find((r) => r.overall === overall && r.age_band === band)
    if (byAge && byAge.sales >= COMP_MIN_SALES) {
      return { median_usd: byAge.median_usd, p25_usd: byAge.p25_usd, p75_usd: byAge.p75_usd, p10_usd: byAge.p10_usd, p90_usd: byAge.p90_usd, mean_usd: byAge.mean_usd, sales: byAge.sales, basis: "rating_and_age", fresh: true }
    }
    const v = compValueFor(comps.fresh, overall, group)
    return v ? { ...v, fresh: true } : null
  }
  const range = compValueFor(comps.all, overall, group)
  if (!range) return null
  const mean = compValueFor(comps.nonFresh, overall, group)
  return { ...range, mean_usd: mean ? mean.mean_usd : range.mean_usd, fresh: false }
}

export interface AgeMultiplier { age_band: number; sales: number; multiplier: number | null }

/** A multiplier is applied only when it rests on this many sales … */
export const AGE_MULTIPLIER_MIN_SALES = 20

/**
 * Pure: a NOT-fresh Player's range lowered for its current age — DOWNWARD ONLY.
 * Walk-forward 11-08 → 12-06 (348 non-fresh sales of Players whose age RPC had read; multipliers
 * fit on 10-01 → 11-07; a selected sample): aged 32+ sold under the unadjusted p25 71 % of the
 * time, 15 % after ×0.31; but ×2.5 for ages 23–25 put 51 % of sales under the "adjusted" p25.
 * A multiplier below 1 removes false bargains, one above 1 invents them — so only < 1 is applied.
 * `mean_usd` (the squad sum) is NOT adjusted: the mean multipliers were unstable (0.33–2.36 by band).
 */
export function ageAdjusted(v: CompValue | null, age: number | null | undefined, multipliers: AgeMultiplier[] | null | undefined): CompValue | null {
  if (!v || v.fresh) return v
  const band = currentAgeBand(age)
  const m = band === null ? undefined : multipliers?.find((x) => x.age_band === band)
  if (!m || m.multiplier === null || !(m.multiplier > 0) || m.multiplier >= 1 || m.sales < AGE_MULTIPLIER_MIN_SALES) return v
  const r = (n: number) => Math.round(n * m.multiplier! * 100) / 100
  return { ...v, median_usd: r(v.median_usd), p25_usd: r(v.p25_usd), p75_usd: r(v.p75_usd), p10_usd: r(v.p10_usd), p90_usd: r(v.p90_usd), ageMultiplier: m.multiplier }
}

/** Pure mirror of public.mfl_position_group. */
export function positionGroup(positions: string[] | null | undefined): string | null {
  const p = positions?.[0]
  if (!p) return null
  if (p === "GK") return "GK"
  if (["CB", "LB", "RB", "LWB", "RWB"].includes(p)) return "DEF"
  if (["CDM", "CM", "CAM", "LM", "RM"].includes(p)) return "MID"
  if (["LW", "RW", "CF", "ST"].includes(p)) return "FWD"
  return null
}

export interface SaleView {
  kind: FlowItemKind
  nft_id: number
  price_usd: number
  venue: string
  is_primary: boolean
  sold_at: string
  overall_at_sale: number | null
  positions_at_sale: string[] | null
  division_at_sale: number | null
  buyer_address: string | null
  seller_address: string | null
  transaction_hash: string
  name: string | null
  image_url: string | null
  /** A wallet-to-wallet move recorded as a sale (≤ TRANSFER_MAX_USD, not sold by the publisher). */
  transfer: boolean
  /** A Baller's team, when RPC has read the item (null for every other kind). */
  team: string | null
}

export interface SalesQuery {
  kind?: FlowItemKind | null
  minOverall?: number | null
  maxOverall?: number | null
  nftId?: number | null
  sort?: "recent" | "price"
  days?: number
  limit?: number
  offset?: number
  /** false = skip the total. The Overview shows no total, and counting walks all 175,006 MFL sales (2026-12-24). */
  count?: boolean
}

export async function readSales(collectionId: string, q: SalesQuery = {}): Promise<Read<{ rows: SaleView[]; total: number | null }>> {
  try {
    let query = db
      .from("flow_item_sales")
      .select("kind,nft_id,price_usd,venue,is_primary,sold_at,overall_at_sale,positions_at_sale,division_at_sale,buyer_address,seller_address,transaction_hash", q.count === false ? undefined : { count: "exact" })
      .eq("collection_id", collectionId)
    if (q.kind) query = query.eq("kind", q.kind)
    if (q.nftId != null) query = query.eq("nft_id", q.nftId)
    if (q.minOverall != null) query = query.gte("overall_at_sale", q.minOverall)
    if (q.maxOverall != null) query = query.lte("overall_at_sale", q.maxOverall)
    if (q.days) query = query.gte("sold_at", new Date(Date.now() - q.days * 86_400_000).toISOString())
    query = q.sort === "price"
      ? query.order("price_usd", { ascending: false }).order("id", { ascending: false })
      : query.order("sold_at", { ascending: false }).order("id", { ascending: false })
    const limit = Math.min(Math.max(q.limit ?? 25, 1), 100)
    const offset = Math.max(q.offset ?? 0, 0)
    const { data, error, count } = await boundedRead(query.range(offset, offset + limit - 1), "flow-items/sales", { isAnswer: (e) => isPageBeyondTheEnd(e, offset) })
    if (isPageBeyondTheEnd(error, offset)) return { ok: true, value: { rows: [], total: null } }
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    const rows = data as Array<Omit<SaleView, "name" | "image_url" | "transfer" | "team">>
    const names = await readItemNames(collectionId, rows.map((r) => ({ kind: r.kind, nft_id: Number(r.nft_id) })))
    // A Pack RPC never read sealed (opened or re-sold before the lane saw its holder) has no
    // flow_items row, so its sale rendered as "Pack #249432". Its type is on its mint record.
    if (collectionId === MFL_COLLECTION_ID) {
      const unnamed = rows.filter((r) => r.kind === "pack" && !names.get(`pack:${Number(r.nft_id)}`)?.name).map((r) => Number(r.nft_id))
      const typed = await readPackTypeNames(unnamed)
      for (const [id, name] of typed) names.set(`pack:${id}`, { name, image_url: names.get(`pack:${id}`)?.image_url ?? null, team: null })
    }
    return {
      ok: true,
      value: {
        rows: rows.map((r) => {
          const n = names.get(`${r.kind}:${r.nft_id}`)
          const price = Number(r.price_usd)
          return { ...r, nft_id: Number(r.nft_id), price_usd: price, name: n?.name ?? null, image_url: n?.image_url ?? null, transfer: isTransferSale(price, r.is_primary === true), team: n?.team ?? null }
        }),
        total: typeof count === "number" ? count : null,
      },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Names/images for a set of items. A failed lookup yields an empty map (rows still render, unnamed). */
async function readItemNames(collectionId: string, keys: Array<{ kind: string; nft_id: number }>) {
  const out = new Map<string, { name: string | null; image_url: string | null; team: string | null }>()
  if (keys.length === 0) return out
  try {
    const ids = [...new Set(keys.map((k) => k.nft_id))]
    // The key is (collection_id, kind, nft_id): without `kind` each lookup walked the whole collection's
    // index (~5,000 blocks for a page of sales, against ~50 with it; 2026-12-29).
    const kinds = [...new Set(keys.map((k) => k.kind))]
    const { data } = await boundedRead(
      db.from("flow_items").select("kind,nft_id,name,image_url,team:traits->>team").eq("collection_id", collectionId).in("kind", kinds).in("nft_id", ids),
      "flow-items/names",
    )
    for (const r of (data ?? []) as Array<{ kind: string; nft_id: number; name: string | null; image_url: string | null; team: string | null }>) {
      out.set(`${r.kind}:${Number(r.nft_id)}`, { name: r.name, image_url: r.image_url, team: r.kind === "baller" ? (r.team ?? null) : null })
    }
  } catch {
    /* unnamed rows are still honest rows */
  }
  return out
}

/** Pack id → its pack type's name, from the mint record. A failed lookup yields an empty map (the row stays "Pack #id"). */
async function readPackTypeNames(packIds: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>()
  const ids = [...new Set(packIds)]
  if (ids.length === 0) return out
  try {
    const { data: mints, error } = await boundedRead(db.from("mfl_pack_mints").select("pack_id,template_id").in("pack_id", ids), "flow-items/pack-mints")
    if (error || !Array.isArray(mints) || mints.length === 0) return out
    const tplIds = [...new Set((mints as Array<{ template_id: number | string }>).map((m) => Number(m.template_id)))]
    const { data: tpls, error: tErr } = await boundedRead(db.from("mfl_pack_templates").select("id,name").in("id", tplIds), "flow-items/pack-template-names")
    if (tErr || !Array.isArray(tpls)) return out
    const nameBy = new Map((tpls as Array<{ id: number | string; name: string | null }>).map((t) => [Number(t.id), t.name]))
    for (const m of mints as Array<{ pack_id: number | string; template_id: number | string }>) {
      const name = nameBy.get(Number(m.template_id))
      if (name) out.set(Number(m.pack_id), name)
    }
  } catch {
    /* an untyped Pack row is still an honest row */
  }
  return out
}

// ── Find a Player or Club by name (2026-12-06, flow_items_name_trgm) ─────────────────────────
export interface ItemSearchRow {
  kind: FlowItemKind
  nft_id: number
  name: string | null
  image_url: string | null
  overall: number | null
  positions: string[] | null
  division: number | null
}

/** Pure: the search text RPC will run, or null when it is too short to search (under 2 characters). */
export function cleanItemSearch(raw: string | null | undefined): string | null {
  const q = (raw ?? "").replace(/[%_\\,()*]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40)
  return q.length >= 2 ? q : null
}

/** MFL Players and Clubs whose name contains `q`, highest rating first. ok + [] = nothing matches. */
export async function searchItems(collectionId: string, q: string, limit = 30): Promise<Read<ItemSearchRow[]>> {
  const clean = cleanItemSearch(q)
  if (!clean) return { ok: true, value: [] }
  try {
    const { data, error } = await boundedRead(
      db.from("flow_items")
        .select("kind,nft_id,name,image_url,overall,positions,division")
        .eq("collection_id", collectionId)
        .in("kind", ["player", "club"])
        .ilike("name", `%${clean}%`)
        // a licence nobody has founded is not a Club to find (2,618 of them, all named alike)
        .not("name", "like", "Club License #%")
        .order("overall", { ascending: false, nullsFirst: false })
        .order("nft_id", { ascending: true })
        .limit(Math.min(Math.max(limit, 1), 60)),
      "flow-items/search",
    )
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    return { ok: true, value: (data as ItemSearchRow[]).map((r) => ({ ...r, nft_id: Number(r.nft_id) })) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

// ── Best recent pulls (2026-12-06, get_mfl_recent_pulls) ─────────────────────────────────────
export interface RecentPull {
  player_id: number
  name: string | null
  overall: number
  positions: string[] | null
  image_url: string | null
  delivered_at: string
  to_address: string
}

/** The highest-rated Players MFL delivered from Packs in the last `days`, plus how many Packs were opened. */
export async function readRecentPulls(days = 7, limit = 12): Promise<Read<{ pulls: RecentPull[]; openings: number | null }>> {
  try {
    const since = new Date(Date.now() - days * 86_400_000).toISOString()
    const [{ data, error }, opens] = await Promise.all([
      boundedRead(db.rpc("get_mfl_recent_pulls", { p_days: days, p_limit: limit }), "flow-items/recent-pulls"),
      boundedRead(db.from("mfl_pack_opens").select("open_tx", { count: "exact", head: true }).gte("opened_at", since), "flow-items/recent-openings"),
    ])
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    return {
      ok: true,
      value: {
        pulls: (data as Array<Record<string, unknown>>).map((r) => ({
          player_id: Number(r.player_id),
          name: (r.name as string | null) ?? null,
          overall: Number(r.overall),
          positions: (r.positions as string[] | null) ?? null,
          image_url: (r.image_url as string | null) ?? null,
          delivered_at: String(r.delivered_at),
          to_address: String(r.to_address),
        })),
        // The count is a second read: when it fails the section still lists the pulls, without a count.
        openings: !opens.error && typeof opens.count === "number" ? opens.count : null,
      },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface ItemRecord {
  kind: FlowItemKind
  nft_id: number
  name: string | null
  image_url: string | null
  traits: Record<string, unknown> | null
  overall: number | null
  positions: string[] | null
  division: number | null
  holder_address: string | null
  holder_checked_at: string | null
  traits_read_at: string | null
}

/** One item, or { ok: true, value: null } when RPC has never seen it. */
export async function readItem(collectionId: string, kind: FlowItemKind, nftId: number): Promise<Read<ItemRecord | null>> {
  try {
    const { data, error } = await boundedRead(
      db.from("flow_items")
        .select("kind,nft_id,name,image_url,traits,overall,positions,division,holder_address,holder_checked_at,traits_read_at")
        .eq("collection_id", collectionId).eq("kind", kind).eq("nft_id", nftId).maybeSingle(),
      "flow-items/item",
    )
    if (error) return { ok: false, error: String(error.message ?? error) }
    return { ok: true, value: data ? ({ ...data, nft_id: Number(data.nft_id) } as ItemRecord) : null }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface BallerRow {
  template_id: number
  set_id: number
  baller_number: number | null
  title: string | null
  team: string | null
  role: string | null
  body: string | null
  hair: string | null
  /** 2026-12-24: not on chain. The project's published list, checked against the art; null on 23 Ballerz. */
  face?: string | null
  jersey: string | null
  accessories: string | null
  jersey_number: string | null
  shooting: number | null
  playmaking: number | null
  defense: number | null
  dunks: number | null
  /** Mean of the four ratings, one decimal (a stored generated column). */
  overall: number | null
  image_url: string | null
  /**
   * Trait rarity (2026-12-11, refresh_ballerz_rarity): N / Ballerz sharing each trait value, summed
   * over team, role, body, hair, jersey, each accessory and the number of accessories. Rank 1 =
   * rarest of all minted Ballerz; equal scores share a rank. Null only if the refresh never ran.
   */
  rarity_score: number | null
  rarity_rank: number | null
}

export const BALLERZ_SORTS = ["number", "overall", "rarity", "shootout", "shooting", "playmaking", "defense", "dunks"] as const
export type BallerzSort = (typeof BALLERZ_SORTS)[number]

export interface BallerzQuery {
  team?: string | null
  body?: string | null
  role?: string | null
  number?: number | null
  /** 2026-12-24: the look filters, and the least a rating may be. */
  hair?: string | null
  face?: string | null
  /** One accessory as Gaia writes it, matched as an item ("Armband" does not match "Armband Headband"). */
  accessory?: string | null
  jersey?: string | null
  min?: Partial<Record<"overall" | "shooting" | "playmaking" | "defense" | "dunks", number | null>>
  sort?: BallerzSort
  limit?: number
  offset?: number
}

const BALLER_COLS = "template_id,set_id,baller_number,title,team,role,body,hair,face,jersey,accessories,jersey_number,shooting,playmaking,defense,dunks,overall,image_url,rarity_score,rarity_rank"

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))

function ballerRow(r: Record<string, unknown>): BallerRow {
  return {
    ...(r as unknown as BallerRow),
    template_id: Number(r.template_id),
    set_id: Number(r.set_id),
    overall: num(r.overall),
    rarity_score: num(r.rarity_score),
    rarity_rank: num(r.rarity_rank),
  }
}

/**
 * The catalog: every MINTED template (2026-11-28: 122 set-2 templates were never minted). Each
 * template was minted exactly once, so a template IS a Baller and every card links to its page by
 * template id (2026-12-06) — the NFT id is not derivable from it and is not needed for the link.
 */
export async function readBallerz(q: BallerzQuery = {}): Promise<Read<{ rows: BallerRow[]; total: number | null }>> {
  try {
    let query = db.from("ballerz_templates").select(BALLER_COLS, { count: "exact" }).gt("minted", 0)
    if (q.team) query = query.eq("team", q.team)
    if (q.body) query = query.eq("body", q.body)
    if (q.role) query = query.eq("role", q.role)
    if (q.number != null) query = query.eq("baller_number", q.number)
    if (q.hair) query = query.eq("hair", q.hair)
    if (q.face) query = query.eq("face", q.face)
    if (q.jersey) query = query.eq("jersey", q.jersey)
    if (q.accessory) query = query.contains("accessory_list", [q.accessory])
    for (const [k, v] of Object.entries(q.min ?? {})) if (v != null) query = query.gte(k, v)
    const sort = q.sort ?? "number"
    // Rarity: rank 1 = rarest, so ascending (2026-12-11). Ratings: highest first.
    query = sort === "number"
      ? query.order("baller_number", { ascending: true }).order("template_id", { ascending: true })
      : sort === "rarity"
        ? query.order("rarity_rank", { ascending: true, nullsFirst: false }).order("template_id", { ascending: true })
        // Shootout (2026-12-11): expected points of one barefoot rack (generated column shootout_xp).
        : query.order(sort === "shootout" ? "shootout_xp" : sort, { ascending: false, nullsFirst: false }).order("template_id", { ascending: true })
    const limit = Math.min(Math.max(q.limit ?? 48, 1), 96)
    const offset = Math.max(q.offset ?? 0, 0)
    const { data, error, count } = await boundedRead(query.range(offset, offset + limit - 1), "flow-items/ballerz", { isAnswer: (e) => isPageBeyondTheEnd(e, offset) })
    if (isPageBeyondTheEnd(error, offset)) return { ok: true, value: { rows: [], total: null } }
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    return { ok: true, value: { rows: (data as Array<Record<string, unknown>>).map(ballerRow), total: typeof count === "number" ? count : null } }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Ballerz by template id (2026-12-24). An id with no minted Baller is absent; a failed read is ok:false. */
export async function readBallerzByTemplate(templateIds: number[]): Promise<Read<Map<number, BallerRow>>> {
  const ids = [...new Set(templateIds.filter((x) => Number.isSafeInteger(x) && x >= 0))].slice(0, 200)
  if (ids.length === 0) return { ok: true, value: new Map() }
  try {
    const { data, error } = await boundedRead(db.from("ballerz_templates").select(BALLER_COLS).gt("minted", 0).in("template_id", ids), "flow-items/ballerz-by-template")
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    return { ok: true, value: new Map((data as Array<Record<string, unknown>>).map(ballerRow).map((b) => [b.template_id, b])) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface Facet { v: string; n: number }
export interface BallerzFacets {
  teams: Array<{ team: string; n: number }>
  bodies: Facet[]
  roles: Facet[]
  total: number
}

/** Catalog filters with counts, in one call (get_ballerz_facets; was 10 paged reads per render until 2026-12-06). */
export async function readBallerzFacets(): Promise<Read<BallerzFacets>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_ballerz_facets"), "flow-items/ballerz-facets")
    if (error || !data || typeof data !== "object") return { ok: false, error: String(error?.message ?? "no data") }
    const d = data as { total?: unknown; teams?: Facet[]; bodies?: Facet[]; roles?: Facet[] }
    const total = num(d.total)
    if (total === null || !Array.isArray(d.teams)) return { ok: false, error: "facets: unexpected shape" }
    const clean = (a: Facet[] | undefined) => (Array.isArray(a) ? a.map((x) => ({ v: String(x.v), n: Number(x.n) })) : [])
    return { ok: true, value: { total, teams: clean(d.teams).map((t) => ({ team: t.v, n: t.n })), bodies: clean(d.bodies), roles: clean(d.roles) } }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface BallerProfile {
  baller: BallerRow
  /** Minted Ballerz (the denominator of every rank and share). */
  total: number
  ranks: { overall: number; shooting: number; playmaking: number; defense: number; dunks: number }
  /** How many Ballerz share each trait value (this Baller included). */
  counts: { team: number; role: number; body: number; hair: number; face?: number; jersey: number; accessories: number }
  team_rank: number
  /** The NFT and its holder, when the holder census or a sale has located it; null = not located. */
  /** `label` names a system account (flowty_excluded_addresses) — e.g. the BALLERZ project's own wallet — when the holder is one. */
  nft: { nft_id: number; holder_address: string | null; holder_checked_at: string | null; username: string | null; label: string | null } | null
  sales: { n: number; last_price_usd: number | null; last_sold_at: string | null }
}

/** One Baller by template id, or { ok: true, value: null } when no minted Baller has that template. */
export async function readBallerProfile(templateId: number): Promise<Read<BallerProfile | null>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_baller_profile", { p_template_id: templateId }), "flow-items/baller-profile")
    if (error) return { ok: false, error: String(error.message ?? error) }
    if (data === null || data === undefined) return { ok: true, value: null }
    const d = data as Record<string, unknown>
    const b = d.baller as Record<string, unknown> | undefined
    const total = num(d.total)
    if (!b || total === null || !d.ranks || !d.counts) return { ok: false, error: "baller profile: unexpected shape" }
    const nft = d.nft as Record<string, unknown> | null
    const sales = (d.sales ?? {}) as Record<string, unknown>
    return {
      ok: true,
      value: {
        baller: ballerRow(b),
        total,
        ranks: d.ranks as BallerProfile["ranks"],
        counts: d.counts as BallerProfile["counts"],
        team_rank: Number(d.team_rank),
        nft: nft && nft.nft_id != null
          ? { nft_id: Number(nft.nft_id), holder_address: (nft.holder_address as string | null) ?? null, holder_checked_at: (nft.holder_checked_at as string | null) ?? null, username: (nft.username as string | null) ?? null, label: (nft.label as string | null) ?? null }
          : null,
        sales: { n: Number(sales.n ?? 0), last_price_usd: num(sales.last_price_usd), last_sold_at: (sales.last_sold_at as string | null) ?? null },
      },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** The template of a Baller NFT RPC has read, or { ok: true, value: null } when it has not. */
export async function readBallerTemplateForNft(nftId: number): Promise<Read<number | null>> {
  const item = await readItem(BALLERZ_COLLECTION_ID, "baller", nftId)
  if (!item.ok) return item
  try {
    if (!item.value) return { ok: true, value: null }
    const { data, error } = await boundedRead(
      db.from("flow_items").select("template_id").eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", "baller").eq("nft_id", nftId).maybeSingle(),
      "flow-items/baller-template",
    )
    if (error) return { ok: false, error: String(error.message ?? error) }
    return { ok: true, value: data?.template_id != null ? Number(data.template_id) : null }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface HolderBoard {
  total: number
  /** Ballerz RPC has found in a wallet it knows. Not every Baller: wallets RPC has never seen are not scanned. */
  located: number
  holders: number
  /** Ballerz found in a system account (the BALLERZ project's own wallet): not in `located` or `holders`. 0 on a pre-12-06 function. */
  system_held: number
  /** Ballerz bridged to Flow EVM (a 0x + 40-hex holder), and the EVM wallets holding them: not in `located` or `holders`. 0 on a pre-EVM function. */
  evm_held: number
  evm_wallets: number
  oldest_check: string | null
  newest_check: string | null
  top: Array<{ holder_address: string; username: string | null; ballerz: number; best_overall: number | null; teams: number }>
}

/** An ask a venue's own page showed for a Baller (2026-12-06: OpenSea, for Ballerz bridged to Flow EVM). */
export interface BallerAsk {
  nft_id: number
  template_id: number | null
  name: string | null
  price_usd: number | null
  price_native: number | null
  currency: string | null
  seller_name: string | null
  venue_url: string
  last_seen_at: string
}

/** An ask older than this was not re-confirmed by two daily reads: it is not shown as live. */
export const ASK_MAX_AGE_HOURS = 50

/**
 * Asks RPC saw on OpenSea within ASK_MAX_AGE_HOURS, cheapest first — for one Baller NFT, or all.
 * `{ ok: true, value: [] }` = read, none; a failed read is ok:false, never "not listed".
 */
export async function readBallerAsks(nftId?: number, nowMs: number = Date.now(), kind: "baller" | "sneaker" = "baller"): Promise<Read<BallerAsk[]>> {
  try {
    const since = new Date(nowMs - ASK_MAX_AGE_HOURS * 3_600_000).toISOString()
    let q = db.from("flow_item_asks").select("nft_id,price_usd,price_native,currency,seller_name,venue_url,last_seen_at")
      .eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", kind).eq("venue", "opensea_flow_evm").gte("last_seen_at", since)
    if (nftId != null) q = q.eq("nft_id", nftId)
    const { data, error } = await boundedRead(q.order("price_usd", { ascending: true, nullsFirst: false }).order("nft_id", { ascending: true }).limit(50), "flow-items/baller-asks")
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    const rows = data as Array<Record<string, unknown>>
    const names = new Map<number, { name: string | null; template_id: number | null }>()
    if (rows.length > 0 && nftId == null) {
      const { data: items, error: ie } = await boundedRead(db.from("flow_items").select("nft_id,name,template_id").eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", kind).in("nft_id", rows.map((r) => Number(r.nft_id))), "flow-items/baller-ask-names")
      if (ie || !Array.isArray(items)) return { ok: false, error: String(ie?.message ?? "no data") }
      for (const i of items as Array<Record<string, unknown>>) names.set(Number(i.nft_id), { name: (i.name as string | null) ?? null, template_id: i.template_id == null ? null : Number(i.template_id) })
    }
    return {
      ok: true,
      value: rows.map((r) => ({
        nft_id: Number(r.nft_id), template_id: names.get(Number(r.nft_id))?.template_id ?? null, name: names.get(Number(r.nft_id))?.name ?? null,
        price_usd: num(r.price_usd), price_native: num(r.price_native), currency: (r.currency as string | null) ?? null,
        seller_name: (r.seller_name as string | null) ?? null, venue_url: String(r.venue_url), last_seen_at: String(r.last_seen_at),
      })),
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export async function readBallerzHolderBoard(limit = 25): Promise<Read<HolderBoard>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_ballerz_holder_board", { p_limit: limit }), "flow-items/ballerz-holders")
    if (error || !data || typeof data !== "object") return { ok: false, error: String(error?.message ?? "no data") }
    const d = data as Record<string, unknown>
    const total = num(d.total)
    const located = num(d.located)
    const holders = num(d.holders)
    if (total === null || located === null || holders === null || !Array.isArray(d.top)) return { ok: false, error: "holder board: unexpected shape" }
    return {
      ok: true,
      value: {
        total, located, holders,
        system_held: num(d.system_held) ?? 0,
        evm_held: num(d.evm_held) ?? 0,
        evm_wallets: num(d.evm_wallets) ?? 0,
        oldest_check: (d.oldest_check as string | null) ?? null,
        newest_check: (d.newest_check as string | null) ?? null,
        top: (d.top as Array<Record<string, unknown>>).map((t) => ({
          holder_address: String(t.holder_address), username: (t.username as string | null) ?? null,
          ballerz: Number(t.ballerz), best_overall: num(t.best_overall), teams: Number(t.teams),
        })),
      },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/**
 * Which of these templates a wallet held at the holder census's last check (up to a day old).
 * A failed read is ok:false — the caller marks nothing rather than marking "none held".
 */
export async function readHeldBallerTemplates(wallet: string, templateIds: number[]): Promise<Read<Set<number>>> {
  if (templateIds.length === 0) return { ok: true, value: new Set() }
  try {
    const { data, error } = await boundedRead(
      db.from("flow_items").select("template_id")
        .eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", "baller").eq("holder_address", wallet)
        .in("template_id", templateIds),
      "flow-items/ballerz-held",
    )
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    return { ok: true, value: new Set((data as Array<{ template_id: number | string }>).map((r) => Number(r.template_id))) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/**
 * Gaia NFT id → Baller template, for NFT ids RPC has read (2026-12-11: Streetball names a Baller by
 * NFT id). An id RPC has not read is simply absent; a failed read is ok:false (callers link nothing).
 */
export async function readBallerTemplatesForNfts(nftIds: number[]): Promise<Read<Map<number, number>>> {
  const ids = [...new Set(nftIds.filter((x) => Number.isSafeInteger(x) && x >= 0))].slice(0, 500)
  if (ids.length === 0) return { ok: true, value: new Map() }
  try {
    const { data, error } = await boundedRead(
      db.from("flow_items").select("nft_id,template_id")
        .eq("collection_id", BALLERZ_COLLECTION_ID).eq("kind", "baller").in("nft_id", ids),
      "flow-items/ballerz-nft-templates",
    )
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    const out = new Map<number, number>()
    for (const r of data as Array<{ nft_id: number | string; template_id: number | string | null }>) {
      if (r.template_id !== null && r.template_id !== undefined) out.set(Number(r.nft_id), Number(r.template_id))
    }
    return { ok: true, value: out }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Rarity rank and score, and the face (2026-12-24), by template id, for the binder. A failed read is ok:false — the binder then shows no rarity. */
export async function readBallerRarity(templateIds: number[]): Promise<Read<Map<number, { rank: number; score: number; face?: string | null }>>> {
  const ids = [...new Set(templateIds.filter((x) => Number.isSafeInteger(x) && x >= 0))]
  if (ids.length === 0) return { ok: true, value: new Map() }
  try {
    const out = new Map<number, { rank: number; score: number; face?: string | null }>()
    // ≤ 1,000 ids per read (PostgREST's row cap); a binder holds up to MAX_ITEMS (3,000).
    for (let i = 0; i < ids.length; i += 1000) {
      const { data, error } = await boundedRead(
        db.from("ballerz_templates").select("template_id,rarity_rank,rarity_score,face").in("template_id", ids.slice(i, i + 1000)),
        "flow-items/ballerz-rarity",
      )
      if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
      for (const r of data as Array<{ template_id: number | string; rarity_rank: number | null; rarity_score: number | string | null; face?: string | null }>) {
        const score = num(r.rarity_score)
        if (r.rarity_rank !== null && r.rarity_rank !== undefined && score !== null) out.set(Number(r.template_id), { rank: Number(r.rarity_rank), score, face: r.face ?? null })
      }
    }
    return { ok: true, value: out }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface BallerzTeam {
  team: string
  ballerz: number
  avg_overall: number | null
  best_overall: number | null
  /** Of this team's Ballerz, how many the holder census has found in a wallet RPC knows. */
  located: number
  holders: number
  top: Array<{ holder_address: string; username: string | null; ballerz: number }>
  /** When this answer was read from the database (ISO). Set by the kept reader, lib/flow-items/ballerz-team.ts; the header prints it. */
  read_at?: string
}

/**
 * One team's header, or { ok: true, value: null } when no minted Baller is on a team of that name.
 * ONE read of the database, never kept. Pages call `readBallerzTeamKept` (lib/flow-items/ballerz-team.ts),
 * which keeps the last answer and reads through this.
 */
export async function readBallerzTeam(team: string): Promise<Read<BallerzTeam | null>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_ballerz_team_summary", { p_team: team }), "flow-items/ballerz-team")
    if (error) return { ok: false, error: String(error.message ?? error) }
    if (data === null || data === undefined) return { ok: true, value: null }
    const d = data as Record<string, unknown>
    const n = num(d.ballerz)
    const located = num(d.located)
    const holders = num(d.holders)
    if (n === null || located === null || holders === null || !Array.isArray(d.top)) return { ok: false, error: "team summary: unexpected shape" }
    return {
      ok: true,
      value: {
        team: String(d.team), ballerz: n, avg_overall: num(d.avg_overall), best_overall: num(d.best_overall), located, holders,
        top: (d.top as Array<Record<string, unknown>>).map((t) => ({ holder_address: String(t.holder_address), username: (t.username as string | null) ?? null, ballerz: Number(t.ballerz) })),
      },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface BallerzSummary {
  /** Recorded sales, one-cent wallet-to-wallet transfers left out (counted in `transfers`). */
  sales: { n: number; transfers: number; first_at: string | null; last_at: string | null; median_usd: number | null; max_usd: number | null; volume_usd: number | null }
  top_rated: BallerRow[]
}

export async function readBallerzSummary(): Promise<Read<BallerzSummary>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_ballerz_summary"), "flow-items/ballerz-summary")
    if (error || !data || typeof data !== "object") return { ok: false, error: String(error?.message ?? "no data") }
    const d = data as { sales?: Record<string, unknown>; top_rated?: Array<Record<string, unknown>> }
    if (!d.sales || !Array.isArray(d.top_rated)) return { ok: false, error: "summary: unexpected shape" }
    const n = num(d.sales.n)
    if (n === null) return { ok: false, error: "summary: unexpected shape" }
    return {
      ok: true,
      value: {
        sales: { n, transfers: num(d.sales.transfers) ?? 0, first_at: (d.sales.first_at as string | null) ?? null, last_at: (d.sales.last_at as string | null) ?? null, median_usd: num(d.sales.median_usd), max_usd: num(d.sales.max_usd), volume_usd: num(d.sales.volume_usd) },
        top_rated: d.top_rated.map(ballerRow),
      },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

// ── An MFL Pack's opening and the Players it produced (2026-11-28; attribution rewritten 11-29) ──
//
// ⚠ MFL often delivers a Pack's Players ONE PER TX (11-29: of 3,000 openings, 1,500+ were followed by
// several deliveries), so "the first delivery after the opening" listed only part of a Pack. A
// Pack's Players are now the deliveries to its opener from the opening up to that opener's NEXT
// opening (or 300 blocks), and they are attributed only when their count equals what the Pack's
// type yields (its non-Club slot counts, mfl_pack_templates.slots). Anything else is reported as
// unattributable — never a partial or a borrowed list.
export interface PackOpening {
  opened_at: string
  opener: string
  open_tx: string
  template_name: string | null
  /** Players the Pack's type yields; null when the type is unknown. */
  expected_players: number | null
  /** The Pack's type yields a Club (Club Packs) — RPC does not record Club deliveries yet. */
  yields_club: boolean
  /** exact = players listed are this Pack's; none_yet = no delivery recorded yet; unattributable = deliveries do not match the Pack's type (or the type is unknown). */
  attribution: "exact" | "none_yet" | "unattributable" | "club_only"
  players: Array<{ nft_id: number; name: string | null; overall: number | null; positions: string[] | null }> | null
}

type Slot = { type?: string; count?: string | number }

/** Pure: Players a template yields and whether it yields a Club. */
export function packYield(slots: unknown): { players: number; club: boolean } | null {
  if (!Array.isArray(slots) || slots.length === 0) return null
  let players = 0
  let club = false
  for (const sl of slots as Slot[]) {
    const n = Number(sl?.count)
    if (!Number.isInteger(n) || n < 0) return null
    if (String(sl?.type ?? "").toUpperCase() === "CLUB") club = club || n > 0
    else players += n
  }
  return { players, club }
}

/** ok + null = RPC has not recorded this Pack being opened. A failed read is ok:false. */
export async function readPackOpening(packId: number): Promise<Read<PackOpening | null>> {
  try {
    const { data: open, error } = await boundedRead(
      db.from("mfl_pack_opens").select("open_tx,opener,block_height,opened_at").eq("pack_id", packId).order("block_height", { ascending: true }).limit(1).maybeSingle(),
      "flow-items/pack-open",
    )
    if (error) return { ok: false, error: String(error.message ?? error) }
    if (!open) return { ok: true, value: null }
    const o = open as { open_tx: string; opener: string; block_height: number | string; opened_at: string }
    const h = Number(o.block_height)

    // The Pack's type: from RPC's own read of the Pack, else its mint record.
    const [{ data: item, error: itErr }, { data: mint, error: mErr }, { data: nextOpen, error: nErr }] = await Promise.all([
      boundedRead(db.from("flow_items").select("pack_template_id").eq("collection_id", MFL_COLLECTION_ID).eq("kind", "pack").eq("nft_id", packId).maybeSingle(), "flow-items/pack-item"),
      boundedRead(db.from("mfl_pack_mints").select("template_id").eq("pack_id", packId).maybeSingle(), "flow-items/pack-mint"),
      boundedRead(db.from("mfl_pack_opens").select("block_height").eq("opener", o.opener).gt("block_height", h).order("block_height", { ascending: true }).limit(1).maybeSingle(), "flow-items/pack-next-open"),
    ])
    if (itErr || mErr || nErr) return { ok: false, error: String((itErr ?? mErr ?? nErr)?.message ?? "read failed") }
    const templateId = (item as { pack_template_id?: number | null } | null)?.pack_template_id ?? (mint as { template_id?: number } | null)?.template_id ?? null
    let templateName: string | null = null
    let yieldOf: { players: number; club: boolean } | null = null
    if (templateId != null) {
      const { data: t, error: tErr } = await boundedRead(db.from("mfl_pack_templates").select("name,slots").eq("id", templateId).maybeSingle(), "flow-items/pack-template")
      if (tErr) return { ok: false, error: String(tErr.message ?? tErr) }
      templateName = (t as { name?: string } | null)?.name ?? null
      yieldOf = packYield((t as { slots?: unknown } | null)?.slots)
    }

    const base = { opened_at: o.opened_at, opener: o.opener, open_tx: o.open_tx, template_name: templateName, expected_players: yieldOf ? yieldOf.players : null, yields_club: yieldOf?.club ?? false }
    if (yieldOf && yieldOf.players === 0) return { ok: true, value: { ...base, attribution: yieldOf.club ? "club_only" : "unattributable", players: null } }

    const until = Math.min(h + 300, nextOpen ? Number((nextOpen as { block_height: number | string }).block_height) - 1 : h + 300)
    const { data: dels, error: dErr } = await boundedRead(
      db.from("mfl_player_deliveries").select("player_ids,block_height").eq("to_address", o.opener).gte("block_height", h).lte("block_height", until).order("block_height", { ascending: true }),
      "flow-items/pack-delivery",
    )
    if (dErr) return { ok: false, error: String(dErr.message ?? dErr) }
    const ids = ((dels ?? []) as Array<{ player_ids?: Array<number | string> }>).flatMap((d) => (d.player_ids ?? []).map(Number))
    if (ids.length === 0) return { ok: true, value: { ...base, attribution: "none_yet", players: null } }
    if (!yieldOf || ids.length !== yieldOf.players) return { ok: true, value: { ...base, attribution: "unattributable", players: null } }

    const { data: rows, error: iErr } = await boundedRead(
      db.from("flow_items").select("nft_id,name,overall,positions").eq("collection_id", MFL_COLLECTION_ID).eq("kind", "player").in("nft_id", ids),
      "flow-items/pack-players",
    )
    if (iErr) return { ok: false, error: String(iErr.message ?? iErr) }
    type PlayerRow = { nft_id: number | string; name: string | null; overall: number | null; positions: string[] | null }
    const byId = new Map<number, PlayerRow>(((rows ?? []) as PlayerRow[]).map((r) => [Number(r.nft_id), r]))
    const players = ids.map((id) => {
      const r = byId.get(id)
      return { nft_id: id, name: r?.name ?? null, overall: r?.overall ?? null, positions: r?.positions ?? null }
    })
    return { ok: true, value: { ...base, attribution: "exact", players } }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

// ── What MFL Packs returned (2026-11-29, mfl_pack_returns — refreshed hourly by the lane) ──
export interface PackReturnRow {
  template_id: number
  template_name: string | null
  players_per_pack: number | null
  openings: number
  attributed: number
  valued: number
  median_usd: number | null
  p25_usd: number | null
  p75_usd: number | null
  mean_usd: number | null
  pack_price_usd: number | null
  computed_at: string
  /** Set at READ time: computed_at older than PACK_RETURNS_MAX_AGE_HOURS (the refresh stopped). */
  stale: boolean
}

/** Sealed-pack resale median is shown only with at least this many resales in the window. */
export const PACK_RESALE_MIN_SALES = 5

export interface PackResaleRow {
  template_id: number
  resales: number
  median_usd: number
  last_sale_at: string
}

/** Secondary sales of SEALED MFL packs per pack type, last `days` (get_mfl_pack_resale). */
export async function readPackResale(days = 30): Promise<Read<PackResaleRow[]>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_pack_resale", { p_days: days }), "flow-items/pack-resale")
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    return {
      ok: true,
      value: (data as Array<Record<string, unknown>>).map((r) => ({
        template_id: Number(r.template_id),
        resales: Number(r.resales),
        median_usd: Number(r.median_usd),
        last_sale_at: String(r.last_sale_at),
      })),
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/**
 * A pack type is shown only with this many VALUED openings in 30 days. Re-run 2026-11-29 evening on
 * FRESH-pull values (1,000 samples per size from the older half, newer half's median = answer):
 * at 50 every testable pack type landed within ±25 % ≥ 94.7 % of the time; at 40 Limited Player
 * fell to 89.6 %, at 30 to 86.9 %. (The earlier 30 was set on the all-Player values, since replaced.)
 */
export const PACK_RETURNS_MIN_VALUED = 50

/** Rows older than this render as "out of date", never as current (all 8 hourly refreshes failed silently on 11-29). */
export const PACK_RETURNS_MAX_AGE_HOURS = 3

/**
 * ON again 2026-11-29 evening. It was OFF 11:44 AM → evening because openings were valued at
 * all-Player comparables while FRESH pulls sell for a median 2.0–3.7× those (2026-11-29); values are
 * now fresh-pull comparables (20261129211500) and line up with — and sit below — sealed-pack resale.
 */
export const PACK_RETURNS_PUBLISHED = true

export async function readPackReturns(): Promise<Read<PackReturnRow[]>> {
  try {
    const { data, error } = await boundedRead(
      db.from("mfl_pack_returns").select("template_id,template_name,players_per_pack,openings,attributed,valued,median_usd,p25_usd,p75_usd,mean_usd,pack_price_usd,computed_at").order("valued", { ascending: false }),
      "flow-items/pack-returns",
    )
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    const num = (v: unknown) => (v === null || v === undefined ? null : Number(v))
    const staleBefore = Date.now() - PACK_RETURNS_MAX_AGE_HOURS * 3_600_000
    return {
      ok: true,
      value: (data as Array<Record<string, unknown>>).map((r) => ({
        template_id: Number(r.template_id),
        template_name: (r.template_name as string | null) ?? null,
        players_per_pack: num(r.players_per_pack),
        openings: Number(r.openings),
        attributed: Number(r.attributed),
        valued: Number(r.valued),
        median_usd: num(r.median_usd),
        p25_usd: num(r.p25_usd),
        p75_usd: num(r.p75_usd),
        mean_usd: num(r.mean_usd),
        pack_price_usd: num(r.pack_price_usd),
        computed_at: String(r.computed_at),
        stale: !(new Date(String(r.computed_at)).getTime() >= staleBefore),
      })),
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

// ── MFL's own API, read in a browser (2026-12-06, lib/flow-items/mfl-api-reader.ts) ───────────
//
// Listings are a CENSUS per complete marketplace walk (20261206184050): no complete recent walk
// means "RPC doesn't know what is listed", which is a different answer from "nothing is listed".

/** The census covers listings made in this many days (the reader's MFL_LISTING_HORIZON_DAYS; pinned equal). */
export const LISTINGS_HORIZON_DAYS = 3
/** A walk older than this is not shown as current. The reader runs twice a day. */
export const LISTINGS_MAX_AGE_HOURS = 30
/** A listing is compared only against at least this many sales at its exact rating + position group. */
export const LISTING_BOARD_MIN_COMPS = 10
/** Default age ceiling on the board: age is not in the comparison yet, and Players 29+ sold for about 0.6× younger ones at the same rating (200-sale sample, 2026-11-29). */
export const LISTING_BOARD_DEFAULT_MAX_AGE = 28

export interface ListingsStatus {
  /** When the latest COMPLETE walk finished; null = there has never been one. */
  walkFinishedAt: string | null
  walkIsRecent: boolean
  /** Listings still open from that walk (sold ones removed); null unless the walk is recent. */
  open: number | null
  openWithAge: number | null
}

/** `timeoutMs`: how long to wait for the answer; the kept copy waits longer than a page would (lib/flow-items/mfl-listings-kept.ts). */
export async function readListingsStatus(timeoutMs?: number): Promise<Read<ListingsStatus>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_listings_status", { p_max_age_hours: LISTINGS_MAX_AGE_HOURS }), "flow-items/listings-status", timeoutMs)
    if (error || !data || typeof data !== "object") return { ok: false, error: String(error?.message ?? "no data") }
    const d = data as Record<string, unknown>
    const recent = d.walk_is_recent === true
    return {
      ok: true,
      value: {
        walkFinishedAt: typeof d.walk_finished_at === "string" ? d.walk_finished_at : null,
        walkIsRecent: recent,
        open: recent && d.open != null ? Number(d.open) : null,
        openWithAge: recent && d.open_with_age != null ? Number(d.open_with_age) : null,
      },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface ListingBoardRow {
  listing_id: number
  player_id: number
  name: string | null
  image_url: string | null
  overall: number
  positions: string[] | null
  position_group: string | null
  age: number | null
  fresh: boolean
  price_usd: number
  listed_at: string | null
  comp_sales: number
  comp_p25_usd: number
  comp_p75_usd: number
  /** What priced the row (get_mfl_listing_board_v2): fresh pulls by rating + age, or rating + position; others by rating + position, lowered for age when a multiplier < 1 applies. */
  comp_basis: "fresh_rating_and_age" | "fresh_rating_and_position" | "rating_and_position_age_adjusted" | "rating_and_position"
  age_multiplier: number | null
}

export interface ListingBoardQuery {
  minOverall?: number | null
  maxOverall?: number | null
  /** null = every age, including listings whose age RPC has not read. */
  maxAge?: number | null
  limit?: number
}

/** Open listings priced under the middle half of what similar Players sold for; `matched` counts all that qualify. */
export async function readListingBoard(q: ListingBoardQuery = {}, timeoutMs?: number): Promise<Read<{ rows: ListingBoardRow[]; matched: number }>> {
  try {
    const { data, error } = await boundedRead(
      db.rpc("get_mfl_listing_board_v2", {
        p_min_overall: q.minOverall ?? null,
        p_max_overall: q.maxOverall ?? null,
        p_max_age: q.maxAge ?? null,
        p_min_comps: LISTING_BOARD_MIN_COMPS,
        p_limit: Math.min(Math.max(q.limit ?? 50, 1), 200),
        p_max_age_hours: LISTINGS_MAX_AGE_HOURS,
      }),
      "flow-items/listing-board",
      timeoutMs,
    )
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    const rows = data as Array<Record<string, unknown>>
    return {
      ok: true,
      value: {
        matched: rows.length ? Number(rows[0].matched) : 0,
        rows: rows.map((r) => ({
          listing_id: Number(r.listing_id),
          player_id: Number(r.player_id),
          name: (r.name as string | null) ?? null,
          image_url: (r.image_url as string | null) ?? null,
          overall: Number(r.overall),
          positions: (r.positions as string[] | null) ?? null,
          position_group: (r.position_group as string | null) ?? null,
          age: r.age == null ? null : Number(r.age),
          fresh: r.fresh === true,
          price_usd: Number(r.price_usd),
          listed_at: (r.listed_at as string | null) ?? null,
          comp_sales: Number(r.comp_sales),
          comp_p25_usd: Number(r.comp_p25_usd),
          comp_p75_usd: Number(r.comp_p75_usd),
          comp_basis: (["fresh_rating_and_age", "fresh_rating_and_position", "rating_and_position_age_adjusted"] as const).find((b) => b === r.comp_basis) ?? "rating_and_position",
          age_multiplier: r.age_multiplier == null ? null : Number(r.age_multiplier),
        })),
      },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/**
 * An MFL Player's age (2026-12-24): the age RPC last read from MFL's API plus a year for every season turn
 * since that read (lib/flow-items/mfl-season.ts). A failed read of the turn detector does not fail the age:
 * the recorded turns stand on their own.
 */
export async function readPlayerAge(playerId: number, now: number = Date.now()): Promise<Read<AgeNow | null>> {
  try {
    const [ageRes, turnRes] = await Promise.all([
      boundedRead(db.from("mfl_player_api").select("age,read_at").eq("player_id", playerId).maybeSingle(), "flow-items/player-age"),
      mflLastAgeTurn(),
    ])
    if (ageRes.error) return { ok: false, error: String(ageRes.error.message ?? ageRes.error) }
    const d = ageRes.data as { age: number | null; read_at: string } | null
    if (!d || d.age == null) return { ok: true, value: null }
    return { ok: true, value: ageNow(Number(d.age), d.read_at, !turnRes.error && typeof turnRes.data === "string" ? turnRes.data : null, now) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

// ── MFL squads found (2026-12-06, mfl_wallet_holdings — lib/flow-items/mfl-census.ts) ─────────
export interface SquadBoard {
  /** Wallets RPC found holding any MFL item, system accounts left out. NOT every holder. */
  holders: number
  playerHolders: number
  players: number
  clubs: number
  packs: number
  /** Players sitting in MFL's own accounts (pack distribution), not in `players`. */
  systemPlayers: number
  /** Players in accounts RPC cannot tell from a service account (left off the ranking, not in `players`). 0 on the first function. */
  unrankedPlayers: number
  unrankedAccounts: number
  oldestCheck: string | null
  newestCheck: string | null
  /** Strength is null until the squad stats have been computed for the wallet (or it holds no rated Player). */
  top: Array<{ address: string; username: string | null; players: number; clubs: number; packs: number; bestOverall: number | null; top11Avg: number | null; rated85Plus: number | null }>
  /** By the average rating of a squad's best 11 Players (squads with 11+ rated Players). Empty on a pre-strength function. */
  strongest: Array<{ address: string; username: string | null; players: number; bestOverall: number | null; top11Avg: number; rated85Plus: number | null }>
}

/** ok + newestCheck null = the census has not run yet (not "nobody holds MFL"). */
export async function readMflSquadBoard(limit = 25): Promise<Read<SquadBoard>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_squad_board", { p_limit: limit }), "flow-items/mfl-squads")
    if (error || !data || typeof data !== "object") return { ok: false, error: String(error?.message ?? "no data") }
    const d = data as Record<string, unknown>
    const n = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))
    const holders = n(d.holders), players = n(d.players), clubs = n(d.clubs), packs = n(d.packs)
    if (holders === null || players === null || clubs === null || packs === null || !Array.isArray(d.top)) return { ok: false, error: "squad board: unexpected shape" }
    return {
      ok: true,
      value: {
        holders, players, clubs, packs,
        playerHolders: n(d.player_holders) ?? 0,
        systemPlayers: n(d.system_players) ?? 0,
        unrankedPlayers: n(d.unranked_players) ?? 0,
        unrankedAccounts: n(d.unranked_accounts) ?? 0,
        oldestCheck: (d.oldest_check as string | null) ?? null,
        newestCheck: (d.newest_check as string | null) ?? null,
        top: (d.top as Array<Record<string, unknown>>).map((t) => ({
          address: String(t.address), username: (t.username as string | null) ?? null,
          players: Number(t.players), clubs: Number(t.clubs), packs: Number(t.packs),
          bestOverall: n(t.best_overall), top11Avg: n(t.top11_avg), rated85Plus: n(t.rated_85_plus),
        })),
        strongest: (Array.isArray(d.strongest) ? (d.strongest as Array<Record<string, unknown>>) : [])
          .filter((t) => n(t.top11_avg) !== null)
          .map((t) => ({
            address: String(t.address), username: (t.username as string | null) ?? null, players: Number(t.players),
            bestOverall: n(t.best_overall), top11Avg: n(t.top11_avg) as number, rated85Plus: n(t.rated_85_plus),
          })),
      },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}


/** A wallet's place among the squads RPC found (get_mfl_squad_rank). `rank` null = not ranked: an empty squad, one of MFL's own / unidentified accounts, or no census yet (`countedAt` null). */
export interface SquadRank {
  rank: number | null
  of: number | null
  countedAt: string | null
}

/** `players` is the count just read live from Flow, so an unseen wallet still gets an answer. */
export async function readMflSquadRank(address: string, players: number): Promise<Read<SquadRank>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_squad_rank", { p_address: address, p_players: players }), "flow-items/mfl-squad-rank")
    if (error || !data || typeof data !== "object") return { ok: false, error: String(error?.message ?? "no data") }
    const d = data as Record<string, unknown>
    const n = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))
    return { ok: true, value: { rank: n(d.rank), of: n(d.of), countedAt: (d.counted_at as string | null) ?? null } }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Who holds an MFL Player, from the daily squad census (wallets RPC knows). `kind`: collector · mfl (MFL's own account: not pulled yet) · unidentified · system. */
export interface PlayerHolder {
  address: string
  username: string | null
  checkedAt: string
  kind: "collector" | "mfl" | "unidentified" | "system"
}

/** ok + null = not found in any wallet RPC knows (NOT "nobody holds it"). */
export async function readMflPlayerHolder(playerId: number): Promise<Read<PlayerHolder | null>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_player_holder", { p_player_id: playerId }), "flow-items/mfl-player-holder")
    if (error) return { ok: false, error: String(error.message ?? "read failed") }
    if (data === null || data === undefined) return { ok: true, value: null }
    const d = data as Record<string, unknown>
    const kind = d.kind === "mfl" || d.kind === "unidentified" || d.kind === "system" ? d.kind : "collector"
    if (typeof d.address !== "string" || typeof d.checked_at !== "string") return { ok: false, error: "player holder: unexpected shape" }
    return { ok: true, value: { address: d.address, username: (d.username as string | null) ?? null, checkedAt: d.checked_at, kind } }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** How many of the Players RPC has read from the chain are rated `overall` or higher / exactly `overall`. */
export interface RatingRarity {
  overall: number
  playersRead: number
  atOrAbove: number
  same: number
}

export async function readMflRatingRarity(overall: number): Promise<Read<RatingRarity>> {
  try {
    const { data, error } = await mflRatingRarity(overall)
    if (error || !data || typeof data !== "object") return { ok: false, error: String(error?.message ?? "no data") }
    const d = data as Record<string, unknown>
    const n = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))
    const playersRead = n(d.players_read), atOrAbove = n(d.at_or_above), same = n(d.same)
    if (playersRead === null || atOrAbove === null || same === null) return { ok: false, error: "rating rarity: unexpected shape" }
    return { ok: true, value: { overall, playersRead, atOrAbove, same } }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Players still in MFL's distribution account (not pulled yet), by rating band, as of the last squad census. */
export interface UnpulledPool {
  players: number
  /** Players in the account whose rating RPC has not read: in no band. */
  unread: number
  checkedAt: string
  bands: Array<{ label: string; players: number }>
  best: Array<{ nft_id: number; name: string | null; overall: number; positions: string[] | null }>
}

const POOL_BANDS: Array<[string, string]> = [["90_plus", "90+"], ["85_89", "85–89"], ["80_84", "80–84"], ["75_79", "75–79"], ["70_74", "70–74"], ["65_69", "65–69"], ["under_65", "Under 65"]]

/** ok + null = not computed yet (NOT "nothing left to pull"). */
export async function readMflUnpulledPool(): Promise<Read<UnpulledPool | null>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_unpulled_pool"), "flow-items/mfl-unpulled-pool")
    if (error) return { ok: false, error: String(error.message ?? "read failed") }
    if (data === null || data === undefined) return { ok: true, value: null }
    const d = data as Record<string, unknown>
    const n = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))
    const players = n(d.players), unread = n(d.unread)
    const bandsRaw = d.bands as Record<string, unknown> | null
    if (players === null || unread === null || typeof d.checked_at !== "string" || !bandsRaw || typeof bandsRaw !== "object") return { ok: false, error: "unpulled pool: unexpected shape" }
    const bands: UnpulledPool["bands"] = []
    for (const [key, label] of POOL_BANDS) {
      const v = n(bandsRaw[key])
      if (v === null) return { ok: false, error: "unpulled pool: a band is missing" }
      bands.push({ label, players: v })
    }
    const best = (Array.isArray(d.best) ? (d.best as Array<Record<string, unknown>>) : [])
      .filter((b) => n(b.nft_id) !== null && n(b.overall) !== null)
      .map((b) => ({ nft_id: Number(b.nft_id), name: (b.name as string | null) ?? null, overall: Number(b.overall), positions: Array.isArray(b.positions) ? (b.positions as string[]) : null }))
    return { ok: true, value: { players, unread, checkedAt: d.checked_at, bands, best } }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Stored age multipliers (mfl_age_multipliers). An empty list = not computed yet; ageAdjusted then changes nothing. */
export async function readMflAgeMultipliers(): Promise<Read<AgeMultiplier[]>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_age_multipliers"), "flow-items/mfl-age-multipliers")
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    return {
      ok: true,
      value: (data as Array<Record<string, unknown>>).map((r) => ({
        age_band: Number(r.age_band), sales: Number(r.sales),
        multiplier: r.multiplier === null || r.multiplier === undefined || !Number.isFinite(Number(r.multiplier)) ? null : Number(r.multiplier),
      })),
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** One Player's rating change, bounded: the old value was read within 10 days of the change being seen. */
export interface RatingChange { oldOverall: number; newOverall: number; oldReadAt: string; seenAt: string }

/** Ratings that rose in the window (catalog walk, mfl_player_rating_changes). `windowFrom` null = nothing recorded in the window yet. */
export interface RatingRisers {
  playersRisen: number
  playersFallen: number
  windowFrom: string | null
  windowTo: string | null
  rows: Array<RatingChange & { player_id: number; name: string | null; positions: string[] | null }>
}

function ratingChange(d: Record<string, unknown>): RatingChange | null {
  const o = Number(d.old_overall), n = Number(d.new_overall)
  if (!Number.isInteger(o) || !Number.isInteger(n) || typeof d.old_read_at !== "string" || typeof d.seen_at !== "string") return null
  return { oldOverall: o, newOverall: n, oldReadAt: d.old_read_at, seenAt: d.seen_at }
}

export async function readMflRatingRisers(days = 8, limit = 12): Promise<Read<RatingRisers>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_rating_risers", { p_days: days, p_limit: limit }), "flow-items/mfl-rating-risers")
    if (error || !data || typeof data !== "object") return { ok: false, error: String(error?.message ?? "no data") }
    const d = data as Record<string, unknown>
    const risen = Number(d.players_risen), fallen = Number(d.players_fallen)
    if (!Number.isInteger(risen) || !Number.isInteger(fallen) || !Array.isArray(d.rows)) return { ok: false, error: "rating risers: unexpected shape" }
    const rows: RatingRisers["rows"] = []
    for (const r of d.rows as Array<Record<string, unknown>>) {
      const c = ratingChange(r)
      if (!c || !Number.isSafeInteger(Number(r.player_id))) return { ok: false, error: "rating risers: unreadable row" }
      rows.push({ ...c, player_id: Number(r.player_id), name: (r.name as string | null) ?? null, positions: Array.isArray(r.positions) ? (r.positions as string[]) : null })
    }
    return { ok: true, value: { playersRisen: risen, playersFallen: fallen, windowFrom: (d.window_from as string | null) ?? null, windowTo: (d.window_to as string | null) ?? null, rows } }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** ok + null = no bounded change recorded for this Player (NOT "its rating never changed"). */
export async function readMflPlayerRatingChange(playerId: number): Promise<Read<RatingChange | null>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_player_rating_change", { p_player_id: playerId }), "flow-items/mfl-player-rating-change")
    if (error) return { ok: false, error: String(error.message ?? "read failed") }
    if (data === null || data === undefined) return { ok: true, value: null }
    const c = ratingChange(data as Record<string, unknown>)
    return c ? { ok: true, value: c } : { ok: false, error: "rating change: unexpected shape" }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface CatalogQuery {
  minOverall?: number | null
  maxOverall?: number | null
  position?: string | null
  maxAgeAtMint?: number | null
  page?: number
}

export const CATALOG_PAGE_SIZE = 50
/** get_mfl_player_catalog refuses an offset past 5,000: the last page the browser offers. */
export const CATALOG_MAX_PAGE = 100

export interface CatalogPlayer {
  nft_id: number
  name: string | null
  overall: number
  positions: string[] | null
  age_at_mint: number | null
  holder: { address: string; username: string | null; kind: PlayerHolder["kind"] } | null
}

/** Every MFL Player RPC has read from the chain, highest rated first. `holder` null = not found in a wallet RPC knows. */
export async function readMflPlayerCatalog(q: CatalogQuery = {}): Promise<Read<{ rows: CatalogPlayer[]; hasMore: boolean; page: number }>> {
  const page = Math.min(Math.max(Math.trunc(q.page ?? 1) || 1, 1), CATALOG_MAX_PAGE)
  try {
    const { data, error } = await boundedRead(
      db.rpc("get_mfl_player_catalog", {
        p_min_overall: q.minOverall ?? null, p_max_overall: q.maxOverall ?? null, p_position: q.position ?? null,
        p_max_age_at_mint: q.maxAgeAtMint ?? null, p_limit: CATALOG_PAGE_SIZE, p_offset: (page - 1) * CATALOG_PAGE_SIZE,
      }),
      "flow-items/mfl-player-catalog",
    )
    if (error || !data || typeof data !== "object" || !Array.isArray((data as Record<string, unknown>).rows)) return { ok: false, error: String(error?.message ?? "no data") }
    const d = data as { rows: Array<Record<string, unknown>>; has_more?: unknown }
    return {
      ok: true,
      value: {
        page,
        hasMore: d.has_more === true && page < CATALOG_MAX_PAGE,
        rows: d.rows.map((r) => {
          const h = r.holder as Record<string, unknown> | null
          const kind = h && (h.kind === "mfl" || h.kind === "unidentified" || h.kind === "system") ? h.kind : "collector"
          return {
            nft_id: Number(r.nft_id), name: (r.name as string | null) ?? null, overall: Number(r.overall),
            positions: Array.isArray(r.positions) ? (r.positions as string[]) : null,
            age_at_mint: r.age_at_mint === null || r.age_at_mint === undefined ? null : Number(r.age_at_mint),
            holder: h && typeof h.address === "string" ? { address: h.address, username: (h.username as string | null) ?? null, kind } : null,
          }
        }),
      },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface MflDailyRow {
  day: string
  player_usd: number
  club_usd: number
  pack_resale_usd: number
  pack_primary_usd: number
  sales: number
  buyers: number
  openings: number
  openers: number
}

/**
 * MFL sales and Pack openings per Pacific day (get_mfl_daily_activity, 2026-12-11). The function
 * returns EVERY day in the window, so a short or malformed answer is a failed read, never a
 * run of quiet days: fewer rows than asked → ok:false.
 */
export async function readMflDailyActivity(days = 30): Promise<Read<MflDailyRow[]>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_daily_activity", { p_days: days }), "flow-items/mfl-daily-activity")
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))
    const rows: MflDailyRow[] = []
    for (const r of data as Array<Record<string, unknown>>) {
      const f = [num(r.player_usd), num(r.club_usd), num(r.pack_resale_usd), num(r.pack_primary_usd), num(r.sales), num(r.buyers), num(r.openings), num(r.openers)]
      if (typeof r.day !== "string" || f.some((x) => x === null)) return { ok: false, error: "daily activity: unexpected shape" }
      const [player_usd, club_usd, pack_resale_usd, pack_primary_usd, sales, buyers, openings, openers] = f as number[]
      rows.push({ day: r.day, player_usd, club_usd, pack_resale_usd, pack_primary_usd, sales, buyers, openings, openers })
    }
    if (rows.length !== Math.max(1, Math.min(days, 90))) return { ok: false, error: `daily activity: ${rows.length} days returned for ${days}` }
    return { ok: true, value: rows }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface MflPackDropRow {
  templateId: number | null
  name: string | null
  packType: string | null
  sold: number
  usd: number
  medianUsd: number
  buyers: number
  opened: number
  firstSoldAt: string
  lastSoldAt: string
}

/**
 * MFL's own (primary) Pack sales by Pack type (get_mfl_pack_drops, 2026-12-11). The type comes
 * from the Pack's mint when the sale row lacks it; a row with no type at all is kept (templateId
 * null) so the totals still add up to the overview's "sold by MFL itself" line.
 */
export async function readMflPackDrops(days = 30): Promise<Read<MflPackDropRow[]>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_pack_drops", { p_days: days }), "flow-items/mfl-pack-drops")
    if (error || !Array.isArray(data)) return { ok: false, error: String(error?.message ?? "no data") }
    const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))
    const rows: MflPackDropRow[] = []
    for (const r of data as Array<Record<string, unknown>>) {
      const sold = num(r.sold), usd = num(r.usd), med = num(r.median_usd), buyers = num(r.buyers), opened = num(r.opened)
      if (sold === null || usd === null || med === null || buyers === null || opened === null || typeof r.first_sold_at !== "string" || typeof r.last_sold_at !== "string") {
        return { ok: false, error: "pack drops: unexpected shape" }
      }
      rows.push({ templateId: num(r.template_id), name: (r.name as string | null) ?? null, packType: (r.pack_type as string | null) ?? null, sold, usd, medianUsd: med, buyers, opened, firstSoldAt: r.first_sold_at, lastSoldAt: r.last_sold_at })
    }
    return { ok: true, value: rows }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface MflWalletPulls {
  days: number
  opened: number
  byPack: Array<{ templateId: number | null; name: string | null; opened: number }>
  playersDelivered: number
  rated: number
  best: Array<{ nft_id: number; name: string | null; overall: number; positions: string[] | null }>
}

/**
 * One wallet's MFL Pack openings and the Players MFL delivered to it (get_mfl_wallet_pulls,
 * 2026-12-11) — the binder's "Packs opened" section. A failed read is ok:false, never zeros.
 */
export async function readMflWalletPulls(address: string, days = 90): Promise<Read<MflWalletPulls>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_wallet_pulls", { p_address: address, p_days: days }), "flow-items/mfl-wallet-pulls")
    if (error || !data || typeof data !== "object") return { ok: false, error: String(error?.message ?? "no data") }
    const d = data as Record<string, unknown>
    const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))
    const days_ = num(d.days), opened = num(d.opened), delivered = num(d.players_delivered), rated = num(d.rated)
    if (days_ === null || opened === null || delivered === null || rated === null || !Array.isArray(d.by_pack) || !Array.isArray(d.best)) {
      return { ok: false, error: "wallet pulls: unexpected shape" }
    }
    return {
      ok: true,
      value: {
        days: days_,
        opened,
        playersDelivered: delivered,
        rated,
        byPack: (d.by_pack as Array<Record<string, unknown>>).map((p) => ({ templateId: num(p.template_id), name: (p.name as string | null) ?? null, opened: num(p.opened) ?? 0 })),
        best: (d.best as Array<Record<string, unknown>>)
          .filter((b) => num(b.nft_id) !== null && num(b.overall) !== null)
          .map((b) => ({ nft_id: Number(b.nft_id), name: (b.name as string | null) ?? null, overall: Number(b.overall), positions: Array.isArray(b.positions) ? (b.positions as string[]) : null })),
      },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface MflSimilarListing {
  listingId: number
  playerId: number
  name: string | null
  overall: number
  positions: string[] | null
  age: number | null
  priceUsd: number
  listedAt: string | null
  isThisPlayer: boolean
}

export interface MflSimilarListings {
  /** When the census this answer comes from finished (the Chrome reader's last complete walk). */
  walkFinishedAt: string
  /** How many open listings share the rating + position group (this Player's own included). */
  openInGroup: number
  rows: MflSimilarListing[]
}

/**
 * "Listed now" on an MFL Player page (get_mfl_similar_listings over mfl_open_listings_cache,
 * 2026-12-11): open listings of Players with the same rating and position group, this Player first
 * when it is listed. THREE states: ok:false = the read failed; ok + null = the census is missing or
 * older than 30 hours (nothing can be said about what is listed); ok + rows [] = a fresh census holds
 * no listing in this group. The census only covers listings created in the 3 days before it ran.
 */
export async function readMflSimilarListings(playerId: number, limit = 8): Promise<Read<MflSimilarListings | null>> {
  try {
    const [fresh, rowsRes] = await Promise.all([
      mflListingsWalk(),
      boundedRead(db.rpc("get_mfl_similar_listings", { p_player_id: playerId, p_limit: limit }), "flow-items/mfl-similar-listings"),
    ])
    if (fresh.error) return { ok: false, error: String(fresh.error.message ?? "read failed") }
    if (rowsRes.error) return { ok: false, error: String(rowsRes.error.message ?? "read failed") }
    const walk = (fresh.data as Array<{ walk_finished_at: string }> | null)?.[0]?.walk_finished_at
    if (typeof walk !== "string") return { ok: true, value: null }
    if (Date.now() - new Date(walk).getTime() > 30 * 3600_000) return { ok: true, value: null }
    const raw = (rowsRes.data as Array<Record<string, unknown>> | null) ?? []
    const rows: MflSimilarListing[] = []
    for (const r of raw) {
      // Number(null) is 0 — a missing price must fail the read, not list a Player for $0.
      const n = (x: unknown) => (x === null || x === undefined || x === "" ? NaN : Number(x))
      const listingId = n(r.listing_id), playerId_ = n(r.player_id), overall = n(r.overall), price = n(r.price_usd)
      if (![listingId, playerId_, overall, price].every(Number.isFinite)) return { ok: false, error: "similar listings: unexpected shape" }
      rows.push({
        listingId,
        playerId: playerId_,
        name: (r.name as string | null) ?? null,
        overall,
        positions: Array.isArray(r.positions) ? (r.positions as string[]) : null,
        age: r.age === null || r.age === undefined ? null : Number(r.age),
        priceUsd: price,
        listedAt: (r.listed_at as string | null) ?? null,
        isThisPlayer: r.is_this_player === true,
      })
    }
    const openInGroup = raw.length > 0 ? Number(raw[0].open_in_group) : 0
    return { ok: true, value: { walkFinishedAt: walk, openInGroup: Number.isFinite(openInGroup) ? openInGroup : rows.length, rows } }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface MflClubOwner {
  address: string
  /** When RPC saw the Club there ("wallet_check"), or the sale that moved it after that check ("sale"). */
  checkedAt: string | null
  source: "wallet_check" | "sale"
  username: string | null
  kind: "collector" | "mfl" | "unidentified" | "system"
  /** False when RPC has never counted the owner's wallet — the numbers below are then null. */
  counted: boolean
  clubs: number | null
  players: number | null
  bestOverall: number | null
  top11Avg: number | null
  rated85Plus: number | null
  statsAt: string | null
  best: Array<{ nft_id: number; name: string | null; overall: number; positions: string[] | null }>
}

/**
 * Who holds an MFL Club and what that wallet holds (get_mfl_club_owner, 2026-12-11). MFL assigns
 * Players to Clubs inside the game, so this is the OWNER'S WALLET, never "this Club's squad".
 * ok + null = no holder recorded (not "nobody owns it"); a failed read is ok:false.
 */
export async function readMflClubOwner(clubId: number): Promise<Read<MflClubOwner | null>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_club_owner", { p_club_id: clubId }), "flow-items/mfl-club-owner")
    if (error) return { ok: false, error: String(error.message ?? "read failed") }
    if (data === null || data === undefined) return { ok: true, value: null }
    const d = data as Record<string, unknown>
    if (typeof d.address !== "string" || typeof d.counted !== "boolean" || !Array.isArray(d.best)) return { ok: false, error: "club owner: unexpected shape" }
    const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))
    const kind = d.kind === "mfl" || d.kind === "unidentified" || d.kind === "system" ? d.kind : "collector"
    return {
      ok: true,
      value: {
        address: d.address,
        checkedAt: typeof d.checked_at === "string" ? d.checked_at : null,
        source: d.source === "sale" ? "sale" : "wallet_check",
        username: (d.username as string | null) ?? null,
        kind,
        counted: d.counted,
        clubs: num(d.clubs),
        players: num(d.players),
        bestOverall: num(d.best_overall),
        top11Avg: num(d.top11_avg),
        rated85Plus: num(d.rated_85_plus),
        statsAt: typeof d.stats_at === "string" ? d.stats_at : null,
        best: (d.best as Array<Record<string, unknown>>)
          .filter((b) => num(b.nft_id) !== null && num(b.overall) !== null)
          .map((b) => ({ nft_id: Number(b.nft_id), name: (b.name as string | null) ?? null, overall: Number(b.overall), positions: Array.isArray(b.positions) ? (b.positions as string[]) : null })),
      },
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface MflWalletListings {
  walkFinishedAt: string
  listings: Array<{ listing_id: number; player_id: number; name: string | null; overall: number | null; positions: string[] | null; age: number | null; price_usd: number; listed_at: string | null }>
}

/**
 * The Players a wallet has listed, from the latest MFL listings census (get_mfl_wallet_listings,
 * 2026-12-11). ok + null = the census is missing or older than 30 hours (say RPC can't tell);
 * ok + [] = none of this wallet's listings are in a fresh census. Covers listings created in the
 * 3 days before that read.
 */
export async function readMflWalletListings(address: string): Promise<Read<MflWalletListings | null>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_wallet_listings", { p_address: address }), "flow-items/mfl-wallet-listings")
    if (error) return { ok: false, error: String(error.message ?? "read failed") }
    if (data === null || data === undefined) return { ok: true, value: null }
    const d = data as Record<string, unknown>
    if (typeof d.walk_finished_at !== "string" || !Array.isArray(d.listings)) return { ok: false, error: "wallet listings: unexpected shape" }
    const n = (x: unknown) => (x === null || x === undefined || x === "" ? NaN : Number(x))
    const listings: MflWalletListings["listings"] = []
    for (const r of d.listings as Array<Record<string, unknown>>) {
      const listing_id = n(r.listing_id), player_id = n(r.player_id), price = n(r.price_usd)
      if (![listing_id, player_id, price].every(Number.isFinite)) return { ok: false, error: "wallet listings: unexpected row" }
      listings.push({
        listing_id, player_id, price_usd: price,
        name: (r.name as string | null) ?? null,
        overall: Number.isFinite(n(r.overall)) ? n(r.overall) : null,
        positions: Array.isArray(r.positions) ? (r.positions as string[]) : null,
        age: Number.isFinite(n(r.age)) ? n(r.age) : null,
        listed_at: (r.listed_at as string | null) ?? null,
      })
    }
    return { ok: true, value: { walkFinishedAt: d.walk_finished_at, listings } }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface MflTopBuyers {
  days: number
  buyers: number
  usd: number
  top: Array<{ address: string; username: string | null; usd: number; purchases: number; players: number; clubs: number; packsResale: number; packsFromMflUsd: number; biggestUsd: number | null; biggest: { kind: string; nft_id: number; name: string | null } | null }>
}

/** The biggest MFL buyers of the last N days (get_mfl_top_buyers, 2026-12-11). A failed or malformed read is ok:false, never an empty board. */
export async function readMflTopBuyers(days = 7, limit = 10): Promise<Read<MflTopBuyers>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_top_buyers", { p_days: days, p_limit: limit }), "flow-items/mfl-top-buyers")
    if (error || !data || typeof data !== "object") return { ok: false, error: String(error?.message ?? "no data") }
    const d = data as Record<string, unknown>
    const n = (x: unknown) => (x === null || x === undefined || x === "" ? NaN : Number(x))
    if (![n(d.days), n(d.buyers), n(d.usd)].every(Number.isFinite) || !Array.isArray(d.top)) return { ok: false, error: "top buyers: unexpected shape" }
    const top: MflTopBuyers["top"] = []
    for (const r of d.top as Array<Record<string, unknown>>) {
      if (typeof r.address !== "string" || !Number.isFinite(n(r.usd))) return { ok: false, error: "top buyers: unexpected row" }
      const big = r.biggest as Record<string, unknown> | null
      top.push({
        address: r.address,
        username: (r.username as string | null) ?? null,
        usd: n(r.usd),
        purchases: n(r.purchases) || 0,
        players: n(r.players) || 0,
        clubs: n(r.clubs) || 0,
        packsResale: n(r.packs_resale) || 0,
        packsFromMflUsd: n(r.packs_from_mfl_usd) || 0,
        biggestUsd: Number.isFinite(n(r.biggest_usd)) ? n(r.biggest_usd) : null,
        biggest: big && typeof big.kind === "string" && Number.isFinite(n(big.nft_id)) ? { kind: big.kind, nft_id: n(big.nft_id), name: (big.name as string | null) ?? null } : null,
      })
    }
    return { ok: true, value: { days: n(d.days), buyers: n(d.buyers), usd: n(d.usd), top } }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** When MFL's latest season turn started (get_mfl_last_age_turn, 2026-12-11). ok + null = no turn seen since the age log began. */
export async function readMflLastAgeTurn(): Promise<Read<string | null>> {
  try {
    const { data, error } = await mflLastAgeTurn()
    if (error) return { ok: false, error: String(error.message ?? "read failed") }
    return { ok: true, value: typeof data === "string" ? data : null }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
