#!/usr/bin/env node
// scripts/panini-collector-walk.mjs — read linked collectors' PUBLIC Panini profiles (2026-09-27).
//
// WHY. The Panini Collection tab could only show cards RPC had SEEN under a username, and RPC
// learns a holder only from a LISTING: Trevor's profile shows 146 NFTs + 12 unopened packs and
// RPC had seen 0. Panini publishes every collector's cards on a public profile page — its own
// "View your collection" link is /@<u>/profile/collections.html (route constant rP, Panini's
// bundle 2026-09-27; Trevor's profile link is the /@<u>/profile/panini-wall.html sibling) —
// whose SPA asks its own GraphQL `userCollectedNftsV2(p, l:30, …, nickname)` — 30 cards a page,
// the next page on SCROLL (measured in Panini's bundle 2026-09-27: the page appends while the
// last answer carried ≥ 30 products) — each product with url_key (= panini_card_serials.sku),
// psku, athlete, cardset, sport_name, image_url, start_seq/end_seq, plus total_size.
//
// ⚠ PER COLLECTION (measured live 2026-09-27, first run). The profile page no longer pages the
// cards: it opens in Collection View and asks only collectionList (one row per collection with
// collected_count — Trevor's 24 rows sum to exactly the 146 his header shows). So the walk reads
// that list, then opens each collection's collection-details page, which DOES page
// userCollectedNftsV2 on scroll. The reported total is the sum of collected_count, known only
// when every collection row was read.
//
// ⚠ WHY THE RESPONSE AND NOT A REPLAY. Panini signs every /onepanini request. The page builds
// and signs its own queries; page.on("response") reads the answers at the network layer. RPC
// never forges, stores or replays a signature.
//
// ⚠ COMPLETE = every card the profile reported. A walk that collected fewer distinct cards than
// total_size, or never learned total_size, is posted INCOMPLETE: the DB then only adds (it
// retires cards that left a profile only on a walk it also judges complete).
//
// ⚠ WHO IS WALKED. Usernames users LINKED to their RPC profile (the receiver's `plan`, opt-in),
// plus PANINI_COLLECTOR_TARGETS set on this box by its owner, plus (PANINI_COLLECTOR_ROTATION)
// a few of the Panini owners who are also Top Shot usernames RPC knows, which Trevor chose to
// walk on 2026-09-28. Never a name typed on the site.
//
// Env:
//   RPC_PANINI_COLLECTOR_WALK_URL  https://www.rippackscity.com/api/cron/panini-collector-walk
//   INGEST_SECRET_TOKEN            bearer for that route           (neither needed with DRY_RUN=1)
//   PANINI_CDP_URL                 optional: drive an existing Chrome (the runner's debug profile)
//   PANINI_COLLECTOR_TARGETS       optional explicit usernames, comma/semicolon separated
//   PANINI_COLLECTOR_PLAN          N linked usernames to ask the receiver for, default 25 (0 = none)
//   PANINI_COLLECTOR_ROTATION      N rotation names to ask for — Panini owners who are also Top Shot
//                                  usernames, least-recently-walked first — default 0 (none)
//   PANINI_COLLECTOR_BUDGET_MIN    stop STARTING new walks after this many minutes (the walk in
//                                  progress finishes); unset = no budget, the watchdog alone
//   PANINI_COLLECTOR_WALK_MAX_MIN  per-username cap: past it the walk stops reading, posts what it
//                                  read as INCOMPLETE (adds, retires nothing) and the run moves on;
//                                  unset = no cap
//   PANINI_COLLECTOR_FIT_MAX_MIN   linked batch only (cap <= 5 min): a walk whose profile is small
//                                  enough to FINISH inside the batch's remaining budget gets the
//                                  time to finish, up to this many minutes; default 20 there, 0 elsewhere
//   PANINI_COLLECTOR_SECS_PER_COLLECTION  the estimate that decision uses, default 45
//   PANINI_COLLECTOR_ORDER_SLOT_MIN / PANINI_COLLECTOR_ORDER_STRIDE  how the start collection
//                                  rotates (see walkOrder); linked batch 120 / 3, else 1440 / 7919
//   PANINI_COLLECTOR_MAX_PAGES     per collection, default 200 (30 cards a page)
//   PANINI_COLLECTOR_HARD_MIN      watchdog: exit 3 after this many minutes, default 30
//   DRY_RUN=1                      walk and report, write nothing
//   CHROMIUM_PATH                  optional executablePath when launching (no CDP)

import { pathToFileURL } from "node:url"
import { TIMED_OUT, sleep, withDeadline } from "./lib/with-deadline.mjs"

export const PROFILE_BASE = "https://nft.paniniamerica.net/public-profile/collections.html"
export const PAGE_SIZE = 30
const USERNAME = /^[A-Za-z0-9_.-]{2,16}$/

export function profileUrl(nickname) {
  const q = new URLSearchParams({ nickname, tab: "collected" })
  return `${PROFILE_BASE}?${q.toString()}`
}

/**
 * The pages to try, in order, until one answers with this collector's cards. Panini serves the
 * collection under two route families (both in its bundle); which one pages the collected list
 * for a signed-out-or-other viewer was not measurable from RPC's side, so the walker tries both
 * and logs which one answered.
 */
export function profileUrlCandidates(nickname) {
  const at = `https://nft.paniniamerica.net/@${encodeURIComponent(nickname)}/profile/collections.html`
  return [`${at}?tab=collected`, profileUrl(nickname), at]
}

export const UNOPENED_PACKS_URL = (nickname) => `https://nft.paniniamerica.net/@${encodeURIComponent(nickname)}/profile/unopened-packs.html`

/**
 * One collection's card page, built the way Panini's own Collection View links it (measured
 * 2026-09-27). ⚠ WHY PER COLLECTION. The profile page now opens in "Collection View": it asks
 * collectionList (one row per collection, with collected_count) and never pages the collected
 * cards itself; its "All Cards View" toggle is disabled, and forcing it
 * (?all_card_collection_view) answers userCollectedNftsV2 with products:[] even for the
 * signed-in owner. Each collection-details page DOES page userCollectedNftsV2 (30 a page, next
 * on scroll), with nickname= and full_name= in the filters it forwards.
 */
export function collectionDetailsUrl(nickname, c) {
  const q = [
    ["sport", c.sport],
    ["year", String(c.year)],
    ["cname", c.cname],
    ["tab", "collected"],
    ["nickname", nickname],
    ["show_collected", "true"],
    ["sortBy", "new"],
  ]
  return `https://nft.paniniamerica.net/collection-details?${q.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`
}

