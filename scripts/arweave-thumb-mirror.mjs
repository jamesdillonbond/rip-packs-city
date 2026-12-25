#!/usr/bin/env node
// scripts/arweave-thumb-mirror.mjs
//
// Fill the durable mirror of resized Candy card art that /api/public/arweave-thumb serves FIRST (2026-12-24; the
// ipfs-thumb-mirror.mjs shape). The route already writes back what a reader asks for; this does the art a reader
// will ask for before they do, so the first visitor to a new set does not wait on a multi-megabyte original.
//
// WHAT, in order: every Candy collection's cover (get_candy_collection_index), then cards with a live ask or a sale
// in the last 90 days. NOT all 22,000 editions: at ~4 MB an original that is ~90 GB of downloads for art mostly
// nobody opens; those still fill themselves on their first view.
//
// ⚠ The resize MUST match the route's (rotate, width, withoutEnlargement, webp q78) and the bucket, keys and gateway
// order MUST match lib/ipfs-media.ts — __tests__/arweave-thumb-mirror.test.ts pins them.
//
// Env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
// Flags: --covers-only, --limit <n>, --dry-run, --budget-min <n> (stop STARTING new ids; default 150).
// Exit: 1 when the list could not be read, when no gateway served more than 5 % of what was tried, or when more
// than 2 % of what was looked at "cannot be mirrored" (below); else 0.
//
// THREE OUTCOMES, NOT TWO (2026-12-25). The first scheduled run went red on two ids that will fail the same way on
// every run: one is a video (both gateways answer 200 video/mp4), one is over the pixel limit the route itself
// decodes with. Counted as failures they were 2 of 10 tried, and on a quiet day 2 of 2: a job that is red every
// day hides the day a gateway really is down. They are now "cannot be mirrored": listed by id and reason, left out
// of the failure share, and bounded by their own share so a mass of them (the source or this rule changed) is
// still a red run. The route serves both by its usual fail-open to the original. Only what is KNOWN to be
// permanent goes there: a 200 text/html, a timeout or a 404 on every gateway stays a failure.
//
// ONE GATEWAY'S "VIDEO" IS ENOUGH (corrected the same afternoon). The first version asked EVERY gateway to say so.
// Its first real run was red again: arweave.net timed out for the video's id while Candy's gateway answered
// 200 video/mp4. A transaction id names fixed bytes with a fixed type, so one gateway's answer describes the id
// on all of them; asking for both made the job red whenever either gateway was slow for that one id.

import sharp from "sharp"
import { pathToFileURL } from "node:url"

export const BUCKET = "arweave-thumbs"
/** The widths a cover or a grid tile asks for; 160 and 960 fill on demand. */
export const WIDTHS = [320, 640]
export const mirrorKey = (id, width) => `${id}/${width}.webp`
export const GATEWAYS = ["https://arweave.net/", "https://candy.permaweb.services/"]
export const resizeToWebp = (input, width) =>
  sharp(input, { limitInputPixels: 60_000_000 }).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer()

const CANDY = "209ade70-32c5-4470-bc7c-4793d660f713"
const ART_RE = /^https:\/\/arweave\.net\/([A-Za-z0-9_-]{43})$/
const GATEWAY_TIMEOUT_MS = 60_000
const CONCURRENCY = 3
const MAX_INPUT_BYTES = 40 * 1024 * 1024
export const FAIL_SHARE = 0.05
/** Of the ids a run LOOKED AT, the share that may be "cannot be mirrored" before the run is refused. */
export const CANNOT_SHARE = 0.02

/** sharp's refusal to decode past `limitInputPixels`: permanent for that art at the route's own limit. */
export const isOverPixelLimit = (err) => /exceeds pixel limit/i.test(err instanceof Error ? err.message : String(err ?? ""))

/**
 * The run's exit code from its counts. `attempted` = ids looked at (already complete included), `failed` = retryable
 * failures only, `cannot` = ids that can never be mirrored. Both shares are tested; either one over its bound is 1.
 */
export function exitCode({ attempted, mirrored, failed, cannot }) {
  const tried = mirrored + failed
  if (tried > 0 && failed / tried > FAIL_SHARE) return 1
  if (attempted > 0 && cannot / attempted > CANNOT_SHARE) return 1
  return 0
}

export const artId = (url) => String(url ?? "").match(ART_RE)?.[1] ?? null

function env() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required")
  return { url, headers: { Authorization: `Bearer ${key}`, apikey: key } }
}

