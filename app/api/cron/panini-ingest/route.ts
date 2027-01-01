// app/api/cron/panini-ingest/route.ts
//
// ⚠ THIS ROUTE IS LIVE AND IS THE WRITE PATH FOR A PUBLIC BOARD — do not read a silence
// here as expected. Its header said "SHIPPED 2026-07-16 as INERT infrastructure — receives
// nothing until the residential runner runs on Trevor's logged-in box. No cron wired." until
// 2026-08-16; that was true at ship and has been false since 2026-07-25, when the Windows
// Task Scheduler job went live. Measured 2026-08-16: 1,030 runs / 0 failures / 2,396 rows
// written, last tick 28 min before this edit, feeding 4,609 panini_editions + 26,990
// panini_fmv_snapshots — and `/insights/panini-squeeze` has been PUBLIC since the 2026-08-01
// PANINI_PUBLIC flip. The stale "inert / no cron wired" claim is exactly what would license a
// future session to dismiss a stall on this pipeline as by-design.
//
// The runner is NOT on a cron in this repo — it is the 5th scheduler (Trevor's residential
// box, every 4h on the hour at 01/05/09/13/17/21 UTC, in ~120-run bursts). So the liveness
// instrument is the `pipeline_cadence_watchlist` row (`panini-ingest`, is_active=true,
// max_silent_minutes=360, severity=info). ⚠ That severity is a KNOWN outstanding item, not an
// oversight to "fix" here: the row's own note says to raise it to medium/high at go-live, that
// was missed on 2026-08-01, and it is deliberately parked at info pending Trevor because the
// box drops ~15% of ticks by design and a chronically-red arm trains operators to skim past it.
//
// Tables applied via audit_20260716_panini_schema_inert. See docs/strategy/panini-roadmap-2026-07-16.md.
//
// PUSH ingest for Panini Plane-A: receives batches captured by the residential runner
// (scripts/ingest-panini-runner.mjs — the LIVE producer; the superseded draft under
// docs/drafts/panini/ carries a stale pack list and a psku format whose last two fields are
// swapped, so do not read the contract off it) and writes panini_editions /
// panini_pack_state / panini_fmv_snapshots. The runner does all auth + signing in a
// real logged-in browser; this route only normalizes + upserts (service-role).
//
// Body shape (all optional arrays):
//   { cards:   [ getCardMarketStats.data, ... ],
//     packs:   [ getPackMarketStats.data, ... ],
//     serials: [ getPskuTotalCardsList ...products, ... ],  // serials -> panini_card_serials (special serials)
//     sales:   [ nftSalesData records, ... ] }              // sales   -> last_sale_usd/_at on existing serials
//
// INERT-safe: empty body → logged no-op. Apply panini-schema.sql first.

import { NextRequest, NextResponse, after } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { writeInvocationHeartbeat } from "@/lib/pipeline/heartbeat";
import { toEditionRow, toFmvRow, toFmvRowV11, toFmvRowV12, toFmvRowV13, toFmvRowV131, toFmvRowV14, toFmvRowV142, toFmvRowV15, toPackRow, mergePackRowsById, toSerialRow, latestSalesBySku, isStrictIsoUtc, pskuSetId, unrecognisedSaleKeys } from "@/lib/chains/panini/ingest-normalize";
import { fetchAllPaged } from "@/lib/supabase-paginate";
import { parseStall } from "@/lib/chains/panini/stall-report";
import { discoverySportsWithPacks } from "@/lib/chains/panini/discovery-sports";
import { paniniRunMode } from "@/lib/chains/panini/run-mode";
import { editionUpsertBatches } from "@/lib/chains/panini/edition-upsert-batches";
import { parseProductNameObservations, decideProductNames } from "@/lib/chains/panini/product-names";
import { bearerMatches } from "@/lib/auth/bearer-secret";
import { normalizePaniniPackDrops } from "@/lib/panini/pack-drops";
import { parseChallengePayload } from "@/lib/panini/challenges";
import { measuredPointsPerCard, parseCraftingPayload } from "@/lib/panini/crafting";
import { selectHotPskus, selectSoldUncatalogued, PANINI_HOT_SOLD_DAYS } from "@/lib/chains/panini/hot-walk";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PIPELINE = "panini-ingest";
// The per-walk enumeration marker is logged under its OWN pipeline name, NEVER under PIPELINE.
// `detect_stalled_pipelines()` keys on `max(started_at) WHERE pipeline = w.pipeline`, and
// `panini-ingest` is on `pipeline_cadence_watchlist` (360 min, calibrated for the home box going
// dark). A marker written under the pipeline's own name refreshes `last_run` at the START of every
// walk, which would silence that arm on exactly the outage it exists to expose — a walk that
// enumerates and then dies captures nothing, yet would still look alive. Separating the names
// keeps the arm honest and gives a truth table: enum row + batch rows = healthy walk; enum row
// alone = enumerated then died; neither = the box never woke.
// Deliberately NOT added to the watchlist itself — it can only fire when the box is awake, so
// `panini-ingest` already covers the box-dark case and a second arm would double-page on it.
const PIPELINE_ENUM = "panini-ingest-enum";
const CHUNK = 500;
// Cards per panini_apply_last_sales call (2027-01-01). It was one UPDATE request per card: 158,584 requests in a day,
// for 9,764 new sales. A failed call costs its own chunk.
const SALES_CHUNK = 200;
// One panini_sales_ingest call per this many raw sale records (one set-based statement each).
const SALES_HISTORY_CHUNK = 2000;

type RecentFmvRpc = {
  rpc: (fn: "panini_recent_sales_fmv" | "panini_recent_sales_fmv_v2", args: { p_edition_ids: string[] }) => Promise<{
    data: Array<{ edition_id: string; fmv_usd: number | string; n_recent: number }> | null;
    error: { message?: string } | null;
  }>;
};
type LastFmvRpc = {
  rpc: (fn: "panini_last_sales_fmv", args: { p_edition_ids: string[] }) => Promise<{
    data: Array<{ edition_id: string; fmv_usd: number | string; n_sales: number }> | null;
    error: { message?: string } | null;
  }>;
};
type PriorRpc = {
  rpc: (fn: "panini_prior_sales_median", args: { p_edition_ids: string[] }) => Promise<{
    data: Array<{ edition_id: string; prior_median_usd: number | string; n_prior: number }> | null;
    error: { message?: string } | null;
  }>;
};
type SpreadRpc = {
  rpc: (fn: "panini_sales_spread", args: { p_edition_ids: string[] }) => Promise<{
    data: Array<{ edition_id: string; n_sales: number; min_usd: number | string; max_usd: number | string }> | null;
    error: { message?: string } | null;
  }>;
};

// ── MULTI-PRODUCT (2026-09-28) ────────────────────────────────────────────────────────────────
// Panini sells many card products; until today this plane walked ONE (WC Prizm, setId 2332) and
// every board assumed it. `panini_products` is the registry: the runner reports every setId its
// grid walks see (POST `products`), and `walk_cards=true` is what admits a product's cards to
// panini_editions / _card_serials / _fmv_snapshots. Phase 1 admits only 2332, because every Panini
// board and the pack-EV model still read those tables as "the WC catalogue" — a WNBA card written
// there today would be averaged into WC's pack EV and listed on WC's boards. Product scoping of those
// readers is Phase 2; flipping walk_cards before it lands is the substitution defect by another door.
//
// ⚠ FAIL CLOSED TO THE HISTORICAL SCOPE. If the registry read fails, only 2332 is admitted (what
// this route has always written) and the run reports `products_error` — never "admit everything".
const PANINI_LEGACY_SET_ID = 2332;
const PANINI_BOOTSTRAP_HOURS = 12;
// A bootstrap run walks ONLY the new products' cards (the runner filters priority_pskus by
// walk_set_ids), so it skips the aged list. Once any admitted catalogue edition is this old the
// bootstrap yields (2026-10-10): the new products' cards still arrive as interleaved grid discoveries,
// and the editions about to cross the 7-day line are refreshed first. Measured that evening: two
// bootstrap runs in one afternoon while > 6 d rose 690 -> 846 with the oldest edition 6.1 days old.
const PANINI_BOOTSTRAP_YIELD_DAYS = 6.5;
// FOCUS SCAN (2026-11-22, Trevor: "an additional scan to just pick these up without sacrificing the
// rest"). An admitted product admitted < PANINI_FOCUS_DAYS ago whose catalogue holds fewer editions
// than PANINI_FOCUS_SHARE of its last grid listing count is named in `focus_set_ids`; the scheduled
// runner then starts a SECOND process (scripts/panini-focus-child.mjs) that asks `?focus=1` and walks
// ONLY those products, in parallel, so nothing comes out of the scheduled walk. Unlike the bootstrap
// it does not yield to the aged list — it costs that list nothing. It ends by itself once the
// catalogue reaches the share.
// ⛔ 2026-11-23: the share was 0.35 against a RAW grid count (one row per sighting, ~3 per card), so
// it measured listing growth, not catch-up: NWSL's catalogue plateaued at 950 while its grid rows
// grew 2,370 -> 2,794, the ratio fell to 0.34 and focus re-armed on a caught-up drop for the rest of
// its 7 days. The runner now reports DISTINCT cards per product (`grid_items` = distinct pskus), so
// the share is a real catch-up ratio: focus runs until the catalogue holds 90% of the cards the grid
// served. The catalogue also holds unlisted cards, so a caught-up product reads >= 1.
const PANINI_FOCUS_DAYS = 7;
const PANINI_FOCUS_SHARE = 0.9;
// AGED PRIORITY (2026-10-03): catalogue editions not walked for this long are served in
// `priority_pskus` (stalest first, at most PANINI_AGED_PRIORITY_CAP per run). See the GET below.
const PANINI_AGED_PRIORITY_DAYS = 5;
const PANINI_AGED_PRIORITY_CAP = 300;
// CRITICAL AGE (2026-10-10 ~9:50 PM PT): aged editions at least this old go BEFORE the held/aged
// interleave, not alternated with held cards. A run refreshes ~450 editions (5,429/day over ~12 runs),
// and with 624 held-but-uncatalogued pskus queued the 1:1 interleave reached only ~225 aged editions a
// run — so raising the aged CAP would have changed nothing. 1,714 editions were > 6 d old with the
// oldest crossing 7 d the next afternoon; served first, they clear in ~4 runs.
const PANINI_AGED_CRITICAL_DAYS = 6;
// MODELED PRIORITY (2026-10-18). Products with a live pack-EV model (panini_pack_ev_board.ev_modeled)
// publish a number built from these editions' FMV, so they cannot wait for the 5-day aged line.
// Measured 10-18 ~11:40 AM PT: the walk refreshed ~5,400 editions/day across 35,808, stalest-first —
// but WC (2332, the collection) got 295 of its 5,256 in 24 h (5.6 %) against 16.6 % for everything
// else, p50 age 75 h, because WC sat just under the 5-day line (p90 107 h) and never qualified for
// priority while held + aged editions of 70 other products did. 2,630 WC editions were still on the
// old FMV engine for the same reason. Modeled editions older than this go right after the critical
// list, stalest first, capped so the aged/held interleave keeps most of a run (~450 editions).
// ⚠ Composes with the runner's 1:1 priced weighting of the KNOWN list (scripts/panini-walk-order.mjs,
// same day, WC only, effective once the runner box pulls): that one is the steady state, this one
// the server-side AGE FLOOR for every modeled product — mostly idle for WC once 1:1 holds it ~18 h.
const PANINI_MODELED_FRESH_HOURS = 36;
const PANINI_MODELED_PRIORITY_CAP = 150;

