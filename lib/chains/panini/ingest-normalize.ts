// Panini ingest normalizers — pure functions extracted from app/api/cron/panini-ingest/route.ts
// so the mapping logic (special flags, nation, pack id, price/tier parsing) is unit-testable.
// Every shape here is defensive + raw-preserving because the upstream getCardMarketStats /
// getPskuTotalCardsList / getPackMarketStats field names were reverse-engineered, not documented.

export const PANINI_UUID = "d1a0a7f5-609a-49f4-a1a7-4eaac55b020b";

// 2026-09-29: `Common` was missing, so 301 Common-rarity cards ingested with tier NULL and breached the
// edition_integrity_flags trust gate (308 vs 250). Panini has no UNCOMMON tier; Uncommon already maps to COMMON.
const TIER: Record<string, string> = { Common: "COMMON", Uncommon: "COMMON", Rare: "RARE", "Ultra Rare": "RARE", Epic: "LEGENDARY", Legendary: "ULTIMATE" };
const FOTL = /aguila|maple leaf|old glory|nebula/i;

const posOrNull = (x: any): number | null => (Number.isFinite(+x) && +x > 0 ? +x : null);

export function parallelFamily(cardset = ""): string {
  if (FOTL.test(cardset)) return "fotl_exclusive";
  if (/^base/i.test(cardset)) return "base";
  if (/silver|gold|black/i.test(cardset)) return "tiered_insert";
  return "non_tiered_insert";
}

// getCardMarketStats.data -> panini_editions row. Market fields may be nested under market_stats OR
// top-level (grid items) — fall back to the object itself. nation comes from the runner's __nation tag.
// ⛔ 2026-11-22: `nation` (the printed TEAM) is ABSENT from the row when this payload does not carry
// it, never null. Only the marketplace GRID carries team — the per-card API does not — so a card
// walked outside a grid pass (every walk-only run, priority/held cards) used to upsert nation=NULL
// over the stored team. Measured that day: team on 8.6–12.2 % of Basketball / Soccer / Football
// editions, 0 of the first 88 NWSL cards. The route upserts one batch per row shape so an absent
// key is never sent as NULL (see the panini_products precedent there).
export function toEditionRow(c: any, nowIso: string) {
  const ms = c?.market_stats ?? c ?? {};
  const cap = Number(c?.end_seq) || null;
  const team = c?.__nation ?? c?.team ?? c?.nation ?? null;
  return {
    id: String(c?.sku ?? c?.psku),
    external_id: String(c?.psku ?? c?.sku),
    collection_id: PANINI_UUID,
    player_name: c?.athlete ?? null,
    ...(team != null && String(team).trim() !== "" ? { nation: team as string } : {}),
    set_name: c?.cardset ?? null,
    parallel: c?.cardset ?? null,
    parallel_family: parallelFamily(c?.cardset ?? ""),
    rarity_label: c?.card_rarity ?? c?.rarity ?? null,
    tier: TIER[c?.card_rarity ?? c?.rarity ?? ""] ?? null,
    mint_cap: cap,
    pulled_count: Number.isFinite(+ms.with_collectors_count) ? +ms.with_collectors_count : 0,
    still_in_packs: Number.isFinite(+ms.unopened_pack_count) ? +ms.unopened_pack_count : 0,
    for_sale_count: Number.isFinite(+ms.for_sale_count) ? +ms.for_sale_count : 0,
    burned_count: Number.isFinite(+ms.burned_count) ? +ms.burned_count : 0,
    is_fotl_exclusive: FOTL.test(c?.cardset ?? ""),
    serial_low_ask_usd: Number.isFinite(+ms.floor_price) ? +ms.floor_price : null,
    thumbnail_url: c?.image_thumbnail ?? null,
    video_url: c?.image_url ?? null,
    last_seen_at: nowIso,
  };
}

// Edition FMV snapshot: sales-first (avg_sale, confidence by txn count), ASK_ONLY floor×0.9 fallback.
export function toFmvRow(c: any, nowIso: string) {
  const ms = c?.market_stats ?? c ?? {};
  const txns = Number(ms.volume_txns) || 0;
  let fmv: number | null = null, confidence = "NO_DATA";
  if (txns > 0 && Number.isFinite(+ms.recent_sale)) { fmv = +ms.avg_sale || +ms.recent_sale; confidence = txns >= 3 ? "HIGH" : txns === 2 ? "MEDIUM" : "LOW"; }
  else if (Number.isFinite(+ms.floor_price) && +ms.floor_price > 0) { fmv = Math.round(+ms.floor_price * 0.9); confidence = "ASK_ONLY"; }
  if (fmv == null) return null;
  return { edition_id: String(c?.sku ?? c?.psku), fmv_usd: fmv, confidence, algo_version: "panini-1.0.0", computed_at: nowIso };
}

