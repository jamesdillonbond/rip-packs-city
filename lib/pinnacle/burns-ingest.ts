// lib/pinnacle/burns-ingest.ts
//
// Disney Pinnacle BURNS, read from the chain (2026-12-24). A burned pin emits Pinnacle.Withdraw then
// Pinnacle.NFT.ResourceDestroyed in one transaction (`Burner.burn`, up to 50 a transaction); the contract's
// OpenEditionNFTBurned never fires for them. Run by /api/cron/pinnacle-events-ingest every 15 min, as its own
// pipeline (`pinnacle-burns`) with its own cursor, so neither read can fail the other.
//
// Each window is written with its cursor in one transaction (ingest_pinnacle_burns); any unread chunk throws, so the
// cursor never passes blocks that were not read. After the write, sales whose pin was destroyed before anything named
// it take their render_id from the burn's editionID (pinnacle_sales_fill_render_from_burns), and burned pins leave the
// wallet cache (purge_burned_pinnacle_wmc): a wallet is only re-read on its own schedule, so until 2026-12-24 a pin
// burned by a collector stayed in their collection and its value for days.

import { writeInvocationHeartbeat } from "@/lib/pipeline/heartbeat"
import { PINNACLE_COLLECTION_ID } from "@/lib/pinnacle/pinnacleTypes"
import { errorKeepingCode } from "@/lib/error-keeping-code"

export const BURNS_PIPELINE = "pinnacle-burns"
const FLOW_REST = "https://rest-mainnet.onflow.org/v1"
export const BURN_EVENT = "A.edf9df96c92f4595.Pinnacle.NFT.ResourceDestroyed"
const WITHDRAW_EVENT = "A.edf9df96c92f4595.Pinnacle.Withdraw"
const CHUNK = 250 // the access node's own maximum per event read
const CONCURRENCY = 12
/** Per tick. Steady state is ~1,200 blocks; this is the catch-up rate. The first live tick read 100,000 in 10.3 s, so
 *  this is ~50 s; budgetMs (150 s) stops a slow tick between windows, and the route's own limit is 300 s. */
export const BURN_BLOCKS_PER_TICK = 500_000
/** Blocks per write, so one catch-up tick is several small transactions. */
const WINDOW = 25_000
/** Burned pins removed from the wallet cache per tick, at most. The largest wallet RPC tracks holds ~23,000 pins. */
export const PURGE_CAP = 25_000

// HOW FAR BACK THE PURGE LOOKS (2026-12-25).
//
// purge_burned_pinnacle_wmc looks up every pin burned since `p_since` in the wallet cache, and its own default is three
// days. Called with that default on every tick, it looked up 17,690 burned pins every 15 minutes (71,205 blocks and
// 9.6 s for the lookup alone, read 12-25 at 7:11 PM PT) to find the 71 burned since the last tick. In its first 92 runs
// it never removed a pin that the same tick had not just read: the 17 runs with no new burn removed 0 rows and still
// took 10.5 s on average. Three runs passed the 30 s statement limit on 12-25 (2:19, 3:04 and 7:04 PM PT), each a
// failed run that the next tick repaired.
//
// So an ordinary tick looks back PURGE_RECENT_MS (1,482 burns that evening, a twelfth of the work), widened to the
// oldest burn the purge still OWES: the oldest one this tick wrote, or the oldest one an earlier tick wrote and never
// saw purged (owedPurge below). Six hours, not one, so that two dozen failed purges in a row are still covered by
// the next good one without the second read.
//
// The three-day look stays, in one quiet hour a night, as the net under a thing a short window cannot see: a burned
// pin put BACK by a wallet re-read from a stale source (never observed, and not ruled out by 22 hours of runs). Hour 8
// UTC is midnight to 1 AM PT, the quietest stretch of pg_cron's night (three nights of job_run_details) and before the
// nightly pass starts. It is a whole HOUR and not one minute so that moving the job's schedule cannot silently remove
// the net. The same wide look is taken on any tick that cannot tell what it owes (owedPurge below).
//
// ⚠ A wide look is never NARROWER than what is owed. The first version returned "the function's default" for hour 8
// before it looked at the oldest burn, so a catch-up tick in that hour that wrote a burn four days old asked for
// three days and left it behind (found by review the same evening, before it shipped).
//
// ⚠ And the wide look is always SENT, never left to the function's default. That default is `now() - 3 days` at the
// moment the function is called, which is later than this tick's start by however long the tick has run (minutes on
// a catch-up), so a burn just inside three days at the start would be just outside it at the call.
export const PURGE_RECENT_MS = 6 * 60 * 60_000
export const PURGE_FULL_LOOK_UTC_HOUR = 8
/** The wide look. The same three days as purge_burned_pinnacle_wmc's own `p_since` default. */
export const PURGE_WIDE_MS = 3 * 24 * 60 * 60_000

