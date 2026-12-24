#!/usr/bin/env node
// scripts/ufc-aptos-supply.mjs — UFC Strike: how much of each edition exists on Aptos, and who holds it.
//
// Why (measured 2026-12-06 PT): ufc_aptos_collections.current_supply was read once, on 2026-11-15, and never again,
// while UFC's issuer keeps minting migrations. It is also UFC's most useful missing number: 526,487 of 1,990,001
// minted Moments (26.5 %) exist on Aptos. The rest never left Flow, where nothing has traded since 2026-05-13, so an
// edition minted to 1,309 can have a tradable float of a few hundred. The edition page reads these columns for its
// "On Aptos" tile and "% Listed" (lib/ufc-aptos-floor.ts).
//
// Per run:
//   1. SUPPLY, every collection: page the issuer's current_collections_v2 (keyset on collection_id) and write
//      current_supply + supply_read_at for the collections in ufc_aptos_collections. A collection the indexer does
//      not return keeps its stored value (absent is unknown, never 0). A collection the issuer created that the
//      crosswalk does not hold is REPORTED (extra.unmapped_collections) and never written: it is a new edition for a
//      human to map (docs: claude/ufc-strike-aptos-scoping-2026-11-15.md).
//   2. HOLDERS, stalest first inside the time budget: per collection, distinct owners and the tokens held by UFC's
//      own store wallet + issuer account (two aggregates in one request). A read that fails or times out leaves the
//      stored value and its age alone, and is counted.
//
// Needs SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY for --apply; APTOS_API_KEY recommended (keyless works, slowly).
// Usage: node scripts/ufc-aptos-supply.mjs [--apply] [--budget-sec 240] [--out rows.json]
//        dry run is the default; --out writes what WOULD be written (no database credentials needed with --collections-file).
//        --collections-file ids.json   read the collection ids from a JSON array instead of the database (dry runs).
// Revert: remove the workflow step; columns via migration 20261206182729.

import { fetchMeta, ipfsCid } from "./ufc-aptos-traits.mjs"
import { writeFileSync, readFileSync } from "node:fs"

const INDEXER = "https://api.mainnet.aptoslabs.com/v1/graphql"
const ISSUER = "0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb"
const STORE = "0x8a94446716e60160571b930bd1097b31c7788decbe4d375802bebfc79d928e7f"
// The first-party creator that is NOT UFC Strike's live issuer (scoping doc, 2026-11-15): never read.

const args = process.argv.slice(2)
const APPLY = args.includes("--apply")
const argS = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d }
const BUDGET_MS = Number(argS("--budget-sec", 240)) * 1000
const OUT = argS("--out", null)
const COLLECTIONS_FILE = argS("--collections-file", null)
const t0 = Date.now()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const PACE = process.env.APTOS_API_KEY ? 100 : 400
const headers = { "content-type": "application/json", ...(process.env.APTOS_API_KEY ? { authorization: `Bearer ${process.env.APTOS_API_KEY}` } : {}) }

// One request, bounded retries on transport / 429 / 5xx. A GraphQL-level error (a 408 from the indexer's own
// 10 s ceiling included) returns null: the caller treats that collection as unread this run.
async function gql(query, variables, tries = 4) {
  for (let i = 0; i < tries; i++) {
    const r = await fetch(INDEXER, { method: "POST", headers, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(45_000) }).catch(() => null)
    if (r?.ok) {
      const j = await r.json().catch(() => null)
      await sleep(PACE)
      if (j?.data && !j.errors) return j.data
      return null
    }
    await sleep(2000 * (i + 1))
  }
  return null
}

export function holderQuery() {
  return `query($c:String!,$own:[String!]){
    h: current_token_ownerships_v2_aggregate(where:{amount:{_gt:"0"}, current_token_data:{collection_id:{_eq:$c}}}){aggregate{count owners: count(columns: owner_address, distinct: true)}}
    s: current_token_ownerships_v2_aggregate(where:{amount:{_gt:"0"}, owner_address:{_in:$own}, current_token_data:{collection_id:{_eq:$c}}}){aggregate{count}}
  }`
}

// Pure: turn one holder read into the row to write, or null when the read cannot be trusted.
// `held` (tokens with an owner row) must not exceed the supply we just read by more than a few in-flight mints.
export function holderRow(data, supply) {
  const held = Number(data?.h?.aggregate?.count)
  const owners = Number(data?.h?.aggregate?.owners)
  const issuerHeld = Number(data?.s?.aggregate?.count)
  if (![held, owners, issuerHeld].every(Number.isFinite)) return null
  if (owners < 0 || issuerHeld < 0 || issuerHeld > held || owners > held) return null
  if (held === 0 && Number(supply) > 0) return null // an indexer that answers "nobody holds any" for a minted collection is not a reading
  return { holders: owners, issuer_held: issuerHeld }
}