// panini-1.1.0 (2026-09-24) — replaces toFmvRow in /api/cron/panini-ingest. Measured out of sample by
// panini_fmv_backtest over 9,129 recorded non-special serial sales (45 d): the 1.0.0 FMV (LIFETIME
// avg_sale, confidence from cumulative volume_txns) missed the next sale by a median 57.6% and ran a
// median 1.53x HIGH in a falling market; the median of the edition's last <=3 non-special sales in 30
// days scored 33.3% / ratio 1.06. `recent` is panini_recent_sales_fmv(ids) for this edition.
//   recent n>=1 -> that median; HIGH at 3 sales, MEDIUM at 1-2 (confidence now means RECENT evidence)
//   else sales ever (volume_txns>0) -> lifetime avg_sale, but only LOW (no sale in 30 d)
//   else a floor ask -> floor x PANINI_ASK_ONLY_MULT, ASK_ONLY. 261 first sales on 206 ASK_ONLY
//     editions (60 d) traded at a median 0.40x the prior floor (IQR 0.20-0.70); 0.50 minimises median
//     error among 0.35-0.60 (50.0% vs 125% at the old 0.90). Still low-quality: ~24% within +/-25%.
export const PANINI_ASK_ONLY_MULT = 0.5;
type PaniniCardStats = { sku?: unknown; psku?: unknown; market_stats?: Record<string, unknown> } & Record<string, unknown>;
export function toFmvRowV11(c: PaniniCardStats, nowIso: string, recent?: { fmv_usd: number; n_recent: number } | null) {
  const ms: Record<string, unknown> = c?.market_stats ?? c ?? {};
  const txns = Number(ms.volume_txns) || 0;
  const recentSale = Number(ms.recent_sale), avgSale = Number(ms.avg_sale), floor = Number(ms.floor_price);
  let fmv: number | null = null, confidence = "NO_DATA";
  if (recent && recent.n_recent >= 1 && Number.isFinite(Number(recent.fmv_usd)) && Number(recent.fmv_usd) > 0) {
    fmv = Number(recent.fmv_usd); confidence = recent.n_recent >= 3 ? "HIGH" : "MEDIUM";
  } else if (txns > 0 && Number.isFinite(recentSale)) {
    fmv = avgSale || recentSale; confidence = "LOW";
  } else if (Number.isFinite(floor) && floor > 0) {
    fmv = Math.round(floor * PANINI_ASK_ONLY_MULT * 100) / 100; confidence = "ASK_ONLY";
  }
  // RETIRE A PRICE WHOSE ANCHOR IS GONE (2026-10-04). Returning null here wrote NOTHING, so when an
  // ASK_ONLY edition's only ask was delisted, its old snapshot stayed the latest and every reader kept
  // serving it: 41 editions / $396k of FMV priced off asks no longer listed, the oldest 241 h, all
  // walked within the last day (one $250,005). The walk positively read "no recent sale, no sale ever,
  // zero listed", so the honest snapshot is NO_DATA with a null price, which supersedes the stale row
  // in every latest-per-edition reader. Only on an EXPLICIT for_sale_count of 0: a stats payload
  // that does not carry the field has confirmed nothing, so it still writes nothing (fail open).
  if (fmv == null) {
    const listed = ms.for_sale_count;
    const readZeroListed = listed !== null && listed !== undefined && listed !== "" && Number(listed) === 0;
    if (!readZeroListed || txns > 0) return null;
    return { edition_id: String(c?.sku ?? c?.psku), fmv_usd: null as number | null, confidence, algo_version: "panini-1.1.0", computed_at: nowIso };
  }
  return { edition_id: String(c?.sku ?? c?.psku), fmv_usd: fmv as number | null, confidence, algo_version: "panini-1.1.0", computed_at: nowIso };
}

