// lib/chains/flow/wallet-change-watch.ts
//
// 2026-12-29 (Trevor: "Make sure things show up and are refreshed immediately upon opening packs, marketplace
// transactions, and anything else that would change assets in the wallet").
//
// Every minute: read from the chain which wallets an item entered or left, keep the ones somebody saved or follows, and
// send that one collection's ordinary walk. Deposit and Withdraw are the only ways in and out of a Flow collection, so a
// pack pull, a sale, an offer, a gift, a trade, a burn and an All Day or Pinnacle lock are all covered by the same two
// events. (A Top Shot lock moves nothing; run_topshot_lock_events, every minute, already writes those.)
//
// ⛔ An event is a reason to LOOK, never a binder row: the walk reads the chain and decides.
//
// COST. 20 small public reads a minute (about 45 ms each) and one indexed write. Walks run only for wallets that changed,
// spaced by size in claim_wallet_change_walks(). A Top Shot wallet whose walk is not due yet has just the Moments that arrived
// read by id (topshot-new-moments.ts), so a second pack does not wait out the spacing.
//
// THE CURSOR (event_cursor 'wallet_changes') moves only when every read of the range succeeded AND the wallets were
// queued, so a failed minute is read again. After an outage longer than MAX_BLOCKS the older part is skipped and counted
// in `skipped_blocks`: the 12 h wave covers it.

import { TRADE_WALK_PATH } from "@/lib/chains/flow/saved-wallet-trade-walks"
import { LOCK_WAIT_TOTAL_MS, MAX_NEW_IDS, TOPSHOT_SLUG, TOPSHOT_UUID, addNewTopShotMoments, type NewMomentsResult } from "@/lib/chains/flow/topshot-new-moments"

const NODE = "https://rest-mainnet.onflow.org/v1"
export const CURSOR_ID = "wallet_changes"
/** the access node's limit per request */
export const WINDOW = 250
/** about 13 minutes of chain */
export const MAX_BLOCKS = 1_000
export const WALKS_PER_TICK = 6
export const WALK_WAIT_MS = 50_000
/** Wallets a minute whose new Top Shot Moments are read by id because their walk is not due. */
export const NEW_MOMENT_WALLETS_PER_TICK = 6
const READ_CONCURRENCY = 5
/** Pack purchases and openings (Top Shot, and All Day purchases). Every 15 minutes on its own schedule. */
export const PACK_INGEST_URL = "https://pack-events-ingest.tdillonbond.workers.dev/"

type Kind = "moment" | "pack"
interface Source { slug: string; kind: Kind; contract: string }

const CONTRACTS: Array<{ slug: string; address: string; item: string }> = [
  { slug: "nba_top_shot", address: "0b2a3299cc857e29", item: "TopShot" },
  { slug: "nfl_all_day", address: "e4cf4bdc1751c65d", item: "AllDay" },
  { slug: "laliga_golazos", address: "87ca73a41bb50ad5", item: "Golazos" },
  { slug: "disney_pinnacle", address: "edf9df96c92f4595", item: "Pinnacle" },
]
export const SOURCES: Source[] = CONTRACTS.flatMap((c) => [
  { slug: c.slug, kind: "moment" as const, contract: `A.${c.address}.${c.item}` },
  { slug: c.slug, kind: "pack" as const, contract: `A.${c.address}.PackNFT` },
])

/** Sale records per collection: run now, so the price paid is on file minutes sooner. The cursor says how far it has read. */
export const SALES_INGEST: Record<string, { path: string; cursor: string }> = {
  nba_top_shot: { path: "/api/sales-indexer", cursor: "topshot_sales" },
  nfl_all_day: { path: "/api/allday-sales-indexer", cursor: "allday_sales" },
  laliga_golazos: { path: "/api/golazos-sales-indexer", cursor: "golazos_sales" },
  disney_pinnacle: { path: "/api/pinnacle-sales-indexer", cursor: "pinnacle_sales" },
}

export interface WalletChange { w: string; slug: string; kind: Kind; in: number; out: number; at: string }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any
export interface WatchDeps { fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void>; addNew?: (db: Db, wallet: string, ids: string[], opts: { waitMs: number }) => Promise<NewMomentsResult> }

