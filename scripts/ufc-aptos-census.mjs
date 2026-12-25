#!/usr/bin/env node
// scripts/ufc-aptos-census.mjs — UFC Strike: who holds every Moment on Aptos (the full holder census).
//
// Why (2026-12-06 PT, Trevor 11-27: "We need to have this for every possible wallet, not just the ones we've
// captured"): UFC's Top Collector Leaderboard was built from the 312 wallets RPC had looked up on Flow, where
// UFC no longer trades, so it never rendered. Every live UFC Moment is a token under one of the issuer's 591
// Aptos collections, and the Aptos indexer answers "every token of this collection and its owner" keylessly
// (~0.2 s per 100 tokens; 526,719 tokens ≈ 5.3k pages). This lane keeps public.ufc_aptos_census = one row per
// token (owner, serial), and stamps ufc_aptos_collections.census_read_at when a collection was read to its end.
// 2026-12-24: the database change feed (ufc_aptos_feed_tick, migration 20261224165949) now keeps the table current;
// this script is its audit, re-walking the stalest editions a few at a time.
// refresh_entity_top_fans reads it (source 'aptos_census') once ufc_aptos_census_is_complete() is true.
//
// Per collection, stalest first inside the time budget:
//   1. page current_token_datas_v2 by token_data_id (keyset) with the owner row nested;
//   2. a token with no owner row (burned) is not held and is left out;
//   3. the pass counts only if it reached the end AND the tokens seen agree with the collection's supply
//      (passIsTrusted). A pass that does not count writes NOTHING for that collection: stored rows and their
//      age stand, and the collection is retried next run;
//   4. a pass that counts upserts only tokens that are new or changed hands, deletes tokens no longer held
//      (burned or gone), and stamps census_read_at / census_tokens.
// A listed token's owner on Aptos is the listing object, not the seller; the reader maps it back through
// ufc_aptos_listings (listing_address -> seller), so this lane stores the chain's answer unchanged.
//
// Needs SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY for --apply; APTOS_API_KEY recommended.
// Usage: node scripts/ufc-aptos-census.mjs [--apply] [--budget-sec 2400] [--max-collections N] [--concurrency 3]
//        [--collections-file cols.json --out rows.json]   dry run from a JSON list, no database needed
// Revert: remove the last step of .github/workflows/ufc-aptos-sales-ingest.yml; table + columns via migration audit_20261206_ufc_aptos_census.

import { writeFileSync, readFileSync } from "node:fs"

const INDEXER = "https://api.mainnet.aptoslabs.com/v1/graphql"
const args = process.argv.slice(2)
const APPLY = args.includes("--apply")
const argS = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d }
const BUDGET_MS = Number(argS("--budget-sec", 2400)) * 1000
const MAX_COLLECTIONS = Number(argS("--max-collections", 100000))
// Collections read side by side. Each is its own keyset walk; 3 stays well inside the indexer's rate limit.
// 2026-12-24: skip editions walked less than this many hours ago. A full pass is ~5,300 reads; one on every delivery
// (about 1.3 a day) spent the free monthly API credit by 12-15. The census needs each edition once in 4 days.
const MIN_AGE_H = Math.max(0, Number(argS("--min-age-hours", 0)))
const CONCURRENCY = Math.min(6, Math.max(1, Number(argS("--concurrency", process.env.APTOS_API_KEY ? 3 : 1))))
const OUT = argS("--out", null)
const COLLECTIONS_FILE = argS("--collections-file", null)
const t0 = Date.now()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// Keyless callers get 40,000 compute units per 5 minutes; three walkers at 120 ms had 1,000+ reads refused a run and
// trusted 0-4 editions (12-21 -> 12-24); one walker at 1.6 s still had 177 refused and gave up on 16 of 26. The limit let
// 131 pages through in 15 minutes, so one page every 8 s.
const PACE = process.env.APTOS_API_KEY ? 50 : 8000
const headers = { "content-type": "application/json", ...(process.env.APTOS_API_KEY ? { authorization: `Bearer ${process.env.APTOS_API_KEY}` } : {}) }