// panini-1.2.0 (2026-09-30, Trevor approved) — 1.1.0 with ONE change: the LOW tier (sales exist, none in
// 30 d) prices at the median of the edition's last <=3 non-special sales at ANY age
// (panini_last_sales_fmv), not Panini's LIFETIME avg_sale. Backtest 2026-09-30, 45 d of panini_sales,
// targets whose edition had no sale in the prior 30 d: fully-read editions n=597 — lifetime average
// MdAPE 82.5% / median ratio 1.83, last-3 median 15.0% / 1.00; partially-read editions n=1,871 —
// 70.4% / 1.68 vs 66.7% / 1.65 (never worse). avg_sale stays the fallback when no sale is on record.
// HIGH / MEDIUM / ASK_ONLY are unchanged. `last` is panini_last_sales_fmv(ids) for this edition.
export function toFmvRowV12(
  c: PaniniCardStats,
  nowIso: string,
  recent?: { fmv_usd: number; n_recent: number } | null,
  last?: { fmv_usd: number; n_sales: number } | null,
) {
  const row = toFmvRowV11(c, nowIso, recent);
  if (!row) return null;
  const lastUsable = !!last && last.n_sales >= 1 && Number.isFinite(Number(last.fmv_usd)) && Number(last.fmv_usd) > 0;
  if (row.confidence === "LOW" && lastUsable) {
    row.fmv_usd = Number(last!.fmv_usd);
  }
  // A NO_DATA row (2026-10-04: no recent sale, Panini reports no sales, nothing listed) whose own
  // recorded sales say otherwise is the LOW tier by 1.2.0's definition (sales exist, none in 30 d).
  if (row.confidence === "NO_DATA" && lastUsable) {
    row.fmv_usd = Number(last!.fmv_usd);
    row.confidence = "LOW";
  }
  return { ...row, algo_version: "panini-1.2.0" };
}

// panini-1.3.0 (2026-10-15, Trevor: "Do what makes sense") — 1.2.0's PRICE, unchanged, with the LABEL
// re-graded from how closely the edition's last <=3 sales agree (panini_sales_spread: the same input set
// panini_last_sales_fmv takes its median from). Measured vs the next real sale, within ±25 %, the spread
// ordered accuracy inside EVERY 1.2.0 label while the labels themselves did not (MEDIUM 46.8 % < LOW
// 59.3 % over 45 d): spread <= 1.5x → 74 / 65 / 74 % (HIGH / MEDIUM / LOW), 1.5–3x → 63 / 30 / 38 %,
// > 3x → ~29 %. So:
//   HIGH   — >= 2 sales whose max/min <= 1.5 (tight), at any age (stale tight editions scored 86 %);
//   MEDIUM — 1.2.0 HIGH (>= 3 sales in 30 d) with a 1.5–3x spread;
//   LOW    — every other sale-backed row, including a single sale (no spread to judge).
// ASK_ONLY and NO_DATA are untouched. This is the platform's own HIGH ("sales that agree closely",
// /legal/fmv-methodology) applied to Panini's evidence. `spread` is panini_sales_spread(ids) for this edition.
export const PANINI_TIGHT_SPREAD = 1.5
export const PANINI_MID_SPREAD = 3
export function toFmvRowV13(
  c: PaniniCardStats,
  nowIso: string,
  recent?: { fmv_usd: number; n_recent: number } | null,
  last?: { fmv_usd: number; n_sales: number } | null,
  spread?: { n_sales: number; min_usd: number; max_usd: number } | null,
) {
  const row = toFmvRowV12(c, nowIso, recent, last)
  if (!row) return null
  if (row.confidence === "HIGH" || row.confidence === "MEDIUM" || row.confidence === "LOW") {
    const lo = Number(spread?.min_usd), hi = Number(spread?.max_usd), n = Number(spread?.n_sales)
    const ratio = spread && n >= 2 && Number.isFinite(lo) && Number.isFinite(hi) && lo > 0 ? hi / lo : null
    row.confidence =
      ratio != null && ratio <= PANINI_TIGHT_SPREAD ? "HIGH"
      : ratio != null && ratio <= PANINI_MID_SPREAD && row.confidence === "HIGH" ? "MEDIUM"
      : "LOW"
  }
  return { ...row, algo_version: "panini-1.3.0" }
}

