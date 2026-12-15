// lib/fast-break/topshot-sync.ts
//
// The payload a collector's own nbatopshot.com/fastbreak page hands to RPC ("Sync from Top Shot"):
// the run's contest id, every night's objective and the collector's result on it, and — for tonight — each player card the mode
// lists with its "N of M plays left". Read in the collector's browser by TOPSHOT_READER_SOURCE
// (the bookmarklet / scheduled task), carried to rippackscity.com in the URL fragment, POSTed to
// /api/fast-break/topshot-sync, and written by public.fast_break_ingest_topshot().

import { z } from "zod"

export const SYNC_HASH_PREFIX = "#topshot-sync="

/** A night's chip on nbatopshot.com/fastbreak, lower-cased: "WON Mon, Nov 16", "OPEN Today"… */
export const NIGHT_STATUSES = ["won", "lost", "live", "open", "upcoming", "missed", "no_entry"] as const

// [name, plays left, plays total, eligibility?] — the 4th is the card's data-eligibility
// ("ELIGIBLE", "GAME_STARTED", "PLAYER_OUT", "NOT_OWNED", …; 2026-11-29), absent on older readers.
const ELIGIBILITY = z.string().regex(/^[A-Z_]{2,40}$/).nullable()
const playerTuple = z.union([
  z.tuple([z.string().min(2).max(80), z.number().int().min(0).max(99).nullable(), z.number().int().min(0).max(99).nullable()]),
  z.tuple([z.string().min(2).max(80), z.number().int().min(0).max(99).nullable(), z.number().int().min(0).max(99).nullable(), ELIGIBILITY]),
])
const playerObject = z.object({
  name: z.string().min(2).max(80),
  left: z.number().int().min(0).max(99).nullable(),
  total: z.number().int().min(0).max(99).nullable(),
})

export const topShotSyncSchema = z.object({
  contest_id: z.string().regex(/^contest-run-nba-(classic|pro)-\d{4}-\d{2}-\d{2}$/, "unrecognised contest id"),
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  nights: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        // Null when the night's chip could not be opened; its status still counts.
        objective: z.string().min(5).max(200).nullable(),
        // The collector's own result for that night, read off the date chip (2026-11-28).
        status: z.enum(NIGHT_STATUSES).nullable().optional(),
        // A Pro night's LINEUP REQUIREMENTS (2026-11-28): how many the page listed (0 = none) and
        // their text ("Only Moments with the Rookie Year badge can be fielded."). Absent = not read.
        requirement_count: z.number().int().min(0).max(20).optional(),
        requirement: z.string().min(5).max(400).nullable().optional(),
      }),
    )
    .min(1)
    .max(30),
  players: z.array(z.union([playerTuple, playerObject])).max(800),
  // The next night's cards (2026-11-28): on Pro, the only list of what that night allows.
  next_night: z
    .object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), players: z.array(z.union([playerTuple, playerObject])).max(800) })
    .nullable()
    .optional(),
  // The collector's saved lineup for tonight (open / locked starters, the bench), 2026-11-28.
  lineup: z
    .array(z.object({
      name: z.string().min(2).max(80),
      slot: z.number().int().min(1).max(10).nullable(),
      bench: z.boolean(),
      locked: z.boolean(),
    }))
    .max(12)
    .optional(),
  // Finished nights as Top Shot shows them (2026-11-29): WON/LOST, rank, points, target totals and
  // each player's line. Lets RPC score the lineup the collector actually played.
  results: z
    .array(z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      status: z.enum(["won", "lost"]),
      rank: z.number().int().min(1).max(10_000_000).nullable(),
      points: z.number().min(0).max(100_000).nullable(),
      totals: z.record(z.string().max(60), z.number().min(0).max(100_000)),
      players: z.array(z.object({
        name: z.string().min(2).max(80),
        bench: z.boolean(),
        stats: z.record(z.string().max(10), z.number().min(0).max(1_000)),
        sub_for: z.string().max(80).nullable(),
        not_needed: z.boolean(),
      })).max(8),
    }))
    .max(5)
    .optional(),
})

export type TopShotSyncPayload = z.infer<typeof topShotSyncSchema>

const num = z.number().min(0).max(1000)
/** One legend as the Historic page shows him: name, Roster Points (discount applied), PTS, REB, AST, STL, BLK, in saved lineup. */
// [name, rp, pts, reb, ast, stl, blk, inLineup, baseRp, discountPct, started] — the last three
// arrived 2026-11-28 evening; an older reader sends only the first eight.
const flag = z.union([z.literal(0), z.literal(1)])
const legendTuple = z.union([
  z.tuple([z.string().min(2).max(80), z.number().int().min(1).max(350), num, num, num, num.nullable(), num.nullable(), flag]),
  z.tuple([
    z.string().min(2).max(80), z.number().int().min(1).max(350), num, num, num, num.nullable(), num.nullable(), flag,
    z.number().int().min(1).max(500).nullable(), z.number().int().min(0).max(50).nullable(), flag.nullable(),
  ]),
])