export const CENSUS_QUERY = `query($c:String!,$a:String!){current_token_datas_v2(where:{collection_id:{_eq:$c},token_data_id:{_gt:$a}},order_by:{token_data_id:asc},limit:100){token_data_id token_properties current_token_ownerships(where:{amount:{_gt:"0"}}){owner_address}}}`

// What the indexer cost this run (2026-12-13): a pass slowed from 12 to 25+ minutes in a week with nothing here
// saying whether that was slower answers or refused ones. pages = answered reads, retries = attempts that got no usable
// answer, gave_up = reads abandoned after every try, wait_ms = time inside fetch.
const net = { pages: 0, retries: 0, gave_up: 0, wait_ms: 0 }

// Pure: how long to wait after a read that got no answer. The keyless limit is a 5-minute allowance, so a keyless caller
// waits up to 5 minutes in all before giving up. (Until 2026-12-25 it gave up after 22 s, inside the same refusal, and one
// refused page discards the whole edition: the 12:05 AM audit read 2 pages and trusted 0 of 3.)
export function retryWaitMs(attempt, keyed) {
  return keyed ? 1500 * (attempt + 1) : [20_000, 40_000, 60_000, 90_000, 90_000][Math.min(attempt, 4)]
}

async function gql(query, variables, tries = 5) {
  for (let i = 0; i < tries; i++) {
    const tReq = Date.now()
    const r = await fetch(INDEXER, { method: "POST", headers, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(30_000) }).catch(() => null)
    if (r?.ok) {
      const j = await r.json().catch(() => null)
      net.wait_ms += Date.now() - tReq
      await sleep(PACE)
      if (j?.data && !j.errors) { net.pages++; return j.data }
    } else net.wait_ms += Date.now() - tReq
    net.retries++
    await sleep(retryWaitMs(i, Boolean(process.env.APTOS_API_KEY)))
  }
  net.gave_up++
  return null
}

// Pure: one indexer token -> the census row, or null when nobody holds it (burned).
// A token with MORE than one owner row is not a reading (a UFC Moment is one of one): the caller fails the pass.
export function censusRow(t, collectionId, editionId) {
  const owners = (t?.current_token_ownerships ?? []).map((o) => o?.owner_address).filter((o) => typeof o === "string" && /^0x[0-9a-f]{1,64}$/.test(o))
  if (owners.length === 0) return null
  if (owners.length > 1) return { ambiguous: true }
  const serial = Number.parseInt(String(t?.token_properties?.["Serial Number"] ?? ""), 10)
  return {
    token_data_id: t.token_data_id, aptos_collection_id: collectionId, edition_id: editionId ?? null,
    owner_address: owners[0], serial_number: Number.isFinite(serial) && serial > 0 ? serial : null,
  }
}

// Pure: the per-edition holder counts the edition page shows, from the same trusted pass (so every edition's
// count is as fresh as its census, not rotated in by the supply lane a third at a time).
const UFC_OWN = "0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb"
export function holderCounts(rows) {
  return { holders: new Set(rows.map((r) => r.owner_address)).size, issuer_held: rows.filter((r) => r.owner_address === UFC_OWN).length }
}

// Pure: may this pass replace what is stored? `held` = tokens seen with an owner, `supply` = the collection's
// current_supply as the supply lane last read it. They are read minutes apart while UFC keeps minting, so a small
// gap is expected; a large one means the indexer answered short and deleting on it would erase real holders.
export function passIsTrusted({ complete, held, supply, ambiguous }) {
  if (!complete || ambiguous > 0) return false
  const s = Number(supply)
  if (!Number.isFinite(s) || s < 0) return false
  if (s === 0) return held === 0
  const slack = Math.max(5, Math.ceil(s * 0.02))
  return Math.abs(held - s) <= slack
}

