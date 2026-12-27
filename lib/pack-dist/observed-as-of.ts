// lib/pack-dist/observed-as-of.ts
//
// Opens we watched on chain UP TO a payload's own stamp — the floor an Atlas
// tier-count payload must be compared against.
//
// WHY (2026-11-02). atlasTierCounts drops a payload claiming fewer packs opened
// than we watched open. Callers passed the ALL-TIME observed count
// (pack_table_rows.observed_packs_opened), while the Atlas payload is a snapshot
// up to ~2 days old. On any pack still being opened, today's count runs past the
// snapshot and the payload read as "refuted": measured 11-02 ~10:40 AM PT, 32 Top
// Shot payloads were dropped, 31 of them packs ON SALE, and 21 of the 32 were
// consistent once opens were counted to the snapshot's own stamp — every live
// Series 9 pack page had lost its tier bars, odds and chase line, and the Chase
// left board had dropped them. The DB-side check (refresh_pack_supply_counter_
// checks) already counts `sealed_at <= stamp` (`observed_by_tier`); this is the
// same rule for the Atlas path. The 11 still refuted at their own stamp stay
// dropped — that is a genuine contradiction, not lag.
//
// pack_rips.sealed_at is the OPEN time (the column name predates the meaning).
//
// ⚠ CONFIRMED OPENS ONLY (2026-11-02, topshot_confirmed_opens_as_of). A rip whose drop
// Dapper's own index did NOT confirm got its dist from the pool-vote INFERENCE, and on
// 11-02 595 AJ Dybantsa Tip-Off (8911) rips sat under other drops that way — enough to
// "refute" Dapper's correct counts on 8 drops (identity-confirmed opens equalled Atlas's
// opened count exactly on every one). A guess must never overrule a primary source, so the
// floor counts only opens whose identity row names the same dist. Fewer opens = a lower
// floor = still a valid lower bound. Migration 20261102201245.
//
// ⚠ AND THE CHAIN (2026-11-02, 20261103022129). Dapper's index froze ~10-29 (#218), so a drop minted
// after it (8911) has no identity rows and its floor read 0 — no check at all. An open now also counts
// when the on-chain Minted event names the same drop (pack_nft_mints.dist_id): a second PRIMARY source,
// never a guess. 8911 went 0 -> 701 against Atlas's 702 opened; no other floor moved.

//
// ⚠ HOW LONG TO WAIT (2026-12-26, `AsOfReadOptions.timeoutMs`). The read is bounded at 8 s by default: the
// budget for a read a visitor is waiting on. In the 23 hours to 10:10 PM PT that day it ran past the bound 13
// times inside the insights refresh job, which builds the Drops board four times an hour (11 of the 13 at
// minute 37, the tick that also does the job's hourly work), and 16 times on the Chase route (three bursts,
// each within five minutes of a deploy). Its cost grows with the drop: 12,377 buffers
// for one of 2,989 opens, 82,811 for one of 19,895 (read on production 11:30 AM PT that day), and the drops
// it is asked about are the ones still being opened: that evening seven of the 3,577 with a recent summary
// (the largest with 15,135 opens), and on the Drops board one of its sixteen Top Shot drops (4,558 opens).
// When the wait ends the read does NOT stop (supabase-js has no cancel, lib/api/bounded-read.ts), so a
// longer wait costs the database nothing; it costs the caller time. A job nobody is waiting on can afford
// that and passes `timeoutMs`. The Chase route (a visitor, and the concierge with a 9 s limit of its own),
// the alert route (a 10 s function) and the pack page do not. The database-side fix (the function reads the
// mints first, 82,811 -> 3,334 buffers) is docs/pending-sql/20261226-confirmed-opens-reads-mints-first.sql;
// it waits for Trevor's word.

// The LOGGED bounded read: this file hands a failed read back as an empty answer and its callers do not log it
// (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead as boundedRead } from "@/lib/api/logged-bounded-read"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

const LABEL = "pack-dist/observed-as-of"

export interface AsOfReadOptions {
  /**
   * How long to wait for ONE read, in ms. Unset, or not a positive number: the bounded read's default (8 s).
   * Set it only where nobody is waiting on the answer and the function has the time (see the header).
   */
  timeoutMs?: number
}

const usableWait = (ms: unknown): ms is number => typeof ms === "number" && Number.isFinite(ms) && ms > 0

