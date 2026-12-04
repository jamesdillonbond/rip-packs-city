// scripts/lib/collection-probe.mjs — the pure half of scripts/qa/api-collection-probe.mjs.
//
// WHY (2026-12-04). A hand-run probe of 36 collection-scoped API routes found two false answers in one
// night: /api/market-analytics answered Panini with `totalSales: 0` (its sales are in another table),
// and /api/insider-signals answered ANY string — a made-up collection included — with
// `{ ok: true, alerts: [] }`. Both are the honesty canon's quiet face: nothing fails, the body is
// well-formed, and it is about the wrong subject or about nothing. No test of one route finds them;
// comparing one route's answers ACROSS collections does.
//
// That first probe also sent mostly registry ids ("nba-top-shot") to routes that only accept DB slugs
// ("nba_top_shot"), so for those routes it compared two accepted values and called the route clean.
// This version sends BOTH spellings of every collection.
//
// Everything here is pure (no network, no clock) so the verdicts can be tested with planted cases:
// __tests__/qa-api-collection-probe-verdicts.test.ts.

import { readdirSync, readFileSync } from "node:fs"
import { join, dirname, sep } from "node:path"

/** A value that names no collection in either vocabulary. */
export const UNKNOWN_COLLECTION = "zz-not-a-collection"

// Keys whose value changes between two honest answers to the same question (timestamps, timings), plus
// the keys a route uses to ECHO what it was asked — two collections given the same rows must compare
// equal even though each body repeats its own name.
const VOLATILE_KEY = /(At|_at|generated|timestamp|cached|asOf|as_of|fetched|age|ms|elapsed|collection|collectionId|collection_id|slug|requestId|normalized)$/i

/** The body with volatile and echo keys removed and object keys sorted, for comparison. */
export function comparableBody(v) {
  if (Array.isArray(v)) return v.map(comparableBody)
  if (v && typeof v === "object") {
    const o = {}
    for (const k of Object.keys(v).sort()) if (!VOLATILE_KEY.test(k)) o[k] = comparableBody(v[k])
    return o
  }
  return v
}

/** Length of the longest array within three levels — "how many rows did this answer carry". */
export function rowCount(v, depth = 0) {
  if (Array.isArray(v)) return v.length
  if (v && typeof v === "object" && depth < 3) {
    let max = 0
    for (const k in v) max = Math.max(max, rowCount(v[k], depth + 1))
    return max
  }
  return 0
}

/**
 * Registry ids and the id → DB-slug bridge, read from lib/collections.ts as TEXT (this is a .mjs
 * script; the registry is TypeScript). Throws when it reads fewer than it must — a probe that sends
 * no collections has not passed.
 *
 * @param {string} collectionsSource  the text of lib/collections.ts
 * @returns {{ ids: string[], bridge: Record<string, string> }}
 */
export function readCollectionVocabulary(collectionsSource) {
  const ids = [...collectionsSource.matchAll(/^ {4}id: "([a-z0-9-]+)",/gm)].map((m) => m[1])
  const bridgeBlock = collectionsSource.match(/export const SLUG_TO_DB_SLUG[^=]*=\s*\{([\s\S]*?)\n\}/)
  /** @type {Record<string, string>} */
  const bridge = {}
  if (bridgeBlock) for (const m of bridgeBlock[1].matchAll(/"([a-z0-9-]+)":\s*"([a-z0-9_]+)"/g)) bridge[m[1]] = m[2]
  if (ids.length < 7) throw new Error(`readCollectionVocabulary: ${ids.length} registry ids read from lib/collections.ts (expected 7+)`)
  if (Object.keys(bridge).length < 5) throw new Error(`readCollectionVocabulary: ${Object.keys(bridge).length} id→DB-slug pairs read (expected 5+)`)
  return { ids, bridge }
}

/**
 * The values to send, each tagged with the collection it names (`canon`, a registry id) so two
 * spellings of one collection are never mistaken for two collections. `null` = no param.
 */
export function probeVariants({ ids, bridge }) {
  const out = [{ value: null, canon: null }]
  for (const id of ids) {
    out.push({ value: id, canon: id })
    const db = bridge[id]
    if (db && db !== id) out.push({ value: db, canon: id })
  }
  out.push({ value: UNKNOWN_COLLECTION, canon: null })
  return out
}