// panini-1.3.1 (2026-10-19, Trevor: "Keep going") — 1.3.0 with ONE guard: a lone SPIKE in a thin
// 30-day window no longer becomes the price. Case: Max Muncy BC 2021 Prizm Silver /199 sold for $1 at
// every sale since 2023, then once for $770; 1.3.0 priced it $770 and the sniper published a $5 ask as
// "-99 %". When the 30-day window holds only 1–2 sales (recent.n_recent) AND the edition has >= 3
// non-special sales from BEFORE that window (panini_prior_sales_median) AND the price is >= 5x their
// median, the edition prices at that prior median and grades LOW. Measured out of sample: after a
// newest sale >= 5x the prior median (n 284) the NEXT sale was within ±25 % of the spike 5.6 % of the
// time and of the prior median 51.4 %. The guard fires on 32 of 12,232 thin-window backtest targets —
// ±25 % 15.6 → 31.3 %, median error 312 → 50 %, p90 3,810 → 91 % — and leaves the other 12,200 as they
// were. A 3+ sale window, an edition with < 3 prior sales, and every non-spike price are untouched.
// `prior` is panini_prior_sales_median(ids) for this edition.
export const PANINI_SPIKE_RATIO = 5
export function toFmvRowV131(
  c: PaniniCardStats,
  nowIso: string,
  recent?: { fmv_usd: number; n_recent: number } | null,
  last?: { fmv_usd: number; n_sales: number } | null,
  spread?: { n_sales: number; min_usd: number; max_usd: number } | null,
  prior?: { prior_median_usd: number; n_prior: number } | null,
) {
  const row = toFmvRowV13(c, nowIso, recent, last, spread)
  if (!row) return null
  const nRecent = Number(recent?.n_recent)
  const med = Number(prior?.prior_median_usd)
  const price = Number(row.fmv_usd)
  if (
    (nRecent === 1 || nRecent === 2) &&
    Number(prior?.n_prior) >= 3 &&
    Number.isFinite(med) && med > 0 &&
    row.fmv_usd != null && Number.isFinite(price) &&
    price >= PANINI_SPIKE_RATIO * med
  ) {
    row.fmv_usd = med
    row.confidence = "LOW"
  }
  return { ...row, algo_version: "panini-1.3.1" }
}

// The card PRODUCT a psku belongs to: field 1 of packcard-<setId>_<parallelSetId>_<cardId>_<playerId>
// (2332 = 2026 Panini NFT Prizm World Cup Soccer). Every edition id, serial sku and FMV edition_id
// carries it as a prefix, so this is the one place product identity is parsed. null = not a card psku.
export function pskuSetId(psku: unknown): number | null {
  const m = typeof psku === "string" ? psku.match(/^packcard-(\d+)_/) : null;
  return m ? Number(m[1]) : null;
}

// The pack's type, from its own published name (2026-10-03). Every non-FOTL pack used to be labelled
// "hobby" — right for Panini's plain "<product> Packs" (the WC and WNBA standard packs), wrong for the
// Blaster / Mega / Premium packs the secondary-market pack grid now brings in. An un-typed pack is
// "pack" unless it is a modeled product's standard (Hobby) pack.
const PACK_TYPE_WORDS = /\b(blaster|mega|premium|elite|deluxe|jumbo|retail|starter|super|mini|hobby)\b/i;
export function paniniPackType(packName: unknown, packId: string): string {
  const name = typeof packName === "string" ? packName : "";
  if (/fotl|first off/i.test(name) || packId === "1039") return "fotl";
  const m = name.match(PACK_TYPE_WORDS);
  if (m) return m[1].toLowerCase();
  // The standard pack of the two MODELED products (WC Prizm 1038, WNBA Prizm 1056) is the Hobby pack
  // the EV model describes. Any other un-typed pack (a "Red Mosaic Packs", a "Gold Vinyl Parallel
  // Pack" from the secondary grid) is just a pack — calling it Hobby would be a claim we never read.
  return HOBBY_PACK_IDS.has(packId) ? "hobby" : "pack";
}
const HOBBY_PACK_IDS = new Set(["1038", "1056"]);

// getPackMarketStats.data -> panini_pack_state row. Pack id prefers the runner's __pack_id (parsed from
// the pack URL) so FOTL 1039 doesn't collide with Hobby 1038. Secondary price captured for net rip-EV.
// Then Panini's own numeric pack_id, BEFORE pack_sku (2026-11-22, NWSL #1065): a /pack-<name>.html drop
// page yields a packDetails capture (id 1065 via __pack_id) AND a MarketPackStats capture with no
// __pack_id, which fell through to its pack_sku and became a second row for the same product. In all
// 377 other live rows raw.pack_id equals the row id, so this names the row every other capture uses.
// Multi-product (2026-09-28): product_name / sport come from the payload itself (collection_name,
// sport); product_set_id is resolved by the route against panini_products (a pack payload carries no
// card setId), and stays null — i.e. NOT MODELED — until a product row names it.
export function toPackRow(p: any, nowIso: string, productSetId: number | null = null) {
  const ms = p?.market_stats ?? p ?? {};
  const numericPackId = p?.pack_id != null && /^[0-9]+$/.test(String(p.pack_id)) ? String(p.pack_id) : null;
  const packId = String(p?.__pack_id ?? numericPackId ?? p?.pack_sku ?? p?.collection_name ?? "");
  const productName = typeof p?.collection_name === "string" && p.collection_name.trim() ? p.collection_name.trim() : null;
  return {
    id: packId,
    collection_id: PANINI_UUID,
    product_name: productName,
    sport: typeof p?.sport === "string" && p.sport.trim() ? p.sport.trim() : null,
    product_set_id: productSetId,
    page_url: typeof p?.__page_url === "string" ? p.__page_url : null,
    pack_type: paniniPackType(p?.pack_name, packId),
    // Panini's PRIMARY (drop) price, from a drop page's packDetails.subpack_price. Absent on the
    // marketplace pages (getPackMarketStats), where the secondary floor below is the price.
    price_usd: posOrNull(p?.subpack_price),
    cards_per_pack: Number(p?.cards_per_subpack) || null,
    packs_total: Number(p?.total_pack_qty) || null,
    packs_remaining: Number.isFinite(+ms.unopen_pack_count) ? +ms.unopen_pack_count : null,
    floor_usd: posOrNull(ms.floor_price ?? p?.floor_price),
    avg_sale_usd: posOrNull(ms.avg_sale ?? p?.avg_sale),
    recent_sale_usd: posOrNull(ms.recent_sale ?? p?.recent_sale),
    top_sale_usd: posOrNull(ms.top_sale ?? p?.top_sale),
    raw: p ?? null,
    gross_ev_usd: null,
    net_ev_usd: null,
    updated_at: nowIso,
  };
}

