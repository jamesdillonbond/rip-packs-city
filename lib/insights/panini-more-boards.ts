// lib/insights/panini-more-boards.ts
//
// The four Panini WC Prizm boards that were BUILT but never surfaced — deals,
// pack EV, special serials, players — assembled into ONE snapshot payload for the
// tabs under /insights/panini-squeeze (Trevor, 2026-09-25: "All four").
//
// ── WHY THEY WERE HELD, AND WHAT CHANGED ────────────────────────────────────
// 2026-07-19 they were deliberately NOT surfaced: every one reads the same
// LISTING-GATED index (Panini publishes no checklist; a card is known only once
// it has been listed), and surfacing them would "multiply one completeness
// defect across five more public boards". That gap is unchanged (pct_trustworthy
// ~35%), so it is DISCLOSED on every tab rather than resolved — the payload
// carries the coverage row and the client renders it above each board.
//
// ── WHY A SNAPSHOT, WARMED HOURLY ───────────────────────────────────────────
// Measured 2026-09-25: panini_deal_board ~3 s / 86k buffers (a seq scan of
// panini_card_serials), panini_player_board ~0.5 s / 158k buffers, special
// serials ~0.2 s / 26k. Run per anonymous render that is a disk-IO bill this
// estate has paid before; run on the 5-minute warm cron it is ~290 GB of buffer
// traffic a day. The data only moves on Panini's ~4-hourly walk, so the board is
// warmed HOURLY (`warmEveryMs` in WARM_BOARDS) and served from the snapshot.
//
// ── HONESTY ────────────────────────────────────────────────────────────────
//   · Each board carries its own `*_error` flag: a failed read is "couldn't
//     load", never "no deals".
//   · `ok` (cache the payload) requires EVERY board read to succeed — a partial
//     payload is never cached, so a stale-but-complete snapshot wins.
//   · `owner` (a Panini username) is not selected: nothing on these boards needs
//     a person's handle.
//   · A capped board says it is capped (`*_capped`) so "top 200" never reads as
//     "all of them".
//
// ── DEALS ACROSS EVERY PRODUCT (2026-10-10) ───────────────────────────────────
// `deals` stays World Cup only (panini_deal_board = panini_deal_board_all filtered to
// 2332) for the WC squeeze page's Deals tab. `deals_all` is the same deal rules over
// EVERY walked product (soccer, NBA, NFL, WNBA, MLB, NASCAR), with product name + sport, and
// is what the collection's Sniper tab shows. Measured at apply: 798 deals across 5
// sports vs 211 WC; the view resolves FMV once per edition (138k buffers, 0.46 s).

import { supabaseAdmin } from "@/lib/supabase"
import { summarizeDegraded, type BoardStatus } from "@/lib/insights/board-status"
import type { BoardLiveResult } from "@/lib/insights/board-cache"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

export const PANINI_BOARD_LIMIT = 200
/** The all-product deal board's cap — it is ~4× the WC board (798 vs 211 on 2026-10-10). */
export const PANINI_ALL_DEALS_LIMIT = 600

const DEAL_COLS =
  "sku,player_name,parallel,tier,serial_number,mint_cap,ask_usd,best_offer_usd,last_sale_usd,fmv_usd," +
  "discount_pct,est_profit_usd,special_flag,ask_confirmed_at,recent_sales_median_usd,recent_sales_n,deal_basis"
const DEAL_ALL_COLS = DEAL_COLS + ",product_set_id,product_name,sport"
const PACK_COLS =
  "pack_type,pack_cost_usd,floor_usd,avg_sale_usd,recent_sale_usd,cards_per_pack,packs_total,packs_remaining," +
  "packs_ripped_pct,actual_ev_usd,typical_ev_usd,net_rip_edge_usd,model_note,updated_at"
const SPECIAL_COLS =
  "sku,player_name,parallel,serial_number,mint_cap,headline_flag,all_flags,serial_ask_usd,serial_fmv_usd," +
  "edition_fmv_usd,last_sale_usd,last_sale_at,ask_confirmed_at"
const PLAYER_COLS =
  "player_name,editions,chases,rookie_editions,sealed_in_packs,top_fmv_usd,catalog_fmv_usd,sealed_fmv_exposure_usd,avg_rip_pct"

