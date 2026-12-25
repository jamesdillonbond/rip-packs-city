// ingest-panini-runner.mjs — Panini Plane-A residential runner (DRAFT / not wired).
//
// Runs on a RESIDENTIAL machine with a Chrome profile already logged into
// nft.paniniamerica.net. It drives that logged-in session with Playwright, lets the
// SITE sign every /onepanini request natively (so RPC never reproduces the 15-minute
// signature or holds the raw token), intercepts the responses, and POSTs normalized
// batches to RPC's panini-ingest route. Same shape as scripts/ingest-allday-badges.mjs.
//
// Go-live: move to scripts/, `npm i -D playwright`, set the env below, schedule it
// (e.g. every few hours) on the residential box.
//
//   PANINI_USER_DATA_DIR   path to a Chrome user-data dir already logged into Panini
//   RPC_PANINI_INGEST_URL  https://www.rippackscity.com/api/cron/panini-ingest
//   INGEST_SECRET_TOKEN    RPC ingest bearer (lives only on this box)
//   PANINI_PSKU_FILE       (optional) newline list of edition pskus to walk; else uses
//                          the enumeration harvested live from the grid — the
//                          getMarketPlaceList network capture (a) plus the card-image
//                          URL scrape (b); see the ENUMERATION notes below.
//   PANINI_OPS_CAPTURE_FILE (optional) JSONL path for the /onepanini REQUEST+response
//                          operation capture (default panini-ops-capture.jsonl). Every
//                          run appends one line per /onepanini exchange: the request
//                          postData (the GraphQL op + variables the SPA actually sent),
//                          HTTP status, response data keys, and item counts. This is the
//                          instrument for finding a NON-marketplace enumeration op — the
//                          #1 Panini go-live blocker (discovery is listing-GATED via
//                          getMarketPlaceList; see the 2026-07-19 handoff).
//   PANINI_DISCOVERY_HOLD_MIN (optional) if >0, after attaching the capture listener the
//                          runner opens the site and WAITS this many minutes so YOU can
//                          click through set/checklist/"collection" browse views, a
//                          cardset-filtered marketplace grid, and card detail pages in
//                          the CDP Chrome — every /onepanini request body those views
//                          fire lands in the ops-capture file. Use with PANINI_CDP_URL.
//   PANINI_DISCOVERY_ONLY  (optional) "1" = exit after the discovery hold (skip the
//                          grid walk entirely) — for a quick manual capture session.
//   PANINI_SALES_HISTORY   (optional) "0" = do NOT open each card's SALES HISTORY tab.
//                          Kill switch for the realized-sales capture (see SALES below) if it
//                          ever costs too much walk budget or draws 429s; the rest of the walk
//                          is unaffected.
//
// SALES (2026-08-08 — the replacement price path). getPskuTotalCardsList's brought_at_price has
// been JSON null for every serial since 2026-07-29 and NO request shape recovers it: the A/B
// varied listType across all four real values plus a nonsense control and got the identical 10
// rows / 10 nulls each time, from a fully signed request on Panini's own front end. Realized
// prices instead come from op `nftSalesData` (url_key = our panini_card_serials.sku exactly,
// txn_amount = price, purchased_date, buyer/seller/hash/sale_type).
// ⚠ That op does NOT fire on a card detail page load — measured over 33,692 captured /onepanini
// exchanges, nftSalesData appears ZERO times while getCardMarketStats appears 2,477. It fires
// only when the SALES HISTORY tab is ACTIVATED, so capturing it is not just a listener filter:
// the walk has to click the tab (openSalesHistory below). Clicking lets the SPA build and sign
// the request natively — the runner never constructs one (a hand-built POST gets 426).

import { chromium } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
// Pure enumeration-progress helpers, extracted so the stop decision is unit-testable without a
// browser (this file calls main() at import). See panini-enum-progress.mjs for the full why.
import { enumProgress, stepStability, enumStopReason } from "./panini-enum-progress.mjs";
import { tagSaleRecords } from "./panini-sales-list.mjs";
import { collectChallenges } from "./panini-challenges.mjs";
import { collectCrafting, craftEventsIn } from "./panini-crafting.mjs";
import { saleListOf } from "./panini-sales-list.mjs";
import { buildWalkOrder } from "./panini-walk-order.mjs";
import { selectPackPages } from "./panini-pack-pages.mjs";
import { appliedSportOf, sameSport, sportParamOf, PANINI_FILTER_CACHE, clearFilterCacheInPage } from "./panini-grid-sport.mjs";
import { createStallWatchdog } from "./panini-stall-watchdog.mjs";
import { focusChildPlan, waitForChild } from "./panini-focus-child.mjs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isPackishEvidence, subpackUrlsFromHtml, packGridCandidates } from "./panini-pack-grid.mjs";

const RUN_STARTED_AT = Date.now();
// A plain timer. page.waitForTimeout THROWS once the page is closed, which is how a closed tab
// became a fatal crash (2026-10-03); waiting never needed the page.
const wait = (ms) => new Promise((res) => setTimeout(res, ms));

const USER_DATA_DIR = process.env.PANINI_USER_DATA_DIR;
const INGEST_URL = process.env.RPC_PANINI_INGEST_URL;
// FOCUS CHILD (2026-11-22) — see scripts/panini-focus-child.mjs. A second runner process, started
// by a scheduled run, that walks ONLY the products the route names in focus_set_ids. Its log lines
// carry a "[focus]" prefix so the shared panini-run.log stays readable.
const FOCUS = process.env.PANINI_FOCUS === "1";
if (FOCUS) {
  for (const k of ["log", "error"]) { const f = console[k].bind(console); console[k] = (...a) => f("[focus]", ...a); }
}
let FOCUS_SET_IDS = [];
// HOT MODE (2026-12-06) — a focus child that walks the recently sold cards the route serves to
// `?focus=1&hot=1`, and nothing else: no grid, no known list, no pack page. See panini-focus-child.mjs.
const HOT = FOCUS && process.env.PANINI_HOT === "1";
let HOT_AVAILABLE = 0; // scheduled run: how many recently sold cards the route has waiting
let HOT_ANSWER = false; // hot child: the route answered in hot mode (an older deploy does not)
const INGEST_TOKEN = process.env.INGEST_SECRET_TOKEN;
const BASE = "https://nft.paniniamerica.net";

// Pack pages: /marketplace-details/subpack-<x>-<pack_id>.html  (Hobby pack_id 1038 confirmed).
// MULTI-PRODUCT (2026-09-28): the pack list now comes from the DB (panini_pack_pages, served by the
// ingest route's GET as `pack_urls`) plus whatever pack links this walk harvests. This array is only
// the FALLBACK for when that read fails, so a registry outage keeps today's WC coverage.
// WC2026 Prizm World Cup Soccer packs (both captured live via Chrome 2026-07-16):
const PACK_URLS = [
  `${BASE}/marketplace-details/subpack-5270763-1038.html`, // Hobby  (pack_id 1038) — live: ~9,504 unopened, floor ~$249
  `${BASE}/marketplace-details/subpack-5294230-1039.html`, // FOTL   (pack_id 1039) — captured 07-16
  // Add craft/challenge packs here if RPC decides to cover them.
];

// Edition pages: /marketplace-details/<psku>.html
// psku format (CORRECTED 2026-07-19 — the old comment had the last two fields swapped):
//   packcard-<setId>_<parallelSetId>_<cardId>_<playerId>
// Field 2 has 54 distinct values (= the 54 parallel-set names), field 4 has 474 (= the
// checklist players). playerId is NOT derivable from cardId (41 distinct offsets within
// Base Prizms Red alone), so pskus cannot be constructed offline — see
// docs/handoff-2026-07-19-panini-catalog-and-candy-offers.md before re-attempting.
// The Soccer grid mixes >=5 products; the WC2026 Prizm setId is CONFIRMED = 2332 (verified live
// 2026-07-16 on Base Prizms Red/Silver + Prizmania cards). SCOPE the harvest to packcard-2332_*.
// Card detail DOM labels map to the API fields: UNCLAIMED=unopened_pack_count(still_in_packs),
// WITH COLLECTORS=with_collectors_count(pulled), BURNED=burned_count, REMAINING SUPPLY=end_seq(mint_cap). Enumeration on the box: this Playwright runner's
// page.on("response") intercepts /onepanini at the NETWORK layer (a page-context fetch/XHR
// override does NOT work — the app closes over fetch before injection; verified 07-16).
// Harvest by BOTH (a) intercepting the grid getMarketPlaceList response (page.on("response")
// below), AND (b) scrolling the virtualized grid and collecting packcard-<...> pskus from the
// card image URLs (harvestDomPskus, merged into the same enumPskus set during the scroll loop) —
// (b) recovers cards whose getMarketPlaceList fired before the listener attached or that the SPA
// re-rendered from its store without a fresh fetch.
function loadPskus() {
  if (process.env.PANINI_PSKU_FILE && fs.existsSync(process.env.PANINI_PSKU_FILE)) {
    return fs.readFileSync(process.env.PANINI_PSKU_FILE, "utf8").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  }
  return ["packcard-2332_486964_12579093_31"]; // sample (Désiré Doué Maple Leaf /9)
}

// ENUMERATION (verified live 2026-07-16): the grid getMarketPlaceList response is
//   { data: { products: { items: [ {psku, sku, athlete, team, cardset, rarity, end_seq(cap),
//     best_offer, buy_now_price, crypto_sale_count, nft_type, thumbnail, image}, ... ] } } }
// The 30-item page enumerates editions but does NOT carry the pull residual
// (unopened_pack_count) — that is per-card getCardMarketStats only, which is why the runner
// must ALSO walk each psku's detail page. INTERCEPTION: the app reads responses via
// Response.text() then JSON.parse. That only breaks IN-PAGE injection; Playwright's
// page.on("response") + resp.json() reads the body at the CDP/network layer independent of
// the page's JS, so the network capture below works regardless.
// Filter enumeration to WC Prizm with psku.startsWith("packcard-2332_").
const BATCH = 60;