// getPskuTotalCardsList product -> panini_card_serials row. nft_type is a comma-flag list; best_offer /
// brought_at_price / state captured for the demand + deal signals. raw keeps ONLY the payload fields
// something still reads (PANINI_SERIAL_RAW_KEYS); see slimSerialRaw below.
//
// ⚠ brought_at_price has returned JSON null for every serial since 2026-07-29 and CANNOT be
// recovered by changing the request: the 2026-08-08 A/B varied listType across all four real
// values AND a nonsense control (zzz_invalid_control), and every one returned the identical
// 10 rows with 10 nulls — the parameter is INERT, and a fully signed request from Panini's own
// front end gets the same nulls we do. Realized prices now come from the nftSalesData op
// instead (toSaleRecord below). Do not re-attempt a request-shape fix here.
// panini_card_serials.raw held Panini's whole 45-field card payload: ~1,026 of a row's ~1,211 bytes,
// ~85 % of the table's 11 GB heap (measured 2026-12-21, 7.97M rows). Only three of those fields are
// read back from raw: offers_count (mv_panini_offer_spread, lib/panini/edition-extras.ts) and
// brought_at_price / brought_at_time (v_panini_serial_sale_field_supply, trigger
// panini_serial_raw_sale_flags). Every other field we use already has its own column. So raw keeps
// those three and drops the rest. Nothing is lost for good: each walk re-sends all 45 fields and ~99 %
// of serials are re-captured within 30 days, so a field added here refills on its own.
// ⚠ Before reading a NEW key from panini_card_serials.raw, add it to this list first.
export const PANINI_SERIAL_RAW_KEYS = ["offers_count", "brought_at_price", "brought_at_time"] as const;
export function slimSerialRaw(p: any): Record<string, unknown> | null {
  if (p == null) return null;
  if (typeof p !== "object" || Array.isArray(p)) return p;
  const out: Record<string, unknown> = {};
  for (const k of PANINI_SERIAL_RAW_KEYS) if (Object.prototype.hasOwnProperty.call(p, k)) out[k] = p[k];
  return out;
}

export function toSerialRow(p: any, nowIso: string) {
  const sku = p?.sku ?? p?.psku_serial ?? null;
  const editionPsku = p?.psku ?? (typeof sku === "string" ? sku.replace(/_(\d+)_(\d+)$/, "") : null);
  const serial = p?.serial ?? p?.serial_number ?? p?.mint_number ?? (typeof sku === "string" ? Number((sku.match(/_(\d+)_\d+$/) || [])[1]) : null);
  const cap = p?.end_seq ?? p?.mint_cap ?? (typeof sku === "string" ? Number((sku.match(/_(\d+)$/) || [])[1]) : null);
  const price = [p?.buy_now_price, p?.price, p?.final_price, p?.amount].find((x) => Number.isFinite(+x) && +x > 0);
  const owner = p?.owner ?? p?.username ?? p?.cname ?? p?.fullname ?? null;
  const nftType = p?.nft_type ?? null;
  return {
    sku: sku ? String(sku) : null,
    edition_external_id: editionPsku ? String(editionPsku) : null,
    serial_number: Number.isFinite(+serial) ? +serial : null,
    mint_cap: Number.isFinite(+cap) ? +cap : null,
    price_usd: price != null ? +price : null,
    best_offer_usd: posOrNull(p?.best_offer),
    last_sale_usd: posOrNull(p?.brought_at_price),
    last_sale_at: p?.brought_at_time ? String(p.brought_at_time) : null,
    // ⚠ AVAILABLE means the serial EXISTS (held or listed) — Panini's per-edition card list
    // returns every serial with it. Only a buy-now price marks a listing: 245,355 of 262,331
    // "listed" rows had no price when this read state alone (2026-09-28). No price → not listed.
    is_listed: p?.state ? p.state === "AVAILABLE" && price != null : null,
    serial_state: typeof p?.state === "string" && p.state ? p.state : null,
    owner: owner != null ? String(owner) : null,
    nft_type: nftType != null && nftType !== "" ? String(nftType) : null,
    raw: slimSerialRaw(p),
    captured_at: nowIso,
  };
}