// ── HOLDERS (2026-10-21, ripz.one "Chokehold" parity) ──────────────────────────
// mv_panini_holder_concentration (audit_20261021_panini_holder_concentration) is COUNTS ONLY: no
// username is stored, so none can leave. Shares are of OWNED copies — a blank owner is an unopened
// card and a BURNT serial is gone, both counted apart. Only editions whose census is complete
// (serials read >= 98 % of mint_cap) and with >= HOLDER_MIN_COPIES owned copies are shown, so a
// share never rests on a partial read or a three-copy edition. The MV refreshes daily (51 s pass).
export const HOLDER_MIN_COPIES = 10
/** One collector owns at least this share of the owned copies. */
export const HOLDER_STACKED_SHARE = 0.25
/** The top three collectors own at least this share of the owned copies. */
export const HOLDER_CORNERED_SHARE = 0.5
const HOLDER_COLS =
  "external_id,product_set_id,player_name,set_name,parallel,tier,mint_cap,owned_copies,unopened_copies,burnt_copies," +
  "holders,top1_copies,top3_copies,top1_share,top3_share,computed_at"

// ── BID VS FLOOR (2026-10-25, Top Shot /insights/offer-spread parity) ─────────
// mv_panini_offer_spread (audit_20261025_panini_offer_spread_floor_copy, hourly): per edition, the CHEAPEST
// LISTED copy and the best offer Panini shows on THAT copy. Panini offers are per serial, so an edition-wide
// best offer (often on a #1) is not a bid on a floor copy; this is a spread on one card. Asks under $5 are
// left off, as on Top Shot's board.
export const OFFER_SPREAD_MIN_ASK = 5
/** The offer is at least this share of the ask — "tight". */
export const OFFER_SPREAD_TIGHT_PCT = 80
const OFFER_SPREAD_COLS =
  "external_id,player_name,set_name,parallel,mint_cap,product_name,sport,floor_serial,ask_usd,best_offer_usd," +
  "offers_on_copy,offer_pct_of_ask,spread_usd,seen_at,fmv_usd,computed_at"

// ── FLOOR MOVERS · 7 DAYS (2026-11-04, Top Shot floor-movers parity) ─────────
// mv_panini_floor_movers (audit_20261104_panini_floor_movers, daily 12:11 UTC, 10 min after the ask lane): per
// edition, the lowest confirmed ask on the newest lane day vs 7 days earlier, both $5+ and different. Editions
// that LEFT the board (no ask re-read in 7 days) are not moves and are excluded; so is a rise where a copy at or
// under the old floor is still marked listed but was not re-read (an age-out, not the market). window_complete
// is false when the lane missed a day inside the window — the tab says so rather than presenting the move.
export const FLOOR_MOVERS_MIN_ASK = 5
export const FLOOR_MOVERS_LIMIT = 50
// 2026-12-29: ranked by size alone, every one of the top 14 rises was one copy asked at 20 to 2,000 times RPC's
// price ($100 -> $61,000 on a $30 card), and the falls were such asks being withdrawn. A move is listed only when
// BOTH asks are within this multiple of the edition's current price. The biggest FLOOR_MOVERS_POOL moves each way
// are priced; the 50th kept row sat at rank 189 (rises) and 230 (falls) when this was set.
export const FLOOR_MOVERS_MAX_PRICE_MULTIPLE = 5
export const FLOOR_MOVERS_POOL = 400
const PRICE_LOOKUP_CHUNK = 100
const PANINI_COLLECTION_ID = "d1a0a7f5-609a-49f4-a1a7-4eaac55b020b"
const FLOOR_MOVER_COLS =
  "external_id,player_name,set_name,parallel,mint_cap,product_name,sport,ask_then_usd,ask_now_usd,listed_now," +
  "change_usd,change_pct,direction,day_then,day_now,window_complete,computed_at"

// ── ROOKIE CARDS (2026-11-23, Panini parity pass 3 — Top Shot / All Day rookie boards) ──────────────────────
// mv_panini_rookie_board (audit_20261123_panini_rookie_board, daily 12:21 UTC): one row per player whose cards
// Panini flags "rookie card" — rookie editions, FMV total of the priced ones, cheapest 7-day confirmed ask, 30-day
// sales on record. Busiest first (30-day volume, then FMV total), capped, with the exact player count.
export const ROOKIES_LIMIT = 100
const ROOKIE_COLS =
  "player_name,sport,rc_editions,rc_products,priced_editions,fmv_total_usd,cheapest_ask_usd,cheapest_ask_external_id," +
  "sales_30d,volume_30d_usd,newest_sale_at,top_external_id,top_set_name,top_fmv_usd,computed_at"