const READS_COLLECTION_PARAM = /\.get\(\s*["']collection["']\s*\)/
const EXPORTS_GET = /export\s+(?:async\s+)?function\s+GET\b|export\s+const\s+GET\b/
const GATED_IN_SOURCE = /CRON_SECRET|INGEST_SECRET|tokenMatches\(/
const WRITES = /\.(?:insert|upsert|update|delete)\(/

/**
 * Every app/api route that reads a `collection` query param, with the reason it is skipped (or null).
 * A tree walk, not a list: a new route is probed the day it lands. The skips are deliberate and each
 * is NAMED in the report — this script sends GETs to production, so it never calls a route that is
 * gated in source, writes anything, or lives under /api/admin or /api/cron.
 */
export function discoverCollectionRoutes(apiRoot) {
  const files = []
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (/^route\.tsx?$/.test(e.name)) files.push(p)
    }
  }
  walk(apiRoot)
  const routes = []
  for (const f of files) {
    const src = readFileSync(f, "utf8")
    if (!READS_COLLECTION_PARAM.test(src)) continue
    const rel = dirname(f).split(sep).join("/")
    const path = "/" + rel.slice(rel.lastIndexOf("app/api") + 4)
    let skip = null
    if (!EXPORTS_GET.test(src)) skip = "no GET handler"
    else if (path.includes("[")) skip = "dynamic segment"
    else if (/^\/api\/(admin|cron)\//.test(path)) skip = "admin or cron"
    else if (/^\/api\/og\//.test(path)) skip = "image route"
    else if (GATED_IN_SOURCE.test(src)) skip = "secret-gated in source"
    else if (WRITES.test(src)) skip = "file contains a write"
    routes.push({ path, skip })
  }
  routes.sort((a, b) => a.path.localeCompare(b.path))
  return { filesWalked: files.length, routes }
}

const isAnswer = (r) => r.status === 200 && r.json === true

/**
 * One route's records → what kind of route it is, and what is wrong with its answers.
 *
 * records: [{ value, canon, status, json, hash, rows }] — one per variant sent.
 *
 * kind:
 *   "answers"       at least one NAMED collection got a 200 JSON body — the only kind with findings
 *   "gated"         every named collection got 401/403 or a redirect (to /login)
 *   "rate-limited"  a named collection got 429 — the route was not measured at all
 *   "needs-params"  no named collection got a 200 (the route wants a wallet, an id, a query…)
 *   "non-json"      200s, but not JSON
 *
 * findings (FAIL = exit 1, REVIEW = printed for a human):
 *   FAIL   substitution      two DIFFERENT collections got the same non-empty rows
 *   FAIL   unknown-answered  a value naming no collection got rows
 *   FAIL   server-error      a 5xx
 *   REVIEW unknown-empty     a value naming no collection got a 200 with no rows ("nothing" about nothing)
 *   REVIEW zero              a named collection got a 200 with no rows while another collection got some
 */
export function routeVerdict(records) {
  const named = records.filter((r) => r.canon !== null)
  const unknown = records.find((r) => r.value === UNKNOWN_COLLECTION)
  const findings = []

  for (const r of records) {
    if (typeof r.status === "number" && r.status >= 500) {
      // 599 is the runner's own code for "no HTTP answer" (timeout or dropped connection, asked twice).
      const what = r.status === 599 ? "no answer (timed out or connection failed)" : String(r.status)
      findings.push({ level: "FAIL", type: "server-error", detail: `${r.value ?? "(no param)"} → ${what}` })
    }
  }

  const answered = named.filter(isAnswer)
  let kind
  if (answered.length > 0) kind = "answers"
  else if (named.some((r) => r.status === 429)) kind = "rate-limited"
  else if (named.length > 0 && named.every((r) => r.status === 401 || r.status === 403 || (r.status >= 300 && r.status < 400))) kind = "gated"
  else if (named.some((r) => r.status === 200)) kind = "non-json"
  else kind = "needs-params"

  if (kind === "answers") {
    const withRows = answered.filter((r) => r.rows > 0)
    const byHash = new Map()
    for (const r of withRows) {
      if (!byHash.has(r.hash)) byHash.set(r.hash, new Set())
      byHash.get(r.hash).add(r.canon)
    }
    for (const canons of byHash.values()) {
      if (canons.size > 1) findings.push({ level: "FAIL", type: "substitution", detail: `same rows for ${[...canons].sort().join(" = ")}` })
    }
    if (unknown && isAnswer(unknown)) {
      if (unknown.rows > 0) findings.push({ level: "FAIL", type: "unknown-answered", detail: `"${UNKNOWN_COLLECTION}" → 200 with ${unknown.rows} rows` })
      else findings.push({ level: "REVIEW", type: "unknown-empty", detail: `"${UNKNOWN_COLLECTION}" → 200 with no rows` })
    }
    if (withRows.length > 0) {
      const zero = [...new Set(answered.filter((r) => r.rows === 0).map((r) => r.value))]
      if (zero.length > 0) findings.push({ level: "REVIEW", type: "zero", detail: `200 with no rows: ${zero.join(", ")}` })
    }
  }
  return { kind, answeredCollections: new Set(answered.map((r) => r.canon)).size, findings }
}