/**
 * ⚠ WHY THE WALK CLEARS ONE sessionStorage KEY BEFORE EACH COLLECTION (2026-12-09).
 * The collection-details page stores the cards it loaded in sessionStorage under
 * `collected_data`, and while that key is present a later collection-details page in the same
 * tab does NOT send userCollectedNftsV2 at all (measured from the cloud, 2026-12-09: 1 of 4
 * collections asked without the clear, 4 of 4 with it; a fresh tab also asks 4 of 4, and
 * `about:blank` between pages does not help — sessionStorage is per tab). On the runner the
 * first load of 43 % of collections went silent and only the reload answered: 1,123 of 2,636
 * recorded collection reads 12-03 → 12-09, 56,443 s of 69,709 s walk time, nearly all of it
 * the 45 s wait. Only this key is removed: nothing else in session or local storage (sign-in
 * included) is touched, and clearing localStorage did not help.
 */
export const PANINI_COLLECTED_CACHE_KEY = "collected_data"

export async function forgetCollectedCache(page) {
  const removeKey = (key) => {
    try {
      window.sessionStorage.removeItem(key)
      return true
    } catch {
      return false
    }
  }
  const r = await withDeadline(page.evaluate(removeKey, PANINI_COLLECTED_CACHE_KEY).catch(() => false), 5_000)
  return r === true
}

/**
 * Read a collectionList answer: { collections, total } where total is the NUMBER OF COLLECTIONS
 * the profile reported (not cards) and each collection carries its own collected card count.
 * A row without a name, year, sport or a readable count makes the whole answer unreadable (null):
 * a card total summed over a row that could not be read would be a made-up total.
 */
export function readCollectionList(json) {
  const data = json?.data?.collectionList?.data
  if (!data || !Array.isArray(data.collections)) return { collections: null, total: null }
  const collections = []
  for (const c of data.collections) {
    const cname = str(c?.cname, 200)
    const sport = str(c?.sport_name, 40)
    const year = int(c?.year)
    const count = int(c?.collected_count)
    if (!cname || !sport || year == null || count == null) return { collections: null, total: null }
    collections.push({ cname, sport, year, count })
  }
  return { collections, total: int(data.total_size) }
}

/** The SIGNED-IN account's Panini nickname (profileInfo's blockchain_name attribute), or null. */
export function signedInNickname(json) {
  const attrs = json?.data?.profileInfo?.custom_attributes
  if (!Array.isArray(attrs)) return null
  return str(attrs.find((a) => a?.attribute_code === "blockchain_name")?.value, 64)
}

/**
 * Unopened packs from a clubSimilarPacks answer (the Unopened Packs tab, measured 2026-09-27):
 * the sum of pack_count over its rows, or null unless every row arrived (rows >= total_count).
 * ⛔ Its request names NO user — it answers for the SIGNED-IN viewer — so the walk credits it to
 * a username only when that username IS the signed-in account (signedInNickname).
 */
export function readClubPacks(json) {
  const node = json?.data?.clubSimilarPacks
  const rows = Array.isArray(node?.data) ? node.data : null
  const total = int(node?.total_count)
  if (!rows || total == null || rows.length < total) return null
  let sum = 0
  for (const r of rows) {
    const n = int(r?.pack_count)
    if (n == null) return null
    sum += n
  }
  return sum
}

/** Cards the profile reports, summed over its collections — known only once EVERY collection was read. */
export function reportedCardTotal(collections, collectionTotal) {
  if (!Array.isArray(collections) || collectionTotal == null || collections.length < collectionTotal) return null
  return collections.reduce((s, c) => s + c.count, 0)
}

/**
 * Does this request ask about `nickname`? ⛔ One of Panini's collection components falls back to
 * the SIGNED-IN user when the URL names nobody, and the runner's Chrome may be signed in — so an
 * answer is attributed to a username only when its own request names that username (the
 * `nickname:` argument, or `nickname=` / `full_name=` in the filters it forwards).
 */
export function answerIsFor(postData, nickname) {
  let q = ""
  try {
    const b = JSON.parse(postData || "{}")
    q = typeof b.query === "string" ? b.query : ""
    if (b.variables && typeof b.variables === "object") q += " " + JSON.stringify(b.variables)
  } catch {
    return false
  }
  const want = String(nickname).toLowerCase()
  for (const m of q.matchAll(/(?:nickname|full_name)\\?"?\s*[:=]\s*\\?"?([A-Za-z0-9_.%-]+)/gi)) {
    let v = m[1]
    try {
      v = decodeURIComponent(v)
    } catch {
      // keep the raw value
    }
    if (v.toLowerCase() === want) return true
  }
  return false
}

/**
 * True when a GraphQL request names NO user at all (no nickname / full_name anywhere in its
 * query or variables) — Panini then answers for the SIGNED-IN viewer.
 * ⛔ 2026-11-09 (#244): since ~9:28 PM PT 11-08 the owner’s own profile page sends
 * collectionList WITHOUT the nickname (Panini’s new "View options" release), so every walk of
 * the runner’s own account dropped its list as a foreign answer ("no collection list").
 * Such an answer is credited only when the signed-in account IS the walked username.
 */
export function namesNoUser(postData) {
  try {
    const b = JSON.parse(postData || "{}")
    const q = (typeof b.query === "string" ? b.query : "") + " " + (b.variables && typeof b.variables === "object" ? JSON.stringify(b.variables) : "")
    return !/nickname|full_name/i.test(q)
  } catch {
    return false
  }
}

/** "a, b;c" -> ["a","b","c"] (valid usernames, first spelling of each folded name kept). */
export function parseTargets(raw) {
  const out = []
  const seen = new Set()
  for (const part of String(raw || "").split(/[;,\s]+/).map((s) => s.trim().replace(/^@/, "")).filter(Boolean)) {
    if (!USERNAME.test(part)) throw new Error(`bad PANINI_COLLECTOR_TARGETS entry: "${part}" (2–16 letters, numbers, . _ -)`)
    const k = part.toLowerCase()
    if (!seen.has(k)) {
      seen.add(k)
      out.push(part)
    }
  }
  return out
}

/** Merge explicit targets with the receiver's plan rows, deduped on the folded name. */
export function mergeTargets(explicit, planRows) {
  const out = [...explicit]
  const seen = new Set(explicit.map((t) => t.toLowerCase()))
  for (const r of Array.isArray(planRows) ? planRows : []) {
    const nick = typeof r?.nickname === "string" ? r.nickname.trim() : ""
    if (!USERNAME.test(nick) || seen.has(nick.toLowerCase())) continue
    seen.add(nick.toLowerCase())
    out.push(nick)
  }
  return out
}

