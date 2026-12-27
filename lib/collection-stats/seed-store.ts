// lib/collection-stats/seed-store.ts
//
// THE OVERVIEW PAGE'S FIRST FRAME, FROM A COPY STORED ONCE AN HOUR (2026-12-26).
//
// Every collection Overview page seeds its KPI band on the server from `get_collection_stats`
// (lib/collection-stats/read.ts, review E2). That read is heavy (78,288 blocks for Disney Pinnacle on
// production, 3:01 PM PT 12-26; 28,237 a call on average over 49,231 calls since 08-11) and it ran inside
// the page render under an 8 s bound. A deploy empties the page cache, so the first renders after it all run
// the read at once: the page's failed-seed line was logged 34 times in the 23 hours to 3:15 PM PT 12-26
// (28 of them on /disney-pinnacle/overview), on more than twenty deployments, every one a read past the 8 s
// bound. A failed seed is NULL, and
// the segment is ISR (1 h), so the page then served em-dashes as its first frame to every crawler for up to
// an hour. The client re-reads on mount, so a visitor's numbers arrived a moment later; a crawler's did not.
//
// So the read moves off the render. `/api/cron/refresh-insights-cache` (every 15 minutes) stores one COMPLETE
// read per collection per hour in `public_board_snapshots`, one row per collection under
// `collection-stats:<slug>` (lib/collection-stats/seed-warm.ts). The page asks for that row first.
//
// WHAT THE PAGE SERVES, IN ORDER (readCollectionStatsForPage, read.ts):
//   1. a stored copy read no longer ago than SEED_FRESH_MS: that is the seed, and no heavy read runs;
//   2. otherwise the live read, exactly as before;
//   3. only when that live read FAILED: a stored copy up to SEED_STALE_CEILING_MS old. The failed read is
//      still logged as a failed read;
//   4. otherwise the failure, and the seed is NULL as before.
//
// ⚠ ONE FIELD IS RELATIVE TO THE READ: `fmv_age_minutes` ("FMV updated N min ago"). Served from a copy it
// would understate the age by the copy's own age, so a stored seed carries it as NULL: the pill shows its
// loading state until the client's own read (on mount, always live) fills it. Every other field is a count,
// a sum over a stated window, or an absolute time.
//
// ⚠ A row is written only from a COMPLETE read: the function answered, and no side read flagged itself
// `*_failed`. A partial read stored for an hour would be a failure published as the fact.
//
// These rows are NOT boards: they are not in WARM_BOARDS, nothing renders one directly, and
// readBoardSnapshotAges() ignores keys it does not know.

import { supabaseAdmin } from "@/lib/supabase"
import { loggedBoundedRead } from "@/lib/api/logged-bounded-read"

export const SEED_KEY_PREFIX = "collection-stats:"
/** The warm job refreshes a row once it is this old (less a 2-minute slack, as the hourly boards do). */
export const SEED_REFRESH_EVERY_MS = 60 * 60 * 1000
/** A stored copy this fresh IS the seed. One missed hourly warm stays inside it. */
export const SEED_FRESH_MS = 90 * 60 * 1000
/** After a FAILED live read, a stored copy up to this old is the first frame. Older: the failure stands. */
export const SEED_STALE_CEILING_MS = 6 * 60 * 60 * 1000
/** A stored row this old means the hourly refresh has not landed for an hour past due: the warm job reports it. */
export const SEED_REPORTABLE_AGE_MS = 2 * 60 * 60 * 1000
/** The stored read is one row by primary key. Past this it is abandoned and the page reads live. */
export const SEED_STORE_TIMEOUT_MS = 3_000
/** A read time this far ahead of the reader's clock is not a time this code wrote. */
const FUTURE_SLACK_MS = 5 * 60 * 1000

export function seedKey(normalizedSlug: string): string {
  return SEED_KEY_PREFIX + normalizedSlug
}

type Row = Record<string, unknown>
function isRow(v: unknown): v is Row {
  return !!v && typeof v === "object" && !Array.isArray(v)
}

/** The side reads that flagged themselves failed in this answer (`top_sales_failed`, `coverage_failed` …). */
export function failedFlags(stats: Row): string[] {
  return Object.keys(stats).filter((k) => k.endsWith("_failed") && stats[k] === true).sort()
}