// The marketplace grid is filtered by `?sport=<value>` and the runner enumerates each value below.
// "Soccer" is the only value verified live (2026-07-16). The others are the marketplace's sport
// names as best known; a value the site does not recognise shows up as grid_items=0 (or the
// unfiltered grid) in that sport's `panini-ingest-enum` marker — read it before assuming coverage.
// Override without a code change: PANINI_DISCOVERY_SPORTS="Soccer,Basketball,…" on Vercel.
// "WNBA" was tried 2026-09-29 and removed the same day: the 10:10 AM PT walk's "WNBA" grid served
// the same setIds as Basketball (the filter value is not recognised), so it only cost 3 minutes.
// "Womens Basketball" added 2026-09-29 PT: Panini's own packDetails tags the WNBA packs (1055/1056)
// sport "WOMENS BASKETBALL", the way the WC packs are "SOCCER" ↔ the verified "Soccer" filter. If
// its grid serves the Basketball setIds too (~55+), the value is not recognised either — remove it.
// "Racing" added 2026-10-10 PT and VERIFIED the same day: the 4:49 PM PT full run's Racing grid
// served 4 setIds no other sport serves (NASCAR: 2263, 2226, 2237 + an "NFT Car" set). It is LAST
// so a tie on grid_items keeps a product's earlier sport.
// "Entertainment" added 2026-11-08 PT (Trevor, Cowork handoff panini-entertainment-discovery):
// Panini's non-sport products (Rolling Stones, Bad Eggs) live under that marketplace filter, and no
// panini_products row has ever been seen under it. DISCOVERY ONLY — this records the setIds its grid
// serves; new products land walk_cards=false (see the upsert note below), so one is WALKED only after
// the separate admission step flips walk_cards (the handoff's bar: 50+ listings), like every sport here. VERIFY on the next FULL run's `panini-ingest-enum`
// marker: Entertainment must serve setIds no other sport serves (if it serves the unfiltered grid or
// grid_items=0, the value is not recognised — remove it, as "WNBA" was). LAST, so a tie keeps a
// product's earlier sport.
// "Womens Soccer" added 2026-11-22 PT (Trevor: NWSL drop #1065 had 0 cards in RPC two days after it sold
// out). VERIFIED live in his Chrome the same day: ?sport=Womens%20Soccer serves the 2026 Prizm Black
// NWSL cards (pack/1065/…/WomenSoccer image paths) with a 16-club TEAM filter, and no panini_products
// row had ever been seen under it — the "Soccer" grid does not serve these setIds. It is also the
// sport string the NWSL team aliases + refresh_panini_edition_team_keys expect (11-15 migrations).
// "WWE" and "Collegiate" added 2026-11-22 PT (same NWSL thread): the marketplace's sport tabs are
// Basketball, Football, Soccer, Womens Basketball, Womens Soccer, Racing, Entertainment, WWE, UFC,
// Baseball, Hockey, Collegiate, Panini (read from its "Sports filter" in Trevor's Chrome). WWE's grid
// served setIds 1875/2065/2104/2105 and Collegiate's 1643/1771 — none had ever been a panini_products
// row. UFC, Hockey and Panini served zero cards that day, so they stay out (each sport costs grid time
// on every full run). DISCOVERY ONLY like Entertainment: new rows land walk_cards=false. LAST, so a tie
// keeps a product's earlier sport.
// "Combat" added 2026-12-24 PT: 2026 Combat Anthology (boxing, wrestling, MMA; drop #1072, Dec 21) had 0 cards in RPC
// three days after its drop. VERIFIED the same day: ?sport=Combat serves set id 2459 (Mike Tyson, Ric Flair, Tyson Fury).
// The next new sport adds itself: lib/chains/panini/discovery-sports.ts joins every sport a pack page has named.
const PANINI_DISCOVERY_SPORTS = ["Soccer", "Basketball", "Womens Basketball", "Womens Soccer", "Football", "Baseball", "Racing", "Entertainment", "WWE", "Collegiate", "Combat"];
/** The env override is taken as given; otherwise the base list plus the sports pack pages have named. */
function discoverySports(packSports: readonly unknown[]): { sports: string[]; added: string[] } {
  const env = (process.env.PANINI_DISCOVERY_SPORTS || "").split(",").map((s) => s.trim()).filter(Boolean);
  return env.length ? { sports: env, added: [] } : discoverySportsWithPacks(PANINI_DISCOVERY_SPORTS, packSports);
}

type ProductRow = {
  set_id: number; name: string | null; walk_cards: boolean; last_grid_sport?: string | null;
  last_grid_items?: number | null; walk_cards_since?: string | null;
};
// Fill panini_products.name for decided set ids whose name is still NULL (never overwrite). Returns
// what was WRITTEN (the update's own returned rows), not what was offered; notUpdated = already named or
// not in the registry (the update matched no NULL-name row).
async function nameProducts(named: { set_id: number; name: string }[]): Promise<{ written: { set_id: number; name: string }[]; notUpdated: number; error: string | null }> {
  if (!named.length) return { written: [], notUpdated: 0, error: null };
  const written: { set_id: number; name: string }[] = [];
  let notUpdated = 0;
  try {
    for (const d of named.slice(0, 500)) {
      const { data, error } = await (supabaseAdmin as any).from("panini_products").update({ name: d.name })
        .eq("set_id", d.set_id).is("name", null).select("set_id");
      if (error) return { written, notUpdated, error: error.message ?? String(error) };
      if (Array.isArray(data) && data.length) written.push({ set_id: d.set_id, name: d.name });
      else notUpdated++;
    }
  } catch (e) {
    return { written, notUpdated, error: e instanceof Error ? e.message : String(e) };
  }
  return { written, notUpdated, error: null };
}

async function readProducts(): Promise<{ rows: ProductRow[]; error: string | null }> {
  try {
    const { data, error } = await (supabaseAdmin as any).from("panini_products").select("set_id,name,walk_cards,last_grid_sport,last_grid_items,walk_cards_since");
    if (error) return { rows: [], error: error.message ?? String(error) };
    return { rows: (data ?? []) as ProductRow[], error: null };
  } catch (e) {
    return { rows: [], error: e instanceof Error ? e.message : String(e) };
  }
}

const PANINI_HOST = "https://nft.paniniamerica.net/";
// Diagnostic JSON from the runner is stored as-is only while small: a runaway payload is replaced by
// a marker saying it was dropped, never truncated into something that parses as a smaller truth.
function boundedJson(v: unknown, maxChars: number): unknown {
  try { return JSON.stringify(v).length <= maxChars ? v : { dropped: "over size bound", max_chars: maxChars }; }
  catch { return { dropped: "not serialisable" }; }
}
// A pack page URL is only ever a Panini URL. The runner harvests links from pages it visits, so the
// host check is what keeps an off-site link from becoming a page the next walk navigates to.
function packPageUrl(u: unknown): string | null {
  if (typeof u !== "string") return null;
  const s = u.trim().split("#")[0];
  return s.startsWith(PANINI_HOST) && s.length <= 500 ? s : null;
}

// products: [{ set_id, sport, grid_items }] — one per setId a sport's grid served this walk.
// pack_pages: [{ url, discovered?, walked?, captured?, pack_id? }].
// New products land with walk_cards=false (the column default) — discovery never admits a product.
// An existing product's name / walk_cards / note are never touched here; only the sighting fields.
async function upsertRegistry(products: any[], packPages: any[], nowIso: string) {
  const errors: string[] = [];
  let written = 0;
  const extra: Record<string, unknown> = {};
  const db = supabaseAdmin as any;

  const prodRows = new Map<number, Record<string, unknown>>();
  for (const p of products) {
    const sid = Number(p?.set_id);
    if (!Number.isInteger(sid) || sid <= 0) continue;
    const prev = prodRows.get(sid);
    const items = Number.isFinite(+p?.grid_items) ? +p.grid_items : null;
    // One setId can appear under two sports' grids; keep the sighting with more items.
    if (prev && (prev.last_grid_items as number | null ?? -1) >= (items ?? -1)) continue;
    const row: Record<string, unknown> = { set_id: sid, last_seen_at: nowIso, last_grid_items: items };
    // A sighting outside any sport's grid arrives as "?" (the runner's `currentSport ?? "?"`). That is
    // not a sport: written as one, it stood on 10 NFL products (2026-10-29) and every reader of
    // last_grid_sport filed their cards under "?" (Panini Premiums' sport chips) or dropped them
    // (team keys filter on known sports). An unknown sighting leaves the stored sport as it was.
    const sport = typeof p?.sport === "string" ? p.sport.trim() : "";
    if (sport && sport !== "?") row.last_grid_sport = sport.slice(0, 40);
    // Identification evidence (panini_products.sample). Only a small plain object is kept; anything
    // else is dropped rather than stored, and an absent sample never erases the previous one.
    if (p?.sample && typeof p.sample === "object" && !Array.isArray(p.sample)) row.sample = boundedJson(p.sample, 2000);
    prodRows.set(sid, row);
  }
  if (prodRows.size) {
    // One upsert per row SHAPE. A bulk upsert sends the union of every row's keys and writes NULL
    // where a row lacks one (supabase-js `defaultToNull`), so a row without `sample` or
    // `last_grid_sport` would erase the stored value whenever another row in the batch had it.
    const byShape = new Map<string, Record<string, unknown>[]>();
    for (const r of prodRows.values()) {
      const shape = Object.keys(r).sort().join(",");
      if (!byShape.has(shape)) byShape.set(shape, []);
      byShape.get(shape)!.push(r);
    }
    let landed = 0;
    for (const rows of byShape.values()) {
      const { data, error } = await db.from("panini_products").upsert(rows, { onConflict: "set_id" }).select("set_id");
      if (error) errors.push(`products: ${error.message}`);
      else landed += data?.length ?? 0;
    }
    written += landed;
    extra.products = landed;
  }
  extra.products_offered = prodRows.size;

  const discovered = new Set<string>();
  const results: { url: string; walked: boolean; captured: boolean; pack_id: string | null; ops: unknown; pack_like: unknown }[] = [];
  for (const pg of packPages) {
    const url = packPageUrl(pg?.url);
    if (!url) continue;
    if (pg?.discovered) discovered.add(url);
    if (pg?.walked) results.push({
      url, walked: true, captured: pg?.captured === true, pack_id: typeof pg?.pack_id === "string" ? pg.pack_id.slice(0, 120) : null,
      ops: pg?.ops && typeof pg.ops === "object" && !Array.isArray(pg.ops) ? boundedJson(pg.ops, 4000) : undefined,
      pack_like: pg?.pack_like && typeof pg.pack_like === "object" && !Array.isArray(pg.pack_like) ? boundedJson(pg.pack_like, 4000) : pg?.pack_like === null ? null : undefined,
    });
  }
  if (discovered.size) {
    // ignoreDuplicates: a discovered link never overwrites a seeded/manual row's source or enabled flag.
    const { data, error } = await db.from("panini_pack_pages")
      .upsert([...discovered].map((url) => ({ url, source: "discovered" })), { onConflict: "url", ignoreDuplicates: true })
      .select("url");
    if (error) errors.push(`pack_pages discovered: ${error.message}`);
    else { written += data?.length ?? 0; extra.pack_pages_new = data?.length ?? 0; }
  }
  extra.pack_pages_discovered = discovered.size;
  let walkedWritten = 0;
  for (const r of results) {
    const patch: Record<string, unknown> = { last_walked_at: nowIso };
    // Visit evidence (what the page fired; the first pack-shaped object from any op). Written only
    // when the runner sent it, so an older runner never blanks the last reading.
    if (r.ops !== undefined) patch.last_ops = r.ops;
    if (r.pack_like !== undefined) patch.last_pack_like = r.pack_like;
    if (r.captured) { patch.last_captured_at = nowIso; if (r.pack_id) patch.last_pack_id = r.pack_id; }
    const { data, error } = await db.from("panini_pack_pages").update(patch).eq("url", r.url).select("url");
    if (error) { errors.push(`pack_pages walked: ${error.message}`); break; }
    walkedWritten += data?.length ?? 0;
  }
  written += walkedWritten;
  extra.pack_pages_walked = results.length;
  extra.pack_pages_captured = results.filter((r) => r.captured).length;
  extra.pack_pages_walk_written = walkedWritten;
  return { written, errors, extra };
}