/**
 * May another walk START? A walk runs to the end once started (a half walk is posted incomplete
 * and retires nothing), so the budget only stops new ones — keep it a walk's length under the
 * watchdog. No budget (null / non-positive / NaN) always answers yes.
 */
export function mayStartWalk(startedMs, nowMs, budgetMin) {
  if (!(Number(budgetMin) > 0)) return true
  return nowMs - startedMs < Number(budgetMin) * 60_000
}

/**
 * Past a walk's own deadline? A profile too big for one night (2026-09-29: scottyj111's walk ran
 * into the 55-min watchdog, which lost everything it had read AND every name after it) stops at
 * the cap and posts a partial read instead. No cap (null / non-positive / NaN) is never past.
 */
export function pastWalkCap(walkStartedMs, nowMs, capMin) {
  if (!(Number(capMin) > 0)) return false
  return nowMs - walkStartedMs >= Number(capMin) * 60_000
}

/**
 * The longest ONE walk may run before the run gives up on it (2026-11-27). The cap above is checked
 * between collections, so it cannot stop a call that never returns — and over CDP some calls carry
 * no deadline of their own (ctx.newPage(), for one). On 11-27 joesplosion's walk hung twice running
 * (3:52 and 5:20 PM PT): the batch watchdog killed the first mid-read, nothing was posted, and the
 * plan (ordered by the last POSTED walk) put the same collector first again, so each two-hour batch
 * spent its whole budget on one hung walk. A walk past this deadline is abandoned and posted as an
 * incomplete read (which retires nothing), so the run moves on to the next collector.
 * Cap + 2.5 min: measured walks overrun their cap by at most ~1 min (282-298 s on a 4-min cap).
 * No cap configured -> 10 min + 2.5.
 */
export function walkDeadlineMs(capMin) {
  const c = Number(capMin)
  return Math.round(((c > 0 ? c : 10) + 2.5) * 60_000)
}

/** What an abandoned (hung) walk posts: incomplete, nothing read, the reason named. */
export function hungWalkResult(deadlineMs) {
  return failedWalkResult(`walk did not finish within ${(deadlineMs / 60_000).toFixed(1)} min — abandoned (a browser call hung); posted as an incomplete read, nothing retired`)
}

/** The result of a walk that produced nothing usable: no holdings, state unknown, the reason in `error`. */
export function failedWalkResult(error) {
  return {
    holdings: [],
    total: null,
    unopenedPacks: null,
    profileState: "unknown",
    answers: 0,
    error,
    sampleKeys: null,
    source: null,
    foreign: 0,
    names: new Map(),
  }
}

/**
 * 2026-11-27: a walk that THROWS. walkProfile's body is try/finally with no catch, so before this a
 * throw for one username escaped the per-walk loop, main() rejected, the process exited 2 — and the
 * rest of the batch never ran, with NO run row anywhere (joesplosion: two batches, 3:52 and 5:20 PM PT,
 * each ended at that username with nothing recorded). Now the throw is this walk's error, posted as an
 * incomplete read (nothing retires), and the batch moves on. The message keeps the first stack frame
 * so the cause is readable in pipeline_runs without the box's log.
 */
export function thrownWalkResult(e) {
  const msg = e instanceof Error ? e.message : String(e)
  const frame = e instanceof Error && typeof e.stack === "string" ? (e.stack.split("\n").find((l) => /^\s+at /.test(l)) || "").trim() : ""
  return failedWalkResult(`walk threw: ${String(msg).split("\n")[0].slice(0, 300)}${frame ? ` (${frame.slice(0, 200)})` : ""}; posted as an incomplete read, nothing retired`)
}

/**
 * True when a walk's throw means the shared browser / context itself is gone, not that this one profile
 * failed. On 11-29 (3:49 PM PT) the context died mid-run and every walk left in the batch threw
 * `browserContext.newPage: Target page, context or browser has been closed` within 1.6 s: 8 profiles
 * posted as failed walks that never reached Panini at all. After this error main() reopens the browser
 * once; if that fails it stops, and the rest wait for the next run (as with the budget).
 */
export function isDeadBrowserError(e) {
  const msg = e instanceof Error ? e.message : String(e ?? "")
  return /Target page, context or browser has been closed|Target closed|Browser has been closed|browser has disconnected/i.test(msg)
}

/** The ingest body a walk that never returned posts (watchdog / fatal exit): nothing retires. */
export function abortedWalkBody(nickname, walkStartedAt, reason) {
  return {
    op: "ingest",
    username: nickname,
    walk_started_at: walkStartedAt,
    complete: false,
    profile_state: "unknown",
    reported_total: null,
    unopened_packs: null,
    error: reason,
    extra: { answers: 0, source: null, ignored_foreign_answers: 0 },
    holdings: [],
  }
}

/** The walk in flight, so the watchdog and the fatal handler can name it in a run row before exiting. */
let inFlight = null

/** Post the in-flight walk's run row, bounded, before the process exits. Never throws. */
async function postAborted(reason) {
  const w = inFlight
  if (!w) return
  inFlight = null
  try {
    await withDeadline(post(w.url, w.token, abortedWalkBody(w.nickname, w.walkStartedAt, reason)), 12_000)
  } catch {}
}

/**
 * The order a walk reads a profile's collections in: the list rotated to start at a day-dependent
 * index. A profile too big for the cap (2026-10-03: 30 of 128, 28 of 65, 4 of 54) used to restart
 * at collection 0 every walk, so everything past the cap was NEVER read. Rotating the start by day
 * makes successive capped walks cover different collections; a profile that finishes reads them
 * all either way, and partial reads only ever add holdings.
 */
export function walkOrder(collections, dayIndex, stride = 7919) {
  const n = collections.length
  if (n === 0) return []
  const d = Number.isFinite(dayIndex) ? Math.trunc(dayIndex) : 0
  const k = Number.isFinite(stride) && stride > 0 ? Math.trunc(stride) : 7919
  // 7919 is prime, so consecutive days land far apart in any list shorter than it.
  const start = (((d * k) % n) + n) % n
  return [...collections.slice(start), ...collections.slice(0, start)]
}