// --- nftSalesData -> realized sales (the replacement price path, 2026-08-08) ---------------
// The SALES HISTORY tab fires op `nftSalesData`, which returns REALIZED sales with prices
// present: { url_key, txn_amount, buyer_name, seller_name, purchased_date, transaction_hash,
// sale_type }. url_key is byte-identical to panini_card_serials.sku (verified live against
// packcard-2332_486956_12680604_40__10_10), so it joins with no mapping work.
//
// SCOPE: only amount + timestamp are persisted, into the existing last_sale_usd/_at columns.
// buyer/seller/hash/sale_type ride along in the POST payload and are preserved verbatim in the
// runner's local backup JSONL, but are NOT written to a table yet — a sales-feed table would be
// schema'd off a single observed psku (6 records), and pagination depth is unmeasured. Build it
// once real coverage is measured; the backup file makes that backfillable.

// Panini sends purchased_date zone-less ("2026-08-02 10:08:02"). Stamp it UTC explicitly rather
// than letting the column's input parser assume a zone — an unlabelled local time would land
// hours off and look like a real price move. Anything already carrying a zone passes through.
export function toSaleTimestamp(v: any): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s) return null;
  if (/([zZ]|[+-]\d{2}:?\d{2})$/.test(s)) return s;
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)/);
  return m ? `${m[1]}T${m[2]}Z` : s;
}

export type PaniniSale = { sku: string; amount_usd: number; sold_at: string | null };

// One nftSalesData record -> normalized sale, or null if it can't be trusted as a priced sale.
// Field names are read defensively (same posture as the rest of this file): the op was observed
// on exactly one psku, so alternates are accepted rather than assumed absent.
export function toSaleRecord(s: any): PaniniSale | null {
  const sku = s?.url_key ?? s?.sku ?? null;
  const amount = [s?.txn_amount, s?.amount, s?.sale_price, s?.price].find((x) => Number.isFinite(+x) && +x > 0);
  if (sku == null || String(sku) === "" || amount == null) return null;
  return { sku: String(sku), amount_usd: +amount, sold_at: toSaleTimestamp(s?.purchased_date ?? s?.sold_at ?? s?.txn_date ?? null) };
}

// Collapse a batch of sale records to the NEWEST sale per sku — that is what last_sale_usd means.
// A dated sale always beats an undated one; between two undated records the first wins (arbitrary
// but stable, and an undated record can never displace a dated one).
export function latestSalesBySku(records: any[]): Map<string, PaniniSale> {
  const by = new Map<string, PaniniSale>();
  const t = (r: PaniniSale) => (r.sold_at ? Date.parse(r.sold_at) : NaN);
  for (const raw of records ?? []) {
    const r = toSaleRecord(raw);
    if (!r) continue;
    const prev = by.get(r.sku);
    if (!prev) { by.set(r.sku, r); continue; }
    const a = t(r), b = t(prev);
    if (Number.isFinite(a) && (!Number.isFinite(b) || a > b)) by.set(r.sku, r);
  }
  return by;
}

// The sale-key shapes public.panini_sales_ingest STORES (2026-11-22, migration 20261122173500).
// ⚠ MUST MIRROR the SQL `WHERE` in that function: a key matching neither is dropped there with no
// error. Moonbirds (850178) keyed its sales `packcard-850178_104_7_7_10` and every one was dropped
// for weeks while its serials showed sales — the route now counts the keys the RPC will refuse.
//   `<card>__<serial>_<cap>`                         every 4-part card, Stickers, 850179, 2130
//   `packcard-<set>_<a>_<b>_<serial>_<cap>`          a 3-part card with single underscores (Moonbirds)
// 2026-11-22 (later): + the 6-number packcard shape (product 2077, 20261122221137).
// 2026-11-22 (evening): + a hyphenated third part (product 850147 sub-product 111938,
// packcard-850147_111938_2-2_5_21_79; 20261123045852).
// 2026-11-24: + a `_-<serial>-<cap>` serial suffix (product 1551 sub-product 284632,
// packcard-1551_284632_7103141_194_-2-3; 20261125031604).
export const PANINI_SALE_KEY_SHAPES: readonly RegExp[] = [/^[A-Za-z0-9_-]+__\d+_\d+$/, /^packcard-\d+_\d+_\d+_\d+_\d+$/, /^packcard-\d+_\d+_\d+_\d+_\d+_\d+$/, /^packcard-\d+_\d+_\d+-\d+_\d+_\d+_\d+$/, /^packcard-\d+_\d+_\d+_\d+_-\d+-\d+$/, /^packcard-\d+_\d+_\d+_\d+_ +_\d+_\d+$/];

