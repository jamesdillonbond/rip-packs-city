#!/usr/bin/env node
// scripts/sealed/tcgcsv-backfill.mjs
//
// Backfills sealed_price_snapshots from TCGCSV's daily price archives
// (https://tcgcsv.com/archive/tcgplayer/prices-YYYY-MM-DD.ppmd.7z, from 2024-02-08).
// Runs on a GitHub runner via .github/workflows/sealed-tcgcsv-backfill.yml (dispatch only; 7z decodes
// PPMd). Run it AFTER the nightly ingest (supabase/functions/ingest-tcgcsv-sealed) has filled
// sealed_products: archives carry prices only, so a price is written only for a productId already in
// the catalogue — products TCGplayer has since removed are skipped and COUNTED, never invented.
//
// Usage:
//   NEXT_PUBLIC_SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/sealed/tcgcsv-backfill.mjs \
//     --start 2024-02-08 --end 2026-12-12 --step 7 [--apply]
//
// Dry run (default) downloads, parses and reports counts; --apply writes, and logs one pipeline_runs
// row (pipeline `sealed-tcgcsv-backfill`) with the totals.
// --step 7 = one snapshot a week (~150 archives back to Feb 2024). --step 1 = daily.
//
// Row shape: priceRow() from supabase/functions/_shared/tcgcsv-sealed.ts — the SAME function the nightly
// ingest uses, so the two writers cannot disagree about what a price is (no price → no row, never 0).
//
// ⚠ Archive layout is ASSUMED to be <date>/<categoryId>/<groupId>/prices (JSON, {results:[…]} or a bare
// array). The first archive verifies it; if no `prices` files are found the script exits 3 printing the
// paths it did find — adapt the walker, do not guess.
//
// Never overwrites a nightly row: upsert with ignoreDuplicates on (product_id, snapshot_date, sub_type).
// Revert: DELETE FROM public.sealed_price_snapshots WHERE source = 'tcgcsv_archive';

import { createClient } from "@supabase/supabase-js"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { priceRow } from "../../supabase/functions/_shared/tcgcsv-sealed.ts"

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith("--")) continue
    const next = argv[i + 1]
    if (next !== undefined && !next.startsWith("--")) {
      out[a.slice(2)] = next
      i++
    } else out[a.slice(2)] = true
  }
  return out
}

const args = parseArgs(process.argv.slice(2))
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const START = String(args.start ?? "2024-02-08")
const END = String(args.end || new Date(Date.now() - 86_400_000).toISOString().slice(0, 10))
const STEP = Number(args.step ?? 7)
const APPLY = args.apply === true
const UA = "RipPacksCity/1.0 (+https://www.rippackscity.com; sealed price history backfill)"
const CHUNK = 500

if (!DATE_RE.test(START) || !DATE_RE.test(END) || !(Number.isInteger(STEP) && STEP >= 1)) {
  console.error(`bad arguments: --start ${START} --end ${END} --step ${args.step}`)
  process.exit(2)
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) {
  console.error("NEXT_PUBLIC_SUPABASE_URL (or SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY are required")
  process.exit(2)
}
const sb = createClient(url, key, { auth: { persistSession: false } })

async function loadCatalogue() {
  const { data: cats, error: ce } = await sb.from("sealed_tcgcsv_categories").select("game, category_id").eq("enabled", true)
  if (ce) throw new Error(`categories: ${ce.message}`)
  const catIds = new Set((cats ?? []).filter((c) => c.category_id != null).map((c) => Number(c.category_id)))
  if (catIds.size === 0) throw new Error("no resolved categories yet — run the nightly ingest first")
  const byProduct = new Map()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb
      .from("sealed_products")
      .select("id, source_product_id")
      .eq("source", "tcgcsv")
      .order("source_product_id")
      .range(from, from + 999)
    if (error) throw new Error(`sealed_products page ${from}: ${error.message}`)
    for (const r of data ?? []) byProduct.set(Number(r.source_product_id), r.id)
    if (!data || data.length < 1000) break
  }
  if (byProduct.size === 0) throw new Error("sealed_products is empty — run the nightly ingest first")
  return { catIds, byProduct }
}

function* dates(start, end, step) {
  const d = new Date(`${start}T00:00:00Z`)
  const e = new Date(`${end}T00:00:00Z`)
  while (d <= e) {
    yield d.toISOString().slice(0, 10)
    d.setUTCDate(d.getUTCDate() + step)
  }
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

// TCGCSV rate-limits archive downloads: the first dry run (2026-12-13) got a 429 on the 73rd
// in a row. Pace every download, and on 429/503 back off (honouring Retry-After) and retry.
// A day that still fails after the retries throws, as before: no partial run reads as complete.
const ARCHIVE_GAP_MS = 3_000
const RETRY_STATUSES = new Set([429, 503])
const MAX_RETRIES = 6
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function fetchArchive(day) {
  for (let attempt = 0; ; attempt++) {
    await sleep(ARCHIVE_GAP_MS)
    const res = await fetch(`https://tcgcsv.com/archive/tcgplayer/prices-${day}.ppmd.7z`, {
      headers: { "user-agent": UA },
      signal: AbortSignal.timeout(300_000),
    })
    if (!RETRY_STATUSES.has(res.status) || attempt >= MAX_RETRIES) return res
    const ra = Number(res.headers.get("retry-after"))
    const waitMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 300_000) : Math.min(15_000 * 2 ** attempt, 300_000)
    console.log(`${day}: archive GET ${res.status}, retry ${attempt + 1}/${MAX_RETRIES} in ${Math.round(waitMs / 1000)}s`)
    await res.arrayBuffer().catch(() => {})
    await sleep(waitMs)
  }
}

