import { NextRequest, NextResponse, after } from "next/server"
import { tokenMatches } from "@/lib/auth/bearer-secret"
import { supabaseAdmin } from "@/lib/supabase"
import { writeInvocationHeartbeat } from "@/lib/pipeline/heartbeat"
import { getSealedHeight } from "@/lib/flow-items/chain"
import { resolveSales, scanSales, writeIngest } from "@/lib/flow-items/ingest"
import { scanOpenings, writeOpenings } from "@/lib/flow-items/openings"
import { readBallerzTemplates, readNewSneakerzTemplates, readPackTemplates } from "@/lib/flow-items/catalog"
import { fetchEventRange, readFromHolders, runScript } from "@/lib/flow-items/chain"
import { applyGaiaDeposits, runBallerzCensus, scanGaiaDeposits } from "@/lib/flow-items/census"
import { runMflSquadCensus } from "@/lib/flow-items/mfl-census"
import { runMflCatalogWalk } from "@/lib/flow-items/mfl-catalog"
import { runMflClubWalk } from "@/lib/flow-items/mfl-clubs"
import { refreshMflTrophies } from "@/lib/trophy/mfl-trophy"
import { OPENSEA_ASKS_PIPELINE, runBallerzEvmRead, runBallerzOpenSeaAsks, type OpenSeaApi } from "@/lib/flow-items/evm"
import { createFlowEvmSource, postFlowEvm } from "@/lib/flow-items/evm-node"

// ── Item-grain Flow sales indexer: MFL (players, clubs, packs) + BALLERZ ──────────
//
// One lane for both collections (strategy 2026-11-22 lane budget). Three modes:
//   GET/POST                     live: block cursor `flow-items-indexer`, ≤ 60k blocks a tick,
//                                runs in after() (202 to the caller). Scheduled from vercel.json
//                                every 10 min (Vercel injects CRON_SECRET), backstopped by the
//                                Sales Indexers Backstop workflow (INGEST_SECRET_TOKEN).
//   POST ?mode=backfill&from&to  one explicit range (≤ 60k blocks), synchronous: the
//                                caller (the backfill workflow) reads the counts.
//   POST ?mode=catalog           MFL pack templates + all BALLERZ templates, synchronous.
//   GET/POST ?mode=census        BALLERZ holder census (2026-12-06): every Flow wallet RPC knows is
//                                asked for its Gaia NFTs, each found Baller is read and stored with
//                                its holder. Synchronous; scheduled daily from vercel.json.
// Every run logs one pipeline_runs row; ok is derived from what LANDED (cursor and rows),
// and every dropped candidate is counted by reason in extra.

// 600 since 2026-12-06: the BALLERZ census took 160 s over 296,591 wallets and grows with the wallet
// list; the other modes are bounded well below it (the live tick runs in after()).
export const maxDuration = 600

const PIPELINE = "flow-items-indexer"
const BACKFILL_PIPELINE = "flow-items-backfill"
const OPENINGS_PIPELINE = "flow-items-openings-backfill"
const CATALOG_PIPELINE = "flow-items-catalog"
const CENSUS_PIPELINE = "ballerz-holder-census"
// 2026-12-06: ?mode=mfl-census — how many MFL Players / Clubs / Packs each known wallet holds
// (lib/flow-items/mfl-census.ts). Daily from vercel.json, 50 minutes after the BALLERZ census.
const MFL_CENSUS_PIPELINE = "mfl-squad-census"
const MFL_CATALOG_PIPELINE = "mfl-player-catalog"
// 2026-12-24: ?mode=mfl-clubs: every MFL Club read from the contract, then what each Pack type pulled
// (lib/flow-items/mfl-clubs.ts). Daily from vercel.json, after the Player catalog.
const MFL_CLUBS_PIPELINE = "mfl-club-catalog"
// 2026-12-06: ?mode=evm — BALLERZ bridged to Flow EVM: their holders and OpenSea (Seaport) sales,
// read from Flow's own EVM node (lib/flow-items/evm.ts, evm-node.ts). Daily from vercel.json, after the census.
const EVM_PIPELINE = "ballerz-evm-read"