const BACKUP_FILE = process.env.PANINI_BACKUP_FILE || "panini-capture.jsonl";
// Size cap (2026-08-13). This appends EVERY batch of EVERY 4-hourly walk, forever, and nothing
// prunes it on success — measured 1.27 GB on Trevor's box after ~4 weeks live. The disk is the
// small half. The real defect: scripts/panini-replay.mjs does readFileSync(file, "utf8"), and
// Node's MAX_STRING_LENGTH is 536,870,888 bytes on 64-bit, so past ~512 MB the recovery tool this
// backup EXISTS to feed can no longer read it — the safety net stops being a safety net silently,
// and you only discover it at the moment you need it. (replay now streams, but keep the bound:
// the recovery window is one walk, so batches older than a day or two have no consumer at all.)
// Same treatment as the ops-capture file below — rotate rather than truncate, so a recovery that
// is already in flight keeps its evidence. Override with PANINI_BACKUP_MAX_BYTES.
const BACKUP_MAX_BYTES = Number(process.env.PANINI_BACKUP_MAX_BYTES || 100 * 1024 * 1024);
let backupBytes = -1; // lazily seeded from the existing file, then tracked in-process
function appendBackup(line) {
  try {
    if (backupBytes < 0) { try { backupBytes = fs.statSync(BACKUP_FILE).size; } catch { backupBytes = 0; } }
    if (backupBytes + line.length > BACKUP_MAX_BYTES) {
      try { fs.renameSync(BACKUP_FILE, BACKUP_FILE + ".1"); } catch {}
      backupBytes = 0;
    }
    fs.appendFileSync(BACKUP_FILE, line);
    backupBytes += line.length;
  } catch {}
}
async function post(payload) {
  const n = (payload.cards?.length || 0) + (payload.packs?.length || 0) + (payload.serials?.length || 0) + (payload.sales?.length || 0)
    + (payload.products?.length || 0) + (payload.pack_pages?.length || 0);
  // An enum-only payload carries no rows but IS worth posting: it is the only record of how much
  // of the grid this walk actually enumerated, and that number previously existed nowhere except
  // a console line nobody reads and a size-capped local JSONL that rotates. A walk that enumerates
  // far less than usual is otherwise indistinguishable from a walk that ran normally.
  if (!n && !payload.enum && !payload.stall && !payload.pack_drops && !payload.challenges && !payload.crafting) return;
  // ALWAYS append the batch to a local backup first — a captured walk is never lost to a bad token;
  // scripts/panini-replay.mjs can POST the file once auth is fixed (no re-walk).
  appendBackup(JSON.stringify(payload) + "\n");
  // Retry transient POST failures (network blip / cold lambda). The batch is already in the backup
  // file, so a permanent failure is recoverable via scripts/panini-replay.mjs — but retrying here
  // means a blip doesn't silently cost a batch of live data.
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(INGEST_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${INGEST_TOKEN}` },
        body: JSON.stringify(payload),
      });
      console.log(`[panini-runner] posted cards=${payload.cards?.length||0} packs=${payload.packs?.length||0} serials=${payload.serials?.length||0} sales=${payload.sales?.length||0} -> ${r.status}${attempt>1?` (attempt ${attempt})`:""}`);
      if (r.ok || r.status === 401 || r.status === 403) return; // 4xx auth won't fix on retry
    } catch (e) {
      console.log(`[panini-runner] post attempt ${attempt} failed: ${e.message}`);
    }
    if (attempt < 3) await new Promise((res) => setTimeout(res, attempt * 1500));
  }
  console.log("[panini-runner] post FAILED after 3 attempts — batch preserved in the backup file; replay with scripts/panini-replay.mjs");
}

// Our own catalogue, stalest first. Added 2026-09-19 — see the long WHY on the GET arm of
// app/api/cron/panini-ingest/route.ts. Returns [] on ANY failure so the caller degrades to the
// old shuffle rather than to a fixed order (which would be worse than what we had).
async function fetchWalkOrder() {
  try {
    // No `limit` — the runner needs the WHOLE catalogue. A trimmed list would make every
    // recently-walked edition look like a brand-new discovery to the classifier below, and
    // brand-new discoveries are walked FIRST. `complete` is the route's own statement that
    // nothing was paged off or trimmed; without it the classifier must not run.
    const getUrl = FOCUS ? `${INGEST_URL}${INGEST_URL.includes("?") ? "&" : "?"}focus=1${HOT ? "&hot=1" : ""}` : INGEST_URL;
    // 2026-12-19: retried like post() above. One failed GET used to cost a whole run: on 12-18 16:00 PT
    // the single attempt failed, the run fell back to shuffle (and, with no run_mode answer, to a FULL
    // run in a WALK slot), and walked 141 cards where a walk-only run writes ~1,000+. 401/403 are not
    // retried (a bad token will not heal in 30 s). A body that fails to parse is retried too.
    let j = null;
    for (let attempt = 1; attempt <= 3 && j === null; attempt++) {
      try {
        const r = await fetch(getUrl, { headers: { Authorization: `Bearer ${INGEST_TOKEN}` } });
        if (r.ok) { j = await r.json(); break; }
        console.log(`[panini-runner] walk-order GET attempt ${attempt} -> ${r.status}`);
        if (r.status === 401 || r.status === 403) break;
      } catch (e) {
        console.log(`[panini-runner] walk-order GET attempt ${attempt} failed: ${e.message}`);
      }
      if (attempt < 3) await new Promise((res) => setTimeout(res, attempt * 10000));
    }
    if (j === null) { console.log("[panini-runner] walk-order GET failed after retries; falling back to shuffle"); return { list: [], complete: false, priority: [] }; }
    // Walk scope first: the route says which products' cards to walk. Absent (an older deploy) or
    // empty -> the historical WC-only scope, never "everything".
    const sids = Array.isArray(j?.walk_set_ids) ? j.walk_set_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
    if (sids.length) WALK_SETS = new Set(sids);
    if (Array.isArray(j?.discovery_sports) && j.discovery_sports.length) DISCOVERY_SPORTS = j.discovery_sports.filter((x) => typeof x === "string" && x);
    if (Array.isArray(j?.full_enum_sports) && j.full_enum_sports.length) FULL_ENUM_SPORTS = new Set(j.full_enum_sports.filter((x) => typeof x === "string"));
    if (j?.run_mode === "walk") RUN_MODE = "walk";
    if (j?.run_mode === "focus") RUN_MODE = "focus";
    FOCUS_SET_IDS = Array.isArray(j?.focus_set_ids) ? j.focus_set_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
    HOT_AVAILABLE = Number.isInteger(j?.hot_available) && j.hot_available > 0 ? j.hot_available : 0;
    HOT_ANSWER = j?.hot === true;
    // A hot child enumerates NOTHING. The route sends discovery_sports [] in hot mode, and the line above
    // keeps the built-in default on an empty list, so the scope is cleared here by name.
    if (HOT) { DISCOVERY_SPORTS = []; FULL_ENUM_SPORTS = new Set(); }
    if (Array.isArray(j?.pack_urls)) SERVED_PACK_URLS = j.pack_urls.filter((x) => typeof x === "string" && x.startsWith(BASE + "/"));
    const list = Array.isArray(j?.pskus) ? j.pskus.filter((x) => typeof x === "string" && isWalked(x)) : [];
    const complete = j?.complete === true;
    // Held-but-uncatalogued editions (2026-09-29): walked BEFORE fresh discoveries. Absent (an
    // older deploy) -> [] and the order is exactly what it was.
    const priority = Array.isArray(j?.priority_pskus) ? j.priority_pskus.filter((x) => typeof x === "string" && isWalked(x)) : [];
    console.log(`[panini-runner] walk order: ${list.length} known pskus, stalest first, complete=${complete} (oldest last_seen_at ${j?.oldest_last_seen_at ?? "?"}); walk sets=[${[...WALK_SETS].join(",")}] sports=[${DISCOVERY_SPORTS.join(",")}] pack pages=${SERVED_PACK_URLS ? SERVED_PACK_URLS.length : "fallback"} priority=${priority.length} run=${RUN_MODE}`);
    return { list, complete, priority };
  } catch (e) {
    console.log(`[panini-runner] walk-order GET failed: ${e.message}; falling back to shuffle`);
    return { list: [], complete: false, priority: [] };
  }
}

// (WC_PREFIX "packcard-2332_" retired 2026-09-28: the product gate is WALK_SETS / isWalked below;
// 2332 = WC2026 Prizm World Cup Soccer, verified live 2026-07-16.)
// MULTI-PRODUCT (2026-09-28). A psku's field 1 is its card PRODUCT (2332 = WC Prizm). The runner
// sees every product each sport's grid serves (and reports them — that is how the panini_products
// registry fills), but only WALKS the products the ingest route names in walk_set_ids. The defaults
// below are the pre-registry behaviour, used whenever the route cannot be read.
let WALK_SETS = new Set([2332]);
// The product RPC prices (panini FMV engine). Walk-order weighting reads it; it is NOT a walk gate.
const PRICED_SET_ID = 2332;
let DISCOVERY_SPORTS = ["Soccer"];
let FULL_ENUM_SPORTS = new Set(["Soccer"]);
let SERVED_PACK_URLS = null; // null = the route did not answer -> PACK_URLS fallback
// "full" | "walk" (2026-10-03, lib/chains/panini/run-mode.ts): a WALK run skips the sport grids, the
// pack grid and the pack pages and spends the whole run on cards. Unknown/absent -> full, as before.
let RUN_MODE = "full";
function setIdOf(psku) {
  const m = typeof psku === "string" ? psku.match(/^packcard-(\d+)_/) : null;
  return m ? Number(m[1]) : null;
}
function isWalked(psku) { const sid = setIdOf(psku); return sid !== null && WALK_SETS.has(sid); }
// Pack links on any page the walk visits: marketplace subpack pages and /pack-<name>.html drop pages.
// 2026-09-29: the site links drop pages WITHOUT ".html" (/pack-2026_Panini_NFT_Prizm_WNBA_Packs), so
// the first version (".html" required) harvested 0 links while those two sat in packish_unmatched.
// ".html" is optional here and added back by packPageKey, so both spellings are one page.
const PACK_LINK_RE = /^https:\/\/nft\.paniniamerica\.net\/(?:marketplace-details\/subpack-\d+-\d+|pack-[^/?#.]+)(?:\.html)?$/;
function packPageKey(u) { return u.endsWith(".html") ? u : u + ".html"; }

async function main() {
  const CDP = process.env.PANINI_CDP_URL; // e.g. http://localhost:9222 — connect to YOUR real logged-in Chrome
  if (!INGEST_URL || !INGEST_TOKEN) throw new Error("missing env (RPC_PANINI_INGEST_URL / INGEST_SECRET_TOKEN)");
  if (!CDP && !USER_DATA_DIR) throw new Error("set PANINI_CDP_URL (recommended — connect to your real Chrome) OR PANINI_USER_DATA_DIR");

  let ctx, browser = null;
  if (CDP) {
    // RECOMMENDED for bot-walled Panini: drive your OWN Chrome (real fingerprint + your live
    // login + wallet session). Launch it first with:
    //   chrome.exe --remote-debugging-port=9222 --user-data-dir="C:/Users/TDill/panini-cdp-profile"
    // log into Panini there once, then run this with PANINI_CDP_URL=http://localhost:9222
    browser = await chromium.connectOverCDP(CDP);
    ctx = browser.contexts()[0] || await browser.newContext();
    console.log(`[panini-runner] connected over CDP (${CDP}) — using your real Chrome`);
  } else {
    ctx = await chromium.launchPersistentContext(USER_DATA_DIR, { headless: process.env.PANINI_HEADLESS !== "false" });
  }
  // A FRESH TAB PER RUN (2026-11-03, measured): the runner used to drive whichever tab was already
  // open in the CDP Chrome — the SAME long-lived tab, run after run. A/B on one card, same code,
  // alternated twice: on that old tab serial paging took 27 s and the SALES HISTORY tab never fired
  // in time (no TOP, no RECENT); on a fresh tab in the same Chrome, 3.5 s and both lists captured in
  // 0.7 s. That degradation is what three same-day fixes (bfe6467, 9dcf8ae, c02ce193e) read as "TOP
  // is slow". The run now opens its own tab, records its CDP target id, and closes it at the end; a
  // tab a crashed run left behind is closed BY TARGET ID at the next start — never by evaluating in
  // other tabs (a second client's evaluate in a busy tab hung a run on 11-03).
  // Overridable (2026-11-22) so a focus child never reads — and closes — the scheduled run's tab.
  const RUNNER_TAB_FILE = process.env.PANINI_RUNNER_TAB_FILE || path.join(os.homedir(), ".panini-runner-tab.json");
  async function targetIdOf(pg) {
    try { const s = await ctx.newCDPSession(pg); const { targetInfo } = await s.send("Target.getTargetInfo"); await s.detach().catch(() => {}); return targetInfo?.targetId ?? null; } catch { return null; }
  }
  async function closeLeftoverRunnerTab() {
    let prev = null; try { prev = JSON.parse(fs.readFileSync(RUNNER_TAB_FILE, "utf8"))?.targetId ?? null; } catch {}
    if (!prev) return;
    try {
      const bs = await browser.newBrowserCDPSession();
      const { targetInfos } = await bs.send("Target.getTargets");
      if (targetInfos.some((t) => t.targetId === prev)) { await bs.send("Target.closeTarget", { targetId: prev }); console.log("[panini-runner] closed the tab a previous run left open"); }
      await bs.detach().catch(() => {});
    } catch {}
  }
  async function openRunnerPage() {
    if (!CDP) return ctx.pages().find((pg) => !pg.isClosed()) || await ctx.newPage();
    const pg = await ctx.newPage();
    const targetId = await targetIdOf(pg);
    try { fs.writeFileSync(RUNNER_TAB_FILE, JSON.stringify({ targetId, at: new Date().toISOString() })); } catch {}
    return pg;
  }
  if (CDP) await closeLeftoverRunnerTab();
  let page = await openRunnerPage();
  async function closeRunnerPage() {
    if (!CDP || !page || page.isClosed()) return;
    await Promise.race([page.close().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
  }

  // PREFLIGHT: empty POST returns 202 on good auth, 401 on bad token — fail fast before the walk.
  {
    const pf = await fetch(INGEST_URL, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${INGEST_TOKEN}` }, body: "{}" });
    if (pf.status !== 202) {
      console.error(`[panini-runner] AUTH PREFLIGHT FAILED: POST ${INGEST_URL} -> ${pf.status}. Your INGEST_SECRET_TOKEN does not match the deployed route (it accepts INGEST_SECRET_TOKEN or CRON_SECRET). Fix the token and rerun; not walking cards.`);
      await closeRunnerPage();
      if (CDP) { await browser.close().catch(() => {}); } else { await ctx.close().catch(() => {}); }
      process.exit(3);
    }
    console.log("[panini-runner] auth preflight OK (202)");
  }

  let cards = [], packs = [], serials = [], sales = [];
  const enumPskus = new Set();
  // Products whose pskus Panini's OWN API answers in THREE fields (2026-11-08): newer lines —
  // 850180 2026 Prizm WC Stickers, 2130 / 850178 / 850179 — are packcard-<setId>_<a>_<b>, where
  // older ones are packcard-<setId>_<parallelSetId>_<cardId>_<playerId>. Learned from the network
  // path (a) so the DOM fallback (b) can accept a 3-field psku for THOSE products only: a 3-field
  // match on a 4-field product is the truncated base key (b) must never add to the walk.
  const threeFieldSets = new Set();
  let currentPackId = null; // set before each pack-page goto so packs get their real id
  let currentPackUrl = null; // ...and the page they came from (panini_pack_state.page_url)
  const nationByPsku = {}; // psku -> country (only the grid list carries team; per-card API does not)
  let opCount = 0; const dataKeys = new Set();
  let salesRecords = 0, salesPages = 0, salesTabMissed = 0;
  // nftSalesData RESPONSES seen, counted BEFORE the data guard (2026-11-03). Since ~10-24 Panini
  // answers ~60 % of TOP-SALES reads with HTTP 200 and `data: null` — on editions that DO have
  // sales (sampled: 10/10 of the empty pskus hold 4-40 sales in panini_sales). The tab-open wait
  // keyed only on records arriving, so every such card burned the full 5 s deadline on the first
  // locator, then a second 5 s on the third (it matches the same, already-open tab and fires
  // nothing), and then SKIPPED the recent list. That is the per-card cost rise in panini-run.log:
  // ~6 s/card when tabs open, 13-25 s/card on the walks where tab_missed dominates.
  let salesResponses = 0, salesTabEmpty = 0;
  // ⚠ CORRECTION (same day, ~12:50 PM PT, read from the noon run's ops capture): the "empty" TOP reads
  // are not Panini refusing — 780 of 790 are a STALE request the SPA fires for the PREVIOUS card's psku
  // (request `psku=` ≠ the page's psku) when the tab opens. On 531 of 1,402 pages that stale read is the
  // only one; on 253 the real read for this card follows, median 6.5 s later — in the old ladder that
  // was the 2nd/3rd locator RE-CLICKING the already-open tab. Counting every nftSalesData response (the
  // first version of this fix) made the wait end on the stale one and drop those 253 real reads. So:
  // count only responses whose request names THIS card, and on a stale-only answer re-click the tab.
  // ⚠ SECOND CORRECTION (2026-11-03 ~3:30 PM PT, read from the 2 PM run's ops capture, 112 cards): the
  // "stale" read is not a request the SPA fires for the previous card. It is that card's OWN TOP-SALES
  // request, still unanswered when the walk navigated away; its body read then fails (data_keys null)
  // and captureOp stamps it with the NEW page's URL — every one lands at t=0 of the next page, ~1.2 s
  // BEFORE that page's own first op. 85 of 112 cards had ONLY that; 15 got their own TOP and then
  // RECENT ~0.7 s after it. So TOP is SLOW (or never answers) on most cards, RECENT is fast, and the
  // 9dcf8ae re-clicks fired more slow TOP reads and then SKIPPED RECENT — the list that moves
  // coverage (2 PM: 1.2 records/card, 19 min per 50 cards). Now: once the tab has FIRED this card's
  // request, switch to RECENT at once, and give TOP only a bounded grace from the click. A response
  // naming another card is counted as LATE (it arrived after the walk left that card).
  let currentWalkPsku = null, lateSalesResponses = 0;
  // Per-card nftSalesData traffic for currentWalkPsku: requests FIRED (the request event, synchronous)
  // and answers READ (after the body), split by list. Reset when the walk moves to a card.
  let cardSales = { reqTop: 0, reqRecent: 0, respTop: 0, respRecent: 0 };
  let topAnswered = 0, topUnanswered = 0;
  const TOP_WAIT_MS = Number(process.env.PANINI_SALES_TOP_WAIT_MS || 6000);
  const saleReqPsku = (resp) => { const m = (resp.request().postData() || "").match(/psku=([\w-]+)/); return m ? m[1] : null; };
  function onSalesRequest(req) {
    try {
      if (!req.url().includes("/onepanini")) return;
      const post = req.postData() || "";
      if (!post.includes("nftSalesData")) return;
      const m = post.match(/psku=([\w-]+)/);
      if (currentWalkPsku && m && m[1] !== currentWalkPsku) return;
      if (saleListOf(post).list === "recent") cardSales.reqRecent++; else cardSales.reqTop++;
    } catch {}
  }
  // Which list each sale record came from (2026-09-28): the ingest keeps every record in
  // panini_sales, and only RECENT-list records move an edition's coverage. untagged > 0 means the
  // request's list field was not recognised (scripts/panini-sales-list.mjs).
  const salesByList = { top: 0, recent: 0, untagged: 0 };
  // Grid-enumeration progress (2026-08-15). Counts EVERY product the grid returns, not just the
  // WC-Prizm subset, because the stability heuristic below has to be able to tell "the grid is
  // exhausted" apart from "this stretch of the grid happens to be other soccer product". The
  // marketplace grid the walk scrolls is filtered ONLY by sport=Soccer (confirmed live: the
  // products op sends applied_filters:"marketplace-nfts?sport=Soccer&p=N"), and it mixes >=5
  // products — so WC cards arrive in clumps and a WC-only progress signal reads a run of
  // non-WC pages as "no new cards" and stops the walk while the server is still serving.
  let gridSeen = 0, gridPages = 0;
  // Product sightings for the registry: setId -> { sport, items } (the sport whose grid served it
  // most this walk). Fed by BOTH enumeration sources, for EVERY product, walked or not.
  let currentSport = null;
  const sightings = new Map();
  // One grid item per setId (the first seen), so a product can be IDENTIFIED — a setId alone does
  // not say "WNBA" (2026-09-28: 129 setIds sighted, none nameable). Stored as panini_products.sample.
  const sampleBySet = new Map();
  function sampleOf(it) {
    const sid = setIdOf(String(it?.psku ?? ""));
    if (sid === null || sampleBySet.has(sid)) return;
    const pick = (v) => (typeof v === "string" ? v.slice(0, 120) : v ?? null);
    sampleBySet.set(sid, { psku: pick(it.psku), athlete: pick(it.athlete), team: pick(it.team), cardset: pick(it.cardset), rarity: pick(it.rarity) });
  }
  // Pack-page evidence (2026-09-28): the WNBA /pack-<name>.html page was walked and captured
  // nothing, so record WHAT each pack-page visit fired, and the first response object that looks
  // like pack data from ANY operation. Read back as panini_pack_pages.last_ops / last_pack_like.
  let packVisitOps = null, packVisitPackLike = null, packVisitSetIds = null;
  // PACK DROPS (2026-11-08): Panini's store lists — `packs` (on sale now) and `packsTimeline`
  // (every release, by year) — carry the real release date of each pack. Kept as the SPA received
  // them; the route normalizes (lib/panini/pack-drops.ts) into panini_pack_drops.
  const storeDrops = { store: [], timeline: [] };
  // CRAFTING (2026-12-24): the burn page's events, as Panini answered them (scripts/panini-crafting.mjs).
  const craftEvents = [];
  let craftWatch = false;
  function opNameOf(resp) {
    try {
      const pj = JSON.parse(resp.request().postData() || "null");
      return pj?.operationName || (typeof pj?.query === "string" ? (pj.query.match(/(?:query|mutation)\s+(\w+)/) || [])[1] : null) || "unknown";
    } catch { return "unknown"; }
  }
  function findPackLike(o, depth) {
    if (!o || typeof o !== "object" || depth > 6) return null;
    if (!Array.isArray(o) && (o.pack_sku != null || o.total_pack_qty != null)) return o;
    for (const k in o) { const v = o[k]; if (v && typeof v === "object") { const r = findPackLike(v, depth + 1); if (r) return r; } }
    return null;
  }
  // `applied` = the sport the grid REQUEST applied (scripts/panini-grid-sport.mjs). A sighting is
  // credited to it, not to the sport the loop navigated to, whenever the two differ (2026-11-22).
  // appliedBySport[loop sport][applied sport] counts grid pages, so a mismatch is visible in the
  // panini-ingest-enum marker instead of silently relabelling products.
  const appliedBySport = {};
  function sight(psku, applied) {
    const sid = setIdOf(psku);
    if (sid === null) return;
    const sport = applied && !sameSport(applied, currentSport) ? applied : currentSport;
    const k = `${sid}|${sport ?? "?"}`;
    // DISTINCT cards, not grid rows (2026-11-23): the infinite-scroll grid serves one card more than
    // once (NWSL sets read ~3 sightings per catalogued card on all three products at once), so a raw
    // count made the focus scan's "catalogue < share x grid" test true forever on a caught-up drop.
    let seen = sightings.get(k);
    if (!seen) sightings.set(k, (seen = new Set()));
    seen.add(psku);
  }
  // Pack links harvested from every page the walk visits (discovery -> panini_pack_pages).
  const harvestedPackUrls = new Set();
  const packishUnmatched = new Set();
  const navHrefs = new Set(); // every on-site link seen on the home page + first grid: pack-grid candidates
  async function harvestPackLinks() {
    let hrefs = [];
    try {
      hrefs = await page.evaluate(() => Array.from(document.querySelectorAll("a[href]")).map((a) => a.href || ""));
    } catch { return 0; }
    let added = 0;
    if (navHrefs.size < 2000) for (const h of hrefs) navHrefs.add(String(h));
    for (const h of hrefs) {
      const u = String(h).split("#")[0].split("?")[0];
      if (PACK_LINK_RE.test(u)) { const k = packPageKey(u); if (!harvestedPackUrls.has(k)) { harvestedPackUrls.add(k); added++; } }
      // Evidence for the pattern itself (0 links matched on 2026-09-28): keep a few pack-ish hrefs
      // that did NOT match, so a wrong PACK_LINK_RE is visible in the enum marker.
      // /packcard- links are CARD pages; they filled all 15 slots on every walk and hid real pack links.
      else if (isPackishEvidence(u) && packishUnmatched.size < 15) packishUnmatched.add(u.slice(0, 200));
    }
    return added;
  }
  const DEBUG = process.env.PANINI_DEBUG === "1";
  // Recursively find every realized-sale record in an nftSalesData payload. Keyed on the FIELDS
  // that were verified live (url_key + txn_amount) rather than a nesting path, because the op was
  // observed on exactly ONE psku — a shape assumption drawn from n=1 is the thing most likely to
  // be wrong here, and a field match survives it. Stops descending at a matched record.
  function findSaleRecords(o, depth, out) {
    if (!o || typeof o !== "object" || depth > 6) return;
    if (Array.isArray(o)) { for (const v of o) findSaleRecords(v, depth + 1, out); return; }
    if (o.url_key != null && o.txn_amount != null) { out.push(o); return; }
    for (const k in o) { const v = o[k]; if (v && typeof v === "object") findSaleRecords(v, depth + 1, out); }
  }
  // Recursively find every {items:[...]} array anywhere in the payload (enumeration shape can vary).
  function findItems(o, depth, out) {
    if (!o || typeof o !== "object" || depth > 5) return;
    if (Array.isArray(o.items)) out.push(...o.items);
    for (const k in o) { const v = o[k]; if (v && typeof v === "object") findItems(v, depth + 1, out); }
  }
  // /onepanini operation capture (2026-07-19): record every REQUEST payload the SPA
  // sends (op + variables) alongside what came back, so a capture session can answer
  // "is there any operation that returns cards independent of listing status?" —
  // the decision question for replacing listing-gated enumeration. Appends JSONL;
  // failures are swallowed (capture must never break the scheduled ingest run).
  const OPS_FILE = process.env.PANINI_OPS_CAPTURE_FILE || "panini-ops-capture.jsonl";
  // Size cap: this runs on Trevor's residential box every 4h forever, and each walk appends
  // a few hundred lines (request payloads truncated to 20k each). Without a bound that is
  // ~3-4 MB/day compounding with nothing ever reading it. Keep ONE rotated generation so a
  // capture session's evidence survives, then start fresh. Override with the env var.
  const OPS_MAX_BYTES = Number(process.env.PANINI_OPS_CAPTURE_MAX_BYTES || 25 * 1024 * 1024);
  let opsBytes = -1; // lazily seeded from the existing file, then tracked in-process
  function captureOp(resp, parsed) {
    try {
      const req = resp.request();
      const post = req.postData() || null;
      let opName = null;
      if (post) {
        try {
          const pj = JSON.parse(post);
          opName = pj?.operationName || (typeof pj?.query === "string" ? (pj.query.match(/(?:query|mutation)\s+(\w+)/) || [])[1] : null) || null;
        } catch {}
      }
      const d = parsed?.data;
      const counts = {};
      if (d && typeof d === "object") {
        for (const k in d) {
          const items = [];
          findItems(d[k], 0, items);
          counts[k] = items.length;
        }
      }
      const line = JSON.stringify({
        ts: new Date().toISOString(),
        page: page.url(),
        status: resp.status(),
        op: opName,
        data_keys: d && typeof d === "object" ? Object.keys(d) : null,
        item_counts: counts,
        // ms from the request's start to this capture (body read or failed) — the TOP-vs-RECENT
        // latency measurement (2026-11-03); null when Playwright exposes no timing.
        ms: (() => { try { const s = req.timing()?.startTime; return s > 0 ? Math.round(Date.now() - s) : null; } catch { return null; } })(),
        request: post ? post.slice(0, 20000) : null,
      }) + "\n";
      if (opsBytes < 0) { try { opsBytes = fs.statSync(OPS_FILE).size; } catch { opsBytes = 0; } }
      if (opsBytes + line.length > OPS_MAX_BYTES) {
        // Rotate rather than truncate so an in-flight capture session isn't lost.
        try { fs.renameSync(OPS_FILE, OPS_FILE + ".1"); } catch {}
        opsBytes = 0;
      }
      fs.appendFileSync(OPS_FILE, line);
      opsBytes += line.length;
    } catch {}
  }
  // Native response interception — resp.text() then JSON.parse (some content-types aren't application/json,
  // so resp.json() can throw; parse text ourselves).
  async function onResponse(resp) {
    if (!resp.url().includes("/onepanini")) return;
    let j = null; try { j = JSON.parse(await resp.text()); } catch {}
    captureOp(resp, j); // non-200s (e.g. the 426 wall) are informative — captured too
    if (opNameOf(resp) === "nftSalesData") {
      const rq = saleReqPsku(resp);
      if (currentWalkPsku && rq && rq !== currentWalkPsku) lateSalesResponses++;
      else { salesResponses++; if (saleListOf(resp.request().postData() || "").list === "recent") cardSales.respRecent++; else cardSales.respTop++; }
    }
    if (resp.status() !== 200 || !j) return;
    const d = j?.data; if (!d) return;
    opCount++; for (const k in d) dataKeys.add(k);
    if (craftWatch) craftEvents.push(...craftEventsIn(d));
    if (Array.isArray(d?.packs?.data)) storeDrops.store = d.packs.data;
    if (Array.isArray(d?.packsTimeline?.data)) storeDrops.timeline = d.packsTimeline.data.flatMap((y) => (Array.isArray(y?.packs) ? y.packs : []));
    if (packVisitOps) {
      const op = opNameOf(resp);
      packVisitOps[op] = (packVisitOps[op] || 0) + 1;
      // EVIDENCE (2026-10-03): which card products this pack page shows (sneak-peek images and any
      // other card reference carry "packcard-<setId>_…"). Counted per set id and stored with the pack
      // (raw.__set_ids) so a pack can later be tied to its product's set id — and the product named
      // from Panini's own collection_name — once real pages show the field is reliably there.
      if (packVisitSetIds && op !== "getPackMarketStats") {
        let txt = ""; try { txt = JSON.stringify(d); } catch {}
        for (const m of txt.matchAll(/packcard-(\d+)_/g)) packVisitSetIds[m[1]] = (packVisitSetIds[m[1]] || 0) + 1;
      }
      if (!packVisitPackLike) { const pl = findPackLike(d, 0); if (pl) packVisitPackLike = { op, keys: Object.keys(pl).slice(0, 60), pack_sku: pl.pack_sku ?? null, pack_name: pl.pack_name ?? null }; }
      // Drop pages (/pack-<name>.html) carry their data in op packDetails, not getPackMarketStats
      // (measured 2026-09-29 on the WNBA FOTL page), and findPackLike saw no pack_sku in it. Keep a
      // truncated copy of that payload so its shape can be read before anything is built on it.
      if (op === "packDetails" && !packVisitPackLike?.sample) {
        let sample = null; try { sample = JSON.stringify(d).slice(0, 3000); } catch {}
        packVisitPackLike = { ...(packVisitPackLike ?? { op }), details_keys: Object.keys(d?.packDetails ?? d ?? {}).slice(0, 60), sample };
      }
    }
    if (d.getCardMarketStats?.data) { const cd = d.getCardMarketStats.data; if (cd.psku && nationByPsku[cd.psku]) cd.__nation = nationByPsku[cd.psku]; cards.push(cd); }
    if (d.getPackMarketStats?.data) { const pk = d.getPackMarketStats.data; if (currentPackId) pk.__pack_id = currentPackId; if (currentPackUrl) pk.__page_url = currentPackUrl; packs.push(pk); }
    // DROP pages (/pack-<name>.html) carry op packDetails instead: Panini's own primary listing —
    // pack_id, pack_name, collection_name, sport, subpack_price, pack_label, in_stock (read from the
    // 2026-09-29 samples of the WNBA FOTL 1055 / WNBA 1056 pages). No market stats (no floor, no
    // unopened count), so those stay null downstream; the pack id is Panini's own numeric id.
    else if (currentPackUrl && d.packDetails?.data?.pack_id != null) {
      const pk = { ...d.packDetails.data, __pack_id: String(d.packDetails.data.pack_id), __page_url: currentPackUrl, __source: "packDetails" };
      packs.push(pk);
    }
    const prods = d.getPskuTotalCardsList?.data?.products;
    if (Array.isArray(prods)) serials.push(...prods);
    const saleRecs = []; findSaleRecords(d, 0, saleRecs);
    if (saleRecs.length) {
      const list = tagSaleRecords(saleRecs, resp.request().postData() || "");
      salesByList[list ?? "untagged"] += saleRecs.length;
      sales.push(...saleRecs); salesRecords += saleRecs.length;
    }
    // Grid page accounting, read from the products op SPECIFICALLY (not findItems, which
    // recurses into every {items:[]} in any payload and would count menu/category noise as
    // enumeration progress). This is the denominator for the WC-share diagnostic below.
    const gridItems = d.products?.items;
    if (Array.isArray(gridItems)) { gridSeen += gridItems.length; gridPages++; }
    const gridApplied = Array.isArray(gridItems) ? appliedSportOf(resp.request().postData() || "") : null;
    if (Array.isArray(gridItems) && currentSport) {
      const a = (appliedBySport[currentSport] ??= {}); const key = gridApplied ?? "(none)"; a[key] = (a[key] || 0) + 1;
    }
    const items = []; findItems(d, 0, items);
    for (const it of items) {
      if (!it?.psku) continue;
      if (Array.isArray(gridItems) && gridItems.includes(it)) { sight(String(it.psku), gridApplied); sampleOf(it); }
      if (isWalked(String(it.psku))) { enumPskus.add(it.psku); if (it.team) nationByPsku[it.psku] = it.team; }
      if (/^packcard-[0-9]+_[0-9]+_[0-9]+$/.test(String(it.psku))) { const sid3 = setIdOf(String(it.psku)); if (sid3 !== null) threeFieldSets.add(sid3); }
    }
    if (DEBUG && items.length) console.log(`[panini-runner][debug] onepanini keys=${Object.keys(d).join(",")} items=${items.length} walked=${[...enumPskus].length}`);
  }
  const listened = new WeakSet();
  function listen(pg) { if (!listened.has(pg)) { listened.add(pg); pg.on("response", onResponse); pg.on("request", onSalesRequest); } }
  listen(page);

  // PAGE RECOVERY (2026-10-03). The 10:00 AM PT run died 90 s in on
  // "page.waitForTimeout: Target page, context or browser has been closed" (exit 1): the debug
  // Chrome's tab or browser went away under it, and every later step used the dead `page`. Before
  // each navigation the walk now gets a live page — the same tab if it is still open, else a new
  // tab, else (CDP) a fresh connection to the debug Chrome — with the capture listener re-attached.
  // A Chrome that cannot be reached at all still ends the run, as before.
  let pageRecoveries = 0;
  async function ensurePage(where) {
    if (page && !page.isClosed()) return page;
    pageRecoveries++;
    if (CDP && (!browser || !browser.isConnected())) {
      browser = await chromium.connectOverCDP(CDP);
      ctx = browser.contexts()[0] || await browser.newContext();
    }
    page = await openRunnerPage();
    listen(page);
    console.log(`[panini-runner] page was closed (${where}) - recovered #${pageRecoveries}`);
    return page;
  }

  // (b) DOM harvest — the documented fallback enumeration source. The virtualized grid
  // renders each card as an <img> whose URL embeds the full psku
  // (packcard-<setId>_<parallelSetId>_<cardId>_<playerId>), so scraping those srcs recovers
  // cards whose getMarketPlaceList response fired before the network listener attached, or
  // that the SPA re-rendered from its store without a fresh fetch. Purely additive: merges
  // into the same deduped enumPskus set the network path (a) feeds, scoped to WC_PREFIX
  // exactly like (a). Never throws (a scrape failure must not break the scheduled run);
  // returns how many NEW pskus it added.
  async function harvestDomPskus() {
    let srcs = [];
    try {
      srcs = await page.evaluate(() =>
        Array.from(document.querySelectorAll('img[src*="packcard-"]')).map((el) => el.getAttribute("src") || "")
      );
    } catch { return 0; }
    let added = 0;
    for (const src of srcs) {
      // Require the FULL psku, matching the exact shape the network path adds at
      // getMarketPlaceList and the shape the detail-page walk navigates to: 4 fields
      // (setId_parallelSetId_cardId_playerId), or 3 fields ONLY for a product the network path
      // has seen answer in 3 (threeFieldSets, 2026-11-08 — the Stickers / newer lines). A
      // stricter match than "any packcard-<digits>" so a thumbnail that embeds only a truncated
      // base key never pollutes the walk with a non-resolving psku — worst case (b) adds nothing.
      const m = src.match(/packcard-[0-9]+(?:_[0-9]+){2,3}/);
      if (!m) continue;
      const psku = m[0];
      if (psku.split("_").length === 3 && !threeFieldSets.has(setIdOf(psku))) continue;
      if (isWalked(psku) && !enumPskus.has(psku)) { enumPskus.add(psku); added++; }
    }
    return added;
  }

  // SALES HISTORY activation. The detail page loads getCardMarketStats + getPskuTotalCardsList on
  // its own but fires nftSalesData ONLY when this tab is opened, so the walk has to click it. The
  // label/role is not pinned in any capture we hold, so try a ladder of locators and give up
  // quietly — this must never break a walk that is otherwise capturing editions + serials, and a
  // silent failure is visible in the salesTabMissed counter rather than as a stall.
  const SALES_HISTORY = process.env.PANINI_SALES_HISTORY !== "0";
  // Returns the click time once the tab has FIRED this card's request (or this card's answer already
  // arrived), or false (no locator fired anything — try the next shape). It does NOT wait for TOP's
  // answer: TOP is slow or never answers on most cards (2 PM 11-03 capture), so the walk switches to
  // RECENT straight away and gives TOP a bounded grace afterwards (TOP_WAIT_MS from this click).
  async function openSalesHistory() {
    if (!SALES_HISTORY) return false;
    const candidates = [
      () => page.getByRole("tab", { name: /sales\s*history/i }).first(),
      () => page.getByRole("button", { name: /sales\s*history/i }).first(),
      // Anchored text so a page-level container that merely CONTAINS the phrase never matches.
      () => page.locator('a, button, li, [role="tab"]').filter({ hasText: /^\s*sales\s*history\s*$/i }).first(),
    ];
    for (const mk of candidates) {
      try {
        const el = mk();
        await el.waitFor({ state: "visible", timeout: 1200 });
        const firedBefore = cardSales.reqTop + cardSales.reqRecent;
        const clickedAt = Date.now();
        await el.click({ timeout: 2500 });
        const deadline = Date.now() + 2500;
        const fired = () => cardSales.reqTop + cardSales.reqRecent > firedBefore || cardSales.respTop + cardSales.respRecent > 0;
        while (Date.now() < deadline && !fired()) await wait(100);
        if (fired()) return clickedAt;
      } catch { /* locator absent / not clickable — try the next shape */ }
    }
    return false;
  }

  // RECENT SALES (2026-09-24). The SALES HISTORY tab opens on "TOP SALES / ALL TIME" — the 20
  // HIGHEST-PRICED sales ever (nftSalesData sale_type:"top", pageSize 20), NOT the latest. That was
  // the only list this runner ever read, so last_sale_usd/_at were drawn from a price-sorted sample:
  // probed live on Maradona Base Prizms Silver, the eight sales of 09-05..09-15 ($14-$25) were all
  // absent from the DB (newest recorded: 07-20) while top sales ran $55-$650, and the edition's
  // published FMV sat at $40.93. Switching the dropdown to RECENT SALES fires one more nftSalesData
  // (the SPA signs it) that the response listener already parses. Fail-soft, never throws; the
  // monotonic last_sale_at guard in the ingest route keeps an older TOP record from overwriting a
  // newer RECENT one, whichever lands second. Kill switch PANINI_SALES_RECENT=0.
  const SALES_RECENT = process.env.PANINI_SALES_RECENT !== "0";
  let recentPages = 0, recentMissed = 0;
  // Returns true once THIS card's RECENT answer has been read (records or none), false otherwise.
  // Ends on the RECENT answer specifically, so a late TOP answer landing meanwhile cannot end it.
  async function openRecentSales() {
    if (!SALES_RECENT) return false;
    const beforeResp = cardSales.respRecent;
    try {
      // DOM click, not a Playwright pointer click: measured 2026-09-24 10 AM PT walk, the pointer
      // path fired the RECENT request on 3 of ~300 cards (it dies on actionability/hit-testing in
      // the CDP window), while the same two elements clicked via el.click() fire it every time —
      // which is exactly how the switch was probed live before shipping.
      await page.locator("button.dropdown-toggle").filter({ hasText: /^\s*top\s*sales\s*$/i }).first().evaluate((el) => el.click(), undefined, { timeout: 2500 });
      await wait(400);
      await page.locator("a.dropdown-item").filter({ hasText: /^\s*recent\s*sales\s*$/i }).first().evaluate((el) => el.click(), undefined, { timeout: 2500 });
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && cardSales.respRecent === beforeResp) await wait(150);
      return cardSales.respRecent > beforeResp;
    } catch { return false; }
  }

  // SERIAL PAGING (2026-09-23). getPskuTotalCardsList is paged at `l: 30` and the detail page
  // only requests page 1 on load, so without this every walk re-read at most 30 serials per
  // card: measured max(serials captured in an edition's latest walk) = 30 EXACTLY, 48% of serial
  // asks un-re-read for 7+ days, and 41% of sold serials unmatched (sales_missed) because the
  // serial had never been discovered. The serial table is an infinite scroll: scrolling the
  // WINDOW to the bottom makes the SPA request p:2, p:3, … and sign them natively (probed live
  // 2026-09-23 on a 259-serial card: 30 -> 259 in 7 pages, ~1 s each). The response listener
  // above already captures every getPskuTotalCardsList page, so this only has to scroll.
  // Stops on a short page (rows % 30 != 0 means the last page arrived), on no growth within
  // SERIAL_PAGE_WAIT_MS, or at SERIAL_PAGES_MAX extra pages. Never throws. Kill switch
  // PANINI_SERIAL_PAGES=0. The signal it worked is DB-side, not console-side (the console is
  // masked to Cowork): panini_serial_freshness.max_serials_per_edition_walk rises above 30.
  const SERIAL_PAGES_MAX = Number(process.env.PANINI_SERIAL_PAGES ?? 12);
  const SERIAL_PAGE_WAIT_MS = 2500;
  let serialExtraPages = 0, serialPagedCards = 0;
  const serialStops = {};
  async function loadAllSerialPages() {
    if (!(SERIAL_PAGES_MAX > 0)) return;
    let r = null;
    try {
      // BOUNDED (2026-11-03): this in-page loop was the one untimed call left in the walk; on 11-03
      // it never returned and the walk sat 16 min until the watchdog ended the run (rc=4). Its own
      // worst case is max × wait plus scrolling, so a hang past that costs one card, not the run.
      const serialEval = page.evaluate(async ({ max, wait }) => {
        const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
        const tbl = [...document.querySelectorAll("table")].find((t) => /SERIAL\s*NO/i.test((t.innerText || "").slice(0, 80)));
        if (!tbl) return { pages: 0, stop: "no-table" };
        const rows = () => tbl.querySelectorAll("tbody tr").length;
        let pages = 0, stop = "max";
        for (let k = 0; k < max; k++) {
          const before = rows();
          if (before === 0 || before % 30 !== 0) { stop = "short-page"; break; }
          window.scrollBy(0, -200);
          await sleep(50);
          window.scrollTo(0, document.body.scrollHeight);
          window.dispatchEvent(new Event("scroll"));
          const t0 = Date.now();
          let n = before;
          while (Date.now() - t0 < wait) { await sleep(100); n = rows(); if (n > before) break; }
          if (n === before) { stop = "no-growth"; break; }
          pages++;
        }
        window.scrollTo(0, 0);
        return { pages, stop };
      }, { max: SERIAL_PAGES_MAX, wait: SERIAL_PAGE_WAIT_MS });
      const SERIAL_EVAL_CAP_MS = SERIAL_PAGES_MAX * (SERIAL_PAGE_WAIT_MS + 200) + 10000;
      r = await Promise.race([serialEval, new Promise((res) => setTimeout(() => res({ pages: 0, stop: "eval-timeout" }), SERIAL_EVAL_CAP_MS))]);
      serialEval.catch(() => {}); // a late rejection of the abandoned evaluate must not surface as unhandled
    } catch { r = { pages: 0, stop: "error" }; }
    if (r.pages > 0) { serialExtraPages += r.pages; serialPagedCards++; await wait(400); } // let the last response land in the listener
    serialStops[r.stop] = (serialStops[r.stop] || 0) + 1;
  }

  // --- 0. FIRST-RUN LOGIN GRACE: on a fresh profile you must sign in once. With
  //     PANINI_HEADLESS=false, open the site and pause so you can log into Panini in the
  //     window; the persistent profile keeps the session for all later headless runs. ---
  if (!CDP && process.env.PANINI_HEADLESS === "false") {
    await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
    console.log("[panini-runner] >>> LOG INTO PANINI in the open window. Do NOT close the window. When you're logged in, come back here and press ENTER. <<<");
    await new Promise((resolve) => {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      rl.question("", () => { rl.close(); resolve(); });
    });
    // if the login page got closed/replaced, grab a live page (reopen if needed)
    if (page.isClosed()) page = ctx.pages().find((pg) => !pg.isClosed()) || await ctx.newPage();
  }

  // --- 0.5 DISCOVERY HOLD (manual op capture): with PANINI_DISCOVERY_HOLD_MIN set, park
  //     here while the operator clicks through set/checklist browse views, a cardset-
  //     filtered grid, and card detail pages in the CDP Chrome. Every /onepanini request
  //     body those views fire is appended to the ops-capture file by the listener above.
  //     The goal: find an operation that enumerates cards INDEPENDENT of listing status
  //     (getMarketPlaceList is listings-only — the coverage defect's root cause). ---
  const HOLD_MIN = Number(process.env.PANINI_DISCOVERY_HOLD_MIN || 0);
  if (HOLD_MIN > 0) {
    await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
    console.log(`[panini-runner] DISCOVERY HOLD: capturing /onepanini ops to ${OPS_FILE} for ${HOLD_MIN} min.`);
    console.log("[panini-runner] >>> In the Chrome window, browse: (a) any set/checklist/collection view, (b) the marketplace grid WITH a cardset filter applied, (c) a card detail page. <<<");
    const tHold = Date.now();
    while (Date.now() - tHold < HOLD_MIN * 60000) {
      await wait(15000);
      console.log(`[panini-runner] discovery hold ${Math.round((Date.now() - tHold) / 60000)}/${HOLD_MIN} min — ops captured so far: ${opCount}`);
    }
    if (process.env.PANINI_DISCOVERY_ONLY === "1") {
      console.log(`[panini-runner] discovery-only run complete — ${opCount} /onepanini exchanges in ${OPS_FILE}; skipping the grid walk.`);
      await closeRunnerPage();
      if (CDP) { await browser.close().catch(() => {}); } else { await ctx.close().catch(() => {}); }
      return;
    }
  }

  // --- 0.9 WALK SCOPE: read the walk order FIRST (multi-product, 2026-09-28) — it carries which
  //     products to walk (walk_set_ids), which sports to enumerate and which pack pages to open, and
  //     enumeration below filters on the first. It used to be read after enumeration; the catalogue
  //     it returns is the same either way.
  // STALL WATCHDOG (2026-10-03) — see scripts/panini-stall-watchdog.mjs. Armed here, after the
  // interactive login grace and discovery hold (both wait on a person, not on progress). A hang is
  // reported to the route (`panini-ingest-enum`, ok=false) and ends the run so the next run's Chrome
  // preflight can restart a frozen browser; a sleep is reported and the run carries on.
  const watchdog = createStallWatchdog({ idleLimitMs: Number(process.env.PANINI_STALL_MIN || 15) * 60000 });
  const watchTimer = setInterval(async () => {
    const v = watchdog.check();
    if (!v) return;
    console.log(`[panini-runner] WATCHDOG ${v.kind}: phase=${v.phase} detail=${v.detail ?? "-"} ${v.kind === "slept" ? `clock jumped ${v.gap_min}m` : `no progress for ${v.idle_min}m`}`);
    await post({ stall: v });
    if (v.kind === "stall") { await closeRunnerPage(); process.exit(4); }
  }, 60000);
  watchTimer.unref();

  const { list: known, complete: knownComplete, priority: priorityPskus } = await fetchWalkOrder();
  watchdog.mark("walk-order");
  // A focus child with nothing to focus on (or an older route that does not know ?focus=1, which
  // answers with its normal full scope) must not walk anything: it would duplicate the scheduled run.
  // A hot child walks only what a hot-mode answer served. Anything else — an older route that does not
  // know `hot=1`, a product focus that appeared since the scheduled run read its list, an empty list —
  // and it walks nothing.
  if (HOT && (!HOT_ANSWER || RUN_MODE !== "focus" || !priorityPskus.length)) {
    console.log(`[panini-runner] hot child: nothing to walk (hot_answer=${HOT_ANSWER}, run_mode=${RUN_MODE}, served=${priorityPskus.length}) - exiting`);
    clearInterval(watchTimer);
    await closeRunnerPage();
    if (CDP) { await browser.close().catch(() => {}); } else { await ctx.close().catch(() => {}); }
    return;
  }
  if (FOCUS && !HOT && (RUN_MODE !== "focus" || !FOCUS_SET_IDS.length)) {
    console.log(`[panini-runner] focus child: nothing to focus on (run_mode=${RUN_MODE}, focus_set_ids=[${FOCUS_SET_IDS.join(",")}]) - exiting`);
    clearInterval(watchTimer);
    await closeRunnerPage();
    if (CDP) { await browser.close().catch(() => {}); } else { await ctx.close().catch(() => {}); }
    return;
  }

  // Home page first: a cheap pass for pack links (new drops are linked from it), nothing else.
  await ensurePage("home");
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  await wait(2500);
  await harvestPackLinks();

  // --- 1. ENUMERATE: walk each sport's grid, scroll to paginate. Walked products' pskus go to the
  //     walk set; EVERY product's setId is recorded as a sighting. Sports holding a walked product
  //     get the full budget; the rest get a short DISCOVERY pass — it only has to see which setIds
  //     exist, so a new product (a WNBA release, say) is in the registry the next morning. ---
  const DISCOVERY_BUDGET_MS = Number(process.env.PANINI_DISCOVERY_BUDGET_MIN || 3) * 60000;
  const sportStats = [];
  let domAdded = 0;
  // STALE FILTER CACHE (2026-11-22): clear Panini's persisted filter metadata once before the grids,
  // so a sport added since the profile last refreshed it (NWSL "Womens Soccer", Nov 20) is known to
  // the app instead of redirecting to Basketball. Only the filter keys — see scripts/panini-grid-sport.mjs.
  let filterCacheReset = null;
  if (RUN_MODE !== "walk" && DISCOVERY_SPORTS.length) {
    await ensurePage("filter cache reset");
    if (!String(page.url()).startsWith(BASE)) await page.goto(`${BASE}/marketplace/nfts.html`, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
    filterCacheReset = await page.evaluate(clearFilterCacheInPage, PANINI_FILTER_CACHE).catch((e) => ({ error: String(e?.message ?? e) }));
    console.log(`[panini-runner] filter cache reset: ${JSON.stringify(filterCacheReset)}`);
  }
  for (const sport of RUN_MODE === "walk" ? [] : DISCOVERY_SPORTS) {
  currentSport = sport;
  const full = FULL_ENUM_SPORTS.has(sport);
  const gridSeen0 = gridSeen, gridPages0 = gridPages, enum0 = enumPskus.size;
  await ensurePage(`enum ${sport}`);
  const sportUrl = `${BASE}/marketplace/nfts.html?sport=${encodeURIComponent(sport)}`;
  await page.goto(sportUrl, { waitUntil: "networkidle", timeout: 45000 }).catch(() => {});
  await wait(2500);
  // Did the app keep this sport? A sport it does not know is redirected (to ?sport=Basketball). Once:
  // clear the filter cache and reload; if it still redirects, the grid below is NOT this sport and
  // the stats say so (`landed_sport`), while sightings follow the applied sport, not the loop's.
  let landedSport = sportParamOf(page.url());
  let sportRetried = false;
  if (landedSport && !sameSport(landedSport, sport)) {
    sportRetried = true;
    console.log(`[panini-runner] sport=${sport} redirected to ${landedSport}; clearing filter cache and retrying once`);
    await ensurePage(`enum ${sport} retry`);
    await page.evaluate(clearFilterCacheInPage, PANINI_FILTER_CACHE).catch(() => {});
    await ensurePage(`enum ${sport} retry`);
    await page.goto(sportUrl, { waitUntil: "networkidle", timeout: 45000 }).catch(() => {});
    await wait(2500);
    landedSport = sportParamOf(page.url());
  }
  // Stop when the GRID stops yielding, not when the WC subset stops yielding. Progress is the
  // composite (WC pskus found + total products the grid has served): a stretch of non-WC soccer
  // still advances it, so dilution can no longer end the walk early, while a genuinely exhausted
  // grid stops advancing both terms and the run ends as before.
  //
  // Why this changed (2026-08-15): measured over 5 consecutive walks, the grid returned pages
  // 1..N sequentially, EVERY page exactly 30 items — never a short final page — and the walk
  // quit at 41, 11, 12, 18 and 15 pages. A grid that had run out of cards would stop at roughly
  // the same depth each time and end on a partial page. Arbitrary depths against full pages mean
  // the runner was quitting while inventory remained, which is why editions/day fell ~800 -> 153
  // with per-batch capture completely unchanged (2.16-3.11 editions/batch, zero failed batches).
  //
  // Bounded three ways so enumeration can never eat the walk budget it feeds: an iteration cap,
  // a wall-clock budget, and the stability counter. All three are env-overridable for a probe.
  const ENUM_STABLE = Number(process.env.PANINI_ENUM_STABLE || 8);
  const ENUM_MAX_ITERS = Number(process.env.PANINI_ENUM_MAX_ITERS || 200);
  // 2026-11-18: default 10 -> 4 min per sport. Every admitted product is walked now, so all 7 sports
  // get a full pass: 7 x ~10 min + the 7-min pack grid left the FULL run ~27 min of its 110 for cards
  // (measured 11-17/18), while the catalogue (48.5k) outgrew a 7-day stalest-first pass (9,740 editions
  // unrepriced 7+ d, oldest 287 h). Enumeration only feeds DISCOVERY; refresh comes from the catalogue.
  // ~4 min still scans ~70 grid pages per sport. Revert: PANINI_ENUM_BUDGET_MIN=10 or restore the 10.
  const ENUM_BUDGET_MS = full ? Number(process.env.PANINI_ENUM_BUDGET_MIN || 4) * 60000 : DISCOVERY_BUDGET_MS;
  const tEnum = Date.now();
  let last = -1, stable = 0, enumIters = 0, enumBudgetHit = false;
  for (let i = 0; i < ENUM_MAX_ITERS && stable < ENUM_STABLE; i++) {
    if (Date.now() - tEnum > ENUM_BUDGET_MS) { enumBudgetHit = true; break; }
    watchdog.mark("enum", sport);
    enumIters++;
    await ensurePage(`enum ${sport}`);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)).catch(() => {});
    await wait(1200);
    domAdded += await harvestDomPskus(); // (b) merge DOM-visible pskus before the stability check
    const st = stepStability({ last, stable }, enumProgress(enumPskus.size, gridSeen));
    last = st.last; stable = st.stable;
  }
  domAdded += await harvestDomPskus(); // final sweep for the last-rendered rows
  await harvestPackLinks();
  const enumStop = enumStopReason({ budgetHit: enumBudgetHit, stable, stableThreshold: ENUM_STABLE });
  sportStats.push({
    sport, full, enum_stop: enumStop, enum_iters: enumIters, enum_ms: Date.now() - tEnum,
    grid_pages: gridPages - gridPages0, grid_items: gridSeen - gridSeen0, walked_pskus_added: enumPskus.size - enum0,
    set_ids: [...new Set([...sightings.keys()].filter((k) => k.endsWith(`|${sport}`)).map((k) => Number(k.split("|")[0])))].sort((a, b) => a - b),
    // grid pages by the sport each REQUEST applied — {"Womens Soccer": 76} when the filter held,
    // {"Basketball": 76} when the site served another sport's grid for this one.
    applied: appliedBySport[sport] ?? {},
    // the page URL's sport after load (and after the one cache-clear retry, when it redirected)
    landed_sport: landedSport, redirect_retried: sportRetried,
  });
  console.log(`[panini-runner][diag] sport=${sport} (${full ? "full" : "discovery"}) enum_stop=${enumStop} grid_pages=${gridPages - gridPages0} grid_items=${gridSeen - gridSeen0} walked_pskus+=${enumPskus.size - enum0} set_ids=[${sportStats.at(-1).set_ids.join(",")}]`);
  }
  currentSport = null;

  // --- 1.5 SECONDARY PACK GRID (2026-10-03) — see scripts/panini-pack-grid.mjs. Finds subpack
  //     listings for every product with packs on the secondary market, not only current drops. ---
  const packGrid = [];
  if (process.env.PANINI_PACK_GRID !== "0" && RUN_MODE !== "walk") {
    const extra = String(process.env.PANINI_PACK_GRID_URLS || "").split(",").map((x) => x.trim()).filter(Boolean);
    const GRID_ITERS = Number(process.env.PANINI_PACK_GRID_ITERS || 40);
    // Whole-step budget: the run already ends ~1h52m into the task's 2 h limit (measured 10-03).
    const GRID_BUDGET_MS = Number(process.env.PANINI_PACK_GRID_BUDGET_MIN || 7) * 60000;
    const tGrid = Date.now();
    // The bare listing IS the Basketball listing (it redirects to ?sport=Basketball, measured 10-03), so
    // Basketball is left out of the per-sport passes rather than walked twice.
    const gridSports = DISCOVERY_SPORTS.filter((sp) => sp !== "Basketball");
    for (const url of packGridCandidates([...navHrefs], extra, 4 + gridSports.length, gridSports)) {
      if (Date.now() - tGrid > GRID_BUDGET_MS) { packGrid.push({ url, skipped: "budget" }); continue; }
      watchdog.mark("pack-grid", url.slice(-80));
      const before = harvestedPackUrls.size;
      packVisitOps = {};
      let status = null, finalUrl = null, iters = 0;
      try {
        await ensurePage("pack grid");
        const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
        status = resp ? resp.status() : null;
      } catch { status = "nav-error"; }
      await wait(3000);
      try { finalUrl = page.url(); } catch {}
      let last = -1, stable = 0;
      for (; iters < GRID_ITERS && stable < 6 && Date.now() - tGrid <= GRID_BUDGET_MS; iters++) {
        watchdog.mark("pack-grid", url.slice(-80));
        await harvestPackLinks();
        let html = "";
        try { html = await page.content(); } catch {}
        for (const u of subpackUrlsFromHtml(html)) harvestedPackUrls.add(u);
        if (harvestedPackUrls.size === last) stable++; else { stable = 0; last = harvestedPackUrls.size; }
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)).catch(() => {});
        await wait(1200);
      }
      packGrid.push({ url, status, final_url: finalUrl ? finalUrl.slice(0, 200) : null, iters, subpack_added: harvestedPackUrls.size - before, ops: packVisitOps });
      packVisitOps = null;
      console.log(`[panini-runner][diag] pack grid ${url} -> status=${status} final=${finalUrl} +${harvestedPackUrls.size - before} pack links in ${iters} scrolls`);
    }
  }

  // Registry sightings: one row per setId, attributed to the sport whose grid served it most.
  const bestBySet = new Map();
  for (const [k, cards] of sightings) {
    const n = cards.size;
    const [sid, sp] = k.split("|");
    const prev = bestBySet.get(sid);
    if (!prev || n > prev.grid_items) bestBySet.set(sid, { set_id: Number(sid), sport: sp, grid_items: n, sample: sampleBySet.get(Number(sid)) ?? null });
  }
  const productSightings = [...bestBySet.values()];
  // The first sport pass is the historical Soccer walk; its figures keep the legacy field names below.
  const s0 = sportStats[0] || { enum_stop: "none", enum_iters: 0, enum_ms: 0 };
  const enumStop = s0.enum_stop, enumIters = s0.enum_iters;
  const tEnum = Date.now() - s0.enum_ms;
  // wc_share closes the one question the 2026-08-15 filing could not measure: what fraction of the
  // grid AT DEPTH is WC-Prizm. A static scan of page 1 read 48%; if the walk-wide share is far
  // lower, scoping the grid to the cardset (rather than scrolling the mixed grid) is the next fix.
  const wcShare = gridSeen ? ((enumPskus.size / gridSeen) * 100).toFixed(1) : null;
  const enumStats = {
    enum_stop: enumStop, enum_iters: enumIters, enum_ms: Date.now() - tEnum,
    grid_pages: gridPages, grid_items: gridSeen, wc_pskus: enumPskus.size,
    wc_share_pct: wcShare === null ? null : Number(wcShare), dom_added: domAdded,
  };
  console.log(`[panini-runner][diag] enum_stop=${enumStop} iters=${enumIters} grid_pages=${gridPages} grid_items=${gridSeen} wc_pskus=${enumPskus.size} wc_share=${wcShare ?? "-"}% in ${Math.round((Date.now()-tEnum)/1000)}s`);
  // diagnostics: what did the grid actually return?
  let domCards = -1, curUrl = "?";
  try { curUrl = page.url(); domCards = await page.evaluate(() => document.querySelectorAll('img[src*="packcard-"]').length); } catch {}
  console.log(`[panini-runner][diag] onepanini_responses=${opCount} data_keys_seen=[${[...dataKeys].join(",")}] grid_url=${curUrl} dom_packcard_imgs=${domCards} dom_pskus_harvested=${domAdded}`);
  if (opCount === 0) console.log("[panini-runner][diag] ZERO onepanini responses — likely not logged in OR the automated browser is being challenged (Cloudflare). Confirm the window showed real cards before you pressed ENTER.");
  const fileList = loadPskus();
  // WALK ORDER — rewritten 2026-09-19. The old code shuffled the ENUMERATED set and walked that.
  // Two separate defects, measured live, and the merge below fixes both:
  //
  //   (a) THE ENUMERATION CEILING. The grid scroll surfaces only a slice of the catalogue per run
  //       — 163 to 1,109 WC pskus across the ten walks to 2026-09-19, against 5,071 editions we
  //       already know about, stopping on `stable` (the scroll ran out of NEW cards) or `budget`.
  //       Discovery is what the grid is FOR; it was also, wrongly, the only source of refresh
  //       targets, so an edition the grid stopped surfacing could never be re-priced again.
  //   (b) THE SHUFFLE TAIL. Shuffling that slice made each walk an independent uniform sample, so
  //       the editions that kept losing the draw kept losing it: 1,265 of 5,071 (24.9%) had not
  //       been walked in 45+ days while the pipeline logged 2,103 runs and 0 failures.
  //
  // A psku is a RECORDED identifier, not a constructed one (we store it as panini_editions.
  // external_id), and the per-card walk below navigates straight to /marketplace-details/<psku>
  // — it never needed the grid to have surfaced that card in this run. So: the grid keeps
  // discovery, our own catalogue supplies refresh, oldest first.
  const discovered = enumPskus.size > 0 ? [...enumPskus] : fileList;
  let pskus, orderMode;
  if (HOT) {
    // The served list IS the walk: recently sold, last seen 36-120 h ago, stalest first. Never the
    // grid, the known list or the local file — any of those would repeat the scheduled run's work.
    pskus = [...priorityPskus];
    orderMode = `hot: recently sold, stalest first (${pskus.length} served)`;
  } else if (known.length > 0) {
    // ⚠ "Absent from `known`" means BRAND NEW only when `known` is the COMPLETE catalogue.
    // On a partial list (a paging failure server-side) every recently-walked edition is also
    // absent, and promoting those to the front is precisely the re-walking this change exists
    // to stop — so the promotion is gated on the route saying the list is complete.
    // Held-but-uncatalogued editions (priority) go before both — see scripts/panini-walk-order.mjs.
    // 2026-10-18: World Cup Prizm (2332) is the only product with an FMV model, so it gets 1 of
    // every 2 known slots (scripts/panini-walk-order.mjs, "PRICED PRODUCTS"). Sized from the 10-18
    // read (WC 5,256 cards p50 75 h; others 30,549 p50 53 h; ~300 cards/h): 1:1 → WC p50 ~18 h,
    // others ~4 d; 3:1 would push the others to ~8 d. PANINI_PRICED_PER_OTHER=N sets N:1; 0 restores
    // the plain stalest-first order.
    // 2026-11-05 (~7:00 PM PT): default now 0 — the PREMISE above expired. The FMV engine prices
    // EVERY product now (30 d read: 35,013 non-WC editions priced, 17,064 HIGH/MEDIUM), and the 1:1
    // weighting gave WC's 5,288 cards half the walk: WC p50 33 h with 0 older than 9 d, the other
    // 35k p50 103 h with 8,274 older than 9 d — the priced tail the 11-05 evening handoff routed.
    // Plain stalest-first spreads the walk evenly. Set PANINI_PRICED_PER_OTHER=1 to bring back 1:1.
    const pricedPerOther = Number.parseInt(process.env.PANINI_PRICED_PER_OTHER ?? "0", 10);
    ({ pskus, orderMode } = buildWalkOrder({
      priority: priorityPskus, known, knownComplete, discovered,
      isPriced: (p) => setIdOf(p) === PRICED_SET_ID, pricedPerOther: Number.isFinite(pricedPerOther) ? pricedPerOther : 0,
    }));
  } else {
    // FALLBACK ONLY — the order endpoint was unreachable. Shuffle (Fisher-Yates) so successive
    // runs at least cover different subsets, which is the behaviour this file had before.
    pskus = [...discovered];
    for (let i = pskus.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pskus[i], pskus[j]] = [pskus[j], pskus[i]]; }
    orderMode = "shuffled (walk-order endpoint unavailable)";
  }
  console.log(`[panini-runner] walk order = ${orderMode}; ${pskus.length} pskus queued`);
  console.log(`[panini-runner] enumerated ${enumPskus.size} WC-Prizm pskus (${domAdded} via DOM img fallback; file fallback had ${fileList.length}); walking ${pskus.length}`);
  // Post the enumeration record BEFORE the long per-card walk, so it lands even if the walk is
  // later killed (laptop sleep / unplug / rate-limit). Fire-and-forget semantics: post() already
  // swallows its own failures, and telemetry must never break the ingest it measures.
  await post({ enum: { ...enumStats, walking: pskus.length, file_fallback: fileList.length, order_mode: orderMode, known_order: known.length, priority_order: priorityPskus.length, known_complete: knownComplete, walk_set_ids: [...WALK_SETS], sports: sportStats, products_seen: productSightings.length, pack_links_harvested: harvestedPackUrls.size, packish_unmatched: [...packishUnmatched], pack_grid: packGrid, page_recoveries: pageRecoveries, run_mode: RUN_MODE, filter_cache_reset: filterCacheReset } });
  // Registry upkeep: every product the grids served + every pack link found. Never admits a
  // product or disables a page — the route only records sightings and new pages.
  await post({ products: productSightings, pack_pages: [...harvestedPackUrls].map((url) => ({ url, discovered: true })) });

  // FOCUS CHILD — started here, after this run's grid phase, so the two never enumerate at once.
  let focusChild = null;
  {
    const plan = focusChildPlan({
      focusSetIds: FOCUS_SET_IDS, hotAvailable: HOT_AVAILABLE, isFocus: FOCUS,
      mainDeadlineMs: RUN_STARTED_AT + Number(process.env.PANINI_RUN_BUDGET_MIN || 110) * 60000,
      nowMs: Date.now(), env: process.env, home: os.homedir(),
    });
    console.log(`[panini-runner] focus child: ${plan.spawn ? "starting" : "not started"} - ${plan.reason}`);
    if (plan.spawn) {
      try {
        focusChild = spawn(process.execPath, [fileURLToPath(import.meta.url)], { env: plan.env, stdio: "inherit", windowsHide: true });
        focusChild.on("error", (e) => console.log(`[panini-runner] focus child error: ${e.message}`));
      } catch (e) { console.log(`[panini-runner] focus child spawn failed: ${e.message}`); focusChild = null; }
    }
  }

  // --- 1b. PACK DROPS --- Panini's NFT store: what is on sale now and every pack's release date.
  //     Two page loads; the SPA's own signed queries fire on load and onResponse keeps their data.
  for (const url of RUN_MODE === "focus" || HOT ? [] : [`${BASE}/nft-store/nft-pack.html?sport=All`, `${BASE}/nft-store/pack-timeline.html`]) {
    watchdog.mark("pack-drops", url.slice(-60));
    await ensurePage("pack drops");
    await page.goto(url, { waitUntil: "networkidle", timeout: 45000 }).catch(() => {});
    await wait(2500);
  }
  console.log(`[panini-runner] pack drops: store=${storeDrops.store.length} timeline=${storeDrops.timeline.length}`);
  if (storeDrops.store.length || storeDrops.timeline.length) await post({ pack_drops: storeDrops });

  // --- 1b2. CRAFTING --- (2026-12-24) one page load, same runs as the pack drops: how many cards each product can
  //     still burn and the points paid so far. Two reads give the points per card. PANINI_CRAFTING=0 turns it off.
  if (RUN_MODE !== "focus" && !HOT && process.env.PANINI_CRAFTING !== "0") {
    watchdog.mark("crafting", "burn page");
    await ensurePage("crafting");
    craftWatch = true;
    const craft = await collectCrafting(page, { base: BASE, wait, events: craftEvents }).catch((e) => ({ seen: 0, rows: [], with_points: 0, error: String(e?.message ?? e).slice(0, 200) }));
    craftWatch = false;
    console.log(`[panini-runner] crafting: seen=${craft.seen} rows=${craft.rows.length} with_points=${craft.with_points}${craft.error ? ` error=${craft.error}` : ""}`);
    await post({ crafting: craft });
  }

  // --- 1c. CHALLENGES --- (2026-12-24) the live collecting challenges and the cards each requires. Full runs only
  //     (three a day; challenges last days). About 4 min for 19; bounded at 8. PANINI_CHALLENGES=0 turns it off.
  if (RUN_MODE === "full" && !HOT && !FOCUS && process.env.PANINI_CHALLENGES !== "0") {
    await ensurePage("challenges");
    const t0 = Date.now();
    const got = await collectChallenges(page, { base: BASE, wait, mark: (s) => watchdog.mark("challenges", s) }).catch((e) => ({ listed: 0, rows: [], unread: 0, complete: false, error: String(e?.message ?? e).slice(0, 200) }));
    console.log(`[panini-runner] challenges: listed=${got.listed} read=${got.rows.length} unread=${got.unread} complete=${got.complete} in ${Math.round((Date.now() - t0) / 1000)}s${got.error ? ` error=${got.error}` : ""}`);
    await post({ challenges: got });
  }

  // --- 2. PACKS --- (post IMMEDIATELY after this walk so pack data lands even if the long
  //     per-card walk below stalls; 2.5s wait gives getPackMarketStats time to fire on load)
  //     MULTI-PRODUCT (2026-09-28): the page list is the registry's (panini_pack_pages) plus this
  //     walk's harvested links; subpack pages first, so a product that has one keeps its numeric id
  //     (the route also maps a repeat pack_sku onto the existing row). Each visit is reported back
  //     as walked/captured — a page type that never fires getPackMarketStats shows up as
  //     last_walked_at without last_captured_at, instead of as a pack that silently never updates.
  const packUrlList = [...new Set([...(SERVED_PACK_URLS ?? PACK_URLS), ...harvestedPackUrls])];
  // 40 -> 60 (2026-10-03): the secondary pack grid registered 64 pages on its first run; 40 pages took
  // 3.5 min (~5 s each). Pages rotate stalest-walk first (route GET), so the rest follow next run.
  // ⛔ 2026-11-22: the cap is taken from the STALEST-FIRST list and only then ordered subpack-first —
  // sorting the whole list first kept every /pack-<name>.html drop page (NWSL #1065 …) behind 404
  // subpack pages forever. See scripts/panini-pack-pages.mjs.
  const PACK_PAGES_MAX = Number(process.env.PANINI_PACK_PAGES_MAX || 60);
  const packVisits = [];
  for (const url of RUN_MODE === "walk" || RUN_MODE === "focus" || HOT ? [] : selectPackPages(SERVED_PACK_URLS ?? PACK_URLS, [...harvestedPackUrls], PACK_PAGES_MAX)) {
    currentPackId = (url.match(/subpack-\d+-(\d+)\.html$/) || [])[1] || null;
    currentPackUrl = url;
    watchdog.mark("packs", url.slice(-80));
    const before = packs.length;
    packVisitOps = {}; packVisitPackLike = null; packVisitSetIds = {};
    await ensurePage("pack page");
    await page.goto(url, { waitUntil: "networkidle", timeout: 45000 }).catch(() => {});
    await wait(2500);
    const got = packs.slice(before);
    for (const pk of got) pk.__set_ids = packVisitSetIds;
    packVisits.push({ url, walked: true, captured: got.length > 0, pack_id: got.length ? String(got[0].__pack_id ?? got[0].pack_sku ?? "") || null : null, ops: packVisitOps, pack_like: packVisitPackLike });
    packVisitOps = null; packVisitSetIds = null;
  }
  currentPackId = null; currentPackUrl = null;
  console.log(`[panini-runner] pack pages: ${packVisits.length} visited (${packUrlList.length} known), ${packVisits.filter((v) => v.captured).length} captured`);
  if (packs.length || packVisits.length) { console.log(`[panini-runner] posting ${packs.length} pack(s) up front`); await post({ packs, pack_pages: packVisits }); packs = []; }

  // --- 3. Per-card detail (getCardMarketStats + getPskuTotalCardsList serials) ---
  // Walk pacing: wait for THIS psku's /onepanini payload to actually arrive rather than for
  // "networkidle". The marketplace SPA polls in the background, so networkidle frequently never
  // settles and each page burned up to its 45s timeout — that is why long walks stalled before
  // finishing. domcontentloaded + a data-arrival wait cuts a typical page to ~1-2s.
  // 50 -> 75 min (2026-09-23): serial paging (loadAllSerialPages) adds ~6,900 page loads per full
  // catalogue rotation (~2 s each, ~27% more time per card). Ticks are 4 h apart and enumeration
  // takes <=10 min, so a 75 min walk (+ the observed <=10 min last-batch overrun) ends ~95 min in.
  // A WALK run has no grid phase in front of it, so the card walk gets the run (RUN_DEADLINE still caps it).
  const WALK_BUDGET_MS = Number(process.env.PANINI_WALK_BUDGET_MIN || (RUN_MODE === "walk" ? 105 : 75)) * 60000;
  const tWalk = Date.now();
  // Whole-RUN ceiling (2026-10-03): the scheduled task kills the run at 2 h, which loses the last
  // batch. The card walk also stops once the run is RUN_BUDGET_MIN old, so time spent earlier (the
  // pack grid, more pack pages, a slow enumeration) comes out of the walk, not past the kill.
  const RUN_DEADLINE = RUN_STARTED_AT + Number(process.env.PANINI_RUN_BUDGET_MIN || 110) * 60000;
  let walked = 0, captured = 0, missed = 0;
  for (const psku of pskus) {
    if (Date.now() - tWalk > WALK_BUDGET_MS || Date.now() > RUN_DEADLINE) {
      console.log(`[panini-runner] walk budget hit (${Math.round((Date.now()-tWalk)/60000)}m) — stopping cleanly at ${walked}/${pskus.length}; the un-walked tail is the STALEST, so the next run resumes there`);
      break;
    }
    watchdog.mark("walk", `${walked}/${pskus.length}`);
    currentWalkPsku = psku;
    cardSales = { reqTop: 0, reqRecent: 0, respTop: 0, respRecent: 0 };
    const before = cards.length + serials.length;
    let got = false;
    for (let attempt = 0; attempt < 2 && !got; attempt++) {
      try {
        await ensurePage("card walk");
        await page.goto(`${BASE}/marketplace-details/${psku}.html`, { waitUntil: "domcontentloaded", timeout: 20000 });
      } catch { /* transient nav failure — one retry below */ }
      const deadline = Date.now() + 6000;
      while (Date.now() < deadline && cards.length + serials.length === before) await wait(150);
      got = cards.length + serials.length > before;
      // getCardMarketStats and getPskuTotalCardsList land separately; give the sibling call a moment
      // so we don't navigate away with only half this psku's data.
      if (got) await wait(800);
    }
    // Serial pages 2..N first (the SALES HISTORY click may swap the panel), then realized sales —
    // both only worth doing on a page that actually rendered this card's data.
    if (got) await loadAllSerialPages();
    // An EMPTY top-sales answer still opened the tab: read RECENT anyway — it is the list that
    // moves last_sale_at, and it came back non-empty on ~97 % of reads while TOP was failing.
    if (got) {
      const s0 = sales.length;
      const clickedAt = await openSalesHistory();
      if (clickedAt) {
        // RECENT first (fast, moves coverage); TOP keeps arriving in the background meanwhile.
        let recentOk = await openRecentSales();
        const topDeadline = clickedAt + TOP_WAIT_MS;
        while (Date.now() < topDeadline && cardSales.respTop === 0) await wait(150);
        if (cardSales.respTop > 0) topAnswered++; else topUnanswered++;
        // The dropdown may not switch while TOP is still loading: retry once now that TOP is in.
        if (!recentOk && cardSales.reqRecent === 0 && cardSales.respTop > 0) recentOk = await openRecentSales();
        if (recentOk) recentPages++; else recentMissed++;
        if (sales.length > s0) salesPages++; else salesTabEmpty++;
      } else salesTabMissed++;
    }
    walked++; if (got) captured++; else missed++;
    if (walked % 50 === 0) console.log(`[panini-runner] progress ${walked}/${pskus.length} captured=${captured} missed=${missed} sales_pages=${salesPages} sales_records=${salesRecords} ${Math.round((Date.now()-tWalk)/60000)}m`);
    if (cards.length + serials.length + sales.length >= BATCH) { await post({ cards, serials, sales }); cards = []; serials = []; sales = []; }
  }
  console.log(`[panini-runner] walk done ${walked}/${pskus.length} captured=${captured} missed=${missed} in ${Math.round((Date.now()-tWalk)/60000)}m`);
  // Sales coverage is reported as its own line because it is the ONE thing about this change that
  // could not be verified offline: if sales_pages is 0 while walked is large, the SALES HISTORY
  // locator ladder never matched and the tab label needs re-reading — not a data finding.
  console.log(`[panini-runner] recent sales: opened=${recentPages} missed=${recentMissed}${SALES_RECENT ? "" : " (DISABLED via PANINI_SALES_RECENT=0)"}`);
  console.log(`[panini-runner] serial paging: cards_paged=${serialPagedCards} extra_pages=${serialExtraPages} stops=${JSON.stringify(serialStops)}${SERIAL_PAGES_MAX > 0 ? "" : " (DISABLED via PANINI_SERIAL_PAGES=0)"}`);
  console.log(`[panini-runner] sales capture: tab_opened=${salesPages} tab_empty=${salesTabEmpty} tab_missed=${salesTabMissed} top_answered=${topAnswered} top_unanswered=${topUnanswered} responses=${salesResponses} late_responses=${lateSalesResponses} records=${salesRecords} top=${salesByList.top} recent=${salesByList.recent} untagged=${salesByList.untagged}${SALES_HISTORY ? "" : " (DISABLED via PANINI_SALES_HISTORY=0)"}`);
  await post({ cards, packs, serials, sales });
  clearInterval(watchTimer);
  if (focusChild) {
    // Its budget ends before this run's deadline; 10 min is slack for its last batch post.
    const how = await waitForChild(focusChild, 10 * 60000);
    console.log(`[panini-runner] focus child ${how}${focusChild.exitCode !== null ? ` (rc=${focusChild.exitCode})` : ""}`);
  }
  await closeRunnerPage(); // this run's own tab (a fresh one per run — see openRunnerPage)
  if (CDP) { await browser.close().catch(() => {}); } // disconnects; leaves your Chrome open
  else { await ctx.close(); }
}

main().catch((e) => { console.error("[panini-runner] fatal:", e); process.exit(1); });
