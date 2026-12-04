#!/usr/bin/env node
// scripts/qa/insights-degraded-census.mjs — which /insights boards are serving a degraded page right now?
//
//   node scripts/qa/insights-degraded-census.mjs [--base https://www.rippackscity.com] [--min-ok 30] [--delay 300]
//
// A board page is prerendered and cached. A read that fails or overruns its budget during a
// regeneration — or during a DEPLOY'S BUILD, which no runtime log records — is cached with its
// "could not be loaded" notice for the page's whole revalidate window, at HTTP 200, while the same
// read answers in milliseconds a minute later (known-issues #33's class). Nothing else looks for it:
// the smoke test asks for a 200, and the runtime error log has no line for a build-time render.
// Found by hand twice on 2026-12-04 (autographs, parallel-premiums, both baked by a deploy).
//
// Reads the SERVED HTML of every app/insights/<board>/page.tsx (the population is the tree) and
// reports each page carrying the degraded notice or a board's own "Couldn't load" sentence, with
// its cache state and age. Run it a minute after a deploy goes READY, and again 20 minutes later:
// a board degraded both times is failing at runtime, not only at build.
//
// Exit 0 none degraded · 1 at least one DEGRADED, NOT-200 or UNREADABLE · 2 too few pages were
// readable board pages to conclude anything (a bot challenge, an outage).

import { discoverInsightsBoards, boardVerdict } from "../lib/insights-degraded.mjs"

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const BASE = arg("base", "https://www.rippackscity.com").replace(/\/$/, "")
const MIN_OK = Number(arg("min-ok", "30"))
const DELAY = Number(arg("delay", "300"))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const boards = discoverInsightsBoards(process.cwd())
const results = []
for (const board of boards) {
  let r
  try {
    const res = await fetch(`${BASE}/insights/${board}`, { headers: { accept: "text/html" }, redirect: "manual", signal: AbortSignal.timeout(45_000) })
    const html = res.status === 200 ? await res.text() : ""
    r = boardVerdict({ board, status: res.status, html, cache: res.headers.get("x-vercel-cache"), age: res.headers.get("age") })
  } catch (e) {
    r = { verdict: "NOT-200", status: null, cache: null, age: null, notice: null, failedCopy: null, error: e instanceof Error ? e.message : String(e) }
  }
  results.push({ board, ...r })
  if (r.verdict !== "ok") {
    console.log(`${r.verdict.padEnd(9)} /insights/${board}  status=${r.status ?? "-"} cache=${r.cache ?? "-"} age=${r.age ?? "-"}s`)
    if (r.notice) console.log(`            notice: ${r.notice}`)
    if (r.failedCopy) console.log(`            board:  ${r.failedCopy}`)
    if (r.error) console.log(`            error:  ${r.error}`)
  }
  await sleep(DELAY)
}

const ok = results.filter((r) => r.verdict === "ok").length
const degraded = results.filter((r) => r.verdict === "DEGRADED").length
const not200 = results.filter((r) => r.verdict === "NOT-200").length
const unreadable = results.filter((r) => r.verdict === "UNREADABLE").length
console.log(
  `insights-degraded-census — ${results.length} boards asked, ${ok} ok, ${degraded} degraded, ${not200} not 200, ${unreadable} unreadable (${BASE})`,
)
// A census that could not READ the boards has not found them healthy. Checked first, so a run
// blocked by a bot challenge reports "nothing concluded" rather than a list of 46 failures.
if (ok + degraded < MIN_OK) {
  console.log(`only ${ok + degraded} of ${results.length} pages were readable board pages (need ${MIN_OK}) — nothing concluded`)
  process.exit(2)
}
process.exit(degraded + not200 + unreadable > 0 ? 1 : 0)