// ── SCARCER FOR LESS (2026-11-23) ────────────────────────────────────────────────────────────────────────────
// mv_panini_scarcer_for_less (audit_20261123_panini_scarcer_for_less, every 2 h at :08): a printing LISTED below the
// lowest 90-day median sale of a MORE COMMON printing of the same card (product + player + card number + family).
// Biggest dollar gap first, capped, with the exact row count.
export const SCARCER_LIMIT = 100
const SCARCER_COLS =
  "external_id,player_name,set_name,mint_cap,product_name,sport,low_ask_usd,own_sales_90d,own_median_90d_usd," +
  "common_external_id,common_set_name,common_mint_cap,common_sales_90d,common_median_90d_usd,gap_usd,gap_pct,computed_at"

interface Read<T> {
  rows: T[] | null
  error: string | null
}

async function read<T>(q: PromiseLike<{ data: T[] | null; error: { message: string } | null }>, label: string): Promise<Read<T>> {
  try {
    const { data, error } = await q
    if (error) {
      console.error(`[panini-more-boards] ${label}:`, error.message)
      return { rows: null, error: `${label}: ${error.message}` }
    }
    return { rows: data ?? [], error: null }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error(`[panini-more-boards] ${label} threw:`, msg)
    return { rows: null, error: `${label}: ${msg}` }
  }
}

const chunks = <T,>(xs: T[], n: number): T[][] =>
  Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, (i + 1) * n))

/**
 * The moves whose two asks both sit near the edition's current price, biggest first, capped.
 * Prices come from editions -> edition_fmv_current by key; panini_market_board aggregates every
 * listed serial first (52 s for 200 ids). A failed price read fails the list: unfiltered rows
 * must not stand in for filtered ones. An edition with no price is left out, never treated as $0.
 */
async function keepPricedMoves(db: Db, moves: Read<Record<string, unknown>>): Promise<Read<Record<string, unknown>>> {
  if (!moves.rows || moves.rows.length === 0) return moves
  const externalIds = moves.rows.map((m) => String(m.external_id))
  const editionByExternalId = new Map<string, string>()
  for (const ids of chunks(externalIds, PRICE_LOOKUP_CHUNK)) {
    const got = await read<{ id: string; external_id: string }>(
      db.from("editions").select("id,external_id").eq("collection_id", PANINI_COLLECTION_ID).in("external_id", ids),
      "floor mover editions",
    )
    if (!got.rows) return { rows: null, error: got.error }
    for (const e of got.rows) editionByExternalId.set(e.external_id, e.id)
  }
  const priceByEdition = new Map<string, number>()
  for (const ids of chunks([...editionByExternalId.values()], PRICE_LOOKUP_CHUNK)) {
    const got = await read<{ edition_id: string; fmv_usd: number | string | null }>(
      db.from("edition_fmv_current").select("edition_id,fmv_usd").in("edition_id", ids),
      "floor mover prices",
    )
    if (!got.rows) return { rows: null, error: got.error }
    for (const f of got.rows) if (f.fmv_usd != null) priceByEdition.set(f.edition_id, Number(f.fmv_usd))
  }
  const kept = moves.rows.filter((m) => {
    const price = priceByEdition.get(editionByExternalId.get(String(m.external_id)) ?? "")
    if (price == null || !(price > 0)) return false
    return Math.max(Number(m.ask_then_usd), Number(m.ask_now_usd)) <= FLOOR_MOVERS_MAX_PRICE_MULTIPLE * price
  })
  return { rows: kept.slice(0, FLOOR_MOVERS_LIMIT), error: null }
}

/** mv_panini_deal_board_all older than this is not read: the live view is read instead. */
export const DEALS_ALL_MV_MAX_AGE_MS = 35 * 60 * 1000