/** A whole answer: the function's own object, naming its collection, with no side read flagged failed. */
export function isCompleteStats(stats: unknown): stats is Row {
  return isRow(stats) && typeof stats.slug === "string" && stats.slug !== "" && failedFlags(stats).length === 0
}

export interface StoredSeed {
  stats: Row
  /** When the database read that produced `stats` began (ISO). */
  readAt: string
  ageMs: number
}

/** The row's payload, as the warm job writes it. `v` lets a later shape refuse this one. */
export function buildSeedPayload(normalizedSlug: string, readAtIso: string, stats: Row): Row {
  return { v: 1, slug: normalizedSlug, read_at: readAtIso, stats }
}

/**
 * Pure: a stored payload is usable only if it is this version, for THIS collection, carries a read time
 * that parses and is not in the future, and holds a complete answer. Anything else is `null` (read live).
 */
export function parseStoredSeed(payload: unknown, normalizedSlug: string, now: number): StoredSeed | null {
  if (!isRow(payload) || payload.v !== 1 || payload.slug !== normalizedSlug) return null
  if (typeof payload.read_at !== "string") return null
  const readMs = Date.parse(payload.read_at)
  if (!Number.isFinite(readMs) || readMs > now + FUTURE_SLACK_MS) return null
  if (!isCompleteStats(payload.stats)) return null
  return { stats: payload.stats, readAt: payload.read_at, ageMs: Math.max(0, now - readMs) }
}

/** The stats as a first frame from a copy: the one read-relative field withheld, and the copy's read time. */
export function seedForFirstFrame(seed: StoredSeed): Row {
  return { ...seed.stats, fmv_age_minutes: null, stats_seed_read_at: seed.readAt }
}

/** One row by primary key, bounded, never throws. A failed read is logged and answers `null` (read live). */
export async function readStoredSeed(normalizedSlug: string, now: number = Date.now()): Promise<StoredSeed | null> {
  try {
    const { data, error } = await loggedBoundedRead(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabaseAdmin as any).from("public_board_snapshots").select("payload").eq("board_key", seedKey(normalizedSlug)).maybeSingle(),
      "collection-stats/seed-store/read",
      SEED_STORE_TIMEOUT_MS,
    )
    if (error || !isRow(data)) return null
    return parseStoredSeed(data.payload, normalizedSlug, now)
  } catch {
    return null
  }
}

/** Write one collection's row. Returns `null` when the write landed, else why it did not. Never throws. */
export async function writeStoredSeed(normalizedSlug: string, readAtIso: string, stats: Row): Promise<string | null> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabaseAdmin as any).from("public_board_snapshots").upsert(
      {
        board_key: seedKey(normalizedSlug),
        payload: buildSeedPayload(normalizedSlug, readAtIso, stats),
        row_count: 1,
        refreshed_at: new Date().toISOString(),
      },
      { onConflict: "board_key" },
    )
    return error ? `write failed: ${String((error as { code?: unknown }).code ?? "")} ${String((error as { message?: unknown }).message ?? "unknown")}`.trim() : null
  } catch (e) {
    return `write threw: ${e instanceof Error ? e.message : String(e)}`
  }
}

/** Ages of every stored seed row, by normalized slug. `null` when the read failed: the caller cannot conclude. */
export async function readSeedAges(now: number = Date.now()): Promise<Map<string, number> | null> {
  try {
    const { data, error } = await loggedBoundedRead(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabaseAdmin as any).from("public_board_snapshots").select("board_key, refreshed_at").like("board_key", SEED_KEY_PREFIX + "%"),
      "collection-stats/seed-store/ages",
      SEED_STORE_TIMEOUT_MS,
    )
    if (error || !Array.isArray(data)) return null
    const ages = new Map<string, number>()
    for (const row of data) {
      if (!isRow(row) || typeof row.board_key !== "string" || typeof row.refreshed_at !== "string") continue
      const ms = Date.parse(row.refreshed_at)
      if (Number.isFinite(ms)) ages.set(row.board_key.slice(SEED_KEY_PREFIX.length), now - ms)
    }
    return ages
  } catch {
    return null
  }
}