async function main() {
  const startedAt = new Date().toISOString()
  const { catIds, byProduct } = await loadCatalogue()
  console.log(`catalogue: ${byProduct.size} sealed products in categories ${[...catIds].join(", ")}; ${APPLY ? "APPLY" : "dry run"}; ${START}..${END} every ${STEP}d`)
  let layoutChecked = false
  const totals = { archives: 0, missing: 0, rows: 0, written: 0, skipped_unknown_product: 0, duplicate_rows: 0 }

  for (const day of dates(START, END, STEP)) {
    const tmp = mkdtempSync(join(tmpdir(), "tcgcsv-"))
    try {
      const res = await fetchArchive(day)
      if (res.status === 404) {
        totals.missing++
        console.log(`${day}: no archive (404)`)
        continue
      }
      if (!res.ok) throw new Error(`${day}: archive GET ${res.status}`)
      const file = join(tmp, "a.7z")
      writeFileSync(file, Buffer.from(await res.arrayBuffer()))
      execFileSync("7z", ["x", "-y", `-o${tmp}`, file], { stdio: "ignore" })

      const all = walk(tmp).filter((p) => p !== file)
      const files = all.filter((p) => /[\\/]prices$/.test(p))
      if (!layoutChecked) {
        if (files.length === 0) {
          console.error(`${day}: no '<cat>/<group>/prices' files found. First paths:\n  ${all.slice(0, 8).map((p) => p.slice(tmp.length)).join("\n  ")}`)
          process.exit(3)
        }
        console.log(`layout ok (${files.length} price files), e.g. ${files[0].slice(tmp.length)}`)
        layoutChecked = true
      }

      const byKey = new Map()
      for (const f of files) {
        const parts = f.split(/[\\/]/)
        const catId = Number(parts[parts.length - 3])
        if (!catIds.has(catId)) continue
        const parsed = JSON.parse(readFileSync(f, "utf8"))
        const results = Array.isArray(parsed) ? parsed : (parsed?.results ?? [])
        for (const pr of results) {
          if (!byProduct.has(Number(pr.productId))) {
            totals.skipped_unknown_product++
            continue
          }
          const row = priceRow(pr, byProduct, day, "tcgcsv_archive")
          if (!row) continue
          const k = `${row.product_id}|${row.sub_type}`
          if (byKey.has(k)) totals.duplicate_rows++
          byKey.set(k, row)
        }
      }
      const rows = [...byKey.values()]

      if (APPLY) {
        for (let i = 0; i < rows.length; i += CHUNK) {
          const chunk = rows.slice(i, i + CHUNK)
          // ON CONFLICT DO NOTHING + RETURNING: only rows actually inserted come back, so `written`
          // counts rows WRITTEN; an existing (nightly) row for the same day is left alone.
          const { data, error } = await sb
            .from("sealed_price_snapshots")
            .upsert(chunk, { onConflict: "product_id,snapshot_date,sub_type", ignoreDuplicates: true })
            .select("product_id")
          if (error) throw new Error(`${day}: upsert: ${error.message}`)
          totals.written += data?.length ?? 0
        }
      }
      totals.archives++
      totals.rows += rows.length
      console.log(`${day}: ${rows.length} sealed price rows${APPLY ? ` (${totals.written} written so far)` : ""}`)
      await new Promise((r) => setTimeout(r, 500)) // be polite to tcgcsv.com
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }
  console.log(JSON.stringify({ ...totals, apply: APPLY }, null, 2))
  if (APPLY) await log(startedAt, true, null, totals)
}

async function log(startedAt, ok, error, totals) {
  const { error: e } = await sb.rpc("log_pipeline_run", {
    p_pipeline: "sealed-tcgcsv-backfill",
    p_started_at: startedAt,
    p_rows_found: totals?.rows ?? 0,
    p_rows_written: totals?.written ?? 0,
    p_rows_skipped: totals?.skipped_unknown_product ?? 0,
    p_ok: ok,
    p_error: error,
    p_collection_slug: null,
    p_cursor_before: START,
    p_cursor_after: END,
    p_extra: { ...(totals ?? {}), step: STEP },
  })
  if (e) {
    console.error(`log_pipeline_run failed: ${e.message}`)
    process.exitCode = 1
  }
}

main().catch(async (e) => {
  const msg = e instanceof Error ? e.message : String(e)
  console.error(msg)
  if (APPLY) await log(new Date().toISOString(), false, msg.slice(0, 500), null).catch(() => {})
  process.exit(1)
})