export const historicSyncSchema = z.object({
  kind: z.literal("historic"),
  contest_id: z.string().regex(/^run-fb-historic-[a-z0-9-]{4,60}$/, "unrecognised contest id"),
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  // Fewer than 5 = tonight's cards did not render (e.g. the night is FINAL): allowed only with
  // results, and then the pool is not written (the route skips it).
  pool: z.array(legendTuple).max(300),
  // Finished nights' results (2026-11-28): the collector's rank and Fast Break Points, his five
  // legends' points, the winning and best-possible totals and the night's top performers — read
  // off each FINAL night's chip, so RPC can score its projections. Absent = not read.
  results: z
    .array(z.object({
      contest_id: z.string().regex(/^run-fb-historic-[a-z0-9-]{4,60}$/),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      rank: z.number().int().min(1).max(1_000_000).nullable(),
      points: num.nullable(),
      winner_points: num.nullable(),
      best_possible: num.nullable(),
      legends: z.array(z.object({ name: z.string().min(2).max(80), points: num })).max(5),
      top_performers: z.array(z.object({ name: z.string().min(2).max(80), points: num })).max(10),
    }))
    .max(10)
    .optional(),
  // Top Shot's Historic date strip (2026-12-05): [date, chip status] for every night it lists. A
  // date inside the strip's range that it does not list is a night with no Historic slate.
  schedule: z
    .array(z.tuple([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.string().regex(/^[A-Z ]{2,12}$/).nullable()]))
    .max(60)
    .optional(),
}).refine((h) => h.pool.length >= 5 || (h.results?.length ?? 0) > 0, { message: "pool_too_small", path: ["pool"] })

export type HistoricSyncPayload = z.infer<typeof historicSyncSchema>

/** The ingest function's player shape. */
export function normalizePlayers(players: TopShotSyncPayload["players"]): Array<{ name: string; left: number | null; total: number | null }> {
  return players.map(p => (Array.isArray(p) ? { name: p[0], left: p[1], total: p[2] } : { name: p.name, left: p.left, total: p.total }))
}

/** [name, eligibility] for every card that carried Top Shot's data-eligibility (2026-11-29). */
export function cardEligibility(players: TopShotSyncPayload["players"]): Array<[string, string]> {
  const out: Array<[string, string]> = []
  for (const p of players) if (Array.isArray(p) && p.length === 4 && p[3]) out.push([p[0], p[3]])
  return out
}

export function modeOf(contestId: string): "classic" | "pro" {
  return contestId.startsWith("contest-run-nba-pro-") ? "pro" : "classic"
}

/**
 * Runs inside nbatopshot.com/fastbreak?mode=<classic|pro>, signed in. Reads only what the page
 * shows the collector, then sends the tab to RPC's Fast Break page with the payload in the URL
 * FRAGMENT (never sent to any server by the browser; RPC's page reads it and POSTs it to its own
 * API). No tokens, no cross-site requests. Measured against the live page 2026-11-28:
 *   - every night is a date chip; Pro chips carry a set-count badge ("WON Mon, Nov 16 +5");
 *   - clicking a chip sets ?contest=contest-run-nba-<mode>-<runStart>-<nightDate> (to Run 3); from
 *     Run 4 (2026-11-30) ?contest=contest-<uuid>, named on the chip's data-testid, and the run id
 *     is read from the page's embedded atlas.v1.Run objects;
 *   - each player card carries title="N of M plays left" or "Unlimited plays".
 * Returns {error} instead of a partial payload when the page does not look as measured. Every date
 * chip is recorded from its own label (date + result); a chip that will not open keeps its result
 * and sends objective null rather than dropping the night (2026-11-28: one run lost 5 of 13 nights).
 */