// Pure: the walk order. Stalest first; never-read collections lead, biggest first, so a short first run still covers
// the most Moments; editions walked less than minAgeHours ago are left for a later run.
// `max` limits RE-walks only: an edition never walked (a new one) is always in, because until its Moments are read the
// whole census counts as incomplete and UFC market cap, Top Owners and the leaderboard stop with it.
export function walkQueue(cols, minAgeHours, nowMs, max = Infinity) {
  const cutoff = nowMs - minAgeHours * 3_600_000
  return cols
    .filter((c) => !(minAgeHours > 0) || !c.census_read_at || !(Date.parse(c.census_read_at) > cutoff))
    .sort((a, b) => String(a.census_read_at ?? "").localeCompare(String(b.census_read_at ?? "")) || Number(b.current_supply ?? 0) - Number(a.current_supply ?? 0))
    .filter((c, i, all) => !c.census_read_at || i - all.filter((x) => !x.census_read_at).length < max)
}

// Pure: what a trusted pass writes. `stored` = Map(token_data_id -> {owner_address, serial_number}).
// Nothing due is a good run. Otherwise something must have been TRUSTED: with a 3-edition audit, "3 or fewer untrusted"
// alone would call a walk that trusted nothing healthy.
export function passIsHealthy({ due, read, trusted, untrusted }) {
  return due === 0 || (trusted > 0 && untrusted <= Math.max(3, Math.ceil(read * 0.05)))
}

// `startedAt` (ISO): a stored row written after the pass began is newer than what the pass saw (the change feed runs
// every 5 minutes beside this walk), so the pass neither overwrites nor deletes it.
/** @param {any[]} rows @param {Map<string, any>} stored @param {string | null} [startedAt] */
export function diffPass(rows, stored, startedAt = null) {
  const newer = (r) => startedAt != null && r?.read_at != null && Date.parse(r.read_at) >= Date.parse(startedAt)
  const upserts = []
  const seen = new Set()
  for (const r of rows) {
    seen.add(r.token_data_id)
    const prev = stored.get(r.token_data_id)
    if (newer(prev)) continue
    if (!prev || prev.owner_address !== r.owner_address || (prev.serial_number ?? null) !== (r.serial_number ?? null)) upserts.push(r)
  }
  const deletes = [...stored.keys()].filter((id) => !seen.has(id) && !newer(stored.get(id)))
  return { upserts, deletes }
}

async function readCollection(id, editionId) {
  const rows = []
  let after = ""
  let ambiguous = 0
  for (let page = 0; page < 2000; page++) {
    const d = await gql(CENSUS_QUERY, { c: id, a: after })
    if (!d) return { rows, complete: false, ambiguous }
    const toks = d.current_token_datas_v2
    for (const t of toks) {
      const r = censusRow(t, id, editionId)
      if (r?.ambiguous) ambiguous++
      else if (r) rows.push(r)
    }
    if (toks.length < 100) return { rows, complete: true, ambiguous }
    after = toks[toks.length - 1].token_data_id
    if (Date.now() - t0 > BUDGET_MS + 120_000) return { rows, complete: false, ambiguous } // never run far past the budget inside one collection
  }
  return { rows, complete: false, ambiguous }
}

