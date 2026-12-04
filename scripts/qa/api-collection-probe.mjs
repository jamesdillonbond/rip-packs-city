#!/usr/bin/env node
// scripts/qa/api-collection-probe.mjs — does a collection-scoped API route answer the collection it was asked about?
//
//   node scripts/qa/api-collection-probe.mjs [--base https://www.rippackscity.com] [--out probe.jsonl]
//                                            [--only /api/a,/api/b] [--delay 1100] [--min-answering 20]
//
// Walks app/api for every GET route that reads a `collection` query param, sends each one every
// collection in BOTH spellings (registry id and DB slug), no param, and a value that names nothing,
// then compares the answers across collections. Verdicts and their meaning: scripts/lib/collection-probe.mjs.
// How to read the output: scripts/qa/README.md ("api-collection-probe").
//
// It only sends GETs, and never to a route that is secret-gated in source, contains a write, or lives
// under /api/admin or /api/cron — each skip is counted and named.
//
// PACING. /api/public/** (and a few others) allow 60 requests a minute per IP. The first run of this
// script at 350 ms spacing was answered 429 on every public board and classed them all "needs more
// params" — it had measured the rate limiter. The default spacing is now 1100 ms, a 429 waits out the
// minute and asks again, and a route still answering 429 is reported as RATE-LIMITED, never as clean.
// A full run is ~800 requests, about 20 minutes. Run it ALONE: with a Playwright sweep going from the
// same IP, Vercel's bot mitigation started answering with its "Security Checkpoint" page — the probe
// stops on that page rather than read it as an answer.
//
// Exit 0 clean (REVIEW lines may still be printed) · 1 a FAIL finding · 2 the probe did not see enough
// to conclude anything (a guard that inspected nothing has not passed).

import { createHash } from "node:crypto"
import { readFileSync, createWriteStream } from "node:fs"
import { join } from "node:path"
import { comparableBody, rowCount, readCollectionVocabulary, probeVariants, discoverCollectionRoutes, routeVerdict } from "../lib/collection-probe.mjs"

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const BASE = arg("base", "https://www.rippackscity.com").replace(/\/$/, "")
const OUT = arg("out", null)
const ONLY = arg("only", null)?.split(",").map((s) => s.trim()).filter(Boolean) ?? null
const DELAY = Number(arg("delay", "1100"))
const MIN_ANSWERING = Number(arg("min-answering", ONLY ? "1" : "20"))

const root = process.cwd()
const vocabulary = readCollectionVocabulary(readFileSync(join(root, "lib/collections.ts"), "utf8"))
const variants = probeVariants(vocabulary)
const { filesWalked, routes } = discoverCollectionRoutes(join(root, "app/api"))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const out = OUT ? createWriteStream(OUT) : null

let sent = 0
async function send(path, variant) {
  const url = BASE + path + (variant.value === null ? "" : `?collection=${encodeURIComponent(variant.value)}`)
  const rec = { route: path, value: variant.value, canon: variant.canon }
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, { headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(30_000) })
      const text = await res.text()
      let body = null
      try { body = JSON.parse(text) } catch { /* not JSON */ }
      // Vercel's bot mitigation answers with an HTML "Security Checkpoint" page (seen 2026-12-04 while a
      // Playwright sweep ran from the same IP as this probe). It is the platform refusing THIS client,
      // not the route answering, so it is recorded as a 429 and never read as a body.
      const challenged = body === null && text.includes("Vercel Security Checkpoint")
      rec.status = challenged ? 429 : res.status
      if (challenged) rec.challenged = true
      rec.json = body !== null
      rec.rows = body !== null ? rowCount(body) : null
      rec.hash = createHash("sha1").update(body !== null ? JSON.stringify(comparableBody(body)) : text).digest("hex").slice(0, 12)
      rec.head = text.slice(0, 160)
    } catch (e) {
      rec.status = 599
      rec.json = false
      rec.rows = null
      rec.head = String(e?.message ?? e)
    }
    // A 5xx from a sandbox can be the egress proxy cutting the transfer; a 429 is the per-minute
    // limiter. Ask once more before counting either.
    if ((rec.status < 500 && rec.status !== 429) || attempt === 2) break
    await sleep(rec.status === 429 ? 61_000 : 2000)
  }
  out?.write(JSON.stringify(rec) + "\n")
  if (rec.challenged) {
    // Still challenged after waiting a minute: stop. Sending more would only deepen the block.
    console.error(`\nCHALLENGED: ${BASE} answered with Vercel's security checkpoint at ${path}. Stopped after ${sent + 1} requests; nothing is concluded. Run it alone (no other sweep from this machine) and later.`)
    out?.end()
    process.exit(2)
  }
  sent++
  await sleep(DELAY)
  return rec
}