/**
 * The all-product deal board, from its materialized copy when that copy is fresh.
 *
 * 2026-12-18 (20261219031651): the live view costs ~100k buffers and 12-24 s, and timed out
 * under service_role's 30 s cap 10 times in 23 h (8 of them 9:20-11:50 AM PT), each time leaving
 * the snapshot older. pg_cron (no 30 s cap) refreshes mv_panini_deal_board_all at
 * :02/:18/:32/:48, 4-5 minutes before each warm. The copy is read only when it answers, has
 * rows and was refreshed in the last 35 minutes. Otherwise the live view is read exactly as
 * before, so a dead refresh can never present old asks as current, and an empty copy (cannot
 * date itself) is never taken as "no deals".
 */
export async function readDealsAll(db: Db, nowMs: number = Date.now()): Promise<Read<Record<string, unknown>>> {
  const order = (q: Db) => q
    .order("deal_basis", { ascending: true })
    .order("est_profit_usd", { ascending: false })
    .order("sku", { ascending: true })
    .limit(PANINI_ALL_DEALS_LIMIT)
  try {
    const { data, error } = await order(db.from("mv_panini_deal_board_all").select(DEAL_ALL_COLS + ",refreshed_at"))
    if (!error && Array.isArray(data) && data.length > 0) {
      const ages = data.map((r: Record<string, unknown>) => Date.parse(String(r.refreshed_at ?? "")))
      if (ages.every((t: number) => Number.isFinite(t) && nowMs - t <= DEALS_ALL_MV_MAX_AGE_MS)) {
        return { rows: data.map(({ refreshed_at: _r, ...rest }: Record<string, unknown>) => rest), error: null }
      }
    }
  } catch {
    // fall through to the live view
  }
  return read(order(db.from("panini_deal_board_all").select(DEAL_ALL_COLS)), "panini_deal_board_all")
}