// The sale keys in a batch that panini_sales_ingest will refuse (no recognised shape). A record with
// no key at all is counted too — it is a sale the history will never hold.
export function unrecognisedSaleKeys(records: any[]): string[] {
  const out: string[] = [];
  for (const r of records ?? []) {
    const k = String(r?.url_key ?? r?.sku ?? "").trim();
    if (!PANINI_SALE_KEY_SHAPES.some((re) => re.test(k))) out.push(k);
  }
  return out;
}

// Guard for the monotonic-write filter in the ingest route: only a strict, zone-explicit ISO
// stamp may be interpolated into a PostgREST .or() expression. Anything else falls back to an
// unconditional write, so an odd upstream date can never shape a filter string.
export function isStrictIsoUtc(v: string | null): v is string {
  return !!v && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?Z$/.test(v);
}

// panini-1.4.0 (2026-10-24, decided 10-19 under Trevor's "make decisions"; shipped by the first interactive
// session on/after 10-24, after the 1.3.x live read) — 1.3.1's rules, unchanged, with ONE input change made
// by the ROUTE: the 30-day `recent` read comes from the recorded sales feed (panini_recent_sales_fmv_v2 over
// panini_sales) instead of the per-serial last-sale columns (panini_recent_sales_fmv over
// panini_card_serials). A serial's last_sale_* holds ONE sale per serial, so a serial that traded twice in
// the window showed once and the 30-day COUNT — which 1.3.0's MEDIUM and 1.3.1's spike guard key on —
// under-read. Gate (panini_sales_fmv_backtest, 45 d, covered editions, next sale as truth): 10-19 sales
// median-3 MdAPE 11.8 % / within ±25 % 60.9 vs serials 13.4 / 59.4 (n 27,746); 10-24 at ship, on the 27,019
// targets both inputs price: 5.3 / 63.1 vs 8.3 / 62.0, plus 5,214 targets only the sales feed can price.
// This function only stamps the version: the arms are 1.3.1's, so a row is a 1.4.0 row exactly when the
// route fed it the v2 read. PANINI_FMV_ENGINE=1.3.1 is the kill switch (old read, old stamp).
export function toFmvRowV14(
  c: PaniniCardStats,
  nowIso: string,
  recent?: { fmv_usd: number; n_recent: number } | null,
  last?: { fmv_usd: number; n_sales: number } | null,
  spread?: { n_sales: number; min_usd: number; max_usd: number } | null,
  prior?: { prior_median_usd: number; n_prior: number } | null,
) {
  const row = toFmvRowV131(c, nowIso, recent, last, spread, prior)
  if (!row) return null
  return { ...row, algo_version: "panini-1.4.0" }
}

// panini-1.4.2 (2026-11-09, signup-wave remediation P1) — 1.4.0 with ONE rule added: HIGH needs DEPTH, not
// just agreement. 1.3.0's HIGH is "≥ 2 sales whose max/min ≤ 1.5, at any age", so two matching sales from
// August graded the same as a card trading daily. Measured on 1.4.x HIGH snapshots vs the next real sale
// (sales from 10-24 9 AM PT, covered editions, non-special; paired-read method), split by the edition's
// sales in the 30 days before the snapshot:
//     HIGH, 3+ in 30 d ..... n 3,504  within ±25 % 59.6  WAPE 26.4
//     HIGH, 2 in 30 d ...... n    94           51.1       33.9
//     HIGH, 1 in 30 d ...... n   131           48.1       61.2
//     HIGH, 0 in 30 d ...... n   410   35.0–60.9 by age   49.0–59.6
//     MEDIUM (all 3+) ...... n 1,210           38.7       53.8
// Thin HIGH (pooled ~47.6 / WAPE ~50) is a MEDIUM on dollar error, not a HIGH. So HIGH → MEDIUM unless the
// 30-day sales feed holds ≥ 3 sales. PRICES ARE UNCHANGED, and so is the HIGH+MEDIUM gate share — only the
// split moves. 1.4.1 (the LOW ask cap) is a DB trigger that appends `_askcap`; it is untouched.
// PANINI_FMV_ENGINE=1.4.0 is the kill switch.
export const PANINI_HIGH_MIN_RECENT = 3
export function toFmvRowV142(
  c: PaniniCardStats,
  nowIso: string,
  recent?: { fmv_usd: number; n_recent: number } | null,
  last?: { fmv_usd: number; n_sales: number } | null,
  spread?: { n_sales: number; min_usd: number; max_usd: number } | null,
  prior?: { prior_median_usd: number; n_prior: number } | null,
) {
  const row = toFmvRowV14(c, nowIso, recent, last, spread, prior)
  if (!row) return null
  const nRecent = Number(recent?.n_recent)
  if (row.confidence === "HIGH" && !(Number.isFinite(nRecent) && nRecent >= PANINI_HIGH_MIN_RECENT)) {
    row.confidence = "MEDIUM"
  }
  return { ...row, algo_version: "panini-1.4.2" }
}