/**
 * Which index walkOrder rotates by, and how far (2026-12-06). The linked batch runs every 2 h
 * with a 4-min cap and reads ~4-8 collections a walk (36-46 s each); keyed by DAY, its twelve
 * batches all started at the same collection and re-read the same few, so any profile over
 * ~6 collections never had its other collections refreshed (32 of 331 walks complete in 72 h;
 * inbox 2026-12-06T2019Z). Keyed by a 2-hour SLOT with a stride of 3 — no more than the fewest
 * collections a capped walk reads — successive batches cover a profile of up to ~36 collections
 * in a day. The daily walk (10-min cap) keeps its day / 7919 rotation.
 */
export function orderSlot(nowMs, capMin, env = {}) {
  const linked = Number(capMin) > 0 && Number(capMin) <= 5
  const slotMin = Number(env.PANINI_COLLECTOR_ORDER_SLOT_MIN) > 0 ? Number(env.PANINI_COLLECTOR_ORDER_SLOT_MIN) : linked ? 120 : 1440
  const stride = Number(env.PANINI_COLLECTOR_ORDER_STRIDE) > 0 ? Number(env.PANINI_COLLECTOR_ORDER_STRIDE) : linked ? 3 : 7919
  return { index: Math.floor(nowMs / (slotMin * 60_000)), stride }
}

/**
 * How long THIS walk may run, decided once its collection list is known (2026-12-06). A 4-min
 * cap finishes nothing above ~6 collections, so the "complete" stamp members see had not moved
 * since 11-25 on any profile of 13+. In the linked batch a profile whose estimated length
 * (collections x secsPer) fits in what is left of the batch budget — and under fitMaxMin — gets
 * that time and finishes; anything bigger keeps the short cap and reads a slice. Invariant: a
 * walk's start + cap never passes the budget, so the deadline (cap + 2.5) stays under the HARD
 * watchdog the batch already sized for "last start at budget + cap".
 * Returns the cap in minutes to use (the short cap when nothing fits or the feature is off).
 */
export function fitCapMin({ capMin, fitMaxMin, budgetMin, elapsedMin, collections, secsPerCollection = 45 }) {
  const short = Number(capMin)
  const fitMax = Number(fitMaxMin)
  const budget = Number(budgetMin)
  if (!(short > 0) || !(fitMax > short) || !(budget > 0) || !(collections > 0)) return short > 0 ? short : null
  const room = Math.min(fitMax, budget - Number(elapsedMin))
  const need = (collections * Number(secsPerCollection)) / 60 + 0.5
  return need > short && need <= room ? Math.ceil(need) : short
}

/** The longest cap fitCapMin could hand this walk — what its hang deadline must allow for. */
export function maxPossibleCapMin({ capMin, fitMaxMin, budgetMin, elapsedMin }) {
  const short = Number(capMin)
  const fitMax = Number(fitMaxMin)
  const budget = Number(budgetMin)
  if (!(short > 0) || !(fitMax > short) || !(budget > 0)) return short > 0 ? short : null
  return Math.max(short, Math.min(fitMax, budget - Number(elapsedMin)))
}

/** The GraphQL operation a /onepanini request carries, or null. */
export function operationOf(url, postData) {
  if (!String(url).includes("/onepanini")) return null
  try {
    const b = JSON.parse(postData || "{}")
    if (typeof b.operationName === "string" && b.operationName) return b.operationName
    const m = typeof b.query === "string" ? /^\s*(?:query|mutation)\s+(\w+)/.exec(b.query) : null
    return m ? m[1] : null
  } catch {
    return null
  }
}

/** Depth-first search for the first value under `key` anywhere in a JSON value. */
export function findKey(obj, key, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 8) return undefined
  if (!Array.isArray(obj) && Object.prototype.hasOwnProperty.call(obj, key)) return obj[key]
  for (const v of Array.isArray(obj) ? obj : Object.values(obj)) {
    const got = findKey(v, key, depth + 1)
    if (got !== undefined) return got
  }
  return undefined
}

const int = (v) => {
  if (v == null || v === "") return null
  const n = Number(v)
  return Number.isInteger(n) && n >= 0 ? n : null
}
const str = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null)

/**
 * One profile product -> the holding the receiver takes, or null. The serial and cap come from
 * url_key's own "<psku>__<serial>_<cap>" suffix (the marketplace grid's sku shape) when present,
 * else start_seq/end_seq.
 */
export function toHolding(p) {
  if (!p || typeof p !== "object") return null
  const urlKey = str(p.url_key, 200) ?? str(p.sku, 200)
  if (!urlKey) return null
  const m = /^(.+)__(\d+)_(\d+)$/.exec(urlKey)
  return {
    url_key: urlKey,
    psku: str(p.psku, 200) ?? (m ? m[1] : null),
    serial_number: m ? int(m[2]) : int(p.start_seq),
    mint_cap: m ? int(m[3]) : int(p.end_seq),
    athlete: str(p.athlete, 200),
    cardset: str(p.cardset, 200),
    sport: str(p.sport_name, 40),
    image_url: str(p.image_url, 500),
  }
}

/**
 * PRODUCT NAMES (2026-10-04, lib/chains/panini/product-names.ts). A profile is read one collection at a
 * time, and a collection is a Panini product, so every card read inside collection `cname` is a
 * (set id, product name) observation — the only place RPC sees a product's name without a signed-in
 * Chrome. Tallied into `tally` (Map "<setId>|<cname>" -> count); the route decides and names.
 */
export function tallyCollectionNames(tally, holdings, cname) {
  if (typeof cname !== "string" || !cname.trim()) return tally
  for (const h of holdings) {
    const m = typeof h?.psku === "string" ? /^packcard-(\d+)_/.exec(h.psku) : null
    if (!m) continue
    const k = `${m[1]}|${cname.trim()}`
    tally.set(k, (tally.get(k) || 0) + 1)
  }
  return tally
}

/** The tally as the route's `product_names` rows. */
export function nameTallyRows(tally) {
  return [...tally.entries()].map(([k, n]) => {
    const i = k.indexOf("|")
    return { set_id: Number(k.slice(0, i)), name: k.slice(i + 1), n }
  })
}

/** The Panini ingest route beside this walk's receiver (same host, same bearer). */
export function paniniIngestUrl(collectorUrl) {
  return typeof collectorUrl === "string" && collectorUrl.includes("/api/cron/panini-collector-walk")
    ? collectorUrl.replace("/api/cron/panini-collector-walk", "/api/cron/panini-ingest")
    : null
}

/** Read the collected-cards answer: { products, total } (either may be null when unreadable). */
export function readCollected(json) {
  const node = json?.data?.userCollectedNftsV2
  const data = node?.data
  const products = Array.isArray(data?.products) ? data.products : null
  const total = int(data?.total_size)
  return { products, total, status: node?.status ?? null, message: typeof node?.message === "string" ? node.message : null }
}