/** Opens observed for a Top Shot dist with sealed_at <= stamp, or null when unknown. */
export async function observedOpensAsOf(db: Db, distId: string, stampIso: string | null | undefined, opts: AsOfReadOptions = {}): Promise<number | null> {
  if (typeof stampIso !== "string" || !Number.isFinite(Date.parse(stampIso))) return null
  const rpc = db.rpc("topshot_confirmed_opens_as_of", { p_dist_id: distId, p_at: stampIso })
  const { data, error } = usableWait(opts.timeoutMs) ? await boundedRead(rpc, LABEL, opts.timeoutMs) : await boundedRead(rpc, LABEL)
  if (error) {
    // The failed read's own line (written by the logged read above) carries the cause and not the drop: the
    // label is the same for every drop. This one says WHICH, so a drop that fails every time can be told from
    // seven that each failed once. A warning: one error line a failed read is what the nightly counts go by.
    warnWhichDrop(distId, stampIso)
    return null
  }
  const n = Array.isArray(data) ? data[0] : data
  if (typeof n !== "number" || !Number.isFinite(n)) return null
  return n
}

function warnWhichDrop(distId: unknown, stampIso: string): void {
  try {
    console.warn(`[${LABEL}] no count for drop ${JSON.stringify(String(distId).slice(0, 40))} as of ${stampIso.slice(0, 40)}: the read failed`)
  } catch {
    // A line that cannot be written must not cost the caller its answer.
  }
}

export interface AtlasFloorRow {
  dist_id: string
  summary_fetched_at: string | null
  unopened_count: number | string | null
  total_pack_count: number | string | null
}

export interface AsOfFloors {
  floors: Map<string, number | string | null>
  /**
   * Dists the all-time count refutes whose count at the payload's own stamp could NOT be read: the read
   * failed, the stamp was unusable, or the dist fell past the query cap. Their floor is still the all-time
   * count, so the gate drops them, but that is UNKNOWN, not refuted (2026-12-26): a caller that shows a list
   * must be able to say so. In the order the rows arrived, each dist once.
   */
  unchecked: string[]
}

/**
 * For the rows the ALL-TIME count refutes (opened per Atlas < observed), replace
 * the floor with the count observed up to the row's own stamp. Rows the all-time
 * count already admits keep it (it can only be larger, so admitting is safe). A
 * failed as-of read keeps the all-time count — conservative: unknown never admits —
 * and names the dist in `unchecked`.
 */
export async function asOfObservedFloorsDetailed(
  db: Db,
  rows: readonly AtlasFloorRow[],
  observedAll: ReadonlyMap<string, number | string | null | undefined>,
  maxQueries = 64,
  opts: AsOfReadOptions = {},
): Promise<AsOfFloors> {
  const out = new Map<string, number | string | null>()
  const recheck: AtlasFloorRow[] = []
  for (const r of rows) {
    const all = observedAll.get(r.dist_id) ?? null
    out.set(r.dist_id, all)
    const total = Number(r.total_pack_count)
    const unopened = Number(r.unopened_count)
    const obs = Number(all ?? 0)
    if (Number.isFinite(total) && Number.isFinite(unopened) && Number.isFinite(obs) && total - unopened < obs) recheck.push(r)
  }
  const capped = recheck.slice(0, maxQueries)
  const asOf = await Promise.all(capped.map((r) => observedOpensAsOf(db, r.dist_id, r.summary_fetched_at, opts)))
  const unchecked = new Set<string>()
  capped.forEach((r, i) => {
    if (asOf[i] != null) out.set(r.dist_id, asOf[i])
    else unchecked.add(r.dist_id)
  })
  for (const r of recheck.slice(maxQueries)) unchecked.add(r.dist_id)
  return { floors: out, unchecked: Array.from(unchecked) }
}

/** The floors alone, for callers that drop an unknown without showing a list (alerts, the Drops board). */
export async function asOfObservedFloors(
  db: Db,
  rows: readonly AtlasFloorRow[],
  observedAll: ReadonlyMap<string, number | string | null | undefined>,
  maxQueries = 64,
  opts: AsOfReadOptions = {},
): Promise<Map<string, number | string | null>> {
  return (await asOfObservedFloorsDetailed(db, rows, observedAll, maxQueries, opts)).floors
}