export interface WatchResult {
  ok: boolean
  from: number | null
  to: number | null
  skippedBlocks: number
  events: number
  wallets: number
  claimed: number
  walked: number
  unanswered: number
  /** new Moments added between walks, and the wallets they were read for */
  added: number
  addedWallets: number
  /** wallets whose running walk outlasted the wait: the next spaced walk brings those Moments */
  waitedOut: number
  ingests: string[]
  filled: number
  errors: string[]
}

const msg = (e: unknown) => String((e as { message?: unknown } | null)?.message ?? e).slice(0, 160)

async function getJson(url: string, deps: WatchDeps): Promise<unknown> {
  const doFetch = deps.fetchImpl ?? fetch
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  let last = ""
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(400 * attempt)
    try {
      const res = await doFetch(url, { cache: "no-store", signal: AbortSignal.timeout(12_000) })
      if (res.ok) return await res.json()
      last = `HTTP ${res.status}`
      if (res.status !== 429 && res.status < 500) break
    } catch (e) {
      last = msg(e)
    }
  }
  throw new Error(last)
}

export async function sealedHeight(deps: WatchDeps = {}): Promise<number> {
  const j = (await getJson(`${NODE}/blocks?height=sealed`, deps)) as Array<{ header?: { height?: string } }>
  const h = Number(Array.isArray(j) ? j[0]?.header?.height : NaN)
  if (!Number.isSafeInteger(h) || h <= 0) throw new Error("no sealed height")
  return h
}

interface RawBlock { block_height?: string; block_timestamp?: string; events?: Array<{ transaction_id?: string; payload?: string }> }
interface Seen { slug: string; kind: Kind; dir: "in" | "out" | "opened"; wallet: string | null; tx: string; at: string; id?: string | null }

/** `to` / `from` and the item id of a Deposit / Withdraw. A null wallet = the item came from or went to no account. */
function movedOf(payload: string): { wallet: string | null; id: string | null } {
  const f = JSON.parse(Buffer.from(payload, "base64").toString("utf8"))?.value?.fields as Array<{ name: string; value: { value: unknown } }> | undefined
  if (!Array.isArray(f)) throw new Error("event without fields")
  const v = f.find((x) => x.name === "to" || x.name === "from")?.value?.value as { value?: string } | null | undefined
  const id = f.find((x) => x.name === "id")?.value?.value
  return { wallet: typeof v?.value === "string" ? v.value.toLowerCase() : null, id: typeof id === "string" ? id : null } // solana-lower: flow-only
}

async function readWindow(s: Source, dir: Seen["dir"], lo: number, hi: number, deps: WatchDeps): Promise<Seen[]> {
  const name = dir === "in" ? "Deposit" : dir === "out" ? "Withdraw" : "Opened"
  const j = await getJson(`${NODE}/events?type=${s.contract}.${name}&start_height=${lo}&end_height=${hi}`, deps)
  if (!Array.isArray(j)) throw new Error("unexpected shape")
  // An answer that leaves blocks out is a partial read, not a quiet range.
  if (j.length !== hi - lo + 1) throw new Error(`${j.length} of ${hi - lo + 1} blocks`)
  const out: Seen[] = []
  for (const b of j as RawBlock[]) {
    for (const e of b.events ?? []) {
      out.push({ slug: s.slug, kind: s.kind, dir, ...(dir === "opened" ? { wallet: null } : movedOf(e.payload ?? "")), tx: e.transaction_id ?? "", at: b.block_timestamp ?? "" })
    }
  }
  return out
}

/** One row per wallet, collection and kind. A wallet that received items in the transaction that opened a pack opened it. */
export function groupChanges(seen: Seen[]): WalletChange[] {
  const opened = new Set(seen.filter((e) => e.dir === "opened").map((e) => `${e.slug} ${e.tx}`))
  const by = new Map<string, WalletChange>()
  const add = (w: string, slug: string, kind: Kind, dir: "in" | "out", at: string) => {
    const k = `${w} ${slug} ${kind}`
    const c = by.get(k) ?? { w, slug, kind, in: 0, out: 0, at }
    c[dir]++
    if (at > c.at) c.at = at
    by.set(k, c)
  }
  const pullers = new Set<string>()
  for (const e of seen) {
    if (!e.wallet || e.dir === "opened") continue
    add(e.wallet, e.slug, e.kind, e.dir, e.at)
    const key = `${e.wallet} ${e.slug} ${e.tx}`
    if (e.kind === "moment" && e.dir === "in" && opened.has(`${e.slug} ${e.tx}`) && !pullers.has(key)) {
      pullers.add(key)
      add(e.wallet, e.slug, "pack", "out", e.at)
    }
  }
  return [...by.values()]
}