/**
 * `p_since` for this tick's purge.
 * `oldestOwedMs` is the oldest burn the purge still owes: null when there is none, NaN when one had no readable time.
 * `wide` asks for the three-day look whatever the hour (a tick that could not tell what it owes).
 */
export function purgeSince(nowMs: number, oldestOwedMs: number | null, wide = false): string {
  // A burn whose time cannot be read cannot be placed inside a window: take the wide look, never a guess.
  const unreadable = oldestOwedMs !== null && !Number.isFinite(oldestOwedMs)
  const wideLook = wide || unreadable || new Date(nowMs).getUTCHours() === PURGE_FULL_LOOK_UTC_HOUR
  const base = nowMs - (wideLook ? PURGE_WIDE_MS : PURGE_RECENT_MS)
  // One minute of slack under the oldest burn: `burned_at >= p_since` must include that burn itself.
  return new Date(oldestOwedMs === null || unreadable ? base : Math.min(base, oldestOwedMs - 60_000)).toISOString()
}

// WHAT AN EARLIER TICK WROTE AND NEVER SAW PURGED (2026-12-25, from review before this shipped).
//
// Each window's burns and the cursor are committed together, window by window; the purge runs once, after the last
// window. So a tick that stops after writing some windows (the chain read throws on a later one, the sale-naming
// step errors, the purge itself is cancelled, the invocation is killed at its limit) leaves burns in the table that
// no purge has looked at, and the NEXT tick starts past them. While every tick took the three-day look that did not
// matter. With a six-hour look it does: after an outage the cursor can be days behind, and those burns are older
// than six hours on the day they are written. They would have stayed in collectors' collections until the nightly
// wide look, and for good if they were more than three days old.
//
// The durable record of "purged up to here" is the last run that finished clean: its row in pipeline_runs carries
// the cursor it ended on, and a run is only `ok` once its purge returned. Anything the cursor has moved past since
// then is owed, whoever moved it, including a killed invocation that wrote no row at all. A block's time rises with
// its height, so the first burn after that cursor is the oldest one owed.
//
// On an ordinary tick the two cursors are equal and this is ONE read of an indexed row (4 blocks, 0.8 ms on 12-25).
// Only a tick that follows a failed one reads pinnacle_burn_events, which has no index on block_height: 37,618 rows
// and 8 MB on 12-25, 746 blocks and 30 ms a read, growing by a few thousand rows a day.
//
// The owed burns are also removed BY ID, with this tick's own (second review, same evening). Handing them to the
// function alone would repeat the failure that left them: if the function was cancelled reading those wallets once,
// the same call on the same wallets is cancelled again on every later tick, and the lane stays red until the last
// clean run leaves pipeline_runs.
//
// Three outcomes, kept apart:
//   - told, nothing or something owed: the window and the by-id pass cover it;
//   - NO RECORD (no clean run in the ~73 hours pipeline_runs keeps, a clean run that recorded no cursor, or a
//     cursor moved back behind the last clean run): what is owed cannot be told from anything, so the tick says so
//     and takes the three-day look. That is exactly what every tick did before 12-25, and it has the same limit: a
//     burn whose purge has been failing for more than three days stays until its wallet is re-read. The run is
//     still ok: a missing record does not come back, so failing on it would fail every tick from then on;
//   - a FAILED READ: the tick takes the three-day look and then FAILS, so it does not become the next clean run
//     and the debt is read again on the next tick. An ok run here would have cleared the record of a debt it never
//     looked at. A failed read passes; that is the difference from the case above.
export interface OwedPurge {
  /** The oldest burn written since the last clean run and not yet purged; null when there is none, NaN when its time cannot be read. */
  oldestMs: number | null
  /** Those burns' pin ids, for the by-id pass: all of them, or this tick's part. See `idsNote`. */
  ids: string[]
  /** Why `ids` is not the whole list; null when it is. The function's window still covers the rest. */
  idsNote: string | null
  /** Why what is owed could not be told; null when it could. */
  unknown: string | null
  /** True when `unknown` is a failed read: the run must not count as clean. */
  failed: boolean
}