// A collection the crosswalk does not hold is a new edition (2026-12-24). UFC Strike's metadata goes to
// add_ufc_aptos_edition, which writes it only when nothing is in doubt; anything else comes back held, with the reason,
// and stays in unmapped_collections. At most `max` a run. A failed call holds that collection, never the run.
export async function addNewEditions(unmapped, { readMeta, add, max = 40 }) {
  const added = []
  const held = []
  for (const u of unmapped) {
    if (added.length + held.length >= max) { held.push({ ...u, reason: "next run" }); continue }
    const cid = ipfsCid(u.uri)
    const meta = cid ? await readMeta(cid) : null
    if (!meta) { held.push({ ...u, reason: "its metadata could not be read" }); continue }
    const { data, error } = await add({ p_collection_id: u.id, p_max_supply: Number(u.max_supply), p_current_supply: Number(u.supply), p_meta: meta, p_description: u.description ?? null })
    if (error) held.push({ ...u, reason: `write failed: ${error.message}` })
    else if (data?.status === "added" || data?.status === "pack_insert" || data?.status === "exists") added.push({ name: u.name, ...data })
    else held.push({ ...u, reason: data?.reason ?? "no answer" })
  }
  return { added, held }
}

// Pure: the pipeline error for issuer collections with no edition mapped, or null when there are none.
export function unmappedError(unmapped) {
  if (!Array.isArray(unmapped) || unmapped.length === 0) return null
  const names = unmapped.slice(0, 5).map((u) => `${String(u?.name ?? u?.id ?? "?").trim().slice(0, 60)}${u?.reason ? ` (${u.reason})` : ""}`).join("; ")
  return `${unmapped.length} new UFC Strike collection${unmapped.length === 1 ? "" : "s"} on Aptos not mapped to an edition: ${names}${unmapped.length > 5 ? "; …" : ""}`
}

// PostgREST answers PGRST002 for 10-20 s after every migration ("Could not query the database for the schema cache").
// 2026-12-24: one such answer on write 535 of 591 ended the step with 57 supplies unwritten and no run logged.
export async function writeWithRetry(write, wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
  for (let i = 0; ; i++) {
    const { error } = await write()
    if (!error) return
    if (i >= 4 || !/^PGRST00[0-3]$/.test(String(error.code ?? ""))) throw error
    await wait(3000 * (i + 1))
  }
}