/** What the profile said about itself: public / private / not_found / unknown. */
export function profileStateOf({ url, profileInfo, collectedSeen }) {
  if (/\/usernotfound/i.test(String(url || ""))) return "not_found"
  const exists = findKey(profileInfo, "userExists")
  if (exists === false || exists === 0 || exists === "false") return "not_found"
  const vis = findKey(profileInfo, "profile_visibility")
  if (typeof vis === "string" && /private|hidden/i.test(vis)) return "private"
  if (vis === false || vis === 0) return "private"
  return collectedSeen ? "public" : "unknown"
}

/**
 * Which page URL speaks for the profile's existence (2026-11-16). The URL the COLLECTION LIST
 * answered on, when it answered — never whichever tab the walk happened to visit last. Step 3
 * navigates to the unopened-packs tab, and when that tab bounced to /usernotfound, a profile just
 * read in full (sdb 63/63, jamesdillonbond 149/149 on 11-16) was posted as `not_found`, so the
 * receiver refused the complete walk ("walker claimed complete; DB disagreed") and retired nothing.
 * With no list answer, the final URL is still the evidence (a real /usernotfound lands there).
 */
export function profileStateUrl({ listUrl, finalUrl }) {
  return listUrl || finalUrl || ""
}

/** Is the walk complete? Only with a known total and at least that many distinct cards. */
export function isComplete(distinct, total, error) {
  return error == null && total != null && distinct >= total
}

/** The receiver's per-call holdings limit (lib/chains/panini/collector-walk.ts MAX_HOLDINGS; a test pins the two equal). */
export const INGEST_MAX_HOLDINGS = 5000

/**
 * The ingest body or bodies one walk posts. At or under the limit: ONE body, exactly as read. Over
 * it: chunks of at most `max`, EVERY one `complete: false`, with the reason in `error`.
 *
 * ⚠ 2026-10-10: spinotron's capped walk read 6,568 cards in 10 min and the receiver 400'd the one
 * over-limit call ("at most 5000 holdings per walk"), so the WHOLE read was discarded and no run row
 * landed. Chunking is safe only because nothing in a chunk can retire: panini_collector_walk_ingest
 * retires by set, and only when it judges the walk complete, which needs `complete: true` AND at
 * least `reported_total` distinct keys IN THAT ONE PAYLOAD. A complete walk past the limit is
 * therefore posted as incomplete too: every card lands, and retiring the departed ones waits for a
 * walk that fits one call.
 */
export function ingestPayloads(base, holdings, max = INGEST_MAX_HOLDINGS) {
  if (holdings.length <= max) return [{ ...base, holdings }]
  const n = Math.ceil(holdings.length / max)
  const note = `${holdings.length} cards posted in ${n} chunks of at most ${max} (over the per-call limit), so this walk retires nothing`
  const out = []
  for (let i = 0; i < n; i++) {
    out.push({
      ...base,
      complete: false,
      error: [base.error, `${note}; chunk ${i + 1}/${n}`].filter(Boolean).join("; "),
      holdings: holdings.slice(i * max, (i + 1) * max),
    })
  }
  return out
}