/** Every page of a REST read, or a throw: a partial list must never read as a complete one. */
async function readAll({ url, headers }, path) {
  const out = []
  const PAGE = 1000
  for (let from = 0; ; from += PAGE) {
    const res = await fetch(`${url}/rest/v1/${path}`, { headers: { ...headers, Range: `${from}-${from + PAGE - 1}`, "Range-Unit": "items" } })
    if (!res.ok) throw new Error(`${path.split("?")[0]} read failed at ${from}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
    const rows = await res.json()
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

async function listIds(e, coversOnly) {
  const res = await fetch(`${e.url}/rest/v1/rpc/get_candy_collection_index`, { method: "POST", headers: { ...e.headers, "Content-Type": "application/json" }, body: "{}" })
  if (!res.ok) throw new Error(`collection index read failed: HTTP ${res.status}`)
  const index = await res.json()
  const ids = new Set((index?.collections ?? []).map((c) => artId(c.cover)).filter(Boolean))
  if (ids.size === 0) throw new Error("the collection index named 0 covers — refusing to report success")
  const covers = ids.size
  if (!coversOnly) {
    const since = new Date(Date.now() - 90 * 86_400_000).toISOString()
    const listed = await readAll(e, "candy_listings?select=edition_id&is_active=is.true&edition_id=not.is.null&order=pda_address.asc")
    const sold = await readAll(e, `sales?select=edition_id&collection_id=eq.${CANDY}&sold_at=gt.${since}&edition_id=not.is.null&order=id.asc`)
    const editions = [...new Set([...listed, ...sold].map((r) => r.edition_id))]
    for (let i = 0; i < editions.length; i += 150) {
      for (const r of await readAll(e, `editions?select=thumbnail_url&id=in.(${editions.slice(i, i + 150).join(",")})&order=id.asc`)) {
        const id = artId(r.thumbnail_url)
        if (id) ids.add(id)
      }
    }
  }
  return { ids: [...ids], covers }
}

async function mirroredWidths({ url, headers }, id) {
  const res = await fetch(`${url}/storage/v1/object/list/${BUCKET}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ prefix: `${id}/`, limit: 100, offset: 0 }),
  })
  if (!res.ok) throw new Error(`mirror list failed id=${id}: HTTP ${res.status}`)
  return new Set((await res.json()).map((o) => Number(String(o.name ?? "").match(/^(\d+)\.webp$/)?.[1])).filter(Boolean))
}

/**
 * The original's bytes, or `buf: null` with what each gateway answered. `video: true` when no gateway served an
 * image and at least one answered 200 with a video type: the id is a video on every gateway, on every later run.
 */
export async function download(id) {
  const attempts = []
  let videos = 0
  for (const base of GATEWAYS) {
    const host = new URL(base).host
    try {
      const res = await fetch(`${base}${id}`, { signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS) })
      const type = res.headers.get("content-type") ?? ""
      if (!res.ok || !type.startsWith("image/")) {
        res.body?.cancel().catch(() => {})
        if (res.ok && type.startsWith("video/")) videos += 1
        attempts.push(`${host}:${res.status}${res.ok ? `:${type || "notype"}` : ""}`)
        continue
      }
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.byteLength > MAX_INPUT_BYTES) { attempts.push(`${host}:too_large`); continue }
      return { buf, host }
    } catch (err) {
      attempts.push(`${host}:${err?.name === "TimeoutError" ? "timeout" : "error"}`)
    }
  }
  return { buf: null, attempts, video: videos > 0 }
}

async function upload({ url, headers }, id, width, bytes) {
  const res = await fetch(`${url}/storage/v1/object/${BUCKET}/${mirrorKey(id, width)}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "image/webp", "Cache-Control": "31536000", "x-upsert": "true" },
    body: bytes,
  })
  if (!res.ok) throw new Error(`upload failed ${mirrorKey(id, width)}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
}

export async function main(args = process.argv.slice(2)) {
  const flag = (n) => { const i = args.indexOf(n); return i === -1 ? undefined : args[i + 1] }
  const dryRun = args.includes("--dry-run")
  const limit = flag("--limit") ? Number(flag("--limit")) : Infinity
  const deadline = Date.now() + (flag("--budget-min") ? Number(flag("--budget-min")) : 150) * 60_000

  const e = env()
  const { ids, covers } = await listIds(e, args.includes("--covers-only"))
  console.log(`[arweave-thumb-mirror] ${ids.length} images inspected (${covers} collection covers first)${dryRun ? " (dry run)" : ""}`)

  const queue = ids.slice(0, limit)
  let next = 0, complete = 0, mirrored = 0, objects = 0, outOfBudget = false
  const failed = []
  const cannot = { video: [], over_pixel_limit: [] }
  const wins = {}
  async function worker() {
    while (next < queue.length) {
      if (Date.now() > deadline) { outOfBudget = true; return }
      const id = queue[next++]
      try {
        const have = await mirroredWidths(e, id)
        const missing = WIDTHS.filter((w) => !have.has(w))
        if (!missing.length) { complete += 1; continue }
        if (dryRun) { mirrored += 1; continue }
        const got = await download(id)
        if (!got.buf && got.video) { cannot.video.push(id); console.log(`  – ${id} cannot be mirrored: a video (${got.attempts.join(" ")})`); continue }
        if (!got.buf) { failed.push(id); console.log(`  ✗ ${id} ${got.attempts.join(" ")}`); continue }
        for (const w of missing) { await upload(e, id, w, await resizeToWebp(got.buf, w)); objects += 1 }
        mirrored += 1
        wins[got.host] = (wins[got.host] ?? 0) + 1
      } catch (err) {
        if (isOverPixelLimit(err)) { cannot.over_pixel_limit.push(id); console.log(`  – ${id} cannot be mirrored: over the pixel limit`); continue }
        failed.push(id)
        console.log(`  ✗ ${id} ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  const cannotCount = cannot.video.length + cannot.over_pixel_limit.length
  console.log(JSON.stringify({ inspected: ids.length, queued: queue.length, attempted: next, already_complete: complete, [dryRun ? "would_mirror" : "mirrored"]: mirrored, objects_written: objects, failed: failed.length, cannot_mirror: { video: cannot.video.length, over_pixel_limit: cannot.over_pixel_limit.length }, out_of_budget: outOfBudget, not_attempted: queue.length - next, gateway_wins: wins }, null, 1))
  return exitCode({ attempted: next, mirrored, failed: failed.length, cannot: cannotCount })
}

// Windows-safe main-module check (see __tests__/scripts-main-module-guard-works-on-windows.test.ts).
if (process.argv[1] != null && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code), (err) => { console.error(`[arweave-thumb-mirror] FAILED: ${err instanceof Error ? err.message : String(err)}`); process.exit(1) })
}