export async function readChanges(lo: number, hi: number, deps: WatchDeps = {}): Promise<{ changes: WalletChange[]; events: number; newTopShot: Map<string, string[]> }> {
  const jobs: Array<() => Promise<Seen[]>> = []
  for (let a = lo; a <= hi; a += WINDOW) {
    const b = Math.min(a + WINDOW - 1, hi)
    for (const s of SOURCES) {
      for (const dir of s.kind === "pack" ? (["in", "out", "opened"] as const) : (["in", "out"] as const)) jobs.push(() => readWindow(s, dir, a, b, deps))
    }
  }
  const seen: Seen[] = []
  let next = 0
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, jobs.length) }, async () => {
    while (next < jobs.length) seen.push(...(await jobs[next++]()))
  }))
  const newTopShot = new Map<string, string[]>()
  for (const e of seen) {
    if (e.slug !== TOPSHOT_SLUG || e.kind !== "moment" || e.dir !== "in" || !e.wallet || !e.id) continue
    newTopShot.set(e.wallet, [...(newTopShot.get(e.wallet) ?? []), e.id])
  }
  return { changes: groupChanges(seen), events: seen.length, newTopShot }
}

async function cursorOf(db: Db, ids: string[]): Promise<Map<string, number>> {
  const { data, error } = await db.from("event_cursor").select("id, last_processed_block").in("id", ids)
  if (error) throw new Error(`cursor read: ${error.message}`)
  return new Map((data ?? []).map((r: { id: string; last_processed_block: number | string }) => [r.id, Number(r.last_processed_block)]))
}

/** Of these wallets, the ones somebody saved or follows: queue_wallet_changes keeps a queue row only for those. */
async function watchedAmong(db: Db, wallets: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  for (let i = 0; i < wallets.length; i += 100) {
    const { data, error } = await db.from("wallet_change_queue").select("wallet").eq("collection_id", TOPSHOT_UUID).in("wallet", wallets.slice(i, i + 100))
    if (error) throw error
    for (const r of (data ?? []) as Array<{ wallet: string }>) out.add(r.wallet)
  }
  return out
}

async function fill(db: Db, out: WatchResult): Promise<void> {
  const { data, error } = await db.rpc("fill_recent_arrivals", { p_minutes: 30 })
  if (error) out.errors.push(`fill: ${error.message}`)
  else out.filled += Number(data?.filled) || 0
}