export const TOPSHOT_READER_SOURCE = String.raw`(async () => {
  const RPC = "https://www.rippackscity.com/nba-top-shot/fast-break";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  if (!/nbatopshot\.com$/.test(location.hostname) || !location.pathname.startsWith("/fastbreak")) {
    alert("Open nbatopshot.com/fastbreak (Classic or Pro) first, then run Sync from Top Shot.");
    return JSON.stringify({ error: "wrong_page" });
  }
  const main = () => document.querySelector("main");
  for (let i = 0; i < 20 && !main(); i++) await sleep(500);
  if (!main()) return JSON.stringify({ error: "page_not_loaded" });
  await sleep(2500);
  const norm = (e) => (e.innerText || "").trim().replace(/\n/g, " ");
  const NAME_RE = /^\p{Lu}[\p{L}'.\-]+( [\p{L}'.\-]+)+$/u;
  // WHICH NIGHT IS "TODAY" (2026-11-30). Top Shot keeps calling the evening's slate "Today" for
  // hours after midnight ET — at 2:11 AM ET Dec 1 the strip still read "LOST Today" (= Nov 30)
  // next to "UPCOMING Tue, Dec 1". Dated by the ET clock, that night became Dec 1: it overwrote
  // Dec 1's objective, skipped Dec 1's look-ahead, and filed the Historic result a day late.
  // "Today" is the night BEFORE the clock date when another chip already carries the clock date,
  // or when it is morning ET (no slate has tipped yet) and "Today" is past UPCOMING / OPEN.
  const etNow = () => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).map((p) => [p.type, p.value]));
  const dayBefore = (d) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)) - 1)).toISOString().slice(0, 10);
  const resolveToday = (clock, hour, todayStatus, otherDates) =>
    otherDates.includes(clock) || (hour < 12 && !!todayStatus && !/^(UPCOMING|OPEN)$/i.test(todayStatus)) ? dayBefore(clock) : clock;
  if (new URLSearchParams(location.search).get("league") === "simulation") {
    // HISTORIC: tonight's legend pool with the collector's own Roster Points (discount applied).
    const et0 = etNow();
    const clock0 = et0.year + "-" + et0.month + "-" + et0.day;
    const MON1 = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
    const stripRe0 = /^(FINAL|LIVE|OPEN|UPCOMING|MISSED|NO ENTRY|WON|LOST)?\s*(?:(Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\w+) (\d+)|(Today))$/;
    const strip0 = [...main().querySelectorAll("button, a, [role=tab], [role=button]")].map(norm).map((l) => l.match(stripRe0)).filter(Boolean);
    const dated0 = strip0.filter((g) => !g[5] && MON1[g[3]]).map((g) => { const mo = MON1[g[3]]; let y = Number(et0.year); if (mo - Number(et0.month) > 6) y -= 1; else if (Number(et0.month) - mo > 6) y += 1; return y + "-" + String(mo).padStart(2, "0") + "-" + String(Number(g[4])).padStart(2, "0"); });
    const todayG0 = strip0.find((g) => g[5]);
    const today0 = resolveToday(clock0, Number(et0.hour), todayG0 ? todayG0[1] || null : null, dated0);
    // The strip itself (2026-12-05): which nights Top Shot runs a Historic slate at all. On 12-05 it
    // jumped "FINAL Thu, Dec 3" -> "OPEN Sun, Dec 6" (no slate that night) and RPC, with no schedule,
    // asked for a sync that had nothing to read. Sent as [date, status] pairs.
    const schedule0 = strip0.map((g) => {
      if (g[5]) return [today0, g[1] || null];
      const mo = MON1[g[3]]; if (!mo) return null;
      let y = Number(et0.year); if (mo - Number(et0.month) > 6) y -= 1; else if (Number(et0.month) - mo > 6) y += 1;
      return [y + "-" + String(mo).padStart(2, "0") + "-" + String(Number(g[4])).padStart(2, "0"), g[1] || null];
    }).filter(Boolean);
    // FINISHED nights first (2026-11-28): each FINAL chip opens that night's result — "You finished
    // 310th", "Fast Break Points 197.5", then the five legends as first / last / points lines; the
    // Stats tab adds the winning lineup's and the best possible lineup's totals and the top five
    // performers. The newest three finals are enough (a sync runs twice a day).
    const MON0 = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
    const finalRe = /^FINAL\s+(?:(Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\w+) (\d+)|(Today))$/;
    const chipEls0 = () => [...main().querySelectorAll("button, a, [role=tab], [role=button]")];
    const chipDate0 = (g) => {
      if (g[4]) return today0;
      const mo = MON0[g[2]]; if (!mo) return null;
      let y = Number(et0.year); if (mo - Number(et0.month) > 6) y -= 1; else if (Number(et0.month) - mo > 6) y += 1;
      return y + "-" + String(mo).padStart(2, "0") + "-" + String(Number(g[3])).padStart(2, "0");
    };
    const pairs = (lines) => {
      const out = []; let words = [];
      for (const l of lines) {
        if (/^\d+(\.\d+)?$/.test(l)) { if (words.length) out.push({ name: words.join(" "), points: Number(l) }); words = []; }
        else if (/^PTS$/.test(l)) continue;
        else if (/^[\p{Lu}][\p{L}'.\-]*$/u.test(l)) words.push(l);
        else break;
      }
      return out;
    };
    const results = [];
    const finalLabels = [...new Set(chipEls0().map(norm).filter((l) => finalRe.test(l)))].slice(-3);
    for (const lab of finalLabels) {
      const g = lab.match(finalRe); const date = chipDate0(g); const el = chipEls0().filter((e) => norm(e) === lab).pop();
      if (!date || !el) continue;
      const before = new URLSearchParams(location.search).get("contest"); el.click();
      let c = before; for (let w = 0; w < 25; w++) { await sleep(200); c = new URLSearchParams(location.search).get("contest"); if (c && c !== before) break; }
      await sleep(1800);
      if (!c || !/^run-fb-historic-/.test(c)) continue;
      // The night's date is its chip's — "Today" resolved by resolveToday above. NOT start + day
      // index from the contest id: Run 3 counted from 0 (d12 of 11-16 = 11-28) but Run 4 counts
      // from 1 (d1 of 11-30 = 11-30), so that arithmetic filed Run 4's first result as Dec 1.
      const night = date;
      // The rank and total can render BEFORE the five legend lines (2026-12-07: Dec 6 filed
      // "200 pts, 396th" with legends [] on one pass and all five on the next, so RPC could not
      // project it). Re-read for up to ~4 s more until five legends parse; a night that genuinely
      // shows fewer still sends what it has.
      const readFinal = () => {
        const T = main().innerText;
        const rk = T.match(/You finished (\d+)(?:st|nd|rd|th)/); const fp = T.match(/Fast Break Points\s*\n\s*(\d+(?:\.\d+)?)\s*\n/);
        const after = fp ? T.slice(T.indexOf(fp[0]) + fp[0].length).split("\n").map((x) => x.trim()).filter(Boolean) : [];
        return { rk, fp, legends: pairs(after).slice(0, 5) };
      };
      let fr = readFinal();
      for (let w = 0; w < 20 && fr.legends.length < 5; w++) { await sleep(200); fr = readFinal(); }
      const { rk, fp } = fr;
      const r = { contest_id: c, date: night, rank: rk ? Number(rk[1]) : null, points: fp ? Number(fp[1]) : null, winner_points: null, best_possible: null, legends: fr.legends, top_performers: [] };
      const stats = chipEls0().find((e) => norm(e) === "Stats");
      if (stats) {
        stats.click(); await sleep(2200);
        // The totals can render AFTER "Top Performers" (2026-12-13: Dec 12 filed five performers
        // but winner / best possible null, with both totals on the page). Re-read for up to ~4 s.
        const W_RE = /Top Lineup\s*\n\s*Total Points: (\d+(?:\.\d+)?)/; const B_RE = /Best Possible Lineup\s*\n\s*Total Points: (\d+(?:\.\d+)?)/;
        let S = main().innerText;
        for (let w = 0; w < 20 && !(W_RE.test(S) && B_RE.test(S)); w++) { await sleep(200); S = main().innerText; }
        const w = S.match(W_RE); const b = S.match(B_RE);
        r.winner_points = w ? Number(w[1]) : null; r.best_possible = b ? Number(b[1]) : null;
        const tp = S.indexOf("Top Performers");
        if (tp >= 0) r.top_performers = pairs(S.slice(tp).split("\n").map((x) => x.trim()).filter(Boolean).slice(2)).slice(0, 10);
        const back = chipEls0().find((e) => norm(e) === "Your Lineup"); if (back) { back.click(); await sleep(1200); }
      }
      if (r.points != null || r.rank != null) results.push(r);
    }
    const todayChip0 = [...main().querySelectorAll("button, a, [role=tab], [role=button]")].find((e) => /Today/.test(norm(e)) && !/^FINAL/.test(norm(e))) || [...main().querySelectorAll("button, a, [role=tab], [role=button]")].find((e) => /Today/.test(norm(e)));
    if (todayChip0) { todayChip0.click(); await sleep(2500); }
    const contest = new URLSearchParams(location.search).get("contest") || "";
    if (!/^run-fb-historic-/.test(contest)) return JSON.stringify({ error: "no_contest_id" });
    for (let i = 0; i < 40; i++) { main().querySelectorAll("*").forEach((el) => { if (el.scrollHeight > el.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop += 2000; }); window.scrollBy(0, 2000); await sleep(150); }
    const pool = []; const seen = new Set();
    for (const sr of main().querySelectorAll("span.sr-only")) {
      const m = (sr.textContent || "").match(/(\d+) Roster Points/); if (!m) continue;
      let c = sr; for (let k = 0; k < 10 && c && !/\bAVG\b/.test(c.innerText || ""); k++) c = c.parentElement; if (!c) continue;
      const L = (c.innerText || "").split("\n").map((s) => s.trim()).filter(Boolean);
      const name = L.find((l) => NAME_RE.test(l) && !/Roster|Upgrade|Collect|Lineup/.test(l)); if (!name || seen.has(name)) continue;
      const g = (k) => { const i = L.indexOf(k); return i > 0 ? Number(L[i - 1]) : null; };
      // "89 Roster Points, down from 99 with a 10% Collector discount": keep the undiscounted RP
      // and the rate, so RPC can say which Moment upgrade would lower a legend's cost.
      const d = (sr.textContent || "").match(/down from (\d+) with a (\d+)% Collector discount/);
      // A legend whose simulated game has started can no longer be picked (or swapped out).
      const started = /Game started|\bFinal\b/.test(c.innerText || "") ? 1 : 0;
      seen.add(name); pool.push([name, Number(m[1]), g("PTS"), g("REB"), g("AST"), g("STL"), g("BLK"), 0, d ? Number(d[1]) : Number(m[1]), d ? Number(d[2]) : 0, started]);
    }
    // Legends in the saved lineup LEAVE the card list (11-28: 45 cards + 5 lineup = tonight's 50).
    // Read them from their slot rows, keyed by the "Remove <name> from Slot N" button — the lineup
    // panel's text reaches main.innerText only at some window widths, so the panel-text parse
    // missed all five on 11-28. A slot row shows only RP / PTS / REB / AST (no STL / BLK).
    // Once that legend's game starts, the Remove button is GONE and the slot carries
    // "<name> locked in - game started" instead (seen 11-28 5:01 PM PT) — read both, or a
    // started lineup legend silently drops out of the lineup.
    const expand0 = document.querySelector('button[aria-label="Expand lineup"]'); if (expand0) { expand0.click(); await sleep(1200); }
    for (const btn of document.querySelectorAll('button[aria-label^="Remove "], [aria-label$=" locked in - game started"]')) {
      const label = btn.getAttribute("aria-label") || "";
      const lm = label.match(/^Remove (.+) from Slot \d+$/) || label.match(/^(.+) locked in - game started$/); if (!lm) continue;
      const name = lm[1];
      const lockedIn = / locked in - game started$/.test(label);
      let c = btn; for (let k = 0; k < 6 && c && !/\d+ RP/.test(c.textContent || ""); k++) c = c.parentElement; if (!c) continue;
      const txt = c.innerText || c.textContent || "";
      const L = txt.split("\n").map((s) => s.trim()).filter(Boolean);
      const rp = (txt.match(/(\d+) RP/) || [])[1]; if (!rp) continue;
      const num = (k) => { const j = L.indexOf(k); return j >= 0 && j + 1 < L.length ? Number(L[j + 1]) : null; };
      if (seen.has(name)) { const e = pool.find((x) => x[0] === name); if (e) e[7] = 1; continue; }
      seen.add(name); pool.push([name, Number(rp), num("PTS"), num("REB"), num("AST"), null, null, 1, null, null, lockedIn ? 1 : 0]);
    }
    // After a night goes FINAL its cards are gone; results alone are still worth sending.
    if (pool.length < 5 && !results.length) return JSON.stringify({ error: "pool_not_loaded" });
    const payload = JSON.stringify({ kind: "historic", contest_id: contest, today: today0, pool, results: results.length ? results : undefined, schedule: schedule0.length ? schedule0 : undefined });
    location.href = RPC + "?mode=historic#topshot-sync=" + encodeURIComponent(payload);
    return payload;
  }
  const chipRe = /^(WON|LOST|LIVE|OPEN|UPCOMING|MISSED|NO ENTRY)?\s*((Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\w+) (\d+)|Today)(\s*\+\d+)?$/;
  const chips = () => [...main().querySelectorAll("button, a, [role=tab], [role=button]")].filter((e) => chipRe.test(norm(e)));
  const objective = () => (main().innerText.match(/Combine for[^\n]+/) || [null])[0];
  // A Pro night's LINEUP REQUIREMENTS sit behind a "Details" toggle (2026-11-28): open it, read
  // the rule text between "Details" and "<n> ready to field". No header = the night has none.
  const requirement = async () => {
    // A Pro night's panel can render a beat AFTER the objective (11-30: Dec 4's "Rookie Year" rule
    // read as "none" on one sync, Dec 7's on another). An absent header is only "none" once the
    // panel has had time to appear — a 0 read too early is a false "no rule".
    const pro = new URLSearchParams(location.search).get("mode") === "pro";
    let h = null;
    for (let w = 0; w < (pro ? 15 : 1); w++) { h = main().innerText.match(/LINEUP REQUIREMENTS \((\d+)\)/i); if (h) break; await sleep(200); }
    if (!h) return { requirement_count: 0, requirement: null };
    const b = main().querySelector('[data-testid="fastbreak-requirement-details"]');
    if (b && b.getAttribute("aria-expanded") !== "true") { b.click(); await sleep(700); }
    // Run 4 (11-30) adds a "+2" badge line between the header and "Details" on some nights, and
    // a night can show the rule with no "<n> ready to field" under it (Dec 8: straight to "Empty").
    const m = main().innerText.match(/LINEUP REQUIREMENTS \(\d+\)\s*\n(?:\s*\+\d+\s*\n)?\s*Details\s*\n([\s\S]*?)(?:\n\s*\d+\s*\n\s*ready to field|\n\s*Empty\s*(?:\n|$))/i);
    const text = m ? m[1].split("\n").map((x) => x.trim()).filter(Boolean).join(" ").slice(0, 400) : "";
    return { requirement_count: Number(h[1]), requirement: text.length >= 5 ? text : null };
  };
  const et = etNow();
  // Since Run 4 (2026-11-30) a night's ?contest= is an opaque "contest-<uuid>", no longer
  // "contest-run-nba-<mode>-<runStart>-<night>". Each date chip names its own contest in
  // data-testid="fastbreak-day-contest-<uuid>", and the run id lives only in the page's embedded
  // atlas.v1.Run objects (status 2 = live; mode 1 = Classic, 2 = Pro). RPC's contract keeps the
  // "contest-run-nba-<mode>-<runStart>" prefix, rebuilt here from that run id.
  // AN ENDED RUN (2026-12-13, live 9:47 PM PT): the moment a run's last slate goes final, Top Shot
  // marks it status 3 and shows "No live NBA Classic run right now. Latest results from CLASSIC -
  // RUN 4 - NBA 2026-27 SEASON." above the run's own chips ("WON Today" = its last night). Keyed on
  // status 2 alone, the reader returned no_contest_id and the LAST NIGHT OF EVERY RUN never reached
  // RPC (Classic and Pro Dec 13, both won). With no live run, take the run that line names.
  const offseasonText = ((main().querySelector('[data-testid="fastbreak-offseason"]') || {}).textContent || "").replace(/\s+/g, " ").trim();
  const latestRunName = (offseasonText.match(/Latest results from (.+?)\.?$/) || [])[1] || null;
  // Read ONCE per sync: the page HTML is large, and the first Run-4 Pro sync (11-30) froze its tab
  // mid-run (cause unconfirmed) while this scan ran once per chip.
  let pageRun;
  const scanRun = () => {
    const want = new URLSearchParams(location.search).get("mode") === "pro" ? 2 : 1;
    const h = document.documentElement.innerHTML.replace(/\\/g, "");
    const runs = [];
    for (const m of h.matchAll(/"id":"(run-nba-(classic|pro)-\d{4}-\d{2}-\d{2})"([^{}]*?)"mode":(\d+)/g)) {
      const st = m[3].match(/"status":(\d+)/); if (!st || Number(m[4]) !== want) continue;
      const nm = m[3].match(/"name":"([^"]*)"/);
      const tail = h.slice(m.index + m[0].length, m.index + m[0].length + 400);
      const ends = tail.match(/"endsAt":\{[^{}]*?"seconds":"\$n(\d+)"/);
      runs.push({ id: m[1], status: Number(st[1]), name: nm ? nm[1] : null, endsAt: ends ? Number(ends[1]) : null });
    }
    return runs.find((r) => r.status === 2) || (latestRunName ? runs.find((r) => r.name === latestRunName) : null) || null;
  };
  const runOnPage = () => pageRun !== undefined ? pageRun : (pageRun = scanRun());
  const liveRunPrefix = () => { const r = runOnPage(); return r ? "contest-" + r.id : null; };
  // An ended run has no night after its end: its "Today" chip is its LAST night whatever the clock
  // says. Past noon ET the morning rule below no longer moves "Today" back a day, so without this
  // clamp the run's final night would be filed as a NEW night one day later, over a run that is over.
  const endedRun = latestRunName ? runOnPage() : null;
  const endedLast = endedRun && endedRun.status !== 2 && endedRun.endsAt
    ? (() => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date((endedRun.endsAt - 1) * 1000)).map((x) => [x.type, x.value])); return p.year + "-" + p.month + "-" + p.day; })()
    : null;
  // A chip's own text carries its date and the collector's result ("WON Mon, Nov 16"), so every
  // night is recorded from the label even if clicking it fails; the click only adds the objective.
  const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  const namedDate = (g) => {
    const mo = MONTHS[g[4]]; if (!mo) return null;
    let y = Number(et.year); if (mo - Number(et.month) > 6) y -= 1; else if (Number(et.month) - mo > 6) y += 1;
    return y + "-" + String(mo).padStart(2, "0") + "-" + String(Number(g[5])).padStart(2, "0");
  };
  const strip = [...new Set(chips().map(norm))].map((l) => l.match(chipRe)).filter(Boolean);
  const todayG = strip.find((g) => g[2] === "Today");
  const resolvedToday = resolveToday(et.year + "-" + et.month + "-" + et.day, Number(et.hour), todayG ? todayG[1] || null : null, strip.filter((g) => g[2] !== "Today").map(namedDate));
  const today = endedLast && resolvedToday > endedLast ? endedLast : resolvedToday;
  const labelDate = (g) => (g[2] === "Today" ? today : namedDate(g));
  // A FINISHED night's view (2026-11-29, live): "Your Rank: 580th", "31pts", "LOST" + a tagline,
  // the target totals ("Assists" / "31", or "3-Pointers Made" / "11" + "3-Pointers Attempted" /
  // "35"), then each player as first / last name lines and either one number (single-stat night)
  // or "3PM" / "1" / "3PA" / "7" pairs; "Came in for Josh Giddey" under a sub; "BENCH" before the
  // bench player, whose line can read "Not needed".
  // The date chips above it ALSO read "WON" / "LOST", so read only from "Your Rank" on.
  // 2026-12-12 (live, Classic Dec 11): Top Shot now labels it "Your place: 273rd". Keyed on
  // "Your Rank:" alone, every finished night read as null and NO result landed after 12-11 3:51 PM
  // PT in either mode, with nothing reporting it. Accept both labels.
  const finishedResult = (T0) => {
    const at = T0.search(/Your (?:Rank|place):/i); if (at < 0) return null;
    const T = T0.slice(at);
    const st = T.match(/\n(WON|LOST)\n/); if (!st) return null;
    const rk = T.match(/Your (?:Rank|place): (\d+)(?:st|nd|rd|th)/i); const pt = T.match(/\n(\d+(?:\.\d+)?)\s*pts\n/);
    const L = T.slice(T.indexOf(st[0]) + st[0].length).split("\n").map((x) => x.trim()).filter(Boolean).slice(1);
    const isNum = (x) => x != null && /^\d+(\.\d+)?$/.test(x); const isCode = (x) => x != null && /^[0-9]?[A-Z]{2,4}$/.test(x);
    // Until a night's box scores load, every stat reads "—" (2026-11-29: "FGM" / "—" for ~1 s).
    // The old parser stopped at the first "<code> / —" and kept ONE player on every two-stat night.
    // A placeholder is an UNKNOWN value: skip it, keep reading names.
    const isDash = (x) => x != null && /^[—–-]$/.test(x);
    // A stat code is a code WITH A VALUE after it. A first name can look like one (2026-12-14, Pro
    // Dec 14: "OG" / "Anunoby" / "5" — "OG" matched isCode, the player loop stopped at its first
    // line, and the whole LOST night was dropped; PJ, CJ, RJ, TJ, KJ, AJ, JT read the same way).
    const isStat = (j) => isCode(L[j]) && (isNum(L[j + 1]) || isDash(L[j + 1]));
    const totals = {}; const players = []; let i = 0; let bench = false;
    // A PRIZE night (2026-12-08 sync of Classic Dec 6, Trevor 1st) puts "Your prize" / "$100 Top Shot
    // Credit" between the tagline and the totals, so the totals loop never started and both prize
    // lines plus "Rebounds" were filed as PLAYERS (RPC showed "Rebounds ? / 45"). Start at the first
    // totals line within the first few lines; with none there, keep the old start.
    const TOTAL_RE = /^(Points|Rebounds|Assists|Steals|Blocks|Turnovers|3-Pointers|Field Goals|Free Throws)/;
    const firstTotal = L.findIndex((x, j) => j < 6 && TOTAL_RE.test(x) && isNum(L[j + 1])); if (firstTotal > 0) i = firstTotal;
    while (i < L.length && /^(Points|Rebounds|Assists|Steals|Blocks|Turnovers|3-Pointers|Field Goals|Free Throws)/.test(L[i]) && isNum(L[i + 1])) { totals[L[i]] = Number(L[i + 1]); i += 2; }
    while (i < L.length && players.length < 8) {
      if (L[i] === "BENCH") { bench = true; i++; continue; }
      if (isNum(L[i]) || isStat(i) || isDash(L[i]) || /^(Came in for|Not needed)/.test(L[i])) break;
      const name = L[i] + (L[i + 1] != null && !isNum(L[i + 1]) && !isStat(i + 1) && !isDash(L[i + 1]) && !/^(Came in for|Not needed|BENCH)/.test(L[i + 1]) ? " " + L[++i] : ""); i++;
      const pl = { name, bench, stats: {}, sub_for: null, not_needed: false };
      if (isNum(L[i])) { pl.stats.value = Number(L[i]); i++; } else if (isDash(L[i])) i++;
      while (isCode(L[i]) && (isNum(L[i + 1]) || isDash(L[i + 1]))) { if (isNum(L[i + 1])) pl.stats[L[i]] = Number(L[i + 1]); i += 2; }
      const cf = (L[i] || "").match(/^Came in for (.+)$/); if (cf) { pl.sub_for = cf[1]; i++; }
      if (L[i] === "Not needed") { pl.not_needed = true; i++; }
      players.push(pl);
    }
    return { status: st[1].toLowerCase(), rank: rk ? Number(rk[1]) : null, points: pt ? Number(pt[1]) : null, totals, players };
  };
  const results = [];
  const nights = []; const byDate = new Map(); let runPrefix = null;
  const chipContest = (el) => { const t = (el.getAttribute("data-testid") || "").match(/^fastbreak-day-(contest-[a-z0-9-]+)$/); return t ? t[1] : null; };
  for (const lab of [...new Set(chips().map(norm))]) {
    const g = lab.match(chipRe); const date = g && labelDate(g); if (!date || byDate.has(date)) continue;
    const night = { date, objective: null, status: g[1] ? g[1].toLowerCase().replace(" ", "_") : null };
    byDate.set(date, night); nights.push(night);
    for (let attempt = 0; attempt < 3 && !night.objective; attempt++) {
      const el = chips().filter((e) => norm(e) === lab).pop(); if (!el) break;
      const want = chipContest(el);
      const before = new URLSearchParams(location.search).get("contest"); el.click(); let c = before;
      // Done when the URL names THIS night — including a chip that was already selected.
      for (let w = 0; w < 25; w++) { await sleep(200); c = new URLSearchParams(location.search).get("contest"); if (c && (want ? c === want : (c !== before || c.endsWith("-" + date)))) break; }
      const m = (c || "").match(/^(contest-run-nba-(classic|pro)-\d{4}-\d{2}-\d{2})-(\d{4}-\d{2}-\d{2})$/);
      const prefix = m && m[3] === date ? m[1] : want && c === want ? liveRunPrefix() : null;
      if (!prefix) continue;
      await sleep(700); runPrefix = prefix; night.objective = objective();
      if (night.objective) Object.assign(night, await requirement());
      if (night.status === "won" || night.status === "lost") {
        // Wait (up to ~6 s) for the box scores to replace the "—" placeholders before reading.
        const pending = () => { const T = main().innerText; const at = T.search(/Your (?:Rank|place):/i); return at < 0 || /\n\s*[—–]\s*\n/.test(T.slice(at)); };
        for (let w = 0; w < 20 && pending(); w++) await sleep(300);
        const r = finishedResult(main().innerText); if (r && r.players.length) results.push({ date, ...r });
      }
    }
  }
  // ?mode=classic alone opens the LAST league viewed (2026-12-13: it showed Historic's strip, so the
  // reader found no NBA chip). Say so, instead of a no_contest_id that reads as "between runs".
  if (!runPrefix && main().querySelector('[data-testid^="fastbreak-day-run-fb-historic-"]')) return JSON.stringify({ error: "historic_page_shown", hint: "open nbatopshot.com/fastbreak?league=nba&mode=classic (or mode=pro)" });
  if (!runPrefix) return JSON.stringify({ error: "no_contest_id" });
  nights.sort((a, b) => (a.date < b.date ? -1 : 1));
  const todayChip = chips().find((e) => /Today/.test(norm(e))); if (todayChip) { todayChip.click(); await sleep(2000); }
  const lineupTab = [...main().querySelectorAll("button, [role=tab]")].find((e) => norm(e) === "Lineup"); if (lineupTab) { lineupTab.click(); await sleep(1500); }
  const readCards = () => {
    const out = []; const seen = new Set();
    for (const t of document.querySelectorAll("[title]")) {
      // A Moment with ONE play reads "1 of 1 play left" (singular). The plural-only test dropped
      // them all: Pro 12-02 read 201 ELIGIBLE against Top Shot's "258 ready to field".
      const v = t.getAttribute("title") || ""; if (!/plays? left|Unlimited plays/.test(v)) continue;
      // Name the card the verdict comes FROM (2026-12-06). A card with no season line (Fred
      // VanVleet: "—" PTS, no "GP") made the climb below overshoot into the card grid and take the
      // FIRST name in it: live Pro 12-06 his ELIGIBLE card read as "Anthony Edwards" (OUT) and was
      // dropped as a duplicate (65 ELIGIBLE vs Top Shot's 66). Behind a rule-failing card (no
      // "plays left" title, so never read itself) it would have filed that player as ELIGIBLE.
      // So the climb STOPS AT THE CARD — but still starts from the title: the card's header holds
      // an injury badge ("Day To Day", upper-cased by CSS so innerText reads "DAY TO DAY", which
      // NAME_RE accepts), and a lookup from the whole card named OG Anunoby and Jarrett Allen
      // "DAY TO DAY" (12-06 recheck). A player's name always has a lower-case letter; a badge never.
      const card = t.closest("[data-eligibility]");
      let c = t; for (let k = 0; k < 8 && c && c !== card && !/next game estimate|GP/.test(c.innerText || ""); k++) c = c.parentElement;
      if (!c) continue;
      const lines = (c.innerText || "").split("\n").map((s) => s.trim()).filter(Boolean);
      const name = lines.find((l) => NAME_RE.test(l) && /\p{Ll}/u.test(l) && !/next game|Season avg|Lineup|Upgrade|Game started/.test(l));
      if (!name || seen.has(name)) continue; seen.add(name);
      // Top Shot's own verdict on the card (2026-11-29): ELIGIBLE, GAME_STARTED, PLAYER_OUT,
      // NOT_OWNED, or the night's rule failing — only it separates a Pro night's fieldable Moments.
      const el = t.closest("[data-eligibility]"); const elig = el ? el.getAttribute("data-eligibility") : null;
      const m = v.match(/(\d+) of (\d+)/); out.push([name, m ? Number(m[1]) : null, m ? Number(m[2]) : null, elig && /^[A-Z_]{2,40}$/.test(elig) ? elig : null]);
    }
    return out;
  };
  const scrollAll = async () => { for (let i = 0; i < 40; i++) { main().querySelectorAll("*").forEach((el) => { if (el.scrollHeight > el.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop += 2000; }); window.scrollBy(0, 2000); await sleep(200); } };
  await scrollAll();
  const players = readCards();
  // The collector's SAVED lineup for tonight (2026-11-28): an open slot carries "Remove <name> from
  // Slot N"; once his game starts it becomes "<name> locked in - game started"; once the slate tips
  // the bench reads "<name> locked on the bench". RPC keeps what is locked and fills the rest.
  // At narrower windows the panel is collapsed behind "Expand lineup" and its slots are NOT in the
  // DOM — the first live run (11-28 5:51 PM PT) read an empty lineup that way. Expand it first.
  const expand = document.querySelector('button[aria-label="Expand lineup"]'); if (expand) { expand.click(); await sleep(1200); }
  const lineup = []; const inLineup = new Set();
  for (const el of document.querySelectorAll("[aria-label]")) {
    const l = el.getAttribute("aria-label") || ""; let m;
    if ((m = l.match(/^Remove (.+) from Slot (\d+)$/))) { if (!inLineup.has(m[1])) { inLineup.add(m[1]); lineup.push({ name: m[1], slot: Number(m[2]), bench: false, locked: false }); } }
    else if ((m = l.match(/^Remove (.+) from (?:the )?[Bb]ench$/))) { if (!inLineup.has(m[1])) { inLineup.add(m[1]); lineup.push({ name: m[1], slot: null, bench: true, locked: false }); } }
    else if ((m = l.match(/^(.+) locked in - game started$/))) { if (!inLineup.has(m[1])) { inLineup.add(m[1]); lineup.push({ name: m[1], slot: null, bench: false, locked: true }); } }
    else if ((m = l.match(/^(.+) locked on the bench$/))) { if (!inLineup.has(m[1])) { inLineup.add(m[1]); lineup.push({ name: m[1], slot: null, bench: true, locked: true }); } }
  }
  // The next night's cards too: on a Pro night they are the only list of which Moments that
  // night allows, so RPC can plan tonight around tomorrow (2026-11-28).
  let next_night = null;
  const nextDate = nights.map((n) => n.date).filter((d) => d > today).sort()[0];
  if (nextDate) {
    const lab = [...byDate.keys()].length ? [...new Set(chips().map(norm))].find((l) => { const g = l.match(chipRe); return g && labelDate(g) === nextDate; }) : null;
    const el = lab ? chips().filter((e) => norm(e) === lab).pop() : null;
    if (el) {
      const want = chipContest(el); el.click(); let c = null;
      const isNext = (x) => !!x && (x.endsWith("-" + nextDate) || (!!want && x === want));
      for (let w = 0; w < 25; w++) { await sleep(200); c = new URLSearchParams(location.search).get("contest"); if (isNext(c)) break; }
      if (isNext(c)) { await sleep(1500); await scrollAll(); next_night = { date: nextDate, players: readCards() }; }
    }
  }
  // No slot read = UNKNOWN, not "nothing saved": omit it so a stored lineup is not wiped.
  results.sort((a, b) => (a.date < b.date ? -1 : 1));
  const payload = JSON.stringify({ contest_id: runPrefix, today, nights, players, next_night, lineup: lineup.length ? lineup : undefined, results: results.length ? results.slice(-3) : undefined });
  const mode = runPrefix.indexOf("-pro-") > 0 ? "pro" : "classic";
  location.href = RPC + "?mode=" + mode + "#topshot-sync=" + encodeURIComponent(payload);
  return payload;
})()`

/** The same reader as a bookmarklet href. */
export function topShotBookmarklet(): string {
  return "javascript:" + encodeURIComponent(TOPSHOT_READER_SOURCE.replace(/\n\s*/g, " "))
}
