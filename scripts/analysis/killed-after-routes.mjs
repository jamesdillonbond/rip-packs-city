#!/usr/bin/env node
// Report which heartbeated `after()` routes are being KILLED at the wall.
//
// ── WHY THIS EXISTS ────────────────────────────────────────────────────────
// A `maxDuration` kill writes NO terminal `pipeline_runs` row (`try/catch` and
// `finally` both fail to run), so a killed route is invisible in every summary
// instrument — and in `pipeline_runs_daily` a kill does not even appear as a
// failure row, it appears as a MISSING DAY, which makes the lifetime record
// read 100% ok. See `lib/pipeline/heartbeat.ts`.
//
// Correlating heartbeat rows against terminal rows is the ONLY way to see this,
// and until 2026-08-28 that correlation lived nowhere — it was re-derived by
// hand whenever someone wanted it, and on 2026-08-28 it was re-derived WRONG:
// a pooled 56% kill rate that straddled a fix was filed as an ongoing failure
// when the pipeline had in fact recovered completely. `lib/pipeline/kill-rate.ts`
// carries that case, its lesson and the classifier; this script is the thin
// runner around it.
//
// ⚠ Read the VERDICT column, never the % alone. That is the entire point.
//
// Usage:
//   node scripts/analysis/killed-after-routes.mjs
//   node scripts/analysis/killed-after-routes.mjs --json//
// Exit: 0 nothing failing now · 1 a pipeline is failing now · 2 could not measure.
//
// Needs NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (read from
// .env.local if not already set). Reads `pipeline_runs` only — mutates nothing.
//
// ⚠ SCOPE, stated so a clean report is not over-read: `pipeline_runs` retains
// ~73 h, so this sees the last three days and NOTHING before. A pipeline absent
// from the output has no heartbeat in the window — which may mean it is healthy,
// idle, un-heartbeated, or never firing. This script cannot tell those apart,
// and it does not pretend to: `--json` lists what it saw, not what exists.

import { readFileSync, existsSync, readdirSync, statSync } from 'fs'
import { resolve, join, relative, sep } from 'path'
import { createClient } from '@supabase/supabase-js'
import { correlateRuns, splitUnverified, HEARTBEAT_ONLY_BY_DESIGN } from '../../lib/pipeline/kill-rate.ts'
import { extractRouteWall } from '../../lib/pipeline/route-walls.ts'
import { stripComments } from '../lib/strip-comments.mjs'

// ── The per-route wall map (2026-09-03) ─────────────────────────────────────
// Read from SOURCE: every app/api/**/route.ts(x), comments stripped (the route
// headers quote pipeline names constantly), `export const maxDuration` and the
// pipeline-name literals extracted by lib/pipeline/route-walls.ts. A pipeline
// name that two routes claim with DIFFERENT walls is mapped to null — an
// ambiguous wall is no wall, and the classifier then reports it `unmapped`
// rather than reading durations against a guess. ⚠ This describes the tree as
// committed, not as deployed, and it says nothing about whether the mapped
// route is the WRITER — the classifier's `unmappable` verdict is what catches
// that (a duration far above the mapped wall).
function buildWallMap() {
  const root = process.cwd()
  const api = join(root, 'app', 'api')
  const files = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      if (statSync(full).isDirectory()) walk(full)
      else if (entry === 'route.ts' || entry === 'route.tsx') files.push(full)
    }
  }
  walk(api)
  const walls = new Map()
  const conflicts = new Set()
  for (const full of files) {
    const rel = relative(root, full).split(sep).join('/')
    const w = extractRouteWall(rel, stripComments(readFileSync(full, 'utf8')))
    for (const p of w.pipelines) {
      if (walls.has(p) && walls.get(p) !== w.maxDurationSec) conflicts.add(p)
      else walls.set(p, w.maxDurationSec)
    }
  }
  for (const p of conflicts) walls.set(p, null)
  return { walls, routes: files.length, mapped: walls.size, conflicts: [...conflicts].sort() }
}