// PACK DROPS (2026-11-08, migration 20261108221500): Panini's own release dates, from the store `packs`
// and `packsTimeline` queries the runner captured (lib/panini/pack-drops.ts). Upsert by pack id;
// last_seen_at stamps each read so a pack Panini stops listing ages visibly instead of vanishing.
async function upsertPackDrops(payload: unknown, nowIso: string): Promise<{ offered: number; written: number; error: string | null }> {
  const rows = normalizePaniniPackDrops(payload);
  if (!rows.length) return { offered: 0, written: 0, error: null };
  const { data, error } = await (supabaseAdmin as any)
    .from("panini_pack_drops")
    .upsert(rows.map((r) => ({ ...r, last_seen_at: nowIso })), { onConflict: "pack_id" })
    .select("pack_id");
  return { offered: rows.length, written: error ? 0 : (data?.length ?? 0), error: error ? error.message : null };
}

// CRAFTING (2026-12-24): Panini's burn events (scripts/panini-crafting.mjs → lib/panini/crafting.ts). The previous read is
// loaded FIRST: the points a card pays are measured from the two, and a read that measures nothing keeps the last rate.
async function upsertCrafting(payload: unknown, nowIso: string): Promise<{ offered: number; written: number; rejected: number; measured: number; error: string | null }> {
  const { rows, rejected } = parseCraftingPayload(payload);
  const out = { offered: rows.length, written: 0, rejected, measured: 0, error: null as string | null };
  if (!rows.length) return out;
  const db = supabaseAdmin as any;
  const before = await db.from("panini_crafting_events").select("cid,craft_type,burn_count,points_paid,points_per_card,points_measured_at").order("cid").order("craft_type").limit(1000);
  if (before.error) return { ...out, error: `previous read: ${before.error.message}` };
  const prev = new Map<string, any>((before.data ?? []).map((r: any) => [`${r.cid}|${r.craft_type}`, r]));
  const put = await db.from("panini_crafting_events")
    .upsert(rows.map((r) => {
      const p = prev.get(`${r.cid}|${r.craft_type}`);
      const rate = measuredPointsPerCard(p, r);
      if (rate !== null) out.measured++;
      return { ...r, points_per_card: rate ?? p?.points_per_card ?? null, points_measured_at: rate !== null ? nowIso : p?.points_measured_at ?? null, last_seen_at: nowIso };
    }), { onConflict: "cid,craft_type" })
    .select("cid");
  if (put.error) return { ...out, error: put.error.message };
  return { ...out, written: put.data?.length ?? 0 };
}

// CHALLENGES (2026-12-24, migration 20261224202243): Panini's live collecting challenges (scripts/panini-challenges.mjs
// → lib/panini/challenges.ts). The card list is replaced only when this read returned it whole: cards first written,
// then the ones no longer asked for removed, then cards_read_at stamped, so a half-finished write is never "read".
async function upsertChallenges(payload: unknown, nowIso: string): Promise<{ offered: number; written: number; cards: number; rejected: number; without_cards: number; error: string | null }> {
  const { rows, rejected } = parseChallengePayload(payload);
  const out = { offered: rows.length, written: 0, cards: 0, rejected, without_cards: rows.filter((r) => !r.cards).length, error: null as string | null };
  if (!rows.length) return out;
  const db = supabaseAdmin as any;
  const head = await db.from("panini_challenges")
    .upsert(rows.map(({ cards: _cards, ...r }) => ({ ...r, last_seen_at: nowIso })), { onConflict: "challenge_id" })
    .select("challenge_id");
  if (head.error) return { ...out, error: head.error.message };
  out.written = head.data?.length ?? 0;
  for (const r of rows) {
    if (!r.cards) continue;
    const put = await db.from("panini_challenge_cards")
      .upsert(r.cards.map((psku, i) => ({ challenge_id: r.challenge_id, psku, position: i + 1 })), { onConflict: "challenge_id,psku" })
      .select("psku");
    if (put.error) return { ...out, error: `cards ${r.challenge_id}: ${put.error.message}` };
    out.cards += put.data?.length ?? 0;
    const drop = await db.from("panini_challenge_cards").delete().eq("challenge_id", r.challenge_id).not("psku", "in", `(${r.cards.join(",")})`);
    if (drop.error) return { ...out, error: `old cards ${r.challenge_id}: ${drop.error.message}` };
    const stamp = await db.from("panini_challenges").update({ cards_read_at: nowIso }).eq("challenge_id", r.challenge_id);
    if (stamp.error) return { ...out, error: `stamp ${r.challenge_id}: ${stamp.error.message}` };
  }
  return out;
}

async function logRun(startedAtIso: string, found: number, written: number, ok: boolean, error: string | null, extra: any, pipeline: string = PIPELINE) {
  try {
    await (supabaseAdmin as any).rpc("log_pipeline_run", {
      p_pipeline: pipeline, p_started_at: startedAtIso, p_rows_found: found, p_rows_written: written, p_rows_skipped: 0,
      p_ok: ok, p_error: error, p_collection_slug: "panini_blockchain", p_cursor_before: null, p_cursor_after: null, p_extra: extra,
    });
  } catch (e) { console.log(`[${PIPELINE}] log failed: ${e instanceof Error ? e.message : String(e)}`); }
}

