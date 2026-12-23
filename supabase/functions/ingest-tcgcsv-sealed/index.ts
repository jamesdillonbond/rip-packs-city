// supabase/functions/ingest-tcgcsv-sealed/index.ts
//
// Nightly ingest of PHYSICAL SEALED product prices (Pokémon EN/JP, One Piece, Riftbound,
// Lorcana, Magic) from TCGCSV — the free daily mirror of TCGplayer's catalogue and prices
// (https://tcgcsv.com, refreshed ~20:00 UTC, no API key). Source approved by Trevor
// 2026-12-13 (docs/reference/data-sourcing note in docs/physical/README.md).
//
// Caller:  pg_cron job `rpc-sealed-tcgcsv-ingest` (every 10 min, 21:07–01:57 UTC = 1:07–5:57 PM
//          PST), Vault gate `cron_gate_key('ingest-tcgcsv-sealed')`, x-rpc-gate-key header.
// Writes:  sealed_tcgcsv_categories.category_id, sealed_ingest_state, sealed_products,
//          sealed_price_snapshots, and (2026-12-20) tcg_singles + tcg_single_prices for the
//          SINGLES_GAMES of recent groups (internal; migration audit_20261220_tcg_singles_and_set_pack_ev).
//          Logs: pipeline_runs via log_pipeline_run, pipeline
//          `sealed-tcgcsv-ingest`. Schema + revert: migration audit_20261213_sealed_products_tcgcsv.
//
// One invocation = one time-boxed batch (TIME_BUDGET_MS) on the next game not yet done for
// today's TCGCSV snapshot (pickTarget). Progress is saved after EVERY group, so a killed run
// resumes where it stopped. When every game is done the tick is a cheap no-op.
//
// TCGCSV etiquette (its FAQ): never call it from user-facing clients (we don't — server-side
// only), keep request rates modest (REQUEST_GAP_MS between calls), send a real UA. A group with
// no products answers HTTP 404 — that is "empty", not an error.
//
// Daily rows for groups published in the last RECENT_DAYS and (2026-12-21) for older groups that hold a
// sealed product already in sealed_products; every other older group is walked on Sundays (UTC) only.
//
// Honesty: a failed fetch or write throws and the run logs ok=false (never "no price"); an
// unknown price stays NULL, never 0 (priceRow); an unmatched category name is reported with
// the closest real names, never guessed; a failed pipeline_runs write fails the response.

import { createClient } from "@supabase/supabase-js"
import { cronGate } from "../_shared/cron-gate.ts"
import { dedupeByConflictKey } from "../_shared/upsert-dedupe.ts"
import {
  daysSince,
  groupReleaseDate,
  type IngestState,
  isSealed,
  isSealedGroup,
  isStoreExclusive,
  pickTarget,
  priceRow,
  productType,
  SINGLES_GAMES,
  singleFields,
  singlePriceRow,
  singlesToday,
  suggestCategoryNames,
  walkGroupToday,
  type TcgPrice,
  type TcgProduct,
} from "../_shared/tcgcsv-sealed.ts"

const SLUG = "ingest-tcgcsv-sealed"
const PIPELINE = "sealed-tcgcsv-ingest"
const BASE = "https://tcgcsv.com"
const UA = "RipPacksCity/1.0 (+https://www.rippackscity.com; sealed price history, nightly)"
const TIME_BUDGET_MS = 110_000
const FETCH_TIMEOUT_MS = 20_000
const REQUEST_GAP_MS = 250
const RECENT_DAYS = 730
const UPSERT_CHUNK = 500