const OWED_ID_PAGE = 1_000
/** Owed pin ids one tick hands to the by-id pass. With more owed, each tick takes one part, picked at random. */
export const OWED_IDS_PER_TICK = 20_000

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function owedPurge(db: any, cursorBefore: number, pick: () => number = Math.random): Promise<OwedPurge> {
  const none: OwedPurge = { oldestMs: null, ids: [], idsNote: null, unknown: null, failed: false }
  const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))
  let cleanAt: number
  try {
    const { data, error } = await db
      .from("pipeline_runs")
      .select("cursor_after")
      .eq("pipeline", BURNS_PIPELINE)
      .eq("ok", true)
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) throw new Error(`last clean run: ${error.message}`)
    if (!data) return { ...none, unknown: "no clean run on record" }
    const raw = data.cursor_after
    cleanAt = raw == null || String(raw).trim() === "" ? NaN : Number(raw)
    if (!Number.isFinite(cleanAt)) return { ...none, unknown: "the last clean run recorded no cursor" }
  } catch (e) {
    return { ...none, unknown: msg(e), failed: true }
  }
  if (cleanAt === cursorBefore) return none
  // Only a cursor moved back by hand gets here. Burns it re-reads may be older than anything on record.
  if (cleanAt > cursorBefore) return { ...none, unknown: `the cursor (${cursorBefore}) is behind the last clean run (${cleanAt})` }
  let oldestMs: number
  try {
    const { data: first, error: bErr } = await db
      .from("pinnacle_burn_events")
      .select("burned_at")
      .gt("block_height", cleanAt)
      .lte("block_height", cursorBefore)
      .order("block_height", { ascending: true })
      .limit(1)
    if (bErr) throw new Error(`first burn after block ${cleanAt}: ${bErr.message}`)
    if (!Array.isArray(first)) throw new Error(`first burn after block ${cleanAt}: no rows returned`)
    if (first.length === 0) return none
    // NaN when the time cannot be read: purgeSince takes the wide look for it, and its id is still removed below.
    oldestMs = Date.parse(String(first[0]?.burned_at))
  } catch (e) {
    return { ...none, unknown: msg(e), failed: true }
  }
  // Their ids, a thousand at a time in id order. The rows between two block heights never change and the id is the
  // table's primary key, so a position in that order always names the same row.
  //
  // ⚠ With more owed than one tick takes, each tick takes ONE part, picked at random (third review, same evening).
  // The by-id pass removes cache rows, not burn rows, so a read that always started at the lowest id would hand the
  // same first part to every tick and never reach the rest. At random and not by the clock on purpose: a part
  // chosen from the time of day steps by the job's interval, and an interval that shares a factor with the number
  // of parts (every 30 minutes with two parts) would take the same part every time. Nothing ties this file to the
  // schedule, so it does not lean on it. With p parts, the chance a given part is still untaken after n ticks is
  // (1 - 1/p)^n: 3 parts, 12 ticks (three hours), under 1 %.
  //
  // A failure here is not a failed tick: the window above already covers these burns for the function.
  const ids: string[] = []
  let idsNote: string | null = null
  try {
    const { count, error: cErr } = await db
      .from("pinnacle_burn_events")
      .select("nft_id", { count: "exact", head: true })
      .gt("block_height", cleanAt)
      .lte("block_height", cursorBefore)
    if (cErr) throw errorKeepingCode(cErr)
    if (typeof count !== "number") throw new Error("no count returned")
    const parts = Math.max(1, Math.ceil(count / OWED_IDS_PER_TICK))
    const part = Math.min(parts - 1, Math.max(0, Math.floor(pick() * parts)))
    const end = Math.min(count, (part + 1) * OWED_IDS_PER_TICK)
    if (parts > 1) idsNote = `${count} burns are owed: this tick removes part ${part + 1} of ${parts} by id (picked at random, so later ticks take the others); the function's window covers them all`
    for (let at = part * OWED_IDS_PER_TICK; at < end; at += OWED_ID_PAGE) {
      const to = Math.min(at + OWED_ID_PAGE, end) - 1
      const { data, error } = await db
        .from("pinnacle_burn_events")
        .select("nft_id")
        .gt("block_height", cleanAt)
        .lte("block_height", cursorBefore)
        .order("nft_id", { ascending: true })
        .range(at, to)
      if (error) throw errorKeepingCode(error)
      if (!Array.isArray(data)) throw new Error("no rows returned")
      for (const r of data as { nft_id?: unknown }[]) {
        if (r?.nft_id == null || String(r.nft_id) === "") throw new Error("a burn without its id")
        ids.push(String(r.nft_id))
      }
      if (data.length < to - at + 1) throw new Error(`rows ${at} to ${to} came back ${data.length} long`)
    }
  } catch (e) {
    idsNote = `owed pin ids: ${msg(e)}`
  }
  return { oldestMs, ids, idsNote, unknown: null, failed: false }
}