function loadEnv() {
  const envPath = resolve(process.cwd(), '.env.local')
  if (!existsSync(envPath)) return
  for (const line of readFileSync(envPath, 'utf-8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq === -1) continue
    const key = trimmed.slice(0, eq).trim()
    let val = trimmed.slice(eq + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
      val = val.slice(1, -1)
    if (!process.env[key]) process.env[key] = val
  }
}
loadEnv()

const JSON_OUT = process.argv.includes('--json')

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) {
  console.error('missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(2)
}
const db = createClient(url, key, { auth: { persistSession: false } })

// ⚠ PostgREST caps a read at 1000 rows and CLAMPS an explicit higher .limit(),
// so this MUST page. And any .range() pagination needs a deterministic .order()
// on a UNIQUE key or it reads the right NUMBER of rows and the wrong ROWS —
// the duplicates and omissions cancel, so every count-based check still passes.
// `id` is the table's bigint PK.
async function readAllRuns() {
  const PAGE = 1000
  const rows = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('pipeline_runs')
      .select('id,pipeline,started_at,duration_ms')
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    // ⚠ A paged read that `break`s on error returns a PARTIAL list no caller
    // can distinguish from a complete one. Throw.
    if (error) throw new Error(`pipeline_runs read failed at offset ${from}: ${error.message}`)
    rows.push(...data)
    if (data.length < PAGE) return rows
  }
}

// ⚠ EXIT CODES ARE THREE-STATE ON PURPOSE. 1 means "measured, and something is
// failing now"; 2 means "could NOT measure". Collapsing them would let a read
// failure render as a finding — the defect class this whole module is about.
let runs
try {
  runs = await readAllRuns()
} catch (err) {
  console.error(`could not measure: ${err.message}`)
  process.exit(2)
}

// ⚠ The correlation and the verdict both live in lib/pipeline/kill-rate.ts, under
// test against the real 2026-08-28 record with positive and negative controls.
// Do NOT re-derive either here — re-deriving it by hand is the documented defect.
const wallMap = buildWallMap()
const records = correlateRuns(runs, wallMap.walls)

if (JSON_OUT) {
  console.log(
    JSON.stringify(
      {
        window: 'pipeline_runs retention, ~73h',
        walls: { routes: wallMap.routes, mapped: wallMap.mapped, conflicts: wallMap.conflicts },
        records,
      },
      null,
      2,
    ),
  )
} else {
  const ICON = { failing: '🚨', intermittent: '⚠ ', unverified: '❔', recovered: '✅', healthy: '  ' }
  console.log(`\n${records.length} heartbeated pipelines seen in the ~73h pipeline_runs window`)
  console.log(
    `walls: ${wallMap.routes} routes read, ${wallMap.mapped} pipeline names mapped` +
      (wallMap.conflicts.length ? `, ${wallMap.conflicts.length} ambiguous (two routes, two walls): ${wallMap.conflicts.join(', ')}` : '') +
      '\n',
  )
  for (const r of records) {
    const wall =
      r.wallStatus === 'unmapped'
        ? 'wall ?'
        : r.wallStatus === 'unmappable'
          ? `wall ${r.wallSec}s UNMAPPABLE`
          : `wall ${r.wallSec}s clipped ${r.wallClipped}`
    console.log(`${ICON[r.verdict]} ${r.verdict.toUpperCase().padEnd(13)} ${r.pipeline}  [${wall}]`)
    console.log(`   ${r.note}`)
  }
  const unverified = records.filter((r) => r.verdict === 'unverified')
  console.log(
    '\n⚠ Read the VERDICT, not the %. A pooled kill rate cannot tell "broken now"' +
      '\n  from "was broken, fixed, and the rate still carries the corpse".'
  )
  // ⚠ Named on its own line, not left to be spotted in the list: an `unverified`
  // lane is the one case where this instrument is reporting that it CANNOT
  // measure, and a reader skimming for 🚨 would otherwise read that as a clean
  // bill of health for a lane nothing is watching.
  if (unverified.length) {
    const { byDesign, unexplained } = splitUnverified(records)
    const fmt = (rs) => rs.map((r) => `${r.pipeline} (${r.ticks} markers)`).join(', ')
    console.log(
      `\n❔ ${unverified.length} pipeline(s) UNVERIFIED — a marker with no terminal writer anywhere in` +
        '\n  the window. NOT a 100% kill rate; this instrument cannot see them at all.'
    )
    if (byDesign.length) {
      console.log(
        `  Expected — heartbeat-only by design: ${fmt(byDesign)}` +
          byDesign.map((r) => `\n    ${r.pipeline}: ${HEARTBEAT_ONLY_BY_DESIGN[r.pipeline]}`).join('')
      )
    }
    if (unexplained.length) {
      console.log(
        `  ⚠ NOT explained — needs the sentinel silence/zero-yield arms, not this one: ${fmt(unexplained)}`
      )
    } else {
      console.log('  No unexplained UNVERIFIED lane.')
    }
  }
  console.log('')
}

// Exit non-zero only on a pipeline that is failing RIGHT NOW. `intermittent`,
// `recovered` and `unverified` are reports, not alarms — a check that goes red on
// history stays red forever and stops being read.
//
// ⚠ `unverified` is deliberately NOT an alarm, and that is the fix of 2026-09-20:
// before it existed, `dead-lane-backstop` — a GHA liveness probe that writes a
// heartbeat and by design never a terminal row — scored 100% killed and pinned
// this exit code at 1 on EVERY run, which is the permanently-red instrument
// CLAUDE.md warns about. It is still printed, and named in its own block.
process.exit(records.some((r) => r.verdict === 'failing') ? 1 : 0)