export async function POST(req: NextRequest) {
  // Accept either the INGEST or CRON secret (same dual-token posture as proxy.ts) so the
  // residential runner works whichever value the operator has on hand.
  const auth = req.headers.get("authorization") || "";
  const ingest = process.env.INGEST_SECRET_TOKEN;
  const cron = process.env.CRON_SECRET;
  const ok = (ingest && bearerMatches(auth, "INGEST_SECRET_TOKEN")) || (cron && bearerMatches(auth, "CRON_SECRET"));
  if (!ok) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const startedAtIso = new Date().toISOString();
  let body: any = {};
  try { body = await req.json(); } catch {}
  const cards: any[] = Array.isArray(body.cards) ? body.cards : [];
  const packs: any[] = Array.isArray(body.packs) ? body.packs : [];
  const serials: any[] = Array.isArray(body.serials) ? body.serials : [];
  const sales: any[] = Array.isArray(body.sales) ? body.sales : [];
  // Multi-product discovery (2026-09-28): the setIds each sport's grid served, and the pack pages
  // the walk found or visited. Both are registry upkeep, not ingested rows, so they stay out of
  // `found` — same reasoning as `enum` below.
  const products: any[] = Array.isArray(body.products) ? body.products : [];
  const packPages: any[] = Array.isArray(body.pack_pages) ? body.pack_pages : [];
  const found = cards.length + packs.length + serials.length + sales.length;
  // Per-walk enumeration telemetry (2026-08-15). The runner posts this ONCE per walk, before the
  // per-card walk, and it is the only DB-visible record of how much of the grid was enumerated.
  // Kept out of `found` deliberately: it describes the walk, it is not a row that was ingested,
  // and counting it would inflate rows_found on a payload that wrote nothing.
  const enumStats = body.enum && typeof body.enum === "object" && !Array.isArray(body.enum) ? body.enum : null;
  // The marker lands under PIPELINE_ENUM whether or not this payload also carries rows, so there
  // is exactly ONE place to query walk enumeration. Attaching it to the ingest row instead when
  // rows happen to be present would split the same telemetry across two pipelines, and a later
  // reader would have to know to union them.
  if (enumStats) await logRun(startedAtIso, 0, 0, true, null, { enum: enumStats }, PIPELINE_ENUM);
  // Registry upkeep runs inline (two small writes) and reports under PIPELINE_ENUM, the walk's
  // telemetry pipeline — a discovery payload is not an ingest tick and must not refresh
  // `panini-ingest`'s liveness arm (see PIPELINE_ENUM above).
  // Runner watchdog report (2026-10-03, scripts/panini-stall-watchdog.mjs). "stall" = the runner
  // hung (ticks on time, no progress) and is exiting: a failed walk, so ok=false with the phase it
  // hung in. "slept" = the PC's clock jumped mid-run; the walk carries on, so it is recorded, not
  // failed. Without this the two are indistinguishable from here — both are just silence.
  const stall = parseStall(body.stall);
  if (stall) {
    const where = `phase=${stall.phase}${stall.detail ? ` (${stall.detail})` : ""}`;
    await logRun(startedAtIso, 0, 0, stall.kind !== "stall",
      stall.kind === "stall" ? `runner hung: no progress for ${stall.minutes} min in ${where}; exited` : null,
      { stall }, PIPELINE_ENUM);
  }
  if (products.length || packPages.length) {
    const reg = await upsertRegistry(products, packPages, startedAtIso);
    await logRun(startedAtIso, products.length + packPages.length, reg.written, reg.errors.length === 0,
      reg.errors.length ? reg.errors.join(" | ") : null, { registry: reg.extra }, PIPELINE_ENUM);
  }
  // PRODUCT NAMES from collectors' collections (2026-10-04, lib/chains/panini/product-names.ts). The
  // collector walk tallies (set id, collection name) over the cards it read inside each collection.
  // Only an unambiguous name is taken, and only into a NULL name — never over one already set.
  const packDropsBody = body.pack_drops && typeof body.pack_drops === "object" && !Array.isArray(body.pack_drops) ? body.pack_drops : null;
  if (packDropsBody) {
    const pd = await upsertPackDrops(packDropsBody, startedAtIso);
    await logRun(startedAtIso, pd.offered, pd.written, pd.error === null && pd.written === pd.offered, pd.error,
      { pack_drops: { offered: pd.offered, written: pd.written, store: Array.isArray(packDropsBody.store) ? packDropsBody.store.length : 0, timeline: Array.isArray(packDropsBody.timeline) ? packDropsBody.timeline.length : 0 } }, PIPELINE_ENUM);
  }
  const challengesBody = body.challenges && typeof body.challenges === "object" && !Array.isArray(body.challenges) ? body.challenges : null;
  if (challengesBody) {
    const cr = await upsertChallenges(challengesBody, startedAtIso);
    const listed = Number(challengesBody.listed) || 0;
    // A walk that opened the list and read nothing is a failed read, not "Panini runs no challenges".
    const walkError = typeof challengesBody.error === "string" ? challengesBody.error.slice(0, 200) : listed > 0 && cr.offered === 0 ? "listed but none read" : null;
    const error = cr.error ?? walkError;
    await logRun(startedAtIso, cr.offered, cr.written, error === null && cr.written === cr.offered, error,
      { challenges: { listed, offered: cr.offered, written: cr.written, cards: cr.cards, rejected: cr.rejected, without_cards: cr.without_cards, unread: Number(challengesBody.unread) || 0, complete: challengesBody.complete === true } }, PIPELINE_ENUM);
  }
  const craftingBody = body.crafting && typeof body.crafting === "object" && !Array.isArray(body.crafting) ? body.crafting : null;
  if (craftingBody) {
    const cr = await upsertCrafting(craftingBody, startedAtIso);
    // The page always lists events (23 on 12-24): none seen is a page that did not answer, not "crafting is over".
    const walkError = typeof craftingBody.error === "string" ? craftingBody.error.slice(0, 200) : cr.offered === 0 ? "no crafting event read" : null;
    const error = cr.error ?? walkError;
    await logRun(startedAtIso, cr.offered, cr.written, error === null && cr.written === cr.offered, error,
      { crafting: { seen: Number(craftingBody.seen) || 0, offered: cr.offered, written: cr.written, rejected: cr.rejected, with_points: Number(craftingBody.with_points) || 0, measured: cr.measured } }, PIPELINE_ENUM);
  }
  const nameObs = parseProductNameObservations(body.product_names);
  if (nameObs.length) {
    const { named, ambiguous } = decideProductNames(nameObs);
    const res = await nameProducts(named);
    await logRun(startedAtIso, named.length, res.written.length, res.error === null, res.error,
      { product_names: { offered: nameObs.length, decided: named.length, ambiguous: ambiguous.length, named: res.written, not_updated: res.notUpdated } }, PIPELINE_ENUM);
  }
  if (!found) {
    if (enumStats || stall || nameObs.length || products.length || packPages.length || packDropsBody || challengesBody || craftingBody) return NextResponse.json({ accepted: true, logged: "discovery" }, { status: 202 });
    await logRun(startedAtIso, 0, 0, true, null, { skip: "empty" });
    return NextResponse.json({ accepted: false, skipped: "empty" }, { status: 202 });
  }

  after(async () => {
    // ⚠ THE INVOCATION MARKER, and this route is the fleet's worst remaining
    // margin: max(duration_ms) is 40,097 ms against a 60,000 ms wall — 67% —
    // over 3,501 runs in the 73 h `pipeline_runs` retains (measured 2026-09-02).
    // `try/catch` cannot catch a `maxDuration` kill, so without this row a tick
    // that crosses the wall is indistinguishable from the residential runner
    // never posting. ⚠ And the recorded 40 s max is CENSORED BY CONSTRUCTION: a
    // tick that crossed 60 s wrote nothing, so it is absent from the
    // distribution rather than at the top of it.
    //
    // Written INSIDE after(), not above it: the pre-`after` section is body
    // parsing only, and the empty-payload path returns early with its own
    // terminal row — a marker there would be an invocation that did no work.
    await writeInvocationHeartbeat({
      pipeline: PIPELINE,
      startedAtMs: Date.parse(startedAtIso),
      extra: { found, cards: cards.length, packs: packs.length, serials: serials.length, sales: sales.length },
    });
    let written = 0;
    // A failed WRITE must not render as a successful run (R120). These carried the
    // first error of each batch out to the pipeline_runs row: before 2026-09-20 a
    // rejected editions upsert was console.log-ged and the run still reported
    // ok=true, which is how a PK rewrite blocked by an FK ran unseen for 66 days
    // while silently discarding ~5% of the day's edition-walk records.
    let editionsError: string | null = null;
    let serialsError: string | null = null;
    let salesError: string | null = null;
    let salesErrors = 0;
    let fmvError: string | null = null;
    let fmvWritten = 0;
    let packsError: string | null = null;
    let productsError: string | null = null;
    let packIdMapError: string | null = null;
    // Sku-keyed rows superseded by a row under Panini's numeric pack id (see ONE PRODUCT, ONE ROW).
    let packsRetired = 0;
    let packsRetireError: string | null = null;
    try {
      const nowIso = new Date().toISOString();
      // PRODUCT GATE (see MULTI-PRODUCT above). Resolve which setIds may be written, and the
      // pack-name -> setId map, once per batch.
      const prod = await readProducts();
      productsError = prod.error;
      const admitted = new Set<number>(prod.error ? [PANINI_LEGACY_SET_ID] : prod.rows.filter((r) => r.walk_cards).map((r) => Number(r.set_id)));
      const setIdByName = new Map<string, number>();
      for (const r of prod.rows) if (r.name) setIdByName.set(r.name.trim().toLowerCase(), Number(r.set_id));
      const skippedBySet: Record<string, number> = {};
      const admit = (key: unknown) => {
        const sid = pskuSetId(key);
        if (sid !== null && admitted.has(sid)) return true;
        const k = sid === null ? "unparsed" : String(sid);
        skippedBySet[k] = (skippedBySet[k] || 0) + 1;
        return false;
      };
      const cardsIn = cards.filter((c) => admit(c?.psku ?? c?.sku));
      const serialsIn = serials.filter((s) => admit(s?.psku ?? s?.sku ?? s?.url_key));
      const salesIn = sales.filter((s) => admit(s?.url_key ?? s?.sku));
      // editions (dedup by external_id within the batch)
      const byKey = new Map<string, any>();
      for (const c of cardsIn) { const r = toEditionRow(c, nowIso); if (r.external_id) byKey.set(r.external_id, r); }
      // One upsert per row SHAPE (2026-11-22). A row carries `nation` only when this payload saw the
      // card's team (grid passes only); a bulk upsert sends the union of keys and writes NULL where a
      // row lacks one, so a mixed batch would erase stored teams — the defect toEditionRow documents.
      const editionRows = editionUpsertBatches([...byKey.values()], CHUNK);
      for (const batch of editionRows) {
        const { data, error } = await (supabaseAdmin as any).from("panini_editions").upsert(batch, { onConflict: "external_id,collection_id" }).select("id");
        if (error) { editionsError = editionsError ?? error.message; console.log(`[${PIPELINE}] editions upsert: ${error.message}`); } else written += data?.length ?? 0;
      }
      // pack state. R120 second pass: this was the last write in the function with NO error
      // binding at all — `await …upsert(...)` with nothing destructured, so the failure was
      // unreadable by construction rather than merely unlogged, and `packs` published
      // packs.length (rows OFFERED) beside three counts that had just been made honest.
      let packsWritten = 0;
      if (packs.length) {
        // product_set_id from the registry by the pack's published product name. When the registry
        // read FAILED the key is dropped from the row rather than written null: a null would flip a
        // modeled pack (WC 1038/1039) to "not modeled" on the strength of a read error.
        // ONE PRODUCT, ONE ROW. The same pack can be captured from a marketplace-details subpack
        // page (id = the numeric pack id in its URL, e.g. 1038) and from a /pack-<name>.html page
        // (no numeric id -> pack_sku). Without this a second row would appear on the Packs tab for
        // the same product. An existing row with the same raw.pack_sku keeps its id.
        const idBySku = new Map<string, string>();
        // Non-numeric (sku-keyed) rows whose raw carries Panini's numeric pack id: pack id -> row ids.
        const skuRowsByPackId = new Map<string, string[]>();
        // Panini's PRIMARY (drop) price, stored per row. Only a drop page's packDetails carries it;
        // every marketplace-only capture sends null, which erased it (2026-11-22: 1055 $150, 1056 $30,
        // 1065 $10 all lost). It is fixed per pack, so a null carries the stored value forward.
        const storedPrice = new Map<string, number>();
        {
          const { data: ex, error: exErr } = await (supabaseAdmin as any).from("panini_pack_state").select("id,pack_sku:raw->>pack_sku,pack_id:raw->>pack_id,price_usd");
          if (exErr) { packIdMapError = exErr.message; console.log(`[${PIPELINE}] pack id map read: ${exErr.message}`); }
          for (const e of (ex ?? []) as { id: string; pack_sku: string | null; pack_id?: string | null; price_usd?: unknown }[]) {
            if (e.pack_sku) idBySku.set(String(e.pack_sku), String(e.id));
            const pp = Number(e.price_usd);
            if (e.price_usd != null && Number.isFinite(pp) && pp > 0) storedPrice.set(String(e.id), pp);
            const pid = e.pack_id == null ? "" : String(e.pack_id);
            if (/^[0-9]+$/.test(pid) && !/^[0-9]+$/.test(String(e.id))) skuRowsByPackId.set(pid, [...(skuRowsByPackId.get(pid) ?? []), String(e.id)]);
          }
        }
        const packRowsAll = packs.map((p) => {
          const name = typeof p?.collection_name === "string" ? p.collection_name.trim().toLowerCase() : "";
          const row: Record<string, unknown> = toPackRow(p, nowIso, setIdByName.get(name) ?? null);
          if (prod.error) delete row.product_set_id;
          const existing = typeof p?.pack_sku === "string" ? idBySku.get(p.pack_sku) : undefined;
          // A row already keyed by Panini's NUMERIC pack id is never re-keyed onto an existing
          // sku-keyed row (2026-11-22, NWSL #1065: the stale sku row would otherwise capture it forever).
          if (existing && existing !== row.id && !/^[0-9]+$/.test(String(row.id))) row.id = existing;
          return row;
        });
        // One row per id: an upsert may not touch the same row twice. Captures of one pack are MERGED
        // per field (a null never overwrites), so a drop page's price and the marketplace's floor both land.
        const packRows = mergePackRowsById(packRowsAll);
        for (const r of packRows) {
          // Id-map read failed: the stored price is unknown, so drop the key from EVERY row (a bulk
          // upsert writes NULL for a key any row carries) and the column is left untouched.
          if (packIdMapError) { delete r.price_usd; continue; }
          if (r.price_usd == null) {
            const id = String(r.id);
            const carried = storedPrice.get(id) ?? (skuRowsByPackId.get(id) ?? []).map((s) => storedPrice.get(s)).find((v) => v != null);
            if (carried != null) r.price_usd = carried;
          }
        }
        const { data, error } = await (supabaseAdmin as any).from("panini_pack_state").upsert(packRows, { onConflict: "id" }).select("id");
        if (error) { packsError = error.message; console.log(`[${PIPELINE}] pack state upsert: ${error.message}`); } else packsWritten += data?.length ?? 0;
        // Retire a sku-keyed row ONLY once its pack's numeric-id row has just been WRITTEN this batch
        // (2026-11-22, NWSL #1065: '850176BC-NWSL-PZM-BLK-1' beside '1065'). Never on a failed or
        // partial upsert — the old row is then the only copy. The count is rows actually DELETED.
        const writtenIds = new Set(((data ?? []) as { id: unknown }[]).map((r) => String(r.id)));
        const stale = error ? [] : [...writtenIds].flatMap((id) => skuRowsByPackId.get(id) ?? []).filter((id) => !writtenIds.has(id));
        if (stale.length) {
          const del = await (supabaseAdmin as any).from("panini_pack_state").delete().in("id", stale).select("id");
          if (del.error) { packsRetireError = del.error.message; console.log(`[${PIPELINE}] retire sku-keyed pack rows: ${del.error.message}`); }
          else packsRetired = del.data?.length ?? 0;
        }
      }
      // serials -> panini_card_serials (dedup by sku within the batch; upsert on sku)
      let serialsWritten = 0;
      if (serialsIn.length) {
        const bySku = new Map<string, any>();
        for (const sp of serialsIn) { const r = toSerialRow(sp, nowIso); if (r.sku && r.edition_external_id) bySku.set(r.sku, r); }
        const serialRows = [...bySku.values()];
        for (let i = 0; i < serialRows.length; i += CHUNK) {
          const { data, error } = await (supabaseAdmin as any).from("panini_card_serials").upsert(serialRows.slice(i, i + CHUNK), { onConflict: "sku" }).select("id");
          if (error) { serialsError = serialsError ?? error.message; console.log(`[${PIPELINE}] serials upsert: ${error.message}`); } else serialsWritten += data?.length ?? 0;
        }
      }
      // sales -> realized prices onto EXISTING serial rows (nftSalesData; see ingest-normalize).
      // UPDATE, never upsert: a sale record carries no edition_external_id/collection_id, so an
      // upsert on an unknown sku would fail the NOT NULLs (or worse, half-create a serial row).
      // A miss therefore means "we have not walked that serial yet", which sales_missed reports.
      // The function also leaves alone a row that already holds the sale (sales_unchanged), and never walks a stored
      // price BACKWARDS (sales_stale): nftSalesData pagination depth is unmeasured, so an older page must not overwrite
      // a newer sale. That guard holds for a strict ISO-UTC stamp; any other stamp writes unconditionally.
      let salesApplied = 0, salesMissed = 0, salesUnchanged = 0, salesStale = 0;
      const latestSales = [...latestSalesBySku(salesIn).values()];
      for (let i = 0; i < latestSales.length; i += SALES_CHUNK) {
        const slice = latestSales.slice(i, i + SALES_CHUNK);
        const { data, error } = await (supabaseAdmin as any).rpc("panini_apply_last_sales", {
          p_sales: slice.map((s) => ({ sku: s.sku, amount_usd: s.amount_usd, sold_at: s.sold_at || null, guard: isStrictIsoUtc(s.sold_at) })),
        });
        const d = (data ?? null) as Record<string, unknown> | null;
        if (error || !d || typeof d.written !== "number") {
          salesErrors += slice.length;
          salesError = salesError ?? (error?.message ?? "panini_apply_last_sales returned no write count");
          console.log(`[${PIPELINE}] sale updates: ${error?.message ?? "no write count"}`);
          continue;
        }
        salesApplied += d.written;
        salesMissed += Number(d.missed) || 0;
        salesUnchanged += Number(d.unchanged) || 0;
        salesStale += Number(d.stale) || 0;
        const badStamp = Number(d.bad_stamp) || 0;
        if (badStamp) { salesErrors += badStamp; salesError = salesError ?? `${badStamp} sale(s) with an unreadable date`; }
      }
      // sales -> panini_sales, EVERY record (2026-09-28, migration 20260929020655). The block above
      // keeps only the newest sale per card; this keeps the history — the Top-20 and Recent-20 lists
      // the runner reads per edition — deduplicated on (sku, sold_at). Records the runner tagged
      // with the list they came from (`__list`, `__page_size`) also move each edition's coverage
      // (panini_sales_reads.complete_since). Counts are what the RPC says it WROTE.
      let salesHistNew = 0, salesHistRefreshed = 0, salesHistReads = 0, salesHistGaps = 0, salesHistValid = 0;
      let salesHistError: string | null = null;
      // Keys panini_sales_ingest will refuse with no error (2026-11-22: every Moonbirds sale was dropped
      // this way). Counted here so the Sentinel's Panini arm can see a new key shape within a day.
      const salesHistUnrecognised = unrecognisedSaleKeys(salesIn);
      // 2026-11-27: panini_sales_ingest also takes an edition from the serial catalog for a key no shape
      // knows (20261127232143), and returns what it actually DROPPED (`unrecognised`). When every chunk
      // reports that, it is the count — the TypeScript shapes above would over-count catalog-known keys.
      let rpcUnrecognised = 0;
      let rpcUnrecognisedAll = true;
      const rpcUnrecognisedSample: string[] = [];
      for (let i = 0; i < salesIn.length; i += SALES_HISTORY_CHUNK) {
        const { data, error } = await (supabaseAdmin as any).rpc("panini_sales_ingest", { p_records: salesIn.slice(i, i + SALES_HISTORY_CHUNK) });
        const d = (data ?? null) as Record<string, unknown> | null;
        if (error || !d || typeof d.stored_new !== "number") {
          salesHistError = salesHistError ?? (error?.message ?? "panini_sales_ingest returned no write count");
          console.log(`[${PIPELINE}] sales history: ${salesHistError}`);
          rpcUnrecognisedAll = false;
          continue;
        }
        if (typeof d.unrecognised === "number") {
          rpcUnrecognised += d.unrecognised;
          if (Array.isArray(d.unrecognised_sample)) {
            for (const k of d.unrecognised_sample) if (rpcUnrecognisedSample.length < 3) rpcUnrecognisedSample.push(String(k));
          }
        } else {
          rpcUnrecognisedAll = false;
        }
        salesHistNew += Number(d.stored_new) || 0;
        salesHistRefreshed += Number(d.refreshed) || 0;
        salesHistReads += Number(d.recent_reads) || 0;
        salesHistGaps += Number(d.gaps_now) || 0;
        salesHistValid += Number(d.valid) || 0;
      }
      // fmv snapshots (delete-then-insert per edition; daily history intentional).
      // R120: `fmv` used to report fmvRows.length — rows OFFERED, reported under a name that
      // reads as rows written — and NEITHER the delete nor the insert had its error read at all.
      // `edition_id` is the same upstream sku that keys panini_editions, so these writes sit
      // behind the same FK that was aborting the editions upsert; a count that cannot go down
      // when the write fails is not a measurement. `fmv` is now WRITTEN, `fmv_offered` is the
      // batch size, and their disagreement is itself readable.
      // FMV ENGINE (2026-09-24): panini-1.1.0 prices from the edition's own RECENT realized sales
      // (panini_recent_sales_fmv; see toFmvRowV11 for the measured case), so this block now runs AFTER
      // the sales writes above — this batch's sales count. PANINI_FMV_ENGINE=1.0 reverts to the
      // lifetime-average toFmvRow. If the recent-sales read fails the batch falls back to 1.0.0 rows,
      // which say so in algo_version, AND the run reports fmv_recent_error (ok=false): a silent
      // engine downgrade is exactly the failure a reader of these prices could not see.
      // FMV ENGINE 1.2 (2026-09-30, Trevor approved): the LOW tier (sales exist, none in 30 d) prices
      // at the median of the edition's last <=3 sales at ANY age (panini_last_sales_fmv), read only
      // for editions the 30-day read did not price. PANINI_FMV_ENGINE=1.1 or =1.0 are kill switches.
      // A failed last-sales read falls back to 1.1.0 rows (which say so) AND fails the run.
      // FMV ENGINE 1.3 (2026-10-15, Trevor: "Do what makes sense"): 1.2's prices, with the LABEL re-graded
      // from the spread of the edition's last <=3 sales (panini_sales_spread; see toFmvRowV13 for the
      // measured case). Read for EVERY edition in the batch. PANINI_FMV_ENGINE=1.2 is its kill switch; a
      // failed spread read falls back to 1.2.0 rows (which say so) AND fails the run.
      // FMV ENGINE 1.3.1 (2026-10-19, Trevor: "Keep going"): 1.3's rows with a SPIKE GUARD — a thin
      // 30-day window (1–2 sales) priced >= 5x the median of the edition's >= 3 sales from before it
      // (panini_prior_sales_median) prices at that median, LOW (see toFmvRowV131). Read only for the
      // editions whose recent n is 1–2. PANINI_FMV_ENGINE=1.3 is its kill switch; a failed prior read
      // falls back to 1.3.0 rows (which say so) AND fails the run.
      // FMV ENGINE 1.4.0 (2026-10-24, decided 10-19): 1.3.1's rules with the 30-day recent read taken from
      // the recorded SALES FEED (panini_recent_sales_fmv_v2 over panini_sales) instead of the per-serial
      // last-sale columns (see toFmvRowV14 for the gate). Every other read is unchanged. PANINI_FMV_ENGINE=1.3.1
      // is its kill switch (old read, 1.3.1 rows); a failed v2 read falls back to 1.0.0 rows (which say so)
      // AND fails the run, exactly as a failed serials read always has.
      const FMV_ENGINE = process.env.PANINI_FMV_ENGINE === "1.0" ? "1.0" : process.env.PANINI_FMV_ENGINE === "1.1" ? "1.1" : process.env.PANINI_FMV_ENGINE === "1.2" ? "1.2" : process.env.PANINI_FMV_ENGINE === "1.3" ? "1.3" : process.env.PANINI_FMV_ENGINE === "1.3.1" ? "1.3.1" : process.env.PANINI_FMV_ENGINE === "1.4.0" ? "1.4.0" : process.env.PANINI_FMV_ENGINE === "1.4.2" ? "1.4.2" : "1.5.0";
      // FMV ENGINE 1.4.2 (2026-11-09): 1.4.0 + HIGH needs ≥ 3 sales in the 30-day feed, else MEDIUM (see
      // toFmvRowV142 for the measured case). Prices unchanged. PANINI_FMV_ENGINE=1.4.0 is its kill switch.
      // FMV ENGINE 1.5.0 (2026-12-29): 1.4.2 + a MEDIUM price of $5 or more × 0.75 (see toFmvRowV15 for the measured
      // case). Same reads. PANINI_FMV_ENGINE=1.4.2 is its kill switch.
      const V14_FAMILY = FMV_ENGINE === "1.4.0" || FMV_ENGINE === "1.4.2" || FMV_ENGINE === "1.5.0";
      const RECENT_FN = V14_FAMILY ? "panini_recent_sales_fmv_v2" : "panini_recent_sales_fmv";
      let fmvRecentError: string | null = null;
      let fmvLastError: string | null = null;
      let fmvSpreadError: string | null = null;
      let fmvPriorError: string | null = null;
      const priorByEdition = new Map<string, { prior_median_usd: number; n_prior: number }>();
      const spreadByEdition = new Map<string, { n_sales: number; min_usd: number; max_usd: number }>();
      const recentByEdition = new Map<string, { fmv_usd: number; n_recent: number }>();
      const lastByEdition = new Map<string, { fmv_usd: number; n_sales: number }>();
      if (FMV_ENGINE !== "1.0" && cardsIn.length) {
        const ids = [...new Set(cardsIn.map((c) => String(c?.sku ?? c?.psku ?? "")).filter(Boolean))];
        const { data: rec, error: recErr } = await (supabaseAdmin as unknown as RecentFmvRpc).rpc(RECENT_FN, { p_edition_ids: ids });
        if (recErr) { fmvRecentError = recErr.message ?? String(recErr); console.log(`[${PIPELINE}] recent-sales fmv: ${fmvRecentError}`); }
        else for (const r of rec ?? []) recentByEdition.set(String(r.edition_id), { fmv_usd: Number(r.fmv_usd), n_recent: Number(r.n_recent) });
        const lowIds = ids.filter((id) => !recentByEdition.has(id));
        if ((FMV_ENGINE === "1.2" || FMV_ENGINE === "1.3" || FMV_ENGINE === "1.3.1" || V14_FAMILY) && !fmvRecentError && lowIds.length) {
          const { data: last, error: lastErr } = await (supabaseAdmin as unknown as LastFmvRpc).rpc("panini_last_sales_fmv", { p_edition_ids: lowIds });
          if (lastErr) { fmvLastError = lastErr.message ?? String(lastErr); console.log(`[${PIPELINE}] last-sales fmv: ${fmvLastError}`); }
          else for (const r of last ?? []) lastByEdition.set(String(r.edition_id), { fmv_usd: Number(r.fmv_usd), n_sales: Number(r.n_sales) });
        }
      }
      if ((FMV_ENGINE === "1.3" || FMV_ENGINE === "1.3.1" || V14_FAMILY) && cardsIn.length && !fmvRecentError && !fmvLastError) {
        const ids = [...new Set(cardsIn.map((c) => String(c?.sku ?? c?.psku ?? "")).filter(Boolean))];
        const { data: sp, error: spErr } = await (supabaseAdmin as unknown as SpreadRpc).rpc("panini_sales_spread", { p_edition_ids: ids });
        if (spErr) { fmvSpreadError = spErr.message ?? String(spErr); console.log(`[${PIPELINE}] sales spread: ${fmvSpreadError}`); }
        else for (const r of sp ?? []) spreadByEdition.set(String(r.edition_id), { n_sales: Number(r.n_sales), min_usd: Number(r.min_usd), max_usd: Number(r.max_usd) });
      }
      if ((FMV_ENGINE === "1.3.1" || V14_FAMILY) && !fmvRecentError && !fmvLastError && !fmvSpreadError) {
        const thinIds = [...recentByEdition].filter(([, r]) => r.n_recent === 1 || r.n_recent === 2).map(([id]) => id);
        if (thinIds.length) {
          const { data: pr, error: prErr } = await (supabaseAdmin as unknown as PriorRpc).rpc("panini_prior_sales_median", { p_edition_ids: thinIds });
          if (prErr) { fmvPriorError = prErr.message ?? String(prErr); console.log(`[${PIPELINE}] prior-sales median: ${fmvPriorError}`); }
          else for (const r of pr ?? []) priorByEdition.set(String(r.edition_id), { prior_median_usd: Number(r.prior_median_usd), n_prior: Number(r.n_prior) });
        }
      }
      const useV11 = FMV_ENGINE !== "1.0" && !fmvRecentError;
      const useV12 = useV11 && (FMV_ENGINE === "1.2" || FMV_ENGINE === "1.3" || FMV_ENGINE === "1.3.1" || V14_FAMILY) && !fmvLastError;
      const useV13 = useV12 && (FMV_ENGINE === "1.3" || FMV_ENGINE === "1.3.1" || V14_FAMILY) && !fmvSpreadError;
      const useV131 = useV13 && (FMV_ENGINE === "1.3.1" || V14_FAMILY) && !fmvPriorError;
      // 1.4.0 differs from 1.3.1 only by WHICH recent read fed the rows, so it is true exactly when that
      // read (RECENT_FN = …_v2) succeeded and every later read did too.
      const useV14 = useV131 && V14_FAMILY;
      const useV142 = useV14 && FMV_ENGINE === "1.4.2";
      const useV15 = useV14 && FMV_ENGINE === "1.5.0";
      // ONE row per edition per batch (2026-09-30). A card can arrive twice in one walk batch (the
      // multi-product walk serves the same psku from the held queue AND the grid); each copy became
      // its own row with the same computed_at, which the supersede-delete (computed_at < nowIso)
      // cannot remove — 2 such duplicate pairs in panini_fmv_snapshots 09-29/30. Last copy wins,
      // matching the editions upsert's byKey above.
      const fmvRows = [...new Map((cardsIn
        .map((c) => {
          const k = String(c?.sku ?? c?.psku ?? "");
          if (useV15) return toFmvRowV15(c, nowIso, recentByEdition.get(k), lastByEdition.get(k), spreadByEdition.get(k), priorByEdition.get(k));
          if (useV142) return toFmvRowV142(c, nowIso, recentByEdition.get(k), lastByEdition.get(k), spreadByEdition.get(k), priorByEdition.get(k));
          if (useV14) return toFmvRowV14(c, nowIso, recentByEdition.get(k), lastByEdition.get(k), spreadByEdition.get(k), priorByEdition.get(k));
          if (useV131) return toFmvRowV131(c, nowIso, recentByEdition.get(k), lastByEdition.get(k), spreadByEdition.get(k), priorByEdition.get(k));
          if (useV13) return toFmvRowV13(c, nowIso, recentByEdition.get(k), lastByEdition.get(k), spreadByEdition.get(k));
          if (useV12) return toFmvRowV12(c, nowIso, recentByEdition.get(k), lastByEdition.get(k));
          return useV11 ? toFmvRowV11(c, nowIso, recentByEdition.get(k)) : toFmvRow(c, nowIso);
        })
        .filter(Boolean) as any[]).map((r) => [String(r.edition_id), r])).values()];
      // INSERT FIRST, then delete the SAME-DAY rows this insert supersedes (computed_at < nowIso; the
      // new rows carry computed_at = nowIso exactly). Until 2026-09-25 this was delete-then-insert,
      // and a batch whose insert failed ("TypeError: fetch failed", 6:36 AM PT) had already deleted
      // today's rows — two editions silently fell back to a 3-day-old panini-1.0.0 price. A failed
      // insert now deletes nothing. A failed delete leaves an OLDER same-day row beside the new one —
      // harmless to latest-per-edition readers. Only a later SAME-DAY walk of that edition removes it
      // (the delete is bounded to [today, nowIso)); otherwise it stays as history, and fmv_error says so.
      if (fmvRows.length) {
        for (let i = 0; i < fmvRows.length; i += CHUNK) {
          const chunk = fmvRows.slice(i, i + CHUNK);
          const { data, error } = await (supabaseAdmin as any).from("panini_fmv_snapshots").insert(chunk).select("id");
          if (error) { fmvError = fmvError ?? error.message; console.log(`[${PIPELINE}] fmv insert: ${error.message}`); continue; }
          fmvWritten += data?.length ?? 0;
          const ids = [...new Set(chunk.map((f) => f.edition_id))];
          const { error: delErr } = await (supabaseAdmin as any).from("panini_fmv_snapshots").delete().in("edition_id", ids).gte("computed_at", nowIso.slice(0, 10)).lt("computed_at", nowIso);
          if (delErr) { fmvError = fmvError ?? `delete: ${delErr.message}`; console.log(`[${PIPELINE}] fmv delete: ${delErr.message}`); }
        }
      }
      // ok is now DERIVED from whether the writes actually landed, never asserted.
      // Each count is paired with its own _error field so a zero is readable: 0 with a
      // null error is "nothing to write", 0 with an error is "the write was rejected".
      const writeErrors = [
        editionsError ? `editions: ${editionsError}` : null,
        serialsError ? `serials: ${serialsError}` : null,
        fmvError ? `fmv: ${fmvError}` : null,
        fmvRecentError ? `fmv_recent: ${fmvRecentError}` : null,
        fmvLastError ? `fmv_last: ${fmvLastError}` : null,
        fmvSpreadError ? `fmv_spread: ${fmvSpreadError}` : null,
        fmvPriorError ? `fmv_prior: ${fmvPriorError}` : null,
        packsError ? `packs: ${packsError}` : null,
        packsRetireError ? `packs_retire: ${packsRetireError}` : null,
        packIdMapError ? `pack id map (a pack seen under a new page may have written a duplicate row): ${packIdMapError}` : null,
        productsError ? `products (gate fell back to ${PANINI_LEGACY_SET_ID} only): ${productsError}` : null,
        salesError ? `sales: ${salesError}` : null,
        salesHistError ? `sales_history: ${salesHistError}` : null,
      ].filter(Boolean) as string[];
      await logRun(startedAtIso, found, written, writeErrors.length === 0, writeErrors.length ? writeErrors.join(" | ") : null, {
        editions: written, editions_error: editionsError,
        fmv: fmvWritten, fmv_offered: fmvRows.length, fmv_error: fmvError,
        fmv_engine: useV15 ? "panini-1.5.0" : useV142 ? "panini-1.4.2" : useV14 ? "panini-1.4.0" : useV131 ? "panini-1.3.1" : useV13 ? "panini-1.3.0" : useV12 ? "panini-1.2.0" : useV11 ? "panini-1.1.0" : "panini-1.0.0", fmv_recent_source: RECENT_FN, fmv_recent_error: fmvRecentError, fmv_recent_hits: recentByEdition.size,
        fmv_last_error: fmvLastError, fmv_last_hits: lastByEdition.size,
        fmv_spread_error: fmvSpreadError, fmv_spread_hits: spreadByEdition.size,
        fmv_prior_error: fmvPriorError, fmv_prior_hits: priorByEdition.size,
        packs: packsWritten, packs_offered: packs.length, packs_error: packsError,
        serials: serialsWritten, serials_error: serialsError,
        // Rows held back by the product gate, by setId: a non-empty map is a product the grid is
        // serving whose cards are not admitted yet (walk_cards=false), never a failure.
        packs_id_map_error: packIdMapError,
        packs_retired: packsRetired, packs_retire_error: packsRetireError,
        products_error: productsError, admitted_set_ids: [...admitted], skipped_by_set: skippedBySet,
        sales_seen: sales.length, sales_serials: latestSales.length, sales_applied: salesApplied,
        sales_unchanged: salesUnchanged, sales_stale: salesStale,
        sales_missed: salesMissed, sales_errors: salesErrors, sales_error: salesError,
        sales_history_valid: salesHistValid, sales_history_new: salesHistNew, sales_history_refreshed: salesHistRefreshed,
        sales_history_recent_reads: salesHistReads, sales_history_gaps: salesHistGaps, sales_history_error: salesHistError,
        // what panini_sales_ingest DROPPED when every chunk reported it; else the shape-only estimate
        sales_history_unrecognised_keys: rpcUnrecognisedAll ? rpcUnrecognised : salesHistUnrecognised.length,
        sales_history_unrecognised_sample: rpcUnrecognisedAll ? rpcUnrecognisedSample : salesHistUnrecognised.slice(0, 3),
        sales_history_unrecognised_source: rpcUnrecognisedAll ? "rpc" : "shapes",
      });
    } catch (e) {
      await logRun(startedAtIso, found, written, false, e instanceof Error ? e.message : String(e), {});
    }
  });
  return NextResponse.json({ accepted: true, cards: cards.length, packs: packs.length, serials: serials.length, sales: sales.length }, { status: 202 });
}