export async function watchWalletChanges(db: Db, origin: string, deps: WatchDeps = {}): Promise<WatchResult> {
  const out: WatchResult = { ok: true, from: null, to: null, skippedBlocks: 0, events: 0, wallets: 0, claimed: 0, walked: 0, unanswered: 0, added: 0, addedWallets: 0, waitedOut: 0, ingests: [], filled: 0, errors: [] }
  const startedAt = Date.now()
  const token = process.env.INGEST_SECRET_TOKEN
  if (!token) return { ...out, ok: false, errors: ["INGEST_SECRET_TOKEN unset"] }
  const doFetch = deps.fetchImpl ?? fetch
  const post = (url: string, body?: unknown) => doFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(WALK_WAIT_MS),
  })

  // 1. What changed. Its own try: a chain read that failed must not stop the walks already owed.
  let moved: { moments: string[]; packs: string[] } = { moments: [], packs: [] }
  let arrived = new Map<string, string[]>()
  try {
    const head = await sealedHeight(deps)
    const cur = (await cursorOf(db, [CURSOR_ID])).get(CURSOR_ID)
    // No cursor: start here. The wave has already read what came before.
    let lo = (cur ?? head - 75) + 1
    if (head - lo + 1 > MAX_BLOCKS) {
      out.skippedBlocks = head - MAX_BLOCKS + 1 - lo
      lo = head - MAX_BLOCKS + 1
    }
    if (lo <= head) {
      out.from = lo
      const { changes, events, newTopShot } = await readChanges(lo, head, deps)
      out.events = events
      const { data, error } = await db.rpc("queue_wallet_changes", { p_events: changes })
      if (error || !data) throw new Error(`queue: ${error?.message ?? "no answer"}`)
      out.wallets = Number(data.wallets) || 0
      moved = { moments: Array.isArray(data.moments) ? data.moments : [], packs: Array.isArray(data.packs) ? data.packs : [] }
      if (out.wallets > 0) arrived = newTopShot
      const { error: curErr } = await db.from("event_cursor").upsert({ id: CURSOR_ID, last_processed_block: head, updated_at: new Date().toISOString() }, { onConflict: "id" })
      if (curErr) throw new Error(`cursor write: ${curErr.message}`)
      out.to = head
    }
  } catch (e) {
    out.errors.push(`read: ${msg(e)}`)
  }

  // 2. The walks owed, and the sale and pack records behind what just moved, together.
  const work: Array<Promise<void>> = []
  const { data: due, error: dueErr } = await db.rpc("claim_wallet_change_walks", { p_limit: WALKS_PER_TICK })
  if (dueErr) out.errors.push(`claim: ${dueErr.message}`)
  const rows = (due ?? []) as Array<{ wallet: string; collection_slug: string }>
  out.claimed = rows.length
  for (const r of rows) {
    work.push((async () => {
      const path = TRADE_WALK_PATH[r.collection_slug]
      if (!path) return void out.errors.push(`${r.collection_slug}: no walk route`)
      try {
        const res = await post(`${origin}${path}`, { wallet: r.wallet, skip_cached: true })
        if (res.ok) out.walked++
        else out.errors.push(`walk ${r.collection_slug}: HTTP ${res.status}`)
      } catch (e) {
        if (e instanceof Error && e.name === "TimeoutError") out.unanswered++
        else out.errors.push(`walk ${r.collection_slug}: ${msg(e)}`)
      }
    })())
  }
  // A Top Shot wallet that received Moments and is not walked this minute: read those Moments alone. (A row the walk of a
  // moment ago already wrote is simply read again.) What this misses, the spaced walk brings.
  const walking = new Set(rows.filter((r) => r.collection_slug === TOPSHOT_SLUG).map((r) => r.wallet))
  const waiting = [...arrived].filter(([w, ids]) => !walking.has(w) && ids.length <= MAX_NEW_IDS)
  if (waiting.length > 0) {
    try {
      const watched = await watchedAmong(db, waiting.map(([w]) => w))
      const addNew = deps.addNew ?? addNewTopShotMoments
      for (const [w, ids] of waiting.filter(([x]) => watched.has(x)).slice(0, NEW_MOMENT_WALLETS_PER_TICK)) {
        work.push((async () => {
          try {
            // the wait counts from the start of the run, so a slow chain read shortens it (maxDuration 120 s)
            const r = await addNew(db, w, ids, { waitMs: LOCK_WAIT_TOTAL_MS - (Date.now() - startedAt) })
            out.added += r.added
            if (r.busy) out.waitedOut++
            else out.addedWallets++
            if (r.errors.length) out.errors.push(`new moments: ${r.errors[0]}`)
          } catch (e) {
            out.errors.push(`new moments: ${msg(e)}`)
          }
        })())
      }
    } catch (e) {
      out.errors.push(`new moments: ${msg(e)}`)
    }
  }
  const ingest = (name: string, url: string) => work.push((async () => {
    try {
      const res = await post(url)
      if (res.ok) out.ingests.push(name)
      else out.errors.push(`${name}: HTTP ${res.status}`)
    } catch (e) {
      if (!(e instanceof Error && e.name === "TimeoutError")) out.errors.push(`${name}: ${msg(e)}`)
    }
  })())
  if (out.to !== null && (moved.moments.length > 0 || moved.packs.length > 0)) {
    try {
      const cursors = await cursorOf(db, [...Object.values(SALES_INGEST).map((s) => s.cursor), "topshot_pack_opens", "allday_pack_purchases"])
      const behind = (id: string) => (cursors.get(id) ?? 0) < (out.to as number)
      for (const slug of moved.moments) {
        const s = SALES_INGEST[slug]
        if (s && behind(s.cursor)) ingest(`${slug} sales`, `${origin}${s.path}`)
      }
      if (moved.packs.some((slug) => (slug === "nba_top_shot" && behind("topshot_pack_opens")) || (slug === "nfl_all_day" && behind("allday_pack_purchases")))) ingest("packs", PACK_INGEST_URL)
    } catch (e) {
      out.errors.push(`ingest: ${msg(e)}`)
    }
  }
  await Promise.all(work)

  // 3. How what just arrived got here: the price paid, or a pack this wallet opened.
  await fill(db, out)
  out.ok = out.errors.length === 0
  return out
}