async function walkProfile(ctx, nickname, { maxPages, log, capMin = null, fitCap = null, order = null }) {
  const walkStartedMs = Date.now()
  const capped = () => pastWalkCap(walkStartedMs, Date.now(), capMin)
  let capHit = null
  const page = await ctx.newPage()
  const holdings = new Map()
  const names = new Map() // "<setId>|<cname>" -> cards read inside that collection
  let collections = null
  let collectionTotal = null
  let lastListLen = null
  let unopenedPacks = null
  let profileInfo = null
  let signedIn = null
  let clubPacks
  let collectedSeen = false
  let answers = 0
  let lastLen = null
  let sampleKeys = null
  const waiters = { list: null, cards: null }
  let foreign = 0
  let source = null
  const shortfalls = []
  let error = null
  // 2026-12-06: where a walk's time goes. A capped collection took ~20 s on 10-03 and 36-46 s by
  // 12-06; nothing recorded whether that was the page load or the wait for Panini's answer.
  // Posted in the run row's extra.timing (first 12 collections), so the next read can say.
  const timing = { list_ms: null, collections: [] }

  // Answers that name no user, held until the signed-in viewer is known (namesNoUser).
  const unnamed = []
  const isSelf = () => signedIn != null && signedIn.toLowerCase() === nickname.toLowerCase()
  page.on("response", async (r) => {
    const op = operationOf(r.url(), r.request().postData())
    if (!op) return
    let json = null
    try {
      const text = await withDeadline(r.text(), 30_000)
      if (text === TIMED_OUT) throw new Error("body not readable in 30s")
      json = JSON.parse(text)
    } catch {
      if (op === "userCollectedNftsV2" || op === "collectionList") log(`  ${nickname}: ${op} answered non-JSON (status=${r.status()})`)
      return
    }
    if ((op === "userCollectedNftsV2" || op === "collectionList" || op === "UnopenedPacksStats") && !answerIsFor(r.request().postData(), nickname)) {
      if (namesNoUser(r.request().postData()) && signedIn == null) {
        unnamed.push([op, json])
        return
      }
      if (!(namesNoUser(r.request().postData()) && isSelf())) {
        foreign += 1
        if (foreign <= 3) log(`  ${nickname}: ignored a ${op} answer whose request does not name ${nickname}`)
        return
      }
    }
    handle(op, json)
  })

  function handle(op, json) {
    if (op === "collectionList") {
      const got = readCollectionList(json)
      if (!got.collections) {
        log(`  ${nickname}: collectionList unreadable (${JSON.stringify(json).slice(0, 200)})`)
        if (waiters.list) waiters.list(null)
        return
      }
      collections ??= []
      const seen = new Set(collections.map((c) => `${c.sport}|${c.year}|${c.cname}`))
      for (const c of got.collections) if (!seen.has(`${c.sport}|${c.year}|${c.cname}`)) collections.push(c)
      if (got.total != null) collectionTotal = got.total
      lastListLen = got.collections.length
      if (waiters.list) waiters.list(got.collections.length)
    } else if (op === "userCollectedNftsV2") {
      const got = readCollected(json)
      if (!got.products) {
        log(`  ${nickname}: userCollectedNftsV2 without products (status=${JSON.stringify(got.status)} message=${JSON.stringify(got.message)})`)
        if (waiters.cards) waiters.cards(null)
        return
      }
      collectedSeen = true
      answers += 1
      lastLen = got.products.length
      if (!sampleKeys && got.products[0]) sampleKeys = Object.keys(got.products[0]).sort().join(",")
      for (const p of got.products) {
        const h = toHolding(p)
        if (h && !holdings.has(h.url_key)) holdings.set(h.url_key, h)
      }
      if (waiters.cards) waiters.cards(got.products.length)
    } else if (op === "UnopenedPacksStats" || op === "unopenedPackStats") {
      const n = int(findKey(json, "unopenedpacks_total_count"))
      if (n != null) unopenedPacks = n
    } else if (op === "clubSimilarPacks") {
      clubPacks = readClubPacks(json)
    } else if (op === "profileInfo") {
      signedIn = signedInNickname(json) ?? signedIn
      if (!profileInfo) profileInfo = json
      if (signedIn != null && unnamed.length) {
        const held = unnamed.splice(0)
        for (const [hop, hjson] of held) {
          if (isSelf()) handle(hop, hjson)
          else {
            foreign += 1
            if (foreign <= 3) log(`  ${nickname}: ignored a ${hop} answer whose request does not name ${nickname} (signed in as ${signedIn})`)
          }
        }
      }
    } else if (op === "bcProfileInfo") {
      profileInfo = json
    }
  }

  const nextAnswer = (kind, ms) =>
    new Promise((resolve) => {
      const t = setTimeout(() => {
        waiters[kind] = null
        resolve(undefined)
      }, ms)
      waiters[kind] = (v) => {
        clearTimeout(t)
        waiters[kind] = null
        resolve(v)
      }
    })

  const scrollForNext = async (kind) => {
    for (let attempt = 1; attempt <= 4; attempt++) {
      const next = nextAnswer(kind, attempt === 1 ? 15_000 : 25_000)
      await withDeadline(page.evaluate(() => window.scrollTo(0, Math.max(0, document.documentElement.scrollHeight - 1600))).catch(() => {}), 10_000)
      await sleep(300)
      await withDeadline(page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)).catch(() => {}), 10_000)
      const n = await next
      if (n !== undefined) return n
    }
    return undefined
  }

  let finalUrl = ""
  // The page URL at the moment the collection list answered (see profileStateUrl).
  let listUrl = ""
  try {
    // 1. The profile's collection list: one row per collection, each with its collected count.
    let got
    for (const candidate of profileUrlCandidates(nickname)) {
      const first = nextAnswer("list", 45_000)
      await page.goto(candidate, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch((e) => {
        log(`  ${nickname}: goto failed (${e.message.split("\n")[0]})`)
      })
      got = await first
      if (got !== undefined && got !== null) {
        timing.list_ms = Date.now() - walkStartedMs
        listUrl = page.url()
        source = candidate
        log(`  ${nickname}: collection list answered on ${candidate}`)
        break
      }
      log(`  ${nickname}: no collection list for ${nickname} on ${candidate} (landed on ${page.url()})`)
      if (/\/usernotfound/i.test(page.url())) break
    }
    if (got === undefined || got === null) {
      const title = await withDeadline(page.title().catch(() => "?"), 10_000).then((v) => (v === TIMED_OUT ? "(tab not answering)" : v))
      const body = await withDeadline(page.evaluate(() => (document.body?.innerText || "").slice(0, 160)).catch(() => "?"), 10_000).then((v) => (v === TIMED_OUT ? "(tab not answering)" : v))
      error = `no collection list (url=${page.url()} title=${JSON.stringify(title)} body=${JSON.stringify(String(body).replace(/\s+/g, " "))})`
    } else {
      while (lastListLen != null && lastListLen >= PAGE_SIZE && (collectionTotal == null || collections.length < collectionTotal)) {
        const n = await scrollForNext("list")
        if (n === undefined || n === null) break
      }
      const reported = reportedCardTotal(collections, collectionTotal)
      log(`  ${nickname}: ${collections.length}/${collectionTotal ?? "?"} collections, ${reported ?? "?"} cards reported`)
      if (reported == null) error = `read ${collections.length} of ${collectionTotal ?? "?"} collections`
      if (fitCap) {
        const nonEmpty = collections.filter((c) => c.count !== 0).length
        const next = fitCap(nonEmpty)
        if (next != null && Number(next) !== Number(capMin)) {
          log(`  ${nickname}: ${nonEmpty} collections fit in the batch — cap ${capMin} -> ${next} min so this walk can finish`)
          capMin = next
        }
      }

      // 2. Each collection's own card pages.
      const ord = order ?? { index: Math.floor(Date.now() / 86_400_000), stride: 7919 }
      for (const [ci, c] of walkOrder(collections, ord.index, ord.stride).entries()) {
        if (c.count === 0) continue
        if (capped()) {
          capHit = `per-walk cap of ${capMin} min reached after ${ci} of ${collections.length} collections`
          log(`  ${nickname}: ${capHit} — posting a partial read`)
          break
        }
        const before = holdings.size
        const cStarted = Date.now()
        let gotoMs = null
        let firstAnswerMs = null
        let loads = 0
        let pages = 0
        // A collection that comes up short is loaded once more (a slow first answer missed the
        // 45 s wait on 2026-09-27 and answered on the next load).
        // 2026-10-15: never start the second load once the cap has passed — it re-navigated and
        // waited up to 45 s more on a walk that was already over its budget.
        for (let load = 1; load <= 2 && holdings.size - before < c.count && (load === 1 || !capped()); load++) {
          lastLen = null
          loads += 1
          // Before the waiter, so a cleared-cache answer can never be missed (see forgetCollectedCache).
          await forgetCollectedCache(page)
          const first = nextAnswer("cards", 45_000)
          const gStart = Date.now()
          await page.goto(collectionDetailsUrl(nickname, c), { waitUntil: "domcontentloaded", timeout: 60_000 }).catch((e) => {
            log(`  ${nickname}: ${c.cname}: goto failed (${e.message.split("\n")[0]})`)
          })
          if (gotoMs == null) gotoMs = Date.now() - gStart
          let n = await first
          if (firstAnswerMs == null && n !== undefined && n !== null) firstAnswerMs = Date.now() - gStart
          pages = n === undefined || n === null ? 0 : 1
          while (n !== undefined && n !== null && lastLen >= PAGE_SIZE && holdings.size - before < c.count) {
            if (pages >= maxPages || capped()) break
            n = await scrollForNext("cards")
            if (n !== undefined && n !== null) pages += 1
            await sleep(500)
          }
        }
        const read = holdings.size - before
        if (timing.collections.length < 12) {
          timing.collections.push({ ms: Date.now() - cStarted, goto_ms: gotoMs, first_answer_ms: firstAnswerMs, loads, pages, read, count: c.count })
        }
        tallyCollectionNames(names, [...holdings.values()].slice(before), c.cname)
        log(`  ${nickname}: ${c.cname} (${c.year} ${c.sport}): ${read}/${c.count} cards, ${pages} page(s)`)
        // 2026-10-15 (R131): a collection the CAP cut short is the cap's partial read, not a
        // shortfall — reported as a shortfall it made the receiver fail a run that only hit its
        // designed cap (7 of 14 capped runs 10-12 → 10-15). Same message shape as the check above,
        // counting only the collections read in full.
        if (read < c.count && capped()) {
          capHit = `per-walk cap of ${capMin} min reached after ${ci} of ${collections.length} collections`
          log(`  ${nickname}: ${capHit} (${c.cname} cut at ${read}/${c.count}) — posting a partial read`)
          break
        }
        if (read < c.count) shortfalls.push(`${c.cname} ${read}/${c.count}`)
      }
      if (capHit) error = [error, capHit].filter(Boolean).join("; ")
      if (shortfalls.length) error = [error, `short in ${shortfalls.length} collection(s): ${shortfalls.slice(0, 5).join("; ")}`].filter(Boolean).join("; ")

      // 3. Unopened packs. The tab asks clubSimilarPacks, which answers for the SIGNED-IN viewer
      //    and names nobody — so it counts only when this username IS the signed-in account.
      if (unopenedPacks == null && !capHit) {
        clubPacks = undefined
        await page.goto(UNOPENED_PACKS_URL(nickname), { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {})
        for (let i = 0; i < 30 && unopenedPacks == null && clubPacks === undefined; i++) await sleep(1_000)
        const self = signedIn != null && signedIn.toLowerCase() === nickname.toLowerCase()
        if (unopenedPacks == null && self && clubPacks != null) unopenedPacks = clubPacks
        if (unopenedPacks == null) {
          const why = !self ? `signed in as ${signedIn ?? "?"}, not ${nickname}` : clubPacks === undefined ? "no answer" : "answer unreadable or partial"
          log(`  ${nickname}: unopened-pack count not read (${why}; kept as unknown)`)
        }
      }
    }
  } finally {
    finalUrl = page.url()
    await withDeadline(page.close().catch(() => {}), 10_000)
  }
  const total = reportedCardTotal(collections, collectionTotal)
  const profileState = profileStateOf({ url: profileStateUrl({ listUrl, finalUrl }), profileInfo, collectedSeen: collectedSeen || (collections != null && collections.length === 0 && collectionTotal === 0) })
  if (!error && total != null && holdings.size < total) error = `collected ${holdings.size} of ${total} cards`
  return { holdings: [...holdings.values()], total, unopenedPacks, profileState, answers, error, sampleKeys, source, foreign, names, timing }
}

/** POST one op to the receiver. Resolves { ok, status, data } — never throws. */
async function post(url, token, body) {
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    })
    let data = null
    try {
      data = await r.json()
    } catch {
      data = null
    }
    return { ok: r.ok, status: r.status, data }
  } catch (e) {
    return { ok: false, status: 0, data: { error: e instanceof Error ? e.message : String(e) } }
  }
}