// ---------------------------------------------------------------------------------------------
// GET — the walk ORDER the residential runner should use. Added 2026-09-19 (Cowork cloud).
//
// WHY THIS EXISTS. scripts/ingest-panini-runner.mjs shuffled its enumerated psku list
// (Fisher-Yates) on every run and stopped at a 50-minute wall-clock budget, so each walk was an
// INDEPENDENT UNIFORM SAMPLE of the catalogue. That is a coupon-collector draw, and its tail is
// not a bug that fires — it is a set of editions that keep losing the lottery. Measured live
// 2026-09-19 with the pipeline at 2,103 runs / 0 failures over 72 h:
//
//   1,265 of 5,071 editions (24.9%) last walked 45+ days ago · p50 age 276 h · p90 1,384 h
//   only 1,671 (32.9%) walked at all in the last 7 days
//   ~1,300–2,000 edition-WRITES per day against ~686 DISTINCT editions — i.e. ~2–3x re-walk
//
// A green pipeline whose work silently never reaches a quarter of its population is this repo's
// documented silent-failure shape (docs/reference/known-issues.md), and it is why Panini coverage
// has fallen 37.9% -> 36.2% -> 35.3% trustworthy while nothing failed.
//
// THE FIX IS THE ORDER, NOT THE THROUGHPUT. Walking oldest-first spends the SAME budget on
// DISTINCT editions instead of re-drawing fresh ones, which turns an unbounded random tail into a
// bounded round-robin: at today's ~1,300–2,000 writes/day the whole catalogue is covered in ~3
// days. The shuffle's stated purpose — "if a run stalls partway, successive runs cover DIFFERENT
// subsets" — is something staleness order gives for free and strictly better: a stalled run
// leaves the STALEST editions un-walked, so the next run resumes exactly there.
//
// ⚠ The runner FALLS BACK to its old shuffle if this endpoint is unreachable. That is deliberate:
// degrading to today's behaviour is acceptable, degrading to a fixed enumeration order would be
// worse than what we have.
//
// ⚠ THIS RETURNS THE WHOLE CATALOGUE, AND THE FIRST VERSION RETURNING ONLY THE STALEST 1,000
// WAS WRONG IN A WAY THAT WOULD HAVE BLUNTED THE FIX IT SHIPPED FOR. The runner classifies an
// enumerated psku as a BRAND-NEW discovery when it is absent from this response, and walks those
// first (a card with no row has no price at all). With a truncated list, every edition that is in
// our catalogue but NOT among the stalest 1,000 — i.e. every RECENTLY WALKED one — reads as
// "brand new" and gets promoted to the FRONT of the queue. The grid surfaces the most actively
// listed cards, which are exactly the ones walked most recently, so that misclassification would
// have put hundreds of already-fresh editions ahead of the stale backlog. ⭐ The lesson: an
// "absent from the list" test is only as good as the list's COMPLETENESS, and a bound chosen for
// the reader's convenience silently redefines what absence means.
//
// PostgREST CLAMPS any .limit() above 1,000 with no error (known-issues #71), so completeness
// here requires paging — `fetchAllPaged` is the one place that workaround lives. `truncated` is
// forwarded rather than swallowed, and the runner degrades to a safe ordering when it is true.
// The two catalogue reads page 1,000 rows at a time up to this many pages. It was 20 (20k rows)
// until 2026-10-09: panini_editions passed 20,000 on 10-06 (22,110 on 10-09), so every run since
// served `truncated: true, complete: false` — the runner stopped promoting new grid discoveries
// and bootstrap was disabled, while the route logged "hit maxPages=20" as an error each run.
// 100k rows is ~4.5x today's catalogue at ~100 ms a page; `truncated` still reports honestly
// if the catalogue ever outgrows it.
const WALK_ORDER_MAX_PAGES = 100

