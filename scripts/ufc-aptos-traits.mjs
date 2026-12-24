#!/usr/bin/env node
// scripts/ufc-aptos-traits.mjs — UFC Strike: each edition's fight, as UFC Strike wrote it on the token.
//
// Why (2026-12-06 PT): the slab's "This fight" block comes from ESPN's scoreboard (get_ufc_moment_fight), which
// cannot place 63 of 625 editions: PRIDE FC, The Ultimate Fighter finales, sponsor-prefixed cards ("VECHAIN UFC
// 322"), catchphrase sets ("KHABIB TIME"), early UFC numbers. Every Aptos token's metadata (token_uri -> IPFS
// JSON) carries the issuer's own traits: Opponent Name, Win Method, Weight Class, Event. One token per edition
// is enough: the traits are the edition's, only the serial differs. get_ufc_moment_fight_context falls back to
// this table when ESPN has no answer.
//
// Per run: editions in ufc_aptos_collections with no row in ufc_aptos_edition_traits (or --refresh-days old),
// one indexer read for a token_uri, one gateway fetch. A fetch that fails, is not JSON, or names a different
// athlete than the edition writes NOTHING (the edition is retried next run).
//
// Needs SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY for --apply; APTOS_API_KEY recommended.
// Usage: node scripts/ufc-aptos-traits.mjs [--apply] [--budget-sec 240]
//        [--collections-file cols.json --out rows.json]   dry run from a JSON list ([{aptos_collection_id, edition_id, player_name}])
// Revert: remove the workflow step; table + reader via migration audit_20261206_ufc_fight_context_from_strike_traits.

import { writeFileSync, readFileSync } from "node:fs"

const INDEXER = "https://api.mainnet.aptoslabs.com/v1/graphql"
// Tried in order. ipfs.io answers scripts with a "service worker gateway" notice or 429 (measured 12-06), so it is last.
const GATEWAYS = ["https://gateway.pinata.cloud/ipfs/", "https://dweb.link/ipfs/", "https://ipfs.io/ipfs/"]
const args = process.argv.slice(2)
const APPLY = args.includes("--apply")
const argS = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d }
const BUDGET_MS = Number(argS("--budget-sec", 240)) * 1000
const OUT = argS("--out", null)
const COLLECTIONS_FILE = argS("--collections-file", null)
// ONE at a time by default. Five side by side from a GitHub runner got 29 written and 354 "fetch_failed" in 59 s
// (2026-12-06 4:01 PM PT): the public IPFS gateways throttle that address, so the earlier ~6 s per edition WAS the
// gateways' pace, not this script's. Nothing wrong was written (a failed read writes nothing), but the run burned
// its whole queue. --concurrency stays for a network that is not throttled (30 editions in 36 s from a sandbox).
const CONCURRENCY = Math.min(8, Math.max(1, Number(argS("--concurrency", 1))))
const t0 = Date.now()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const headers = { "content-type": "application/json", ...(process.env.APTOS_API_KEY ? { authorization: `Bearer ${process.env.APTOS_API_KEY}` } : {}) }

const nameKey = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
const clean = (v) => { const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : ""; return s && s.length <= 120 && !/^(n\/?a|none|null|-)$/i.test(s) ? s : null }

// Pure: token metadata JSON -> the traits row, or null when it is not UFC Strike metadata for THIS fighter.
// `playerName` is editions.player_name. Strike and RPC spell some fighters differently ("Renato Carneiro" /
// "Renato Moicano"), so a shared surname or first name is enough; nothing in common is a different token.
export function traitsRow(meta, playerName) {
  if (!meta || typeof meta !== "object" || !Array.isArray(meta.attributes)) return null
  const t = {}
  for (const a of meta.attributes) {
    if (a && typeof a.trait_type === "string" && (typeof a.value === "string" || typeof a.value === "number")) t[a.trait_type.trim()] = String(a.value)
  }
  const athlete = clean(t["Athlete Name"])
  if (!athlete) return null
  if (playerName != null) {
    const a = new Set(nameKey(athlete).split(" ").filter((w) => w.length >= 3))
    const shared = nameKey(playerName).split(" ").some((w) => w.length >= 3 && a.has(w))
    if (!shared) return null
  }
  const opponent = clean(t["Opponent Name"])
  return {
    athlete_name: athlete,
    // a fighter listed as their own opponent is a metadata slip, not a fight
    opponent_name: opponent && nameKey(opponent) !== nameKey(athlete) ? opponent : null,
    win_method: clean(t["Win Method"]),
    weight_class: clean(t["Weight Class"]),
    event_name: clean(t["Event"]),
    traits: t,
  }
}

export function ipfsCid(uri) {
  const m = /^ipfs:\/\/([A-Za-z0-9]{40,120})(\/[^\s]*)?$/.exec(String(uri ?? ""))
  return m ? m[1] + (m[2] ?? "") : null
}

// Any one token will do (the traits are the edition's). No order_by: an ordered limit-1 read of a small
// collection walks the whole token index and times out at the indexer's 10 s ceiling (measured 12-06).
async function tokenUri(collectionId) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(INDEXER, { method: "POST", headers, body: JSON.stringify({ query: `query($c:String!){current_token_datas_v2(where:{collection_id:{_eq:$c}},limit:1){token_uri}}`, variables: { c: collectionId } }), signal: AbortSignal.timeout(20_000) }).catch(() => null)
    const j = r?.ok ? await r.json().catch(() => null) : null
    if (j?.data && !j.errors) return j.data.current_token_datas_v2[0]?.token_uri ?? null
    await sleep(1500 * (i + 1))
  }
  return null
}