// panini-1.5.0 (2026-12-29, Trevor's yes) — 1.4.2 with ONE rule added: a MEDIUM price of $5 or more is multiplied by
// 0.75. A MEDIUM card is priced on its recent sales, and those run above the NEXT sale. Scored on the PUBLISHED price
// (fmv_snapshots, after the live-ask cap; the cut re-run through that cap), non-special cards, engine price ≥ $5:
//     sales 11-14..12-07 ..... n 289  within ±25 % 32.5 → 43.3   WAPE 44 → 38   total / sold 121 → 96 %
//     sales 12-08..12-27 ..... n 268               38.4 → 47.4        47 → 39                123 → 96
//     sales 12-08..12-28 ..... n 541 (disjoint)    38.4 → 49.5        45 → 40                120 → 94
// NOT applied, by the same read: LOW (total / sold is already 97 % in December, because the offer pull corrects it; the
// cut took it to 80 %), HIGH, and prices under $5 (median ratio 1.00). A price above $10,000 is left alone so the cut
// can never carry one under the withhold ceiling. The `_thintrim` suffix marks a cut row, so the price can be explained
// and the re-price recorded in fmv_restatements. PANINI_FMV_ENGINE=1.4.2 is the kill switch.
export const PANINI_MEDIUM_TRIM = 0.75
export const PANINI_MEDIUM_TRIM_MIN_USD = 5
export const PANINI_MEDIUM_TRIM_MAX_USD = 10_000
export function toFmvRowV15(
  c: PaniniCardStats,
  nowIso: string,
  recent?: { fmv_usd: number; n_recent: number } | null,
  last?: { fmv_usd: number; n_sales: number } | null,
  spread?: { n_sales: number; min_usd: number; max_usd: number } | null,
  prior?: { prior_median_usd: number; n_prior: number } | null,
) {
  const row = toFmvRowV142(c, nowIso, recent, last, spread, prior)
  if (!row) return null
  const usd = row.fmv_usd
  if (row.confidence === "MEDIUM" && usd != null && usd >= PANINI_MEDIUM_TRIM_MIN_USD && usd <= PANINI_MEDIUM_TRIM_MAX_USD) {
    return { ...row, fmv_usd: Math.round(usd * PANINI_MEDIUM_TRIM * 100) / 100, algo_version: "panini-1.5.0_thintrim" }
  }
  return { ...row, algo_version: "panini-1.5.0" }
}

// Several captures of ONE pack in one batch (a drop page's packDetails + its MarketPackStats) carry
// DIFFERENT halves of the row: the drop page has Panini's primary price and no market stats, the
// marketplace payload the reverse. "Latest capture wins" erased whichever half came first. Merge per
// field instead — a later NON-NULL value wins, a null never overwrites; `raw` is shallow-merged.
export function mergePackRowsById<T extends Record<string, unknown>>(rows: T[]): T[] {
  const byId = new Map<string, T>();
  for (const r of rows) {
    const id = String(r.id);
    const prev = byId.get(id);
    if (!prev) { byId.set(id, { ...r }); continue; }
    const out: Record<string, unknown> = { ...prev };
    for (const [k, v] of Object.entries(r)) {
      if (k === "raw" && v && typeof v === "object" && prev.raw && typeof prev.raw === "object") out.raw = { ...(prev.raw as object), ...(v as object) };
      else if (v !== null && v !== undefined) out[k] = v;
    }
    byId.set(id, out as T);
  }
  return [...byId.values()];
}
