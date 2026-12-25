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
    const target = Math.min(at + BURN_BLOCKS_PER_TICK, sealedHeight)
    while (at < target && Date.now() - started < budgetMs) {
      const to = Math.min(at + WINDOW, target)
      const rows = await readBurns(at + 1, to, fetchImpl)
      const { data: n, error: wErr } = await db.rpc("ingest_pinnacle_burns", { p_rows: rows, p_from: at + 1, p_to: to })
      if (wErr) throw new Error(`write: ${wErr.message}`)
      if (typeof n !== "number") throw new Error("write returned no row count")
      out.found += rows.length
      out.written += n
      at = to
      out.cursorAfter = at
    }
    out.extra.blocks_behind = sealedHeight - at
    const { data: named, error: nErr } = await db.rpc("pinnacle_sales_fill_render_from_burns")
    if (nErr) throw new Error(`name sales: ${nErr.message}`)
    out.extra.sales_named = named
    const { data: purged, error: pErr } = await db.rpc("purge_burned_pinnacle_wmc", { p_max_rows: PURGE_CAP })
    if (pErr) throw new Error(`purge wallet cache: ${pErr.message}`)
    if (typeof purged?.deleted !== "number") throw new Error("purge wallet cache: returned no count")
    if (purged.refused) throw new Error(`purge wallet cache: refused, ${purged.rows} rows is over ${PURGE_CAP}`)
    out.extra.cache_rows_removed = purged.deleted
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
