// lib/flow-items/mfl-api-reader.ts
//
// The reader that runs in a real browser on app.playmfl.com (2026-12-06).
//
// WHY A BROWSER: MFL's own API (api.playmfl.com) answers the MFL app, not a server — the cloud
// sandbox and the database both get Cloudflare 403. Trevor approved reading it in his own Chrome
// on a schedule ("Scheduled read in chrome will suffice", 12-06; API use approved 11-29). RPC
// does not send browser-like headers from a server to get around that, and must not.
//
// WHAT IT READS, AT WHAT PACE (measured 12-06 in Trevor's Chrome):
//   * /listings?type=PLAYER — newest first (50 a page, cursor = beforeListingId), back to
//     MFL_LISTING_HORIZON_DAYS. The first run (12-06 11:14 AM PT) walked 105 pages and had only
//     reached listings made 3 days earlier: the whole book is tens of thousands of rows, an hour
//     at this pace. So the census is "listed in the last 3 days" — a walk is COMPLETE when it
//     reaches a listing older than that (or the end). ⚠ 60 listing
//     requests in 46 s got the endpoint refused for 8-17 minutes, so pages are 3.5 s apart and
//     the walk STOPS on a refusal (one 90 s wait, one retry) and reports itself incomplete. An
//     incomplete walk publishes nothing (get_mfl_open_listings reads complete walks only).
//   * /players/{id} for the Players RPC asks for (recently sold, age unknown), 1.5 s apart.
// It POSTs what it read to RPC with the run's single-use token (mfl_api_sync_begin()).
//
// TWO COUNTS (2026-12-13): the feed returns CLOSED listings too (status CANCELED etc.), which the
// reader skips. S.listings counts every row read; S.open counts the AVAILABLE ones it sends. On
// 12-13 a walk read 4,800 rows and sent 2,476; every walk since 12-06 kept 52-65 %. The run note
// carries both ("rows 4800, open 2476") so the gap does not read as lost rows.
//
// ONE COPY: the scheduled task fetches this text from GET /api/public/mfl/api-sync?reader=1 and
// runs it verbatim. It is plain ES5-style JavaScript in a string: no backticks, no backslashes,
// no "${" — the test pins that, and that it parses.

export const MFL_APP_ORIGIN = "https://app.playmfl.com"
export const MFL_API_SYNC_PATH = "/api/public/mfl/api-sync"

/** Gap between listing pages. 60 requests in 46 s was refused for 8-17 minutes (12-06). */
export const MFL_LISTING_PAGE_GAP_MS = 3500
/**
 * The listings census covers listings made in the last this-many days. ⚠ Mirrored as
 * `interval '3 days'` in public.get_mfl_open_listings (20261206192207) — the test pins both.
 */
export const MFL_LISTING_HORIZON_DAYS = 3
/** Gap between single-Player reads. */
export const MFL_PLAYER_GAP_MS = 1500
/** The reader stops starting new work after this long; the run token lasts 30 minutes. */
export const MFL_READER_BUDGET_MS = 22 * 60 * 1000