// REMOVING THIS TICK'S BURNED PINS BY ID (2026-12-25).
//
// The shorter look above is half of the cost. The other half is how purge_burned_pinnacle_wmc deletes: one statement
// per wallet that reads EVERY Pinnacle pin the wallet holds to find the burned ones. At 7:27 PM PT on 12-25 the five
// wallets that had just burned held 26,537 pins between them; reading those took 8.9 s that evening, on top of the
// look-up, and the purge was cancelled at 30 s on two runs in a row (7:04 and 7:19 PM), leaving 168 burned pins
// ($202 of FMV) in those collectors' collections. The 41 runs that did remove something took up to 28 s.
//
// This tick knows exactly which pins it just wrote as burned, so it removes those rows first: one indexed read per
// hundred pin ids to find the cache rows (341 blocks and 67 ms for a hundred, read 12-25 7:35 PM PT), then deletes
// keyed on those rows' PRIMARY KEYS, one wallet's rows a statement so rpc_delete_guard counts one wallet. The function
// still runs after it, as the net: it finds nothing left for this tick, so it has no wallet to read, and it still
// clears anything an earlier failed tick left behind.
//
// ⚠ The delete names the collection and the primary keys and NOT the wallet, on purpose. With the wallet in the
// predicate Postgres may choose to read the wallet instead of looking the rows up: EXPLAIN on production the same
// evening chose the per-wallet index for a list of 49 pin ids (it expects a wallet to hold a few rows; this one held
// 6,836) and the lookup only up to about 16. Keyed on the primary key alone it chose the lookup at 5, 49 and 100.
// A primary key names one row, so the statement cannot reach a row that the read just above did not return.
//
// A failure here does not fail the run by itself: the function looks at the same burns straight after, and the run
// fails if THAT fails. The failure is recorded (`purge_by_id_error`) and the count is only what was removed.
//
// Each hundred pin ids is read and then deleted before the next hundred is read, and the pass stops starting new
// statements after PURGE_BY_ID_BUDGET_MS, saying how many ids it did not reach. The first version skipped the whole
// pass above 5,000 burns, which handed the largest catch-up ticks to the function alone, the slow path this pass
// exists to spare it. The tick's other limits: 150 s of chain windows, this, then one function call the database
// stops at 30 s, inside the route's 300 s.
export const PURGE_BY_ID_BUDGET_MS = 60_000
const ID_CHUNK = 100
/** Primary keys per delete. They are uuids, and the list travels in the request's address. */
const KEY_CHUNK = 50
/** PostgREST returns at most this many rows. A read that fills it may be cut short, so it is never used. */
const READ_CAP = 1_000

export interface ByIdPurgeReport {
  removed: number
  error: string | null
  /** Pin ids the pass did not look up because its time ran out. The function, called after it, still covers them. */
  notReached: number
}