async function main() {
  const dry = process.env.DRY_RUN === "1"
  const url = process.env.RPC_PANINI_COLLECTOR_WALK_URL
  const token = process.env.INGEST_SECRET_TOKEN
  const planN = Number(process.env.PANINI_COLLECTOR_PLAN ?? 25)
  const maxPages = Number(process.env.PANINI_COLLECTOR_MAX_PAGES || 200)
  const log = (...a) => console.log("[panini-collector-walk]", ...a)
  if (!dry && (!url || !token)) throw new Error("RPC_PANINI_COLLECTOR_WALK_URL / INGEST_SECRET_TOKEN missing (or set DRY_RUN=1)")

  const explicit = parseTargets(process.env.PANINI_COLLECTOR_TARGETS || "")
  let planRows = []
  if (planN > 0 && url && token) {
    const plan = await post(url, token, { op: "plan", limit: Math.min(planN, 50) })
    if (plan.ok && Array.isArray(plan.data?.targets)) planRows = plan.data.targets
    else log(`plan failed (http ${plan.status}): ${plan.data?.error ?? "no targets"} — walking the explicit list only`)
  }
  const rotationN = Number(process.env.PANINI_COLLECTOR_ROTATION || 0)
  let rotationRows = []
  if (rotationN > 0 && url && token) {
    const rot = await post(url, token, { op: "rotation", limit: Math.min(rotationN, 50) })
    if (rot.ok && Array.isArray(rot.data?.targets)) rotationRows = rot.data.targets
    else log(`rotation failed (http ${rot.status}): ${rot.data?.error ?? "no targets"} — skipping the rotation tonight`)
  }
  // Explicit and linked names first: when the budget runs out, the rotation is what waits.
  const targets = mergeTargets(mergeTargets(explicit, planRows), rotationRows)
  const budgetMin = process.env.PANINI_COLLECTOR_BUDGET_MIN
  const runStartedMs = Date.now()
  if (targets.length === 0) {
    log("no targets (nobody has linked a Panini username, and PANINI_COLLECTOR_TARGETS is empty)")
    return
  }
  log(`targets: ${targets.join(", ")}`)

  const { chromium } = await import("playwright")
  const cdp = process.env.PANINI_CDP_URL
  const openBrowser = async () => {
    const b = cdp
      ? await chromium.connectOverCDP(cdp, { timeout: 30_000 })
      : await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })
    const c = cdp ? b.contexts()[0] ?? (await b.newContext()) : await b.newContext({ viewport: { width: 1366, height: 900 } })
    return { b, c }
  }
  let { b: browser, c: ctx } = await openBrowser()
  let browserGone = false
  const summary = []
  let anyFailed = false
  const allNames = new Map()
  try {
    for (const [i, nickname] of targets.entries()) {
      if (browserGone) {
        log(`browser could not be reopened — not starting: ${targets.slice(i).join(", ")} (they lead the next run)`)
        anyFailed = true
        break
      }
      if (!mayStartWalk(runStartedMs, Date.now(), budgetMin)) {
        log(`budget of ${budgetMin} min reached — not starting: ${targets.slice(i).join(", ")} (the plan puts the least recently walked first, so they lead the next run)`)
        break
      }
      const walkStartedAt = new Date().toISOString()
      if (!dry) {
        const hb = await post(url, token, { op: "heartbeat", username: nickname, walk_started_at: walkStartedAt })
        if (!hb.ok) log(`heartbeat not recorded (http ${hb.status})`)
      }
      log(`walking ${nickname}`)
      const capMin = process.env.PANINI_COLLECTOR_WALK_MAX_MIN
      const linkedBatch = Number(capMin) > 0 && Number(capMin) <= 5
      const fitMaxMin = process.env.PANINI_COLLECTOR_FIT_MAX_MIN ?? (linkedBatch ? "20" : "0")
      const secsPer = Number(process.env.PANINI_COLLECTOR_SECS_PER_COLLECTION) > 0 ? Number(process.env.PANINI_COLLECTOR_SECS_PER_COLLECTION) : 45
      const elapsedMin = (Date.now() - runStartedMs) / 60_000
      const deadlineMs = walkDeadlineMs(maxPossibleCapMin({ capMin, fitMaxMin, budgetMin, elapsedMin }) ?? capMin)
      const fitCap = (collections) => fitCapMin({ capMin, fitMaxMin, budgetMin, elapsedMin, collections, secsPerCollection: secsPer })
      const order = orderSlot(Date.now(), capMin, process.env)
      if (!dry) inFlight = { url, token, nickname, walkStartedAt }
      let walked
      try {
        walked = await withDeadline(walkProfile(ctx, nickname, { maxPages, log, capMin, fitCap, order }), deadlineMs)
      } catch (e) {
        log(`  ${nickname}: walk threw — ${e instanceof Error ? e.stack : e} — recording it and moving on`)
        walked = thrownWalkResult(e)
        if (isDeadBrowserError(e)) {
          log("  browser/context is gone — reopening it for the rest of the batch")
          await withDeadline(browser.close().catch(() => {}), 15_000)
          try {
            const reopened = await withDeadline(openBrowser(), 60_000)
            if (reopened === TIMED_OUT) {
              log("  reopen did not finish in 60 s")
              browserGone = true
            } else {
              browser = reopened.b
              ctx = reopened.c
            }
          } catch (re) {
            log(`  reopen failed — ${re instanceof Error ? re.message : re}`)
            browserGone = true
          }
        }
      }
      if (walked === TIMED_OUT) log(`  ${nickname}: walk did not finish within ${(deadlineMs / 60_000).toFixed(1)} min — abandoning it and moving on`)
      const res = walked === TIMED_OUT ? hungWalkResult(deadlineMs) : walked
      const complete = isComplete(res.holdings.length, res.total, res.error)
      const line = {
        username: nickname,
        profile_state: res.profileState,
        reported_total: res.total,
        cards_collected: res.holdings.length,
        unopened_packs: res.unopenedPacks,
        answers: res.answers,
        source: res.source,
        ignored_foreign_answers: res.foreign,
        complete,
        error: res.error,
        product_fields: res.sampleKeys,
      }
      if (!dry) {
        const bodies = ingestPayloads({
          op: "ingest",
          username: nickname,
          walk_started_at: walkStartedAt,
          complete,
          profile_state: res.profileState,
          reported_total: res.total,
          unopened_packs: res.unopenedPacks,
          error: res.error,
          extra: { answers: res.answers, source: res.source, ignored_foreign_answers: res.foreign, ...(res.timing ? { timing: res.timing } : {}) },
        }, res.holdings)
        let written = 0
        for (const [bi, body] of bodies.entries()) {
          const r = await post(url, token, body)
          if (!r.ok || typeof r.data?.written !== "number") {
            line.write_error = `ingest http ${r.status}${bodies.length > 1 ? ` (chunk ${bi + 1}/${bodies.length})` : ""}: ${r.data?.error ?? r.data?.message ?? "no write count"}`
            anyFailed = true
            break
          }
          written += r.data.written
          Object.assign(line, { written, retired: r.data.retired, db_complete: r.data.complete })
        }
        if (bodies.length > 1) line.chunks = bodies.length
      } else {
        line.sample = res.holdings.slice(0, 3)
      }
      inFlight = null
      for (const [k, n] of res.names ?? []) allNames.set(k, (allNames.get(k) || 0) + n)
      if (!complete) anyFailed = true
      summary.push(line)
      log(JSON.stringify(line))
    }
  } finally {
    // Over CDP, browser.close() DISCONNECTS and leaves the runner's debug Chrome open.
    await withDeadline(browser.close().catch(() => {}), 15_000)
  }
  // Product-name evidence goes to the Panini ingest route once per walk (it names only NULL names, and
  // only when one collection name clearly dominates a set id). A failed post is logged, not fatal:
  // the holdings above already landed, and the next walk offers the same evidence again.
  const nameRows = nameTallyRows(allNames)
  const ingestUrl = paniniIngestUrl(url)
  if (!dry && nameRows.length && ingestUrl) {
    const r = await post(ingestUrl, token, { product_names: nameRows })
    log(`product names: offered ${nameRows.length} (set id, collection) pairs -> http ${r.status}`)
  }
  if (dry) console.log(JSON.stringify({ dry_run: true, summary, product_names: nameRows.slice(0, 20) }, null, 2))
  if (anyFailed) process.exitCode = 1
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  // Watchdog (same reason as panini-team-walk.mjs): a read that hangs must end the walk, logged,
  // not hold the team-walk task open. One username measured ~2–4 min on 2026-09-27/28.
  const hardMin = Number(process.env.PANINI_COLLECTOR_HARD_MIN || 30)
  setTimeout(() => {
    console.error(`[panini-collector-walk] WATCHDOG: still running after ${hardMin} min (PANINI_COLLECTOR_HARD_MIN) — a read hung; exiting 3`)
    // 2026-11-27: name the walk that hung in a run row first (bounded), so a hang is visible off the box.
    setTimeout(() => process.exit(3), 15_000).unref()
    postAborted(`WATCHDOG: the process was still running after ${hardMin} min (PANINI_COLLECTOR_HARD_MIN) during this walk — exited 3; nothing retired`).finally(() => process.exit(3))
  }, hardMin * 60_000).unref()
  main().then(() => process.exit(process.exitCode ?? 0), async (e) => {
    console.error("[panini-collector-walk] fatal:", e instanceof Error ? e.stack : e)
    await postAborted(`fatal: ${thrownWalkResult(e).error}`)
    process.exit(2)
  })
}