type Category = { game: string; category_name: string; category_id: number | null; enabled: boolean }
type Group = { groupId: number; name: string; abbreviation?: string | null; publishedOn?: string | null }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function getJson<T>(path: string): Promise<T | null> {
  const url = `${BASE}${path}`
  const res = await fetch(url, {
    headers: { "user-agent": UA, accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (res.status === 404) return null // TCGCSV: empty group/category
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`)
  return (await res.json()) as T
}

async function getText(path: string): Promise<string> {
  const url = `${BASE}${path}`
  const res = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`)
  return (await res.text()).trim()
}

Deno.serve(async (req) => {
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  })
  const gateDenied = await cronGate(req, sb, SLUG)
  if (gateDenied) return gateDenied

  const started = Date.now()
  const startedAt = new Date(started).toISOString()
  let game: string | null = null
  let cursorBefore: string | null = null
  let cursorAfter: string | null = null
  let groupsDone = 0
  let productsUpserted = 0
  let priceRowsSeen = 0
  let snapshotsWritten = 0
  let duplicatesDropped = 0
  let singlesUpserted = 0
  let singlePricesWritten = 0
  const unmatched: string[] = []
  const extra: Record<string, unknown> = {}

  // Returns the log error; the caller turns it into a 500 (a run nobody can see is not ok).
  async function logRun(ok: boolean, error: string | null): Promise<string | null> {
    const { error: e } = await sb.rpc("log_pipeline_run", {
      p_pipeline: PIPELINE,
      p_started_at: startedAt,
      p_rows_found: priceRowsSeen,
      p_rows_written: snapshotsWritten,
      p_rows_skipped: priceRowsSeen - snapshotsWritten,
      p_ok: ok,
      p_error: error,
      p_collection_slug: null,
      p_cursor_before: cursorBefore,
      p_cursor_after: cursorAfter,
      p_extra: {
        game, groups_done: groupsDone, products_upserted: productsUpserted,
        duplicates_dropped: duplicatesDropped, singles_upserted: singlesUpserted,
        single_prices_written: singlePricesWritten, unmatched, ...extra,
      },
    })
    if (e) console.error(`[${SLUG}] log_pipeline_run failed: ${e.message}`)
    return e ? e.message : null
  }

  async function finish(ok: boolean, error: string | null, status: number) {
    const logErr = await logRun(ok, error)
    const body = {
      ok: ok && !logErr, error: error ?? (logErr ? `log_pipeline_run: ${logErr}` : null), game,
      cursor: cursorAfter, groups_done: groupsDone, products_upserted: productsUpserted,
      snapshots_written: snapshotsWritten, singles_upserted: singlesUpserted,
      single_prices_written: singlePricesWritten, unmatched, ...extra,
    }
    return Response.json(body, { status: logErr && status === 200 ? 500 : status })
  }

  try {
    // 1. Which TCGCSV snapshot is current? Rows are stamped with its UTC date.
    const lastUpdated = await getText("/last-updated.txt")
    const snapshotAt = new Date(lastUpdated)
    if (!Number.isFinite(snapshotAt.getTime())) throw new Error(`unparseable last-updated.txt: ${lastUpdated.slice(0, 40)}`)
    const snapshotDate = snapshotAt.toISOString().slice(0, 10)
    const isSunday = snapshotAt.getUTCDay() === 0
    // ?all_eras=1 (2026-12-22): walk every dated set as on a Sunday — a one-off catalogue fill for the card scanner.
    // Same cron gate as every call; the writes are the same upserts, so a second pass only rewrites the day's rows.
    const walkAllEras = isSunday || new URL(req.url).searchParams.get("all_eras") === "1"
    extra.all_eras = walkAllEras
    extra.snapshot_date = snapshotDate

    // 2. Resolve category ids by exact (case-insensitive) name; report every enabled row we
    //    cannot match, with the closest real names, instead of guessing.
    const { data: cats, error: catErr } = await sb
      .from("sealed_tcgcsv_categories")
      .select("game, category_name, category_id, enabled")
      .eq("enabled", true)
      .order("added_at")
      .order("game")
    if (catErr) throw new Error(`read sealed_tcgcsv_categories: ${catErr.message}`)
    const enabled = (cats ?? []) as Category[]
    if (enabled.some((c) => c.category_id == null)) {
      const all = await getJson<{ results: { categoryId: number; name: string }[] }>("/tcgplayer/categories")
      const list = all?.results ?? []
      if (list.length === 0) throw new Error("tcgcsv /tcgplayer/categories returned no categories")
      const byName = new Map(list.map((c) => [c.name.trim().toLowerCase(), c.categoryId]))
      for (const c of enabled.filter((x) => x.category_id == null)) {
        const id = byName.get(c.category_name.trim().toLowerCase())
        if (id == null) {
          const near = suggestCategoryNames(c.category_name, list.map((x) => x.name))
          unmatched.push(`${c.game}: "${c.category_name}" (closest: ${near.length ? near.map((n) => `"${n}"`).join(", ") : "none"})`)
          continue
        }
        const { error } = await sb.from("sealed_tcgcsv_categories").update({ category_id: id }).eq("game", c.game)
        if (error) throw new Error(`update category_id ${c.game}: ${error.message}`)
        c.category_id = id
      }
    }
    const unmatchedError = () => (unmatched.length ? `unmatched categories: ${unmatched.join("; ")}` : null)

    // 3. Pick the next game not yet done for this snapshot.
    const { data: states, error: stErr } = await sb.from("sealed_ingest_state").select("*")
    if (stErr) throw new Error(`read sealed_ingest_state: ${stErr.message}`)
    const stateByGame = new Map<string, IngestState & Record<string, unknown>>(
      (states ?? []).map((s: any) => [s.game as string, s]),
    )
    const target = pickTarget(enabled, stateByGame, snapshotDate)
    if (!target) {
      extra.note = `all resolved categories done for ${snapshotDate}`
      return await finish(unmatched.length === 0, unmatchedError(), 200)
    }
    game = target.game

    const prev = stateByGame.get(target.game)
    const resuming = !!prev && prev.snapshot_date === snapshotDate
    const st: Record<string, unknown> = resuming
      ? { ...prev }
      : { game: target.game, snapshot_at: snapshotAt.toISOString(), snapshot_date: snapshotDate, group_cursor: 0 }

    // 4. Groups for this category, stable order so the cursor is meaningful.
    const groupsResp = await getJson<{ results: Group[] }>(`/tcgplayer/${target.category_id}/groups`)
    const groups = (groupsResp?.results ?? []).slice().sort((a, b) => a.groupId - b.groupId)
    if (groups.length === 0) throw new Error(`no groups for ${target.game} (category ${target.category_id})`)
    st.groups_total = groups.length

    // Older groups holding a product we track are walked nightly too (walkGroupToday). Paged past the 1,000-row
    // clamp on the unique id; a failed page throws — a partial set would silently drop groups back to weekly.
    const trackedGroups = new Set<number>()
    if (!walkAllEras) {
      for (let from = 0; ; from += 1000) {
        const { data, error } = await sb
          .from("sealed_products")
          .select("id, group_id")
          .eq("game", target.game)
          .order("id")
          .range(from, from + 999)
        if (error) throw new Error(`read tracked groups (${target.game}): ${error.message}`)
        for (const r of data ?? []) if (r.group_id != null) trackedGroups.add(Number(r.group_id))
        if ((data ?? []).length < 1000) break
        if (from > 50_000) throw new Error(`tracked groups (${target.game}): over 50,000 products, refusing to page further`)
      }
    }
    extra.tracked_groups = trackedGroups.size

    let cursor = Number(st.group_cursor ?? 0)
    cursorBefore = `${target.game}:${cursor}/${groups.length}`
    while (cursor < groups.length && Date.now() - started < TIME_BUDGET_MS) {
      const g = groups[cursor]
      const recent = daysSince(g.publishedOn, Date.now()) <= RECENT_DAYS
      if (!walkGroupToday(recent, walkAllEras, trackedGroups.has(g.groupId))) {
        cursor++
        continue
      }

      await sleep(REQUEST_GAP_MS)
      const prodResp = await getJson<{ results: TcgProduct[] }>(`/tcgplayer/${target.category_id}/${g.groupId}/products`)
      const sealed = isSealedGroup(g.name) ? (prodResp?.results ?? []).filter(isSealed) : []
      // Singles (2026-12-20; every era on Sundays since 12-22, for the card scanner): only SINGLES_GAMES. Internal (tcg_singles).
      const singles = SINGLES_GAMES.includes(target.game) && singlesToday(g.publishedOn, snapshotDate, Date.now(), RECENT_DAYS, walkAllEras)
        ? (prodResp?.results ?? []).flatMap((p) => {
            const f = singleFields(p)
            return f ? [{ p, f }] : []
          })
        : []
      let prices: TcgPrice[] = []
      if (sealed.length > 0 || singles.length > 0) {
        await sleep(REQUEST_GAP_MS)
        const priceResp = await getJson<{ results: TcgPrice[] }>(`/tcgplayer/${target.category_id}/${g.groupId}/prices`)
        prices = priceResp?.results ?? []
      }
      if (singles.length > 0) {
        const nowIso = new Date().toISOString()
        const ded = dedupeByConflictKey(
          singles.map(({ p, f }) => ({
            source: "tcgcsv",
            source_product_id: p.productId,
            game: target.game,
            category_id: target.category_id,
            group_id: g.groupId,
            group_name: g.name,
            group_published_on: groupReleaseDate(g.publishedOn, snapshotDate, Date.now()),
            set_code: (g.abbreviation ?? "").trim() || null,
            name: p.name,
            card_number: f.card_number,
            rarity: f.rarity,
            image_url: p.imageUrl ?? null,
            tcgplayer_url: p.url ?? null,
            updated_at: nowIso,
          })),
          (r) => String(r.source_product_id),
        )
        const singleIdBySource = new Map<number, string>()
        for (let i = 0; i < ded.rows.length; i += UPSERT_CHUNK) {
          const { data, error } = await sb
            .from("tcg_singles")
            .upsert(ded.rows.slice(i, i + UPSERT_CHUNK), { onConflict: "source,source_product_id" })
            .select("id, source_product_id")
          if (error) throw new Error(`upsert tcg_singles (${target.game}/${g.groupId}): ${error.message}`)
          for (const r of data ?? []) singleIdBySource.set(Number(r.source_product_id), r.id as string)
          singlesUpserted += data?.length ?? 0
        }
        const prow = dedupeByConflictKey(
          prices
            .map((pr) => singlePriceRow(pr, singleIdBySource, snapshotDate))
            .filter((r): r is NonNullable<typeof r> => r != null)
            .map((r) => ({ ...r, written_at: nowIso })),
          (r) => `${r.single_id}|${r.sub_type}`,
        )
        for (let i = 0; i < prow.rows.length; i += UPSERT_CHUNK) {
          const chunk = prow.rows.slice(i, i + UPSERT_CHUNK)
          const { error } = await sb.from("tcg_single_prices").upsert(chunk, { onConflict: "single_id,sub_type" })
          if (error) throw new Error(`upsert tcg_single_prices (${target.game}/${g.groupId}): ${error.message}`)
          singlePricesWritten += chunk.length
        }
      }
      if (sealed.length > 0) {

        // Catalogue rows (msrp_usd / msrp_source / pack_count are manual and are not touched here).
        const nowIso = new Date().toISOString()
        const dedupedProducts = dedupeByConflictKey(
          sealed.map((p) => ({
            source: "tcgcsv",
            source_product_id: p.productId,
            game: target.game,
            category_id: target.category_id,
            group_id: g.groupId,
            group_name: g.name,
            group_published_on: groupReleaseDate(g.publishedOn, snapshotDate, Date.now()),
            name: p.name,
            clean_name: p.cleanName ?? null,
            product_type: productType(p.name),
            is_store_exclusive: isStoreExclusive(p.name),
            image_url: p.imageUrl ?? null,
            tcgplayer_url: p.url ?? null,
            updated_at: nowIso,
          })),
          (r) => String(r.source_product_id),
        )
        duplicatesDropped += dedupedProducts.duplicates
        const idBySource = new Map<number, string>()
        for (let i = 0; i < dedupedProducts.rows.length; i += UPSERT_CHUNK) {
          const chunk = dedupedProducts.rows.slice(i, i + UPSERT_CHUNK)
          const { data, error } = await sb
            .from("sealed_products")
            .upsert(chunk, { onConflict: "source,source_product_id" })
            .select("id, source_product_id")
          if (error) throw new Error(`upsert sealed_products (${target.game}/${g.groupId}): ${error.message}`)
          for (const r of data ?? []) idBySource.set(Number(r.source_product_id), r.id as string)
          productsUpserted += data?.length ?? 0
        }

        // Price rows for the sealed products only. No price = no row (unknown), never 0.
        const rows = prices
          .map((pr) => priceRow(pr, idBySource, snapshotDate, "tcgcsv_daily"))
          .filter((r): r is NonNullable<typeof r> => r != null)
          .map((r) => ({ ...r, written_at: nowIso }))
        const dedupedRows = dedupeByConflictKey(rows, (r) => `${r.product_id}|${r.sub_type}`)
        duplicatesDropped += dedupedRows.duplicates
        priceRowsSeen += dedupedRows.rows.length
        for (let i = 0; i < dedupedRows.rows.length; i += UPSERT_CHUNK) {
          const chunk = dedupedRows.rows.slice(i, i + UPSERT_CHUNK)
          const { error } = await sb
            .from("sealed_price_snapshots")
            .upsert(chunk, { onConflict: "product_id,snapshot_date,sub_type" })
          if (error) throw new Error(`upsert sealed_price_snapshots (${target.game}/${g.groupId}): ${error.message}`)
          snapshotsWritten += chunk.length
        }
        groupsDone++
      }

      cursor++
      // Persist progress after every group, so a kill loses at most one group. A failed
      // cursor write fails the run and reports the cursor where it IS (the last saved one).
      const { error: pe } = await sb.from("sealed_ingest_state").upsert({
        ...st, group_cursor: cursor, status: "running", last_error: null, updated_at: new Date().toISOString(),
      })
      if (pe) throw new Error(`save progress at group ${cursor - 1}: ${pe.message}`)
      cursorAfter = `${target.game}:${cursor}/${groups.length}`
    }

    const done = cursor >= groups.length
    const { error: fe } = await sb.from("sealed_ingest_state").upsert({
      ...st, group_cursor: cursor, status: done ? "done" : "running", last_error: null, updated_at: new Date().toISOString(),
    })
    if (fe) throw new Error(`save final state: ${fe.message}`)
    cursorAfter = `${target.game}:${cursor}/${groups.length}`
    extra.done = done
    return await finish(unmatched.length === 0, unmatchedError(), 200)
  } catch (err) {
    const msg = (err instanceof Error ? err.message : String(err)).slice(0, 500)
    if (game) {
      const { error: se } = await sb
        .from("sealed_ingest_state")
        .update({ status: "error", last_error: msg, updated_at: new Date().toISOString() })
        .eq("game", game)
      if (se) extra.state_error = se.message
    }
    return await finish(false, msg, 500)
  }
})
