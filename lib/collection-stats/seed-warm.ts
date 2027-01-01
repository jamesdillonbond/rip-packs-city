// lib/collection-stats/seed-warm.ts
//
// Keeps the Overview pages' stored first frames fresh (see seed-store.ts for why they exist).
// Called by /api/cron/refresh-insights-cache on every tick (15 minutes), beside the boards.
//
// WHO IS IN IT. Every published edition-grain collection with an Overview tab, from the registry: the same
// pages that seed from `get_collection_stats`. Item-grain collections render a different overview and never
// run that read. A hand list here would go stale the day a collection is published.
//
// HOW MUCH PER TICK. A row is due once it is an hour old, and at most `perTick` due rows are refreshed in one
// tick (never-stored first, then oldest), so the reads spread over the hour's ticks and one tick adds
// a bounded amount to a job with a 180 s limit: `perTick` reads side by side, each under the 8 s read bound.
// `perTick` is sized so three ticks cover the whole population, which leaves the fourth as slack.
//
// WHAT IS WRITTEN. Only a COMPLETE read (seed-store.ts `isCompleteStats`). A read that failed, an unknown
// slug, an answer with a side read flagged failed, and a write that did not land are each reported by slug
// with the reason, and the row keeps whatever it held: the page then reads live once the row ages out.
// `stored` counts rows whose write was confirmed, nothing else.

import { supabaseAdmin } from "@/lib/supabase"
import { publishedCollections } from "@/lib/collections"
import { normalizeStatsSlug, readCollectionStats } from "@/lib/collection-stats/read"
import { SEED_REFRESH_EVERY_MS, SEED_REPORTABLE_AGE_MS, failedFlags, isCompleteStats, readSeedAges, writeStoredSeed } from "@/lib/collection-stats/seed-store"

/** The hourly boards' slack: a row stored on the tick an hour ago is due on this one. */
const DUE_SLACK_MS = 2 * 60 * 1000
const WHERE = "cron/refresh-insights-cache/collection-stats"
/**
 * The heavy read's budget HERE. A page render gives it 8 s because a visitor is waiting; this job has 60 s and
 * nobody waiting, and the read is slowest exactly when the copy matters most (a cold cache after a deploy).
 */
export const SEED_WARM_RPC_TIMEOUT_MS = 20_000

/** Normalized slugs of the collections whose Overview page seeds from `get_collection_stats`. */
export function seedPopulation(): string[] {
  return publishedCollections()
    .filter((c) => c.pages.includes("overview"))
    .map((c) => normalizeStatsSlug(c.id))
}

/** Three ticks cover everyone; never fewer than three a tick. */
export function seedsPerTick(population: number): number {
  return Math.max(3, Math.ceil(population / 3))
}

/**
 * Pure: which slugs to refresh this tick. `ages` null means the ages could not be read, and then every row is
 * treated as due (never skip on missing evidence). Never-stored rows first, in the registry's order, then the oldest.
 */
export function pickDueSeeds(population: readonly string[], ages: ReadonlyMap<string, number> | null, perTick: number): string[] {
  const due = population
    .map((slug) => ({ slug, age: ages ? ages.get(slug) : undefined }))
    .filter((r) => r.age === undefined || r.age >= SEED_REFRESH_EVERY_MS - DUE_SLACK_MS)
  // Never stored ranks above any age. Equal ranks keep the registry's order (the sort is stable); the
  // subtraction is skipped for them because Infinity - Infinity is NaN, which sorts unpredictably.
  const rank = (age: number | undefined) => (age === undefined ? Infinity : age)
  due.sort((a, b) => (rank(a.age) === rank(b.age) ? 0 : rank(b.age) - rank(a.age)))
  return due.slice(0, Math.max(0, perTick)).map((r) => r.slug)
}

export interface SeedWarmResult {
  population: number
  /** false when the stored rows' ages could not be read this tick. */
  ages_known: boolean
  attempted: string[]
  /** Rows whose write was confirmed. */
  stored: string[]
  failed: { slug: string; why: string }[]
  /** Due rows left for a later tick by the per-tick cap. */
  deferred: number
  /** Oldest stored row after this tick's writes, in minutes; null when unknown or nothing is stored. */
  oldest_age_min: number | null
  /** Stored rows past SEED_REPORTABLE_AGE_MS after this tick's writes: the refresh is not landing for them. */
  stale: { slug: string; age_min: number }[]
  never_stored: string[]
}

function detailOf(err: unknown): string {
  if (err && typeof err === "object") {
    const e = err as { code?: unknown; message?: unknown }
    return `${String(e.code ?? "")} ${String(e.message ?? "")}`.trim() || "unknown"
  }
  return String(err)
}

async function warmOne(slug: string): Promise<string | null> {
  const readAt = new Date().toISOString()
  const read = await readCollectionStats(supabaseAdmin, slug, WHERE, SEED_WARM_RPC_TIMEOUT_MS)
  if (!read.ok) return read.kind === "not_found" ? "the function does not know this slug" : `read failed: ${detailOf(read.error)}`
  if (!isCompleteStats(read.stats)) {
    const flags = failedFlags(read.stats)
    return flags.length ? `incomplete: ${flags.join(", ")}` : "incomplete: the answer does not name its collection"
  }
  return writeStoredSeed(slug, readAt, read.stats)
}

/** Refresh the due rows. Never throws: a failure is a line in `failed`. */
export async function warmCollectionStatsSeeds(now: number = Date.now()): Promise<SeedWarmResult> {
  const population = seedPopulation()
  const ages = await readSeedAges(now)
  const perTick = seedsPerTick(population.length)
  const allDue = pickDueSeeds(population, ages, population.length)
  const attempted = allDue.slice(0, perTick)

  const outcomes = await Promise.all(
    attempted.map(async (slug) => {
      try {
        return { slug, why: await warmOne(slug) }
      } catch (e) {
        return { slug, why: `threw: ${e instanceof Error ? e.message : String(e)}` }
      }
    }),
  )
  const stored = outcomes.filter((o) => o.why === null).map((o) => o.slug)
  const failed = outcomes.filter((o) => o.why !== null).map((o) => ({ slug: o.slug, why: o.why as string }))

  const after = new Map(ages ?? [])
  for (const slug of stored) after.set(slug, 0)
  const known = population.map((slug) => after.get(slug)).filter((a): a is number => a !== undefined)
  return {
    population: population.length,
    ages_known: ages !== null,
    attempted,
    stored,
    failed,
    deferred: allDue.length - attempted.length,
    oldest_age_min: ages !== null && known.length ? Math.round(Math.max(...known) / 60_000) : null,
    stale:
      ages !== null
        ? population
            .map((slug) => ({ slug, age: after.get(slug) }))
            .filter((r): r is { slug: string; age: number } => r.age !== undefined && r.age > SEED_REPORTABLE_AGE_MS)
            .map((r) => ({ slug: r.slug, age_min: Math.round(r.age / 60_000) }))
        : [],
    never_stored: ages !== null ? population.filter((slug) => !after.has(slug)) : [],
  }
}