/** A bounded JSON GET for the FLOW price read: throws on a non-200 or a timeout. */
async function fetchJsonBounded(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { accept: "application/json", "user-agent": "rippackscity.com flow-items-indexer" }, signal: AbortSignal.timeout(20_000), cache: "no-store" })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${new URL(url).host}`)
  return res.json()
}

/**
 * OpenSea's API, with the key in OPENSEA_API_KEY (opensea.io → Settings → Developer). Without
 * one the asks step is NOT ATTEMPTED: OpenSea's no-signup free-tier key (`POST /auth/keys`)
 * answered `HTTP 429` to Vercel on 3 of 3 tries on 12-06 (it issues fine elsewhere), and a key
 * that expires every 7 days is not something a daily lane should depend on. The key is never
 * logged and never put in an error message. Trevor set the key in Vercel on 2026-12-06 ~8:08 PM PT.
 */
const openSeaKeyConfigured = () => (process.env.OPENSEA_API_KEY ?? "").trim() !== ""
const openSeaApi: OpenSeaApi = {
  async key() {
    const configured = (process.env.OPENSEA_API_KEY ?? "").trim()
    if (!configured) throw new Error("OPENSEA_API_KEY is not set")
    return configured
  },
  async get(url, key) {
    const res = await fetch(url, { headers: { accept: "application/json", "x-api-key": key }, signal: AbortSignal.timeout(20_000), cache: "no-store" })
    if (!res.ok) throw new Error(`HTTP ${res.status} ${new URL(url).pathname}`)
    return res.json()
  },
}
const CURSOR_ID = "flow-items-indexer"
const MAX_RANGE = 60_000

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as any

async function logRun(pipeline: string, startedAt: string, r: {
  found: number; written: number; skipped: number; ok: boolean; error: string | null
  cursorBefore?: string | null; cursorAfter?: string | null; extra: Record<string, unknown>
}, collectionSlug: "mfl" | "ballerz" = "mfl") {
  try {
    await db.rpc("log_pipeline_run", {
      p_pipeline: pipeline,
      p_started_at: startedAt,
      p_rows_found: r.found,
      p_rows_written: r.written,
      p_rows_skipped: r.skipped,
      p_ok: r.ok,
      p_error: r.error,
      p_collection_slug: collectionSlug,
      p_cursor_before: r.cursorBefore ?? null,
      p_cursor_after: r.cursorAfter ?? null,
      p_extra: r.extra,
    })
  } catch (e) {
    console.log(`[${pipeline}] log_pipeline_run err:`, e instanceof Error ? e.message : String(e))
  }
}

/** Scan + resolve + write one range. Throws on a write failure. */
async function ingestRange(from: number, to: number, concurrency = 12) {
  const nowIso = new Date().toISOString()
  const scan = await scanSales(from, to, concurrency)
  const resolved = await resolveSales(scan.candidates, nowIso)
  const w = await writeIngest(db, resolved.sales, resolved.items)
  return {
    scan,
    resolved,
    written: w.written,
    itemsWritten: w.itemsWritten,
    extra: {
      ...scan.counts,
      ...resolved.counts,
      candidates: scan.candidates.length,
      priced: resolved.priced,
      sale_rows_offered: resolved.sales.length,
      sale_rows_written: w.written,
      item_rows_written: w.itemsWritten,
      by_kind: resolved.sales.reduce<Record<string, number>>((a, s) => ((a[s.kind] = (a[s.kind] ?? 0) + 1), a), {}),
      first_failed_window: scan.firstFailed,
      first_failed_error: scan.firstError,
      first_tx_failed_height: resolved.firstTxFailedHeight,
    } as Record<string, unknown>,
  }
}

async function runLive(start: number, startedAt: string) {
  await writeInvocationHeartbeat({ pipeline: PIPELINE, startedAtMs: start })
  let cursorBefore: string | null = null
  let cursorAfter: string | null = null
  let ok = true
  let error: string | null = null
  let found = 0
  let written = 0
  let skipped = 0
  let extra: Record<string, unknown> = {}
  try {
    const { data: row, error: cErr } = await db.from("event_cursor").select("last_processed_block").eq("id", CURSOR_ID).single()
    if (cErr) throw new Error(`cursor read: ${cErr.message}`)
    const last = Number(row?.last_processed_block)
    if (!Number.isFinite(last) || last <= 0) throw new Error("cursor unreadable")
    cursorBefore = cursorAfter = String(last)
    const head = await getSealedHeight()
    if (last >= head) {
      extra.message = "already up to date"
      return
    }
    const target = Math.min(last + MAX_RANGE, head)
    const r = await ingestRange(last + 1, target)
    // MFL Pack openings + the Players MFL delivered for them (2026-11-28), same range, same rules.
    const op = await scanOpenings(last + 1, target)
    const ow = await writeOpenings(db, op)
    // Gaia deposits (2026-12-06): where a Baller went between the daily censuses, and wallets RPC
    // had not seen. A failed window holds the cursor like any other; a failed write is recorded
    // and fails the run, and the next tick re-reads the same range (writes are idempotent).
    const gd = await scanGaiaDeposits(last + 1, target, fetchEventRange)
    let gaiaDeposits: Record<string, unknown>
    let gaiaError: string | null = null
    try {
      gaiaDeposits = await applyGaiaDeposits(db, { runScript, readFromHolders }, gd.deposits, new Date().toISOString())
    } catch (e) {
      gaiaError = e instanceof Error ? e.message : String(e)
      gaiaDeposits = { deposits: gd.deposits.length, error: gaiaError }
    }
    found = r.scan.candidates.length
    written = r.written
    skipped = r.resolved.priced - r.resolved.sales.length + (r.scan.candidates.length - r.resolved.priced)
    extra = r.extra
    // Hold the cursor just below the first window that failed to read, AND below the first sale
    // whose transaction could not be read (that sale was dropped; the next run re-reads it —
    // writes ignore duplicates).
    // A failed Gaia write holds the whole range (cursor stays at `last`), so its deposits are re-read.
    const holds = [r.scan.firstFailed, r.resolved.firstTxFailedHeight, op.firstFailed, op.firstTxFailedHeight, gd.firstFailed, gaiaError !== null ? last + 1 : null].filter((h): h is number => typeof h === "number")
    const cursorTarget = holds.length ? Math.min(...holds) - 1 : target
    if (cursorTarget > last) {
      const { error: wErr } = await db.from("event_cursor").update({ last_processed_block: cursorTarget, updated_at: new Date().toISOString() }).eq("id", CURSOR_ID)
      if (wErr) throw new Error(`cursor advance: ${wErr.message}`)
      cursorAfter = String(cursorTarget)
    }
    if (r.scan.firstFailed !== null) {
      ok = false
      error = `window ${r.scan.firstFailed} failed to read (${r.scan.firstError}); cursor held below it`
    } else if (typeof r.resolved.firstTxFailedHeight === "number") {
      ok = false
      error = `${r.resolved.counts.tx_read_failed} sale(s) dropped: transaction read failed from block ${r.resolved.firstTxFailedHeight}; cursor held below it`
    } else if (op.firstFailed !== null || op.firstTxFailedHeight !== null) {
      ok = false
      error = op.firstFailed !== null
        ? `openings window ${op.firstFailed} failed to read (${op.firstError}); cursor held below it`
        : `${op.counts.tx_read_failed} opening/delivery tx(s) unread from block ${op.firstTxFailedHeight}; cursor held below it`
    }
    if (ok && gd.firstFailed !== null) {
      ok = false
      error = `Gaia deposit window ${gd.firstFailed} failed to read (${gd.firstError}); cursor held below it`
    } else if (ok && gaiaError !== null) {
      ok = false
      error = `Gaia deposits not stored (${gaiaError}); cursor held`
    }
    // "What MFL Packs returned" (mfl_pack_returns) — refreshed on the first tick of each hour. A failed
    // refresh is recorded here and leaves the previous rows (the table carries computed_at); it does
    // not fail the run, because the sales and openings this run ingested did land.
    if (new Date().getUTCMinutes() < 10) {
      const { data: n, error: rErr } = await db.rpc("refresh_mfl_pack_returns")
      extra.pack_returns = rErr ? { error: rErr.message } : { rows: n }
    }
    extra.gaia_deposits = gaiaDeposits
    extra.openings = { ...op.counts, mints_written: ow.mints, opens_found: op.opens.length, deliveries_found: op.deliveries.length, opens_written: ow.opens, deliveries_written: ow.deliveries, players_read: ow.items }
    extra.blocks_scanned = Number(cursorAfter) - last
    extra.elapsed_ms = Date.now() - start
  } catch (err) {
    ok = false
    error = err instanceof Error ? err.message : String(err)
  } finally {
    await logRun(PIPELINE, startedAt, { found, written, skipped, ok, error, cursorBefore, cursorAfter, extra })
  }
}

export async function POST(req: NextRequest) {
  const start = Date.now()
  const startedAt = new Date().toISOString()
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "")
  if (!tokenMatches(bearer, "INGEST_SECRET_TOKEN", "CRON_SECRET")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const mode = req.nextUrl.searchParams.get("mode") ?? "live"

  if (mode === "openings") {
    // MFL Pack openings history for one explicit range (≤ 60k blocks), synchronous; 207 when any
    // window or tx failed to read, so the caller re-runs the range. Writes ignore duplicates.
    const from = Number(req.nextUrl.searchParams.get("from"))
    const to = Number(req.nextUrl.searchParams.get("to"))
    if (!Number.isInteger(from) || !Number.isInteger(to) || from <= 0 || to < from || to - from + 1 > MAX_RANGE) {
      return NextResponse.json({ error: `from/to must be integers with 0 < from <= to and a span ≤ ${MAX_RANGE}` }, { status: 400 })
    }
    await writeInvocationHeartbeat({ pipeline: OPENINGS_PIPELINE, startedAtMs: start })
    try {
      const op = await scanOpenings(from, to, 6)
      const ow = await writeOpenings(db, op)
      const ok = op.firstFailed === null && op.firstTxFailedHeight === null
      const error = ok ? null : op.firstFailed !== null ? `window ${op.firstFailed} failed to read (${op.firstError})` : `${op.counts.tx_read_failed} tx(s) unread from block ${op.firstTxFailedHeight}`
      const extra = { ...op.counts, from, to, mints_written: ow.mints, opens_found: op.opens.length, deliveries_found: op.deliveries.length, opens_written: ow.opens, deliveries_written: ow.deliveries, players_read: ow.items, elapsed_ms: Date.now() - start }
      await logRun(OPENINGS_PIPELINE, startedAt, { found: op.opens.length, written: ow.opens, skipped: op.counts.opener_not_found, ok, error, cursorBefore: String(from), cursorAfter: String(to), extra })
      return NextResponse.json({ ok, error, ...extra }, { status: ok ? 200 : 207 })
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      await logRun(OPENINGS_PIPELINE, startedAt, { found: 0, written: 0, skipped: 0, ok: false, error, cursorBefore: String(from), cursorAfter: null, extra: { from, to } })
      return NextResponse.json({ ok: false, error }, { status: 500 })
    }
  }

  if (mode === "backfill") {
    const from = Number(req.nextUrl.searchParams.get("from"))
    const to = Number(req.nextUrl.searchParams.get("to"))
    if (!Number.isInteger(from) || !Number.isInteger(to) || from <= 0 || to < from || to - from + 1 > MAX_RANGE) {
      return NextResponse.json({ error: `from/to must be integers with 0 < from <= to and a span ≤ ${MAX_RANGE}` }, { status: 400 })
    }
    await writeInvocationHeartbeat({ pipeline: BACKFILL_PIPELINE, startedAtMs: start })
    try {
      // A backfill shares the access node with the live lanes: 6 in flight, not 12.
      const r = await ingestRange(from, to, 6)
      // A dropped sale (tx read failed) fails the range too, so the workflow re-runs it.
      const ok = r.scan.firstFailed === null && typeof r.resolved.firstTxFailedHeight !== "number"
      const error = ok
        ? null
        : r.scan.firstFailed !== null
          ? `window ${r.scan.firstFailed} failed to read (${r.scan.firstError})`
          : `${r.resolved.counts.tx_read_failed} sale(s) dropped: transaction read failed from block ${r.resolved.firstTxFailedHeight}`
      const extra = { ...r.extra, from, to, elapsed_ms: Date.now() - start }
      await logRun(BACKFILL_PIPELINE, startedAt, { found: r.scan.candidates.length, written: r.written, skipped: r.scan.candidates.length - r.resolved.sales.length, ok, error, cursorBefore: String(from), cursorAfter: String(to), extra })
      // 200 only when every window read; the workflow re-runs a 207 range.
      return NextResponse.json({ ok, error, ...extra }, { status: ok ? 200 : 207 })
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      await logRun(BACKFILL_PIPELINE, startedAt, { found: 0, written: 0, skipped: 0, ok: false, error, cursorBefore: String(from), cursorAfter: null, extra: { from, to } })
      return NextResponse.json({ ok: false, error }, { status: 500 })
    }
  }

  if (mode === "catalog") {
    await writeInvocationHeartbeat({ pipeline: CATALOG_PIPELINE, startedAtMs: start })
    const nowIso = new Date().toISOString()
    const extra: Record<string, unknown> = {}
    let ok = true
    let error: string | null = null
    let written = 0
    try {
      const packs = await readPackTemplates(nowIso)
      const { data: pd, error: pErr } = await db.from("mfl_pack_templates").upsert(packs, { onConflict: "id" }).select("id")
      if (pErr) throw new Error(`mfl_pack_templates write: ${pErr.message}`)
      extra.pack_templates_read = packs.length
      extra.pack_templates_written = pd?.length ?? 0
      const ballerz = await readBallerzTemplates(nowIso)
      let bw = 0
      for (let i = 0; i < ballerz.length; i += 1000) {
        const { data, error: bErr } = await db.from("ballerz_templates").upsert(ballerz.slice(i, i + 1000), { onConflict: "template_id" }).select("template_id")
        if (bErr) throw new Error(`ballerz_templates write: ${bErr.message}`)
        bw += data?.length ?? 0
      }
      extra.ballerz_templates_read = ballerz.length
      extra.ballerz_templates_written = bw
      extra.ballerz_minted_read = ballerz.filter((b) => b.minted !== null).length
      extra.ballerz_minted_templates = ballerz.filter((b) => (b.minted ?? 0) > 0).length
      // An unread minted count is not a failure of the write, but it is reported.
      if (ballerz.some((b) => b.minted === null)) extra.ballerz_minted_unread = ballerz.filter((b) => b.minted === null).length
      // Sneakerz (Gaia set 7, 2026-12-11): only templates RPC has not stored. A failed read of the
      // stored ids fails the step (it would otherwise re-read the whole set).
      const known = new Set<number>()
      for (let after = -1, page = 0; page < 100; page++) {
        const { data: kd, error: kErr } = await db.from("sneakerz_templates").select("template_id").gt("template_id", after).order("template_id", { ascending: true }).limit(1000)
        if (kErr) throw new Error(`sneakerz_templates read: ${kErr.message}`)
        for (const r of (kd ?? []) as Array<{ template_id: number | string }>) known.add(Number(r.template_id))
        if (!kd || kd.length < 1000) break
        after = Number((kd[kd.length - 1] as { template_id: number | string }).template_id)
      }
      const sn = await readNewSneakerzTemplates(known, nowIso)
      let sw = 0
      for (let i = 0; i < sn.rows.length; i += 500) {
        const { data, error: sErr } = await db.from("sneakerz_templates").upsert(sn.rows.slice(i, i + 500), { onConflict: "template_id" }).select("template_id")
        if (sErr) throw new Error(`sneakerz_templates write: ${sErr.message}`)
        sw += data?.length ?? 0
      }
      extra.sneakerz_templates_known = known.size
      extra.sneakerz_templates_in_set = sn.templatesInSet
      extra.sneakerz_templates_new = sn.rows.length
      extra.sneakerz_templates_written = sw
      if (sn.skippedOverCap > 0) extra.sneakerz_templates_left_for_next_run = sn.skippedOverCap
      if (sn.rows.some((r) => r.minted === null)) extra.sneakerz_minted_unread = sn.rows.filter((r) => r.minted === null).length
      // Trait rarity ranks (2026-12-11) are read off the catalog: re-rank after a run that wrote it.
      // Ballerz' minted counts are rewritten every run; Sneakerz only when new templates landed.
      if (bw > 0) {
        const { data: br, error: brErr } = await db.rpc("refresh_ballerz_rarity")
        if (brErr) throw new Error(`refresh_ballerz_rarity: ${brErr.message}`)
        extra.ballerz_rarity_rows_changed = typeof br === "number" ? br : null
      }
      if (sw > 0) {
        const { data: sr, error: srErr } = await db.rpc("refresh_sneakerz_rarity")
        if (srErr) throw new Error(`refresh_sneakerz_rarity: ${srErr.message}`)
        extra.sneakerz_rarity_rows_changed = typeof sr === "number" ? sr : null
      }
      written = (pd?.length ?? 0) + bw + sw
      if (bw !== ballerz.length || (pd?.length ?? 0) !== packs.length || sw !== sn.rows.length) {
        ok = false
        error = "a catalog write returned fewer rows than offered"
      }
    } catch (err) {
      ok = false
      error = err instanceof Error ? err.message : String(err)
    }
    extra.elapsed_ms = Date.now() - start
    await logRun(CATALOG_PIPELINE, startedAt, { found: Number(extra.pack_templates_read ?? 0) + Number(extra.ballerz_templates_read ?? 0), written, skipped: 0, ok, error, extra })
    return NextResponse.json({ ok, error, ...extra }, { status: ok ? 200 : 500 })
  }

  if (mode === "census") {
    await writeInvocationHeartbeat({ pipeline: CENSUS_PIPELINE, startedAtMs: start })
    const r = await runBallerzCensus(db, { runScript, readFromHolders }, new Date().toISOString())
    const extra: Record<string, unknown> = { ...r.counts }
    // The Traits and Teams boards count located Ballerz and their collectors, which only this run changes:
    // rebuild the stored board now (2026-12-24). A failed rebuild keeps the last one and fails the run.
    const { data: tb, error: tbErr } = await db.rpc("refresh_ballerz_trait_board")
    extra.trait_board_values = tbErr ? null : ((tb as { traits?: number } | null)?.traits ?? null)
    if (tbErr) {
      r.ok = false
      r.error = [r.error, `refresh_ballerz_trait_board: ${tbErr.message}`].filter(Boolean).join("; ")
    }
    extra.elapsed_ms = Date.now() - start
    await logRun(CENSUS_PIPELINE, startedAt, {
      found: Number(r.counts.ballerz_read ?? 0),
      written: Number(r.counts.ballerz_written ?? 0),
      skipped: Number(r.counts.nfts_unread ?? 0),
      ok: r.ok,
      error: r.error,
      extra,
    }, "ballerz")
    return NextResponse.json({ ok: r.ok, error: r.error, ...extra }, { status: r.ok ? 200 : 500 })
  }

  if (mode === "evm") {
    await writeInvocationHeartbeat({ pipeline: EVM_PIPELINE, startedAtMs: start })
    const r = await runBallerzEvmRead(db, createFlowEvmSource(postFlowEvm), fetchJsonBounded, new Date().toISOString())
    const extra = { ...r.counts, elapsed_ms: Date.now() - start }
    await logRun(EVM_PIPELINE, startedAt, {
      found: Number(r.counts.ballerz_on_evm ?? 0) + Number(r.counts.sales_found ?? 0),
      written: Number(r.counts.holders_written ?? 0) + Number(r.counts.sales_written ?? 0),
      skipped: Number(r.counts.ballerz_unmatched ?? 0),
      ok: r.ok,
      error: r.error,
      extra,
    }, "ballerz")
    // OpenSea asks, from OpenSea's API: its own pipeline row, so an OpenSea failure cannot paint
    // the holders-and-sales read red, or hide behind its green.
    if (!openSeaKeyConfigured()) {
      // Not attempted is not a failure: no row is logged, no ask is written, pages make no claim.
      return NextResponse.json({ ok: r.ok, error: r.error, ...extra, asks: { attempted: false, reason: "OPENSEA_API_KEY is not set" } }, { status: r.ok ? 200 : 500 })
    }
    const asksStart = Date.now()
    const asksStartedAt = new Date().toISOString()
    const a = await runBallerzOpenSeaAsks(db, openSeaApi, fetchJsonBounded, asksStartedAt)
    await logRun(OPENSEA_ASKS_PIPELINE, asksStartedAt, {
      found: Number(a.counts.asks_found ?? 0),
      written: Number(a.counts.asks_written ?? 0),
      skipped: Number(a.counts.other_listings ?? 0),
      ok: a.ok,
      error: a.error,
      extra: { ...a.counts, elapsed_ms: Date.now() - asksStart },
    }, "ballerz")
    const ok = r.ok && a.ok
    return NextResponse.json({ ok, error: r.error ?? a.error, ...extra, asks: { ok: a.ok, error: a.error, ...a.counts } }, { status: ok ? 200 : 500 })
  }

  if (mode === "mfl-census") {
    await writeInvocationHeartbeat({ pipeline: MFL_CENSUS_PIPELINE, startedAtMs: start })
    const r = await runMflSquadCensus(db, { runScript }, new Date().toISOString())
    const extra = { ...r.counts, elapsed_ms: Date.now() - start }
    await logRun(MFL_CENSUS_PIPELINE, startedAt, {
      found: Number(r.counts.rows_offered ?? 0),
      written: Number(r.counts.rows_written ?? 0),
      skipped: 0,
      ok: r.ok,
      error: r.error,
      extra,
    })
    return NextResponse.json({ ok: r.ok, error: r.error, ...extra }, { status: r.ok ? 200 : 500 })
  }

  // MFL Player catalog (2026-12-06): every Player's traits read from the contract with no holder.
  // No from/to = today's seventh of the id space (daily cron); from/to = a backfill range.
  if (mode === "mfl-catalog") {
    await writeInvocationHeartbeat({ pipeline: MFL_CATALOG_PIPELINE, startedAtMs: start })
    const fromRaw = req.nextUrl.searchParams.get("from")
    const toRaw = req.nextUrl.searchParams.get("to")
    const r = await runMflCatalogWalk(db, { runScript }, { from: fromRaw === null ? null : Number(fromRaw), to: toRaw === null ? null : Number(toRaw) }, new Date().toISOString())
    const extra = { ...r.counts, elapsed_ms: Date.now() - start }
    await logRun(MFL_CATALOG_PIPELINE, startedAt, {
      found: Number(r.counts.rows_offered ?? 0),
      written: Number(r.counts.rows_written ?? 0),
      skipped: 0,
      ok: r.ok,
      error: r.error,
      extra,
    })
    return NextResponse.json({ ok: r.ok, error: r.error, ...extra }, { status: r.ok ? 200 : 500 })
  }

  if (mode === "mfl-clubs") {
    await writeInvocationHeartbeat({ pipeline: MFL_CLUBS_PIPELINE, startedAtMs: start })
    const r = await runMflClubWalk(db, { runScript }, new Date().toISOString())
    // Pinned MFL trophies follow the day's ratings and divisions. Its own failure flag, and it fails the run.
    const trophies: Record<string, number | string> = {}
    try {
      const t = await refreshMflTrophies(db, { runScript })
      Object.assign(trophies, { trophies_pinned: t.pinned, trophies_updated: t.updated, trophies_missing: t.missing })
    } catch (e) {
      trophies.trophies_error = e instanceof Error ? e.message : String(e)
      r.ok = false
      r.error = [r.error, `pinned trophies not refreshed (${trophies.trophies_error})`].filter(Boolean).join("; ")
    }
    const extra = { ...r.counts, ...trophies, elapsed_ms: Date.now() - start }
    await logRun(MFL_CLUBS_PIPELINE, startedAt, {
      found: Number(r.counts.rows_offered ?? 0),
      written: Number(r.counts.rows_written ?? 0),
      skipped: 0,
      ok: r.ok,
      error: r.error,
      extra,
    })
    return NextResponse.json({ ok: r.ok, error: r.error, ...extra }, { status: r.ok ? 200 : 500 })
  }

  after(() => runLive(start, startedAt))
  return NextResponse.json({ ok: true, message: "indexing started" }, { status: 202 })
}

export async function GET(req: NextRequest) {
  return POST(req)
}