/** Removes the given burned pins from the wallet cache. Never throws; `removed` counts rows the database says it deleted. */
export async function removeBurnedFromCacheById(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  nftIds: string[],
  budgetMs: number = PURGE_BY_ID_BUDGET_MS,
  now: () => number = Date.now,
): Promise<ByIdPurgeReport> {
  const report: ByIdPurgeReport = { removed: 0, error: null, notReached: 0 }
  const ids = [...new Set(nftIds)]
  const started = now()
  try {
    for (let i = 0; i < ids.length; i += ID_CHUNK) {
      if (now() - started >= budgetMs) {
        report.notReached = ids.length - i
        break
      }
      const chunk = ids.slice(i, i + ID_CHUNK)
      const { data, error } = await db
        .from("wallet_moments_cache")
        .select("id, wallet_address")
        .eq("collection_id", PINNACLE_COLLECTION_ID)
        .in("moment_id", chunk)
        .limit(READ_CAP)
      if (error) throw new Error(`read: ${error.message}`)
      if (!Array.isArray(data)) throw new Error("read: no rows returned")
      if (data.length >= READ_CAP) throw new Error(`read: ${data.length} rows for ${chunk.length} ids, the list may be cut short`)
      const keysByWallet = new Map<string, string[]>()
      for (const row of data as { id: string; wallet_address: string }[]) {
        if (!row.id || !row.wallet_address) throw new Error("read: a row without its key or its wallet")
        keysByWallet.set(row.wallet_address, [...(keysByWallet.get(row.wallet_address) ?? []), row.id])
      }
      for (const keys of keysByWallet.values()) {
        for (let k = 0; k < keys.length; k += KEY_CHUNK) {
          // The collection and an explicit list of primary keys. Never a negated or open filter, and no wallet (above).
          const { error: dErr, count } = await db
            .from("wallet_moments_cache")
            .delete({ count: "exact" })
            .eq("collection_id", PINNACLE_COLLECTION_ID)
            .in("id", keys.slice(k, k + KEY_CHUNK))
          if (dErr) throw new Error(`delete: ${dErr.message}`)
          if (typeof count !== "number") throw new Error("delete: returned no count")
          report.removed += count
        }
      }
    }
  } catch (e) {
    report.error = e instanceof Error ? e.message : String(e)
  }
  return report
}

interface FlowEventBlock {
  block_height: string
  block_timestamp: string
  events?: { transaction_id: string; payload: string }[]
}

export interface BurnRow {
  nft_id: string
  edition_id: string
  serial_number: string | null
  burned_by: string | null
  tx_hash: string
  block_height: number
  burned_at: string
}

/** A JSON-CDC event payload's fields, with Optionals opened. */
export function eventFields(payloadB64: string): Record<string, string | null> {
  const p = JSON.parse(Buffer.from(payloadB64, "base64").toString("utf8")) as {
    value?: { fields?: { name: string; value: { type?: string; value?: unknown } }[] }
  }
  const out: Record<string, string | null> = {}
  for (const f of p.value?.fields ?? []) {
    let v: unknown = f.value?.value
    if (v && typeof v === "object" && "value" in v) v = (v as { value?: unknown }).value
    out[f.name] = v == null ? null : String(v)
  }
  return out
}