const probed = routes.filter((r) => !r.skip && (!ONLY || ONLY.includes(r.path)))
const skipped = routes.filter((r) => r.skip)
console.log(`api-collection-probe: ${filesWalked} route files walked, ${routes.length} read a collection param; probing ${probed.length}, skipping ${skipped.length}`)
console.log(`  variants per route: ${variants.length} (${vocabulary.ids.length} collections, both spellings, no param, one unknown) → ${BASE}`)

const results = []
let requests = 0
for (const r of probed) {
  // Ask with no param and about one collection in both spellings first. A route that answers none of
  // the three wants more than a collection (a wallet, an id) or a session, and sending it the other
  // values would learn nothing — UNLESS its refusal is about the collection itself ("collection must
  // be mfl or ballerz"), in which case it may answer another one.
  const screen = variants.filter((v) => v.value === null || v.canon === vocabulary.ids[0])
  const records = []
  for (const v of screen) records.push(await send(r.path, v))
  requests += screen.length
  const answersSomething = records.some((x) => x.status === 200 && x.json)
  const refusesTheCollection = records.some((x) => x.status >= 400 && x.status < 500 && /collection must be|unsupported[_ ]collection/i.test(x.head ?? ""))
  if (answersSomething || refusesTheCollection) {
    for (const v of variants) {
      if (screen.includes(v)) continue
      records.push(await send(r.path, v))
      requests++
    }
  }
  const why = records.find((x) => x.canon !== null)?.head?.slice(0, 70) ?? ""
  results.push({ path: r.path, why, ...routeVerdict(records) })
}
out?.end()

const byKind = (k) => results.filter((r) => r.kind === k)
const answering = byKind("answers")
const limited = byKind("rate-limited")
console.log(`\n${requests} requests. ${answering.length} routes answered a collection; ${byKind("needs-params").length} need more than a collection; ${byKind("gated").length} gated; ${byKind("non-json").length} not JSON; ${limited.length} rate-limited.`)
// Grouped by what the route said, so "wallet required" and "collection must be mfl or ballerz" read differently.
const notCompared = new Map()
for (const r of byKind("needs-params")) notCompared.set(r.why, [...(notCompared.get(r.why) ?? []), r.path])
for (const [why, paths] of notCompared) console.log(`  NOT COMPARED — ${why || "(no body)"}: ${paths.join(" ")}`)
if (byKind("gated").length) console.log(`  NOT COMPARED — needs a session: ${byKind("gated").map((r) => r.path).join(" ")}`)
if (byKind("non-json").length) console.log(`  NOT COMPARED — not JSON: ${byKind("non-json").map((r) => r.path).join(" ")}`)
if (skipped.length) console.log(`  NOT SENT: ${skipped.map((r) => `${r.path} (${r.skip})`).join(" · ")}`)

let fails = 0
for (const level of ["FAIL", "REVIEW"]) {
  const lines = results.flatMap((r) => r.findings.filter((f) => f.level === level).map((f) => `  ${level.padEnd(6)} ${f.type.padEnd(17)} ${r.path}  ${f.detail}`))
  if (level === "FAIL") fails = lines.length
  if (lines.length) console.log(`\n${level} (${lines.length})\n${lines.join("\n")}`)
}

if (limited.length) {
  console.error(`\nRATE-LIMITED: ${limited.map((r) => r.path).join(" ")} still answered 429 after waiting a minute. These were not compared; raise --delay and run again.`)
  process.exit(2)
}
if (answering.length < MIN_ANSWERING) {
  console.error(`\nNOT ENOUGH SEEN: ${answering.length} routes answered a collection, fewer than --min-answering ${MIN_ANSWERING}. Nothing is concluded.`)
  process.exit(2)
}
console.log(fails ? `\n${fails} FAIL finding(s).` : `\nNo FAIL findings across ${answering.length} answering routes. REVIEW lines are for a human: an empty answer can be true.`)
process.exit(fails ? 1 : 0)