export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization") || "";
  const ingest = process.env.INGEST_SECRET_TOKEN;
  const cron = process.env.CRON_SECRET;
  const authed = (ingest && bearerMatches(auth, "INGEST_SECRET_TOKEN")) || (cron && bearerMatches(auth, "CRON_SECRET"));
  if (!authed) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const sp = new URL(req.url).searchParams;
  // Optional trim for a probe (`?limit=5`). Omitted = the whole catalogue, which is what the
  // runner must have; see the completeness note above before reintroducing a default bound.
  const trim = Number(sp.get("limit")) > 0 ? Number(sp.get("limit")) : null;

  // nullsFirst: an edition row with a NULL last_seen_at has never been recorded as walked, so it
  // is maximally stale, not minimally. The .order() is also what makes paging safe — an unordered
  // paged read can duplicate a row on one page and drop it from another.
  const paged = await fetchAllPaged<{ external_id: string; last_seen_at: string | null }>(
    (from, to) =>
      (supabaseAdmin as any)
        .from("panini_editions")
        .select("external_id,last_seen_at")
        .order("last_seen_at", { ascending: true, nullsFirst: true })
        .order("external_id", { ascending: true })
        .range(from, to),
    { pageSize: 1000, maxPages: WALK_ORDER_MAX_PAGES, label: `${PIPELINE}/walk-order` },
  );

  if (paged.error) {
    // Fail LOUD but non-fatal: the runner treats any non-200 as "use the shuffle".
    console.error(`[${PIPELINE}] walk-order read failed: ${paged.error}`);
    return NextResponse.json({ error: "walk_order_unavailable" }, { status: 503 });
  }

  // MULTI-PRODUCT: which products the runner walks cards for, which sports it enumerates for
  // discovery, and which pack pages it opens. Both reads fail SOFT to the historical WC scope —
  // the runner keeps its old behaviour — and say so in *_error, so a registry outage can narrow a
  // walk but never widen one.
  const [prod, pagesRes, modeledRes, hotRes, packSportRes] = await Promise.all([
    readProducts(),
    (async () => {
      try {
        // Stalest walk first (never-walked first of all): the runner opens at most PANINI_PACK_PAGES_MAX
        // pages a run, and the secondary-market pack grid (2026-10-03) can register more pages than
        // that. Ordered by url, the pages past the cap would never be opened.
        const { data, error } = await (supabaseAdmin as any).from("panini_pack_pages").select("url").eq("enabled", true)
          .order("last_walked_at", { ascending: true, nullsFirst: true }).order("url", { ascending: true });
        return error ? { urls: null as string[] | null, error: error.message as string } : { urls: ((data ?? []) as { url: string }[]).map((r) => r.url), error: null };
      } catch (e) { return { urls: null as string[] | null, error: e instanceof Error ? e.message : String(e) }; }
    })(),
    // Products with a live pack-EV model. Fails SOFT to the legacy WC product (the one modeled
    // product this route has always served) and says so — a failed read must not drop WC's slice.
    (async () => {
      try {
        const { data, error } = await (supabaseAdmin as any).from("panini_pack_ev_board").select("product_set_id").eq("ev_modeled", true);
        if (error) return { ids: [PANINI_LEGACY_SET_ID], error: error.message as string };
        const ids = [...new Set(((data ?? []) as { product_set_id: unknown }[]).map((r) => Number(r.product_set_id)).filter((n) => Number.isFinite(n)))];
        return { ids, error: null as string | null };
      } catch (e) { return { ids: [PANINI_LEGACY_SET_ID], error: e instanceof Error ? e.message : String(e) }; }
    })(),
    // RECENTLY SOLD (2026-12-06): editions with a sale in the last 30 days, for the second walker
    // (lib/chains/panini/hot-walk.ts). Fails SOFT to "none" and says so: without the list no hot child
    // starts and the scheduled walk is exactly what it was. PANINI_HOT_WALK=0 turns the read off.
    (async () => {
      if (process.env.PANINI_HOT_WALK === "0") return { ids: [] as string[], error: "disabled via PANINI_HOT_WALK=0" as string | null };
      try {
        const { data, error } = await (supabaseAdmin as any).rpc("panini_recently_sold_pskus", { p_days: PANINI_HOT_SOLD_DAYS });
        if (error) return { ids: [] as string[], error: (error.message ?? String(error)) as string | null };
        if (!Array.isArray(data)) return { ids: [] as string[], error: "panini_recently_sold_pskus returned no array" as string | null };
        return { ids: (data as unknown[]).filter((x): x is string => typeof x === "string"), error: null as string | null };
      } catch (e) { return { ids: [] as string[], error: (e instanceof Error ? e.message : String(e)) as string | null }; }
    })(),
    // The sport each pack page names (2026-12-24), newest-captured first. Fails SOFT to the base list and says so.
    (async () => {
      try {
        const { data, error } = await (supabaseAdmin as any).from("panini_pack_state").select("sport").not("sport", "is", null)
          .order("updated_at", { ascending: false }).order("id", { ascending: true }).limit(1000);
        if (error) return { sports: [] as unknown[], error: error.message as string | null };
        return { sports: ((data ?? []) as { sport: unknown }[]).map((r) => r.sport), error: null as string | null };
      } catch (e) { return { sports: [] as unknown[], error: (e instanceof Error ? e.message : String(e)) as string | null }; }
    })(),
  ]);
  if (packSportRes.error) console.error(`[${PIPELINE}] pack-sport read failed, discovery uses the base list: ${packSportRes.error}`);
  const discovery = discoverySports(packSportRes.sports);
  const admittedIds = prod.error ? [PANINI_LEGACY_SET_ID] : prod.rows.filter((r) => r.walk_cards).map((r) => Number(r.set_id)).sort((a, b) => a - b);
  // BOOTSTRAP (2026-09-30). A newly admitted product has no catalogue rows, so every one of its
  // cards is a fresh grid discovery — and the runner walks fresh discoveries only AFTER the held
  // priority list (1,183 on 09-30) and in enumeration order behind every other sport's new cards,
  // at ~660 cards a run. Measured: 2420 (2026 Prizm WNBA) admitted 8:30 AM PT, 0 cards written by
  // 11:40 AM PT. So while an admitted product has ZERO catalogue rows, is on the grid, and was
  // admitted < PANINI_BOOTSTRAP_HOURS ago, the walk is narrowed to it: the runner filters `pskus`
  // and `priority_pskus` by walk_set_ids, so that run walks only the new product's cards. It ends
  // by itself — the first run writes rows (count > 0) — and the age bound means a product whose
  // cards cannot be walked narrows at most a few runs, never starves the rest indefinitely.
  // Only on a COMPLETE catalogue read: a truncated one cannot prove a count of zero.
  const catCount = new Map<number, number>();
  for (const r of paged.rows) { const sid = pskuSetId(r.external_id); if (sid !== null) catCount.set(sid, (catCount.get(sid) ?? 0) + 1); }
  const nowMs = Date.now();
  // paged.rows is stalest-first (NULL first), so the first admitted row is the oldest the walk owns.
  const admittedSet = new Set(admittedIds);
  const oldestAdmitted = paged.rows.find((r) => { const sid = pskuSetId(r.external_id); return sid !== null && admittedSet.has(sid); });
  const oldestMs = oldestAdmitted ? (oldestAdmitted.last_seen_at ? Date.parse(oldestAdmitted.last_seen_at) : -Infinity) : NaN;
  const bootstrapYields = Number.isFinite(oldestMs) || oldestMs === -Infinity
    ? nowMs - oldestMs >= PANINI_BOOTSTRAP_YIELD_DAYS * 86_400_000
    : false;
  const bootstrapCandidates = prod.error || paged.truncated ? [] : prod.rows
    .filter((r) => {
      if (!r.walk_cards || !((r.last_grid_items ?? 0) > 0) || (catCount.get(Number(r.set_id)) ?? 0) > 0) return false;
      const since = r.walk_cards_since ? Date.parse(r.walk_cards_since) : NaN;
      return Number.isFinite(since) && nowMs - since < PANINI_BOOTSTRAP_HOURS * 3_600_000;
    })
    .map((r) => Number(r.set_id)).sort((a, b) => a - b);
  const bootstrapIds = bootstrapYields ? [] : bootstrapCandidates;
  const focusIds = prod.error || paged.truncated ? [] : prod.rows
    .filter((r) => {
      const items = Number(r.last_grid_items ?? 0);
      if (!r.walk_cards || !(items > 0)) return false;
      if ((catCount.get(Number(r.set_id)) ?? 0) >= PANINI_FOCUS_SHARE * items) return false;
      const since = r.walk_cards_since ? Date.parse(r.walk_cards_since) : NaN;
      return Number.isFinite(since) && nowMs - since < PANINI_FOCUS_DAYS * 86_400_000;
    })
    .map((r) => Number(r.set_id)).sort((a, b) => a - b);
  // `?focus=1` is the focus child's read: its whole scope is the focus products (empty = it exits).
  const focusMode = sp.get("focus") === "1";
  // RECENTLY SOLD second walker (2026-12-06). Only on a complete catalogue read with the registry up and no
  // bootstrap in hand: a truncated list cannot date an edition, and a bootstrap run owns the box.
  const hotPskus = paged.truncated || prod.error || bootstrapIds.length
    ? []
    : selectHotPskus({ rows: paged.rows, sold: new Set(hotRes.ids), admitted: admittedSet, nowMs });
  // `?focus=1&hot=1` is the hot child's read. A product focus wins: the child the runner starts is one
  // process, and catching a new drop up comes first. In hot mode the scope is every admitted product,
  // the list is `priority_pskus` alone, and there is no grid, no known list and no pack page.
  const hotMode = focusMode && sp.get("hot") === "1" && focusIds.length === 0;
  const walkSetIds = hotMode ? admittedIds : focusMode ? focusIds : bootstrapIds.length ? bootstrapIds : admittedIds;
  const walkSet = new Set(walkSetIds);
  // A catalogue row of a product that has since been switched off leaves the walk list; the row
  // itself stays (its history is real).
  const inScope = paged.rows.filter((r) => { const sid = pskuSetId(r.external_id); return sid !== null && walkSet.has(sid); });

  // HELD-BUT-UNCATALOGUED editions (2026-09-29). The runner walks two sources: this catalogue and
  // what the marketplace GRID lists. A card nobody has listed is on neither, so an edition a
  // collector HOLDS in an admitted product was never walked, never catalogued, never priced —
  // measured: 135 of 135 of the linked founder's editions in his 29 admitted products, while the
  // walk had already catalogued 332 other editions of those same products. The collector walk
  // (panini_user_holdings) records the psku of every held card, and the runner navigates straight
  // to /marketplace-details/<psku> for any psku it is handed (it never needed the grid for that),
  // so these go at the FRONT: an edition with no row at all is maximally stale.
  // Fails SOFT: a failed read serves the catalogue alone (the walk it always had) and says so.
  const catalogued = new Set(paged.rows.map((r) => r.external_id));
  const heldRes = await fetchAllPaged<{ psku: string | null }>(
    (from, to) =>
      (supabaseAdmin as any)
        .from("panini_user_holdings")
        .select("psku")
        .order("username", { ascending: true })
        .order("url_key", { ascending: true })
        .range(from, to),
    { pageSize: 1000, maxPages: WALK_ORDER_MAX_PAGES, label: `${PIPELINE}/walk-order-held` },
  );
  // SOLD-BUT-UNCATALOGUED (2026-12-26, lib/chains/panini/hot-walk.ts): cards RPC knows only from a sale.
  const soldNew = selectSoldUncatalogued({ sold: hotRes.ids, catalogued, walkSet, catalogueComplete: !paged.truncated });
  const heldNew: string[] = [...soldNew.rest];
  if (!heldRes.error) {
    const seenHeld = new Set<string>([...soldNew.first, ...soldNew.rest]);
    for (const r of heldRes.rows) {
      const ps = typeof r.psku === "string" ? r.psku : null;
      if (!ps || seenHeld.has(ps) || catalogued.has(ps)) continue;
      const sid = pskuSetId(ps);
      if (sid === null || !walkSet.has(sid)) continue;
      seenHeld.add(ps);
      heldNew.push(ps);
    }
  } else {
    console.error(`[${PIPELINE}] walk-order held read failed: ${heldRes.error}`);
  }

  // AGED PRIORITY (2026-10-03). Runners from before the 10-02 walk-order interleave walk EVERY fresh
  // grid discovery before ANY known edition; after admitting 22 products that was 3,681-5,245 new
  // pskus per run at ~600 walked, so the known catalogue stopped refreshing (514 editions > 6 days old
  // on 10-03 8:45 AM PT, crossing 7 days within a day) and the runner box had not pulled the fix.
  // Every runner since 09-29 walks `priority_pskus` FIRST, so the stalest editions past the age line
  // go there too (after the held ones), capped so discovery still gets most of the run. Works for old
  // and new runners alike; a no-op while nothing is that old. `inScope` is already stalest-first.
  const agedCutoff = Date.now() - PANINI_AGED_PRIORITY_DAYS * 86_400_000;
  const heldSet = new Set(heldNew);
  const agedPriority: string[] = [];
  for (const r of inScope) {
    if (agedPriority.length >= PANINI_AGED_PRIORITY_CAP) break;
    const seen = r.last_seen_at ? Date.parse(r.last_seen_at) : NaN;
    if (Number.isFinite(seen) && seen >= agedCutoff) break; // stalest-first: everything after is fresher
    if (!heldSet.has(r.external_id)) agedPriority.push(r.external_id);
  }
  // INTERLEAVED 1:1, aged first (2026-10-03 ~4:40 PM PT). Held-first starved the aged list: the
  // collector walk now names 4,164 held-but-uncatalogued pskus (10 collectors) against a run that
  // refreshes ~300-370 editions, so not one aged edition was reached and editions > 6 days old rose
  // 1,113 -> 1,350 in two hours. Alternating keeps both moving — the stalest catalogue edition is
  // never more than one slot behind a held card, and held cards still enter at half the run.
  // agedPriority is stalest-first, so the critical editions are its prefix.
  const criticalCutoff = Date.now() - PANINI_AGED_CRITICAL_DAYS * 86_400_000;
  const seenAt = new Map(inScope.map((r) => [r.external_id, r.last_seen_at ? Date.parse(r.last_seen_at) : NaN]));
  let nCritical = 0;
  while (nCritical < agedPriority.length) {
    const t = seenAt.get(agedPriority[nCritical]);
    if (t !== undefined && Number.isFinite(t) && t >= criticalCutoff) break;
    nCritical++;
  }
  const priority: string[] = [...soldNew.first, ...agedPriority.slice(0, nCritical)];
  // MODELED slice (constants above): right after the critical list. inScope is stalest-first across
  // every product, so the first row fresher than the line ends the scan. Only admitted products
  // (inScope), so a bootstrap run stays narrowed. Not duplicated into the interleave below.
  const modeledSet = new Set(modeledRes.ids.filter((id) => walkSet.has(id)));
  const modeledCutoff = Date.now() - PANINI_MODELED_FRESH_HOURS * 3_600_000;
  const inPriority = new Set(priority);
  const modeledPriority: string[] = [];
  if (modeledSet.size) {
    for (const r of inScope) {
      if (modeledPriority.length >= PANINI_MODELED_PRIORITY_CAP) break;
      const seen = r.last_seen_at ? Date.parse(r.last_seen_at) : NaN;
      if (Number.isFinite(seen) && seen >= modeledCutoff) break;
      const sid = pskuSetId(r.external_id);
      if (sid === null || !modeledSet.has(sid) || inPriority.has(r.external_id)) continue;
      modeledPriority.push(r.external_id);
    }
  }
  const modeledTaken = new Set(modeledPriority);
  priority.push(...modeledPriority);
  const agedRest = agedPriority.slice(nCritical).filter((ps) => !modeledTaken.has(ps));
  for (let i = 0; i < Math.max(agedRest.length, heldNew.length); i++) {
    if (i < agedRest.length) priority.push(agedRest[i]);
    if (i < heldNew.length) priority.push(heldNew[i]);
  }

  const focusSports = [...new Set(prod.rows.filter((r) => focusIds.includes(Number(r.set_id)) && r.last_grid_sport).map((r) => String(r.last_grid_sport)))];
  const rows = trim ? inScope.slice(0, trim) : inScope;
  const queued = [...soldNew.first, ...heldNew, ...rows.map((r) => r.external_id)];
  const pskus = hotMode ? [] : trim ? queued.slice(0, trim) : queued;
  return NextResponse.json({
    walk_set_ids: walkSetIds,
    // Non-empty = this run is narrowed to newly admitted products with no catalogue yet (above).
    bootstrap_set_ids: bootstrapIds,
    // Products that WOULD bootstrap but yielded to the aged list (oldest edition >= the yield line).
    bootstrap_yielded_set_ids: bootstrapYields ? bootstrapCandidates : [],
    products_error: prod.error,
    // "full" | "walk" (2026-10-03, lib/chains/panini/run-mode.ts). A bootstrap run is always full: it
    // exists to DISCOVER a just-admitted product's cards, which only the grids can do. A runner older
    // than this field ignores it and does a full run, as before.
    run_mode: focusMode ? "focus" : bootstrapIds.length ? "full" : paniniRunMode(new Date()),
    // Products that get a parallel focus scan this run (above); every response carries it, and the
    // scheduled runner decides from it whether to start the child.
    focus_set_ids: focusIds,
    // RECENTLY SOLD second walker (2026-12-06, lib/chains/panini/hot-walk.ts). `hot_available` rides on
    // every response: with no product to focus on, a scheduled runner starts its child in hot mode when
    // this is above zero. `hot` is true only on the hot child's own read (`?focus=1&hot=1`), which is how
    // that child tells this answer from an older deploy's, where it must walk nothing.
    hot: hotMode,
    hot_available: hotPskus.length,
    hot_error: hotRes.error,
    discovery_sports: hotMode ? [] : focusMode ? focusSports : discovery.sports,
    // Sports on that list only because a pack page named them: a word here is a drop under a sport nobody typed.
    pack_sports_added: hotMode || focusMode ? [] : discovery.added,
    pack_sports_error: packSportRes.error,
    // Sports whose grid gets the FULL enumeration budget (discovery of walked products' new
    // editions); every other sport gets a short discovery pass that only has to see its setIds.
    // Soccer always (the WC walk predates the registry); plus the sport each walked product was
    // last sighted in.
    full_enum_sports: hotMode ? [] : focusMode ? focusSports : [...new Set(["Soccer", ...(prod.error ? [] : prod.rows.filter((r) => r.walk_cards && r.last_grid_sport).map((r) => String(r.last_grid_sport)))])],
    // null (not []) when the read failed: the runner then keeps its built-in pack list. A focus
    // child opens no pack pages — those are the scheduled run's.
    pack_urls: focusMode ? [] : pagesRes.urls,
    pack_urls_error: pagesRes.error,
    as_of: new Date().toISOString(),
    order: "last_seen_at_asc",
    count: pskus.length,
    // Held by a walked collector, in an admitted product, with no catalogue row yet — queued first.
    held_uncatalogued: heldNew.length - soldNew.rest.length,
    // Sold in the last 30 days, in a walked product, with no catalogue row yet: served first of all.
    sold_uncatalogued: soldNew.first.length + soldNew.rest.length,
    // Catalogue editions older than PANINI_AGED_PRIORITY_DAYS served in priority_pskus (after the held).
    aged_priority: agedPriority.length,
    // Of those, editions >= PANINI_AGED_CRITICAL_DAYS old, served ahead of the held/aged interleave.
    aged_critical: nCritical,
    // Products with a live pack-EV model, and how many of their editions older than
    // PANINI_MODELED_FRESH_HOURS were served after the critical list (2026-10-18).
    modeled_set_ids: [...modeledSet].sort((a, b) => a - b),
    modeled_priority: modeledPriority.length,
    modeled_error: modeledRes.error,
    // The same held pskus as their OWN list (2026-09-29). Being at the front of `pskus` was not
    // enough: the runner walks brand-new GRID discoveries before the known list (1,464–3,900 per
    // run vs ~660 walked), and it derives "new" as grid minus `pskus`, so it cannot tell the held
    // ones apart from the list alone. A runner that reads this walks them before discoveries; an
    // older runner ignores it and keeps the prepend. Trimmed with the list so ?limit stays a bound.
    priority_pskus: hotMode ? (trim ? hotPskus.slice(0, trim) : hotPskus) : trim ? priority.slice(0, trim) : priority,
    held_error: heldRes.error ?? null,
    // ⚠ Load-bearing for correctness, not diagnostics: the runner may only treat "absent from
    // pskus" as "brand new" when this is false AND nothing was trimmed. See the note above.
    // (A truncated HELD read only loses queue entries; it cannot make a catalogued edition look
    // absent, so it does not touch `complete`.)
    complete: !hotMode && !paged.truncated && !trim,
    truncated: paged.truncated,
    // The age of the two ends, so a reader of this response can tell a healthy rotation from a
    // stalled one without a second query.
    oldest_last_seen_at: rows[0]?.last_seen_at ?? null,
    newest_returned_last_seen_at: rows[rows.length - 1]?.last_seen_at ?? null,
    pskus,
  });
}