// All gateways at once, first real JSON wins. One at a time took ~6 s per edition from a GitHub runner
// (first live run 12-06: 70 editions in 421 s), because the first gateway throttles and the next is slow.
export async function fetchMeta(cid) {
  const one = async (g) => {
    const r = await fetch(g + cid, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15_000) })
    if (!r.ok) throw new Error(String(r.status))
    const j = JSON.parse(await r.text()) // an HTML notice is not metadata: throws, another gateway may answer
    if (!j || typeof j !== "object") throw new Error("not an object")
    return j
  }
  return Promise.any(GATEWAYS.map(one)).catch(() => null)
}

// Pure: editions the slab cannot show a fight for today go first, so a budget-limited run spends itself where
// the traits are actually read. `needed` = Set of edition ids ESPN cannot place. Order within each group kept.
export function prioritize(todo, needed) {
  return [...todo.filter((c) => needed.has(c.edition_id)), ...todo.filter((c) => !needed.has(c.edition_id))]
}

async function main() {
  let db = null
  let todo
  if (COLLECTIONS_FILE) {
    todo = JSON.parse(readFileSync(COLLECTIONS_FILE, "utf8"))
  } else {
    const { createClient } = await import("@supabase/supabase-js")
    const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) { console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required"); process.exit(2) }
    db = createClient(url, key, { auth: { persistSession: false } })
    const cols = await db.from("ufc_aptos_collections").select("aptos_collection_id, edition_id").not("edition_id", "is", null).order("aptos_collection_id", { ascending: true }).limit(1000)
    if (cols.error) throw cols.error
    const have = await db.from("ufc_aptos_edition_traits").select("edition_id").order("edition_id", { ascending: true }).limit(1000)
    if (have.error) throw have.error
    if (cols.data.length >= 1000 || have.data.length >= 1000) throw new Error("a read reached the 1000-row cap: page it before trusting it")
    const done = new Set(have.data.map((r) => r.edition_id))
    const missing = cols.data.filter((c) => !done.has(c.edition_id))
    const names = new Map()
    for (let k = 0; k < missing.length; k += 200) {
      const { data, error } = await db.from("editions").select("id, player_name").in("id", missing.slice(k, k + 200).map((c) => c.edition_id))
      if (error) throw error
      for (const e of data) names.set(e.id, e.player_name)
    }
    // Which of them ESPN cannot place (get_ufc_moment_fight → null): those are the ones a reader is waiting on.
    // Best-effort and bounded: a failed call just leaves that edition in the ordinary queue.
    const needed = new Set()
    let cursor = 0
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (;;) {
        const c = missing[cursor++]
        if (!c || Date.now() - t0 > 60_000) return
        const r = await db.rpc("get_ufc_moment_fight", { p_edition_id: c.edition_id })
        if (!r.error && r.data == null) needed.add(c.edition_id)
      }
    }))
    todo = prioritize(missing.map((c) => ({ ...c, player_name: names.get(c.edition_id) ?? null })), needed)
    console.log(`${needed.size} of ${missing.length} have no ESPN fight and go first`)
  }
  console.log(`mode ${APPLY ? "APPLY" : "dry-run"} · ${todo.length} editions without traits`)

  const stats = { todo: todo.length, written: 0, no_uri: 0, fetch_failed: 0, not_this_fighter: 0 }
  const out = []
  // Workers take from the head of the queue, which is already ordered (ESPN-unplaced first). One worker unless
  // --concurrency says otherwise (see CONCURRENCY above for why).
  // A run of gateway refusals stops the run instead of marking the whole queue failed: after 12 failed reads in
  // a row nothing more is tried, and the editions stay in the queue for the next run.
  let nextIdx = 0
  let failStreak = 0
  let stopped = false
  const worker = async () => { for (;;) {
    if (stopped || Date.now() - t0 > BUDGET_MS) return
    const c = todo[nextIdx++]
    if (!c) return
    const uri = await tokenUri(c.aptos_collection_id)
    const cid = ipfsCid(uri)
    if (!cid) { stats.no_uri++; continue }
    const meta = await fetchMeta(cid)
    if (!meta) { stats.fetch_failed++; failStreak++; if (failStreak >= 12) { stopped = true; return } continue }
    failStreak = 0
    const row = traitsRow(meta, c.player_name)
    if (!row) { stats.not_this_fighter++; continue }
    const full = { edition_id: c.edition_id, aptos_collection_id: c.aptos_collection_id, token_uri: uri, ...row, fetched_at: new Date().toISOString() }
    out.push(full)
    if (APPLY) {
      const { error } = await db.from("ufc_aptos_edition_traits").upsert(full, { onConflict: "edition_id" })
      if (error) throw error
    }
    stats.written++
    await sleep(150)
  } }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  const summary = { ...stats, stopped_on_refusals: stopped, seconds: Math.round((Date.now() - t0) / 1000) }
  console.log(JSON.stringify(summary))
  if (OUT) writeFileSync(OUT, JSON.stringify(out))
  if (APPLY) {
    // ok unless most of what was tried failed: with nothing to do the run is a healthy no-op.
    const tried = stats.written + stats.no_uri + stats.fetch_failed + stats.not_this_fighter
    const ok = tried === 0 || stats.written >= tried * 0.5
    const { error } = await db.rpc("log_pipeline_run", {
      p_pipeline: "ufc-aptos-traits", p_started_at: new Date(t0).toISOString(), p_rows_found: todo.length,
      p_rows_written: stats.written, p_rows_skipped: tried - stats.written, p_ok: ok,
      p_error: ok ? null : "most metadata reads failed", p_collection_slug: "ufc_strike",
      p_cursor_before: null, p_cursor_after: null, p_extra: summary,
    })
    if (error) console.warn(`log_pipeline_run failed: ${error.message}`)
    if (!ok) process.exit(1)
  }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  main().catch((e) => { console.error(e); process.exit(1) })
}