export const MFL_API_READER_SOURCE = [
  "(async function () {",
  "  var S = (window.__rpcMfl = { phase: 'start', pages: 0, listings: 0, open: 0, players: 0, targets: 0, posted: 0, errors: [], done: false, listingsComplete: false });",
  "  var TOKEN = window.__rpcMflToken;",
  "  var RPC = 'https://www.rippackscity.com" + MFL_API_SYNC_PATH + "';",
  "  var API = 'https://api.playmfl.com';",
  "  var T0 = Date.now();",
  "  var BUDGET = " + MFL_READER_BUDGET_MS + ";",
  "  var HORIZON = T0 - " + MFL_LISTING_HORIZON_DAYS * 86_400_000 + ";",
  "  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }",
  "  async function post(body) {",
  "    body.token = TOKEN;",
  "    var r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(body) });",
  "    var j = null;",
  "    try { j = await r.json(); } catch (e) { j = null; }",
  "    if (!r.ok || !j || j.ok === false) throw new Error('rpc ' + r.status + ' ' + ((j && j.error) || ''));",
  "    S.posted++;",
  "    return j;",
  "  }",
  "  async function get(path) {",
  "    try {",
  "      var r = await fetch(API + path);",
  "      if (!r.ok) return { status: r.status };",
  "      return { status: 200, json: await r.json() };",
  "    } catch (e) { return { status: 0 }; }",
  "  }",
  "  function playerRow(p, source) {",
  "    var m = p && p.metadata;",
  "    if (!p || !m || m.age == null) return null;",
  "    return { id: p.id, age: m.age, overall: m.overall, positions: m.positions || [], name: ((m.firstName || '') + ' ' + (m.lastName || '')).trim(), owner: (p.ownedBy && p.ownedBy.walletAddress) || '', source: source };",
  "  }",
  "  var complete = false;",
  "  try {",
  "    if (!TOKEN) throw new Error('no token');",
  "    S.phase = 'targets';",
  "    var tg = await post({ action: 'targets' });",
  "    var targets = tg.targets || [];",
  "    S.targets = targets.length;",
  "    S.phase = 'listings';",
  "    var cursor = null, bufL = [], bufP = [], retried = false;",
  "    while (S.pages < 300 && Date.now() - T0 < 14 * 60 * 1000) {",
  "      var res = await get('/listings?type=PLAYER&limit=50' + (cursor ? '&beforeListingId=' + cursor : ''));",
  "      if (res.status !== 200) {",
  "        if (!retried) { retried = true; S.errors.push('listings ' + res.status + ' at page ' + S.pages + ', waited 90 s'); await sleep(90000); continue; }",
  "        S.errors.push('listings stopped ' + res.status + ' at page ' + S.pages);",
  "        break;",
  "      }",
  "      var rows = res.json;",
  "      if (!Array.isArray(rows)) { S.errors.push('listings: not a list'); break; }",
  "      S.pages++;",
  "      var oldest = null;",
  "      for (var i = 0; i < rows.length; i++) {",
  "        var l = rows[i];",
  "        if (l && typeof l.createdDateTime === 'number' && (oldest === null || l.createdDateTime < oldest)) oldest = l.createdDateTime;",
  "        if (!l || !l.player || (l.status && l.status !== 'AVAILABLE')) continue;",
  "        S.open++;",
  "        bufL.push({ id: l.listingResourceId, player_id: l.player.id, price: l.price, seller: l.sellerAddress || (l.player.ownedBy && l.player.ownedBy.walletAddress) || '', listed_at_ms: l.createdDateTime });",
  "        var pr = playerRow(l.player, 'listing');",
  "        if (pr) bufP.push(pr);",
  "      }",
  "      S.listings += rows.length;",
  "      if (rows.length < 50) { complete = true; break; }",
  "      if (oldest !== null && oldest < HORIZON) { complete = true; S.reachedHorizon = true; break; }",
  "      cursor = rows[rows.length - 1].listingResourceId;",
  "      if (bufL.length >= 500) { await post({ action: 'ingest', listings: bufL, players: bufP }); bufL = []; bufP = []; }",
  "      await sleep(" + MFL_LISTING_PAGE_GAP_MS + ");",
  "    }",
  "    if (bufL.length || bufP.length) await post({ action: 'ingest', listings: bufL, players: bufP });",
  "    S.listingsComplete = complete;",
  "    S.phase = 'players';",
  "    var buf = [], fails = 0;",
  "    for (var k = 0; k < targets.length && Date.now() - T0 < BUDGET; k++) {",
  "      var pres = await get('/players/' + targets[k]);",
  "      if (pres.status === 200) {",
  "        var row = playerRow(pres.json && pres.json.player, 'player');",
  "        if (row) { buf.push(row); S.players++; }",
  "        fails = 0;",
  "      } else if (pres.status !== 404) {",
  "        fails++;",
  "        if (fails >= 2) { S.errors.push('players stopped ' + pres.status + ' after ' + S.players); break; }",
  "        await sleep(60000);",
  "      }",
  "      if (buf.length >= 50) { await post({ action: 'ingest', players: buf }); buf = []; }",
  "      await sleep(" + MFL_PLAYER_GAP_MS + ");",
  "    }",
  "    if (buf.length) await post({ action: 'ingest', players: buf });",
  "    S.phase = 'finish';",
  "    await post({ action: 'ingest', finish: true, listings_complete: complete, note: 'pages ' + S.pages + ', rows ' + S.listings + ', open ' + S.open + ', players ' + S.players + (S.errors.length ? '; ' + S.errors.join(' | ') : '') });",
  "  } catch (e) {",
  "    S.errors.push(String((e && e.message) || e));",
  "    try { await post({ action: 'ingest', finish: true, listings_complete: false, note: 'failed: ' + S.errors.join(' | ') }); } catch (e2) { S.errors.push('finish not recorded'); }",
  "  }",
  "  S.phase = 'done';",
  "  S.done = true;",
  "})();",
  "'started'",
].join("\n")