export async function fetchPaniniMoreBoards(
  db: Db = supabaseAdmin,
): Promise<BoardLiveResult<Record<string, unknown>>> {
  // 2026-10-26: the two deal reads run ONE AFTER THE OTHER, the all-product board first.
  // panini_deal_board IS panini_deal_board_all filtered to WC (one body), so each read pays the
  // whole view: ~240k buffers, 0.8 s warm but 15–29 s cold. Fired together they raced each other
  // for the same cold pages and both hit the 30 s service_role statement_timeout (10-25 9:52 PM
  // and 10-26 5:07 PM PT, both boards at once). In sequence the second read finds the pages warm.
  // ⚠ 2026-12-16 (20261216175911): panini_deal_board is no longer a filter over the all-view — it
  // carries its own copy of the body with product 2332 INSIDE the materialized `ef`, so it resolves
  // FMV for ~5.4k WC editions, not ~70k: 34k buffers / 0.3 s against 294k / 2.2 s, same 245 rows.
  // Only the all-product read still pays the whole view. A guard
  // (__tests__/panini-deal-board-wc-follows-the-all-view.test.ts) keeps the copy in step.
  const dealsPair = (async () => {
    const all = await readDealsAll(db)
    const wc = await read(
      db.from("panini_deal_board").select(DEAL_COLS)
        // Sale-corroborated deals FIRST ('fmv_and_recent_sales' sorts before
        // 'fmv_only_no_recent_sales'), so the cap can only cut FMV-only rows.
        // Ordered by edge alone, 5 of the 20 sale-backed deals fell outside the
        // top 200 and the tab said "15 are also under the median" (2026-09-25).
        .order("deal_basis", { ascending: true })
        .order("est_profit_usd", { ascending: false })
        .order("sku", { ascending: true })
        .limit(PANINI_BOARD_LIMIT),
      "panini_deal_board",
    )
    return [wc, all] as const
  })()
  const [[deals, dealsAll], packs, specials, players, coverage, specialCount, holders, holderCount, spread, spreadCount, rises, falls, moverCount, rookies, rookieCount, scarcer, scarcerCount] = await Promise.all([
    dealsPair,
    // WC-only board: since 2026-09-28 panini_pack_ev_board also carries packs of products the model
    // does not price (NULL EV, ev_modeled=false). They belong on the Packs tab, which says "not
    // modeled"; here they would be EV rows with no EV. Filter on the view's own discriminator.
    // ⚠ AND on the product (2026-09-30): ev_modeled alone stopped meaning "WC" when the 2026 Prizm
    // WNBA Hobby pack (2420) got a model — on this WC board it would be a WNBA pack posing as WC.
    // ⚠ AND on the pack TYPE (2026-10-10): secondary packs priced from Panini's guaranteed contents
    // (panini_pack_ev_guaranteed) are ev_modeled too, and one of them (1043, White Sparkle /8) is a WC
    // pack. This tab is the Hobby/FOTL model with its Silver/base/insert legs; `hobby`/`fotl` are
    // claimed only by the modeled standard packs, so the type keeps a one-slot pack off it.
    read(db.from("panini_pack_ev_board").select(PACK_COLS).eq("ev_modeled", true).eq("product_set_id", 2332).in("pack_type", ["hobby", "fotl"]).order("pack_type", { ascending: true }), "panini_pack_ev_board"),
    read(
      db.from("panini_special_serials_board").select(SPECIAL_COLS)
        .eq("is_listed", true)
        .eq("ask_unconfirmed", false)
        .order("serial_fmv_usd", { ascending: false, nullsFirst: false })
        .order("sku", { ascending: true })
        .limit(PANINI_BOARD_LIMIT),
      "panini_special_serials_board",
    ),
    read(
      db.from("panini_player_board").select(PLAYER_COLS)
        // By indexed EDITIONS, not catalog FMV: that sum includes ask-derived FMV
        // on cards that never traded, so one high ask could top the board.
        .order("editions", { ascending: false, nullsFirst: false })
        .order("player_name", { ascending: true })
        .limit(PANINI_BOARD_LIMIT),
      "panini_player_board",
    ),
    read(
      db.from("panini_coverage_summary").select("total_editions,pct_trustworthy,edition_age_p50_h").limit(1),
      "panini_coverage_summary",
    ),
    // How many special serials exist and how many are listed with a confirmed ask,
    // so the tab can say "top 200 of N" instead of implying 200 is all of them.
    (async (): Promise<{ total: number | null; listed: number | null; error: string | null }> => {
      try {
        const [t, l] = await Promise.all([
          db.from("panini_special_serials_board").select("sku", { count: "exact", head: true }),
          db.from("panini_special_serials_board").select("sku", { count: "exact", head: true })
            .eq("is_listed", true).eq("ask_unconfirmed", false),
        ])
        if (t.error || l.error || t.count == null || l.count == null) {
          return { total: null, listed: null, error: (t.error ?? l.error)?.message ?? "count unavailable" }
        }
        return { total: t.count, listed: l.count, error: null }
      } catch (e) {
        return { total: null, listed: null, error: e instanceof Error ? e.message : String(e) }
      }
    })(),
    read(
      db.from("mv_panini_holder_concentration").select(HOLDER_COLS)
        .eq("census_complete", true)
        .gte("owned_copies", HOLDER_MIN_COPIES)
        .order("top1_share", { ascending: false, nullsFirst: false })
        .order("external_id", { ascending: true })
        .limit(PANINI_BOARD_LIMIT),
      "mv_panini_holder_concentration",
    ),
    // How many shown-eligible editions are stacked / cornered, so the tab can say "N of M"
    // rather than letting the top-200 list stand in for the whole count.
    (async (): Promise<{ eligible: number | null; stacked: number | null; cornered: number | null; error: string | null }> => {
      try {
        const base = () => db.from("mv_panini_holder_concentration").select("external_id", { count: "exact", head: true })
          .eq("census_complete", true).gte("owned_copies", HOLDER_MIN_COPIES)
        const [e, s, c] = await Promise.all([
          base(),
          base().gte("top1_share", HOLDER_STACKED_SHARE),
          base().gte("top3_share", HOLDER_CORNERED_SHARE),
        ])
        if (e.error || s.error || c.error || e.count == null || s.count == null || c.count == null) {
          return { eligible: null, stacked: null, cornered: null, error: (e.error ?? s.error ?? c.error)?.message ?? "count unavailable" }
        }
        return { eligible: e.count, stacked: s.count, cornered: c.count, error: null }
      } catch (err) {
        return { eligible: null, stacked: null, cornered: null, error: err instanceof Error ? err.message : String(err) }
      }
    })(),
    read(
      db.from("mv_panini_offer_spread").select(OFFER_SPREAD_COLS)
        .gte("ask_usd", OFFER_SPREAD_MIN_ASK)
        .order("offer_pct_of_ask", { ascending: false })
        .order("external_id", { ascending: true })
        .limit(PANINI_BOARD_LIMIT),
      "mv_panini_offer_spread",
    ),
    // How many floors carry an offer and how many are tight, so the tab says "N of M".
    (async (): Promise<{ total: number | null; tight: number | null; error: string | null }> => {
      try {
        const base = () => db.from("mv_panini_offer_spread").select("external_id", { count: "exact", head: true })
          .gte("ask_usd", OFFER_SPREAD_MIN_ASK)
        const [t, k] = await Promise.all([base(), base().gte("offer_pct_of_ask", OFFER_SPREAD_TIGHT_PCT)])
        if (t.error || k.error || t.count == null || k.count == null) {
          return { total: null, tight: null, error: (t.error ?? k.error)?.message ?? "count unavailable" }
        }
        return { total: t.count, tight: k.count, error: null }
      } catch (err) {
        return { total: null, tight: null, error: err instanceof Error ? err.message : String(err) }
      }
    })(),
    // Floor movers: biggest rises first, biggest falls first, each its own capped list.
    read<Record<string, unknown>>(
      db.from("mv_panini_floor_movers").select(FLOOR_MOVER_COLS)
        .eq("direction", "rise")
        .order("change_pct", { ascending: false })
        .order("external_id", { ascending: true })
        .limit(FLOOR_MOVERS_POOL),
      "mv_panini_floor_movers (rises)",
    ).then((moves) => keepPricedMoves(db, moves)),
    read<Record<string, unknown>>(
      db.from("mv_panini_floor_movers").select(FLOOR_MOVER_COLS)
        .eq("direction", "fall")
        .order("change_pct", { ascending: true })
        .order("external_id", { ascending: true })
        .limit(FLOOR_MOVERS_POOL),
      "mv_panini_floor_movers (falls)",
    ).then((moves) => keepPricedMoves(db, moves)),
    // How many rose / fell in all (before the price cut), so the list never reads as "all of them".
    (async (): Promise<{ rises: number | null; falls: number | null; error: string | null }> => {
      try {
        const base = () => db.from("mv_panini_floor_movers").select("external_id", { count: "exact", head: true })
        const [r, f] = await Promise.all([base().eq("direction", "rise"), base().eq("direction", "fall")])
        if (r.error || f.error || r.count == null || f.count == null) {
          return { rises: null, falls: null, error: (r.error ?? f.error)?.message ?? "count unavailable" }
        }
        return { rises: r.count, falls: f.count, error: null }
      } catch (err) {
        return { rises: null, falls: null, error: err instanceof Error ? err.message : String(err) }
      }
    })(),
    read(
      db.from("mv_panini_rookie_board").select(ROOKIE_COLS)
        .order("volume_30d_usd", { ascending: false })
        .order("fmv_total_usd", { ascending: false, nullsFirst: false })
        .order("player_name", { ascending: true })
        .limit(ROOKIES_LIMIT),
      "mv_panini_rookie_board",
    ),
    (async (): Promise<{ total: number | null; error: string | null }> => {
      try {
        const r = await db.from("mv_panini_rookie_board").select("player_name", { count: "exact", head: true })
        if (r.error || r.count == null) return { total: null, error: r.error?.message ?? "count unavailable" }
        return { total: r.count, error: null }
      } catch (err) {
        return { total: null, error: err instanceof Error ? err.message : String(err) }
      }
    })(),
    read(
      db.from("mv_panini_scarcer_for_less").select(SCARCER_COLS)
        .order("gap_usd", { ascending: false })
        .order("external_id", { ascending: true })
        .limit(SCARCER_LIMIT),
      "mv_panini_scarcer_for_less",
    ),
    (async (): Promise<{ total: number | null; error: string | null }> => {
      try {
        const r = await db.from("mv_panini_scarcer_for_less").select("external_id", { count: "exact", head: true })
        if (r.error || r.count == null) return { total: null, error: r.error?.message ?? "count unavailable" }
        return { total: r.count, error: null }
      } catch (err) {
        return { total: null, error: err instanceof Error ? err.message : String(err) }
      }
    })(),
  ])

  const statuses: BoardStatus[] = [
    { label: "Deals", ok: deals.error === null, partial: false },
    { label: "Deals (all products)", ok: dealsAll.error === null, partial: false },
    { label: "Pack EV", ok: packs.error === null, partial: false },
    { label: "Special serials", ok: specials.error === null, partial: false },
    { label: "Players", ok: players.error === null, partial: false },
    { label: "Holders", ok: holders.error === null, partial: false },
    { label: "Bid vs Floor", ok: spread.error === null, partial: false },
    { label: "Floor movers", ok: rises.error === null && falls.error === null, partial: false },
    { label: "Rookie cards", ok: rookies.error === null, partial: false },
    { label: "Scarcer for less", ok: scarcer.error === null, partial: false },
  ]
  const errors = [deals, dealsAll, packs, specials, players, coverage, holders, spread, rises, falls, rookies, scarcer].map((r) => r.error).filter(Boolean) as string[]
  if (specialCount.error) errors.push(`special serial counts: ${specialCount.error}`)
  if (holderCount.error) errors.push(`holder counts: ${holderCount.error}`)
  if (spreadCount.error) errors.push(`bid vs floor counts: ${spreadCount.error}`)
  if (moverCount.error) errors.push(`floor mover counts: ${moverCount.error}`)
  if (rookieCount.error) errors.push(`rookie counts: ${rookieCount.error}`)
  if (scarcerCount.error) errors.push(`scarcer-for-less counts: ${scarcerCount.error}`)

  return {
    payload: {
      deals: deals.rows,
      deals_error: deals.error !== null,
      deals_capped: (deals.rows?.length ?? 0) >= PANINI_BOARD_LIMIT,
      deals_all: dealsAll.rows,
      deals_all_error: dealsAll.error !== null,
      deals_all_capped: (dealsAll.rows?.length ?? 0) >= PANINI_ALL_DEALS_LIMIT,
      packs: packs.rows,
      packs_error: packs.error !== null,
      specials: specials.rows,
      specials_error: specials.error !== null,
      specials_total: specialCount.total,
      specials_listed: specialCount.listed,
      players: players.rows,
      players_error: players.error !== null,
      players_capped: (players.rows?.length ?? 0) >= PANINI_BOARD_LIMIT,
      holders: holders.rows,
      holders_error: holders.error !== null,
      holders_capped: (holders.rows?.length ?? 0) >= PANINI_BOARD_LIMIT,
      holders_eligible: holderCount.eligible,
      holders_stacked: holderCount.stacked,
      holders_cornered: holderCount.cornered,
      offer_spread: spread.rows,
      offer_spread_error: spread.error !== null,
      // "More floors carry an offer" only when the exact count says so (2026-10-27); the row count alone reads
      // exactly PANINI_BOARD_LIMIT qualifying floors as "more". Falls back to the row count only when the count failed.
      offer_spread_capped: spreadCount.total != null ? spreadCount.total > (spread.rows?.length ?? 0) : (spread.rows?.length ?? 0) >= PANINI_BOARD_LIMIT,
      offer_spread_total: spreadCount.total,
      offer_spread_tight: spreadCount.tight,
      // One flag for both lists: a tab showing rises with its falls missing would be a half-board.
      floor_rises: rises.error === null && falls.error === null ? rises.rows : null,
      floor_falls: rises.error === null && falls.error === null ? falls.rows : null,
      floor_movers_error: rises.error !== null || falls.error !== null,
      floor_rises_total: moverCount.rises,
      floor_falls_total: moverCount.falls,
      rookies: rookies.rows,
      rookies_error: rookies.error !== null,
      rookies_total: rookieCount.total,
      scarcer: scarcer.rows,
      scarcer_error: scarcer.error !== null,
      scarcer_total: scarcerCount.total,
      coverage: coverage.rows?.[0] ?? null,
      degraded: summarizeDegraded(statuses),
      fetchedAt: new Date().toISOString(),
    },
    // Cache only a COMPLETE payload; a stale-but-complete snapshot beats a
    // fresh one with a board missing.
    ok: errors.length === 0,
    rowCount: deals.rows?.length ?? null,
    error: errors.length ? errors.join("; ").slice(0, 500) : undefined,
  }
}