async function readChunk(type: string, from: number, to: number, fetchImpl: typeof fetch): Promise<FlowEventBlock[]> {
  let last = ""
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 400 * attempt))
    try {
      const res = await fetchImpl(`${FLOW_REST}/events?type=${type}&start_height=${from}&end_height=${to}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) {
        last = `HTTP ${res.status}`
        continue
      }
      const body: unknown = await res.json()
      if (Array.isArray(body)) return body as FlowEventBlock[]
      last = "not an event list"
    } catch (e) {
      last = e instanceof Error ? e.message : String(e)
    }
  }
  throw new Error(`flow events ${type} ${from}-${to}: ${last}`)
}

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i])
    }
  }))
  return out
}

/** Every pin destroyed in [from, to]. Throws if any part of the range could not be read or parsed. */
export async function readBurns(from: number, to: number, fetchImpl: typeof fetch = fetch): Promise<BurnRow[]> {
  const chunks: [number, number][] = []
  for (let a = from; a <= to; a += CHUNK) chunks.push([a, Math.min(a + CHUNK - 1, to)])
  const read = await pool(chunks, CONCURRENCY, async ([a, b]) => {
    const burns = await readChunk(BURN_EVENT, a, b, fetchImpl)
    if (!burns.some((x) => x.events?.length)) return []
    // Who burned it: the Withdraw of the same pin in the same transaction. Read only where there is a burn.
    const from = new Map<string, string>()
    for (const blk of await readChunk(WITHDRAW_EVENT, a, b, fetchImpl)) {
      for (const e of blk.events ?? []) {
        const f = eventFields(e.payload)
        if (f.id && f.from) from.set(`${e.transaction_id}|${f.id}`, f.from.toLowerCase())
      }
    }
    const rows: BurnRow[] = []
    for (const blk of burns) {
      for (const e of blk.events ?? []) {
        const f = eventFields(e.payload)
        if (!f.id || !f.editionID) throw new Error(`burn event without id or editionID in ${e.transaction_id}`)
        rows.push({
          nft_id: f.id,
          edition_id: f.editionID,
          serial_number: f.serialNumber ?? null,
          burned_by: from.get(`${e.transaction_id}|${f.id}`) ?? null,
          tx_hash: e.transaction_id,
          block_height: Number(blk.block_height),
          burned_at: blk.block_timestamp,
        })
      }
    }
    return rows
  })
  return read.flat()
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function runPinnacleBurns(db: any, sealedHeight: number, fetchImpl: typeof fetch = fetch, budgetMs = 150_000) {
  const started = Date.now()
  const out = {
    ok: true,
    error: null as string | null,
    found: 0,
    written: 0,
    cursorBefore: null as number | null,
    cursorAfter: null as number | null,
    extra: {} as Record<string, unknown>,
  }
  try {
    const { data, error } = await db.from("pinnacle_event_cursors").select("last_processed_height").eq("event_type", BURN_EVENT).maybeSingle()
    if (error) throw new Error(`cursor read: ${error.message}`)
    // The migration seeds the row. Its absence is a fault, never a reason to start from the tip and skip history.
    if (data?.last_processed_height == null) throw new Error("no cursor row for the burn event")
    let at = Number(data.last_processed_height)
    out.cursorBefore = out.cursorAfter = at
    let oldestBurnMs: number | null = null
    let burnWithNoTime = false
    const burnedIds: string[] = []
    const target = Math.min(at + BURN_BLOCKS_PER_TICK, sealedHeight)
    while (at < target && Date.now() - started < budgetMs) {
      const to = Math.min(at + WINDOW, target)
      const rows = await readBurns(at + 1, to, fetchImpl)
      const { data: n, error: wErr } = await db.rpc("ingest_pinnacle_burns", { p_rows: rows, p_from: at + 1, p_to: to })
      if (wErr) throw new Error(`write: ${wErr.message}`)
      if (typeof n !== "number") throw new Error("write returned no row count")
      out.found += rows.length
      out.written += n
      for (const r of rows) {
        burnedIds.push(r.nft_id)
        const t = Date.parse(r.burned_at)
        // A time that cannot be read asks for the wide look; it must not hide an older readable burn beside it.
        if (!Number.isFinite(t)) burnWithNoTime = true
        else oldestBurnMs = oldestBurnMs === null ? t : Math.min(oldestBurnMs, t)
      }
      at = to
      out.cursorAfter = at
    }
    out.extra.blocks_behind = sealedHeight - at
    const { data: named, error: nErr } = await db.rpc("pinnacle_sales_fill_render_from_burns")
    if (nErr) throw new Error(`name sales: ${nErr.message}`)
    out.extra.sales_named = named
    // What an earlier tick wrote and never saw purged, read from the cursor this tick STARTED on.
    const owed = await owedPurge(db, out.cursorBefore as number)
    if (owed.unknown) out.extra.purge_owed = `unknown, so the three-day look: ${owed.unknown}`
    else if (owed.oldestMs !== null) {
      const from = Number.isFinite(owed.oldestMs) ? `since ${new Date(owed.oldestMs).toISOString()}` : "a burn with no readable time, so the three-day look"
      out.extra.purge_owed = `${from}, ${owed.ids.length} pin ids, written by a tick that did not finish`
    }
    if (owed.idsNote) out.extra.purge_owed_ids = owed.idsNote
    let removedById = 0
    // The owed ones first: they have waited longest. A repeated id is asked once.
    const byIdList = [...owed.ids, ...burnedIds]
    if (byIdList.length > 0) {
      const byId = await removeBurnedFromCacheById(db, byIdList)
      removedById = byId.removed
      out.extra.cache_rows_removed_by_id = byId.removed
      if (byId.error) out.extra.purge_by_id_error = byId.error
      if (byId.notReached > 0) out.extra.purge_by_id_not_reached = byId.notReached
    }
    // The oldest READABLE burn owed, this tick's or an earlier one's. One with no readable time asks for the wide
    // look and must not hide an older readable one beside it (Math.min would carry the NaN and drop it).
    const owedTimes = [oldestBurnMs, owed.oldestMs].filter((t): t is number => t !== null)
    const readable = owedTimes.filter((t) => Number.isFinite(t))
    const oldestOwedMs = readable.length > 0 ? Math.min(...readable) : null
    const since = purgeSince(started, oldestOwedMs, owed.unknown !== null || burnWithNoTime || readable.length < owedTimes.length)
    out.extra.purge_since = since
    const { data: purged, error: pErr } = await db.rpc("purge_burned_pinnacle_wmc", { p_since: since, p_max_rows: PURGE_CAP })
    if (pErr) throw new Error(`purge wallet cache: ${pErr.message}`)
    if (typeof purged?.deleted !== "number") throw new Error("purge wallet cache: returned no count")
    if (purged.refused) throw new Error(`purge wallet cache: refused, ${purged.rows} rows is over ${PURGE_CAP}`)
    out.extra.cache_rows_removed = removedById + purged.deleted
    // Last, after the purge has done what it can: this run must not become the clean run the next tick measures from.
    if (owed.failed) throw new Error(`what the purge owes could not be read, so this run is not counted as clean (the three-day look ran): ${owed.unknown}`)
  } catch (e) {
    out.ok = false
    out.error = e instanceof Error ? e.message : String(e)
  }
  return out
}

/** One tick with its heartbeat and its pipeline_runs row. Never throws: it runs in after(). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function runPinnacleBurnsTick(db: any, sealedHeight: () => Promise<number>, fetchImpl: typeof fetch = fetch): Promise<void> {
  const startedMs = Date.now()
  await writeInvocationHeartbeat({ pipeline: BURNS_PIPELINE, startedAtMs: startedMs, collectionSlug: "disney_pinnacle" }, db)
  let res: Awaited<ReturnType<typeof runPinnacleBurns>>
  try {
    res = await runPinnacleBurns(db, await sealedHeight(), fetchImpl)
  } catch (e) {
    const error = `sealed height: ${e instanceof Error ? e.message : String(e)}`
    res = { ok: false, error, found: 0, written: 0, cursorBefore: null, cursorAfter: null, extra: {} }
  }
  if (!res.ok) console.log(`[${BURNS_PIPELINE}] ${res.error}`)
  try {
    const { error } = await db.rpc("log_pipeline_run", {
      p_pipeline: BURNS_PIPELINE,
      p_started_at: new Date(startedMs).toISOString(),
      p_rows_found: res.found,
      p_rows_written: res.written,
      p_rows_skipped: res.found - res.written,
      p_ok: res.ok,
      p_error: res.error,
      p_collection_slug: "disney_pinnacle",
      p_cursor_before: res.cursorBefore == null ? null : String(res.cursorBefore),
      p_cursor_after: res.cursorAfter == null ? null : String(res.cursorAfter),
      p_extra: { ...res.extra, elapsed_ms: Date.now() - startedMs },
    })
    if (error) console.log(`[${BURNS_PIPELINE}] log_pipeline_run err: ${error.message}`)
  } catch (e) {
    console.log(`[${BURNS_PIPELINE}] log_pipeline_run err: ${e instanceof Error ? e.message : String(e)}`)
  }
}