async function main() {
  let db = null
  let cols
  if (COLLECTIONS_FILE) {
    cols = JSON.parse(readFileSync(COLLECTIONS_FILE, "utf8")).map((c) => (typeof c === "string" ? { aptos_collection_id: c, holders_read_at: null } : c))
  } else {
    const { createClient } = await import("@supabase/supabase-js")
    const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) { console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required"); process.exit(2) }
    db = createClient(url, key, { auth: { persistSession: false } })
    const { data, error } = await db.from("ufc_aptos_collections")
      .select("aptos_collection_id, current_supply, max_supply, holders_read_at")
      .order("aptos_collection_id", { ascending: true }).limit(1000)
    if (error) throw error
    if (data.length >= 1000) throw new Error("ufc_aptos_collections reached the 1000-row read cap: page this read before trusting it")
    cols = data
  }
  const known = new Map(cols.map((c) => [c.aptos_collection_id, c]))
  console.log(`mode ${APPLY ? "APPLY" : "dry-run"} · ${cols.length} collections · key ${process.env.APTOS_API_KEY ? "yes" : "no"}`)

  const stats = { collections: cols.length, supply_read: 0, supply_changed: 0, supply_rejected: 0, supply_missing: 0, holders_read: 0, holders_failed: 0, unmapped_collections: [] }
  const out = []

  // ── 1. supply ──
  const supplyOf = new Map()
  let after = ""
  let supplyComplete = false
  for (let page = 0; page < 40; page++) {
    const d = await gql(`query($cr:String!,$a:String!){current_collections_v2(where:{creator_address:{_eq:$cr},collection_id:{_gt:$a}},order_by:{collection_id:asc},limit:100){collection_id collection_name current_supply max_supply uri description}}`, { cr: ISSUER, a: after })
    if (!d) break
    const rows = d.current_collections_v2
    for (const r of rows) {
      if (known.has(r.collection_id)) supplyOf.set(r.collection_id, r)
      else stats.unmapped_collections.push({ id: r.collection_id, name: r.collection_name, supply: r.current_supply, max_supply: r.max_supply, uri: r.uri, description: r.description })
    }
    if (rows.length < 100) { supplyComplete = true; break }
    after = rows[rows.length - 1].collection_id
  }
  const nowIso = () => new Date().toISOString()
  for (const c of cols) {
    const r = supplyOf.get(c.aptos_collection_id)
    if (!r) { stats.supply_missing++; continue }
    const cur = Number(r.current_supply)
    const max = Number(r.max_supply)
    // A supply above the collection's own cap, or a negative one, is not a reading.
    if (!Number.isFinite(cur) || cur < 0 || (Number.isFinite(max) && max > 0 && cur > max)) { stats.supply_rejected++; continue }
    stats.supply_read++
    if (c.current_supply != null && Number(c.current_supply) !== cur) stats.supply_changed++
    out.push({ aptos_collection_id: c.aptos_collection_id, current_supply: cur, supply_read_at: nowIso() })
    if (APPLY) {
      await writeWithRetry(() => db.from("ufc_aptos_collections").update({ current_supply: cur, supply_read_at: nowIso() }).eq("aptos_collection_id", c.aptos_collection_id))
    }
  }

  // ── 1b. new editions ──
  if (APPLY && stats.unmapped_collections.length) {
    const { added, held } = await addNewEditions(stats.unmapped_collections, { readMeta: fetchMeta, add: (a) => db.rpc("add_ufc_aptos_edition", a) })
    stats.added_editions = added
    stats.unmapped_collections = held
  }

  // ── 2. holders, stalest first ──
  const queue = [...cols].sort((a, b) => String(a.holders_read_at ?? "").localeCompare(String(b.holders_read_at ?? "")))
  const Q = holderQuery()
  for (const c of queue) {
    if (Date.now() - t0 > BUDGET_MS) break
    const supply = supplyOf.get(c.aptos_collection_id)?.current_supply ?? c.current_supply
    const row = holderRow(await gql(Q, { c: c.aptos_collection_id, own: [STORE, ISSUER] }, 2), supply)
    if (!row) { stats.holders_failed++; continue }
    stats.holders_read++
    out.push({ aptos_collection_id: c.aptos_collection_id, ...row, holders_read_at: nowIso() })
    if (APPLY) {
      const { error } = await db.from("ufc_aptos_collections").update({ ...row, holders_read_at: nowIso() }).eq("aptos_collection_id", c.aptos_collection_id)
      if (error) throw error
    }
  }

  const summary = { ...stats, supply_listing_complete: supplyComplete, unmapped_count: stats.unmapped_collections.length, unmapped_collections: stats.unmapped_collections.slice(0, 20).map(({ id, name, supply, reason }) => ({ id, name, supply, ...(reason ? { reason } : {}) })), seconds: Math.round((Date.now() - t0) / 1000) }
  console.log(JSON.stringify(summary))
  if (OUT) writeFileSync(OUT, JSON.stringify(out))
  if (APPLY) {
    // ok = the supply listing was read to its end. Holder reads are best-effort inside the budget and rotate.
    const { error } = await db.rpc("log_pipeline_run", {
      p_pipeline: "ufc-aptos-supply", p_started_at: new Date(t0).toISOString(), p_rows_found: cols.length,
      p_rows_written: stats.supply_read + stats.holders_read, p_rows_skipped: stats.supply_missing + stats.supply_rejected + stats.holders_failed,
      // 2026-12-06: an issuer collection the crosswalk does not hold is a NEW EDITION nobody has mapped. It was
      // only counted in extra, where nothing reads it; now the run is logged ok=false with the names, so the
      // pipeline monitors surface it. The workflow step still passes (the supply read itself is fine).
      p_ok: supplyComplete && stats.supply_read > 0 && stats.unmapped_collections.length === 0,
      p_error: !supplyComplete ? "supply listing incomplete" : unmappedError(stats.unmapped_collections), p_collection_slug: "ufc_strike",
      p_cursor_before: null, p_cursor_after: null, p_extra: summary,
    })
    if (error) console.warn(`log_pipeline_run failed: ${error.message}`)
    if (!supplyComplete || stats.supply_read === 0) process.exit(1)
  }
}

// Run only as a script: the unit test imports holderRow / holderQuery.
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  main().catch((e) => { console.error(e); process.exit(1) })
}