async function main() {
  let db = null
  let cols
  if (COLLECTIONS_FILE) {
    cols = JSON.parse(readFileSync(COLLECTIONS_FILE, "utf8"))
  } else {
    const { createClient } = await import("@supabase/supabase-js")
    const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) { console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required"); process.exit(2) }
    db = createClient(url, key, { auth: { persistSession: false } })
    const { data, error } = await db.from("ufc_aptos_collections")
      .select("aptos_collection_id, edition_id, current_supply, census_read_at")
      .order("aptos_collection_id", { ascending: true }).limit(1000)
    if (error) throw error
    if (data.length >= 1000) throw new Error("ufc_aptos_collections reached the 1000-row read cap: page this read before trusting it")
    cols = data
  }
  const queue = walkQueue(cols, MIN_AGE_H, Date.now(), MAX_COLLECTIONS)
  console.log(`mode ${APPLY ? "APPLY" : "dry-run"} · ${cols.length} collections · key ${process.env.APTOS_API_KEY ? "yes" : "no"}`)

  const stats = { collections: cols.length, read: 0, trusted: 0, untrusted: 0, tokens_seen: 0, upserted: 0, removed: 0, untrusted_sample: [] }
  const out = []
  let next = 0
  const worker = async () => { for (;;) {
    if (Date.now() - t0 > BUDGET_MS) return
    const c = queue[next++]
    if (!c) return
    const id = c.aptos_collection_id
    const passStarted = new Date().toISOString()
    const { rows, complete, ambiguous } = await readCollection(id, c.edition_id)
    stats.read++
    stats.tokens_seen += rows.length
    if (!passIsTrusted({ complete, held: rows.length, supply: c.current_supply, ambiguous })) {
      stats.untrusted++
      if (stats.untrusted_sample.length < 10) stats.untrusted_sample.push({ id: id.slice(0, 12), complete, held: rows.length, supply: c.current_supply, ambiguous })
      continue
    }
    stats.trusted++
    if (OUT) out.push(...rows)
    if (!APPLY) continue

    const stored = new Map()
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from("ufc_aptos_census").select("token_data_id, owner_address, serial_number, read_at")
        .eq("aptos_collection_id", id).order("token_data_id", { ascending: true }).range(from, from + 999)
      if (error) throw error
      for (const r of data) stored.set(r.token_data_id, r)
      if (data.length < 1000) break
    }
    const { upserts, deletes } = diffPass(rows, stored, passStarted)
    const now = new Date().toISOString()
    for (let k = 0; k < upserts.length; k += 500) {
      const { error } = await db.from("ufc_aptos_census").upsert(upserts.slice(k, k + 500).map((r) => ({ ...r, read_at: now })), { onConflict: "token_data_id" })
      if (error) throw error
    }
    for (let k = 0; k < deletes.length; k += 100) {
      const { error } = await db.from("ufc_aptos_census").delete().in("token_data_id", deletes.slice(k, k + 100))
      if (error) throw error
    }
    const { error } = await db.from("ufc_aptos_collections").update({ census_read_at: now, census_tokens: rows.length, ...holderCounts(rows), holders_read_at: now }).eq("aptos_collection_id", id)
    if (error) throw error
    stats.upserted += upserts.length
    stats.removed += deletes.length
  } }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))

  const summary = { ...stats, due: queue.length, remaining: Math.max(0, queue.length - stats.read), seconds: Math.round((Date.now() - t0) / 1000), pages: net.pages, retries: net.retries, gave_up: net.gave_up, avg_page_ms: net.pages + net.retries ? Math.round(net.wait_ms / (net.pages + net.retries)) : null }
  console.log(JSON.stringify(summary))
  if (OUT) writeFileSync(OUT, JSON.stringify(out))
  if (APPLY) {
    // ok = something was read and most of what was read could be trusted. An untrusted collection keeps its rows.
    // Nothing due (every edition walked within --min-age-hours) is a good run, not a failed one.
    const ok = passIsHealthy({ due: queue.length, read: stats.read, trusted: stats.trusted, untrusted: stats.untrusted })
    const { error } = await db.rpc("log_pipeline_run", {
      p_pipeline: "ufc-aptos-census", p_started_at: new Date(t0).toISOString(), p_rows_found: stats.tokens_seen,
      p_rows_written: stats.upserted, p_rows_skipped: stats.untrusted, p_ok: ok,
      p_error: ok ? null : `${stats.untrusted} of ${stats.read} collections could not be trusted`, p_collection_slug: "ufc_strike",
      p_cursor_before: null, p_cursor_after: null, p_extra: summary,
    })
    if (error) console.warn(`log_pipeline_run failed: ${error.message}`)
    if (!ok) process.exit(1)
  }
}

// Run only as a script: the unit test imports the pure helpers.
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  main().catch((e) => { console.error(e); process.exit(1) })
}
