// lib/hardcourt/lineup-picker.ts
//
// Trevor 2026-12-05: "set all my Fastbreak and hardcourt + cage lineups every day". This is the
// Hardcourt half, run by the daily lineup task in HIS Chrome on hardcourt.io/lineup (first used by
// hand that afternoon: Tatum, Avdija, Clingan, Jerome, George + Ausar Thompson, saved and entered in
// the Daily Free automatically).
//
// Two strings, both pasted VERBATIM by the task (print them with tsx, never from memory):
//   HC_SCORE_JS            pure scoring — the same formula as lib/hardcourt/scoring.ts, checked against
//                          it by __tests__/hardcourt-lineup-picker.test.ts;
//   HARDCOURT_PICKER_SOURCE the page driver: loads every Moment Hardcourt lists for tonight, scores each
//                          against RPC's projections (window.__rpcProj, set by the task first), fills
//                          the 5 starters + bench, and clicks SAVE LINEUP.
//
// What the page gives per Moment (aria-label "Add <name>, <Tier> <Play type>, serial <n>", read 12-05):
// tier, play type (Hardcourt already names it by stat: Points, 3 Pointer, Assist, Rebound, Block,
// Steal), "Beat X.X <STAT>" (its 10-game line), an OUT flag, and JERSEY when the serial matches.
// A lineup already set for the night (by Trevor or an earlier run) is left alone.
// Depth = how many of the player's Moments at that tier the list holds (it lists every Moment of
// tonight's players). Never touches paid contests: the saved lineup enters the Daily Free by itself.
//
// window.__rpcProj format: "Name~INJURY~pts~reb~ast~stl~blk~tov~fg3m;…" (the task's SQL builds it).
// The name may be followed by RPC's normalized aliases from nba_player_aliases: "Name|alias1|alias2".

export const HC_SCORE_JS = String.raw`function hcScore(moms, projRaw) {
  const key = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, "").replace(/[^a-z ]/g, "").replace(/\bronald\b/, "ron").trim().replace(/\s+/g, " ");
  // The name field may carry RPC's aliases after the name: "Alex Sarr|alexandresarr". Each alias is
  // public.normalize_player_name() of another spelling (unaccent, lowercase, letters only), and
  // flat() below is that same function, so Hardcourt's "Alexandre Sarr" finds Alex Sarr (12-06).
  const flat = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]/g, "");
  const aliasOf = new Map();
  const proj = new Map(projRaw.split(";").filter(Boolean).map((r) => {
    const [nf, inj, pts, reb, ast, stl, blk, tov, fg3m] = r.split("~");
    const [n, ...aliases] = nf.split("|");
    for (const a of aliases) if (a) aliasOf.set(a, key(n));
    return [key(n), { inj, pts: +pts, reb: +reb, ast: +ast, stl: +stl, blk: +blk, tov: +tov, fg3m: +fg3m }];
  }));
  // A player's own name is always tried first, so an alias never takes another player's Moments.
  const lookup = (name) => proj.get(key(name)) || proj.get(aliasOf.get(flat(name)));
  const DISP = { pts: 3.02, reb: 1.39, ast: 1.22, stl: 1.09, blk: 1.08, fg3m: 1.15 };
  const INFL = 1.3;
  const RATE = { pts: 0.75, reb: 1.5, ast: 2, fg3m: 2, stl: 4.5, blk: 4.5 };
  const TIER = { Common: 1, Fandom: 1, Rare: 1.1, Legendary: 1.25, Ultimate: 1.5 };
  const STAT = { "Points": "pts", "3 Pointer": "fg3m", "Assist": "ast", "Rebound": "reb", "Block": "blk", "Steal": "stl" };
  const ncdf = (z) => { const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
    return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y); };
  const excess = (mu, sg, line) => { if (!(sg > 0)) return Math.max(0, mu - line); const d = (mu - line) / sg;
    return (mu - line) * ncdf(d) + sg * Math.exp(-0.5 * d * d) / Math.sqrt(2 * Math.PI); };
  const depthBonus = (tier, n) => tier === "Common" ? (n >= 100 ? 1 : 0) : tier === "Rare" ? (n >= 20 ? 2 : 0)
    : tier === "Legendary" ? (n >= 5 ? 3 : 0) : tier === "Ultimate" ? (n >= 2 ? 4 : 0) : 0;
  const count = {};
  // Hardcourt can list ONE player under two spellings (12-06: "Luka Dončić" and "Luka Doncic",
  // "Alperen Sengun" and "Alperen Şengün"), so group by the normalised key, never the raw name —
  // keyed by raw name he took two starter slots and the second click found no button.
  for (const m of moms) count[key(m.name) + "|" + m.tier] = (count[key(m.name) + "|" + m.tier] || 0) + 1;
  const best = {}; const missing = [];
  for (const m of moms) {
    const p = lookup(m.name);
    if (!p) { if (!missing.includes(m.name)) missing.push(m.name); continue; }
    const stat = STAT[m.playType] || "pts";
    const base = p.pts + 1.2 * p.reb + 1.5 * p.ast + 3 * p.stl + 3 * p.blk - p.tov;
    const mu = Math.max(0, p[stat]);
    const sg = Math.sqrt(DISP[stat] * mu * INFL);
    const line = m.beat != null && Number.isFinite(m.beat) ? m.beat : mu;
    const boost = RATE[stat] * excess(mu, sg, line) * (TIER[m.tier] || 1);
    const serial = m.serial === 1 ? 5 : m.jersey ? 3 : 0;
    const depth = depthBonus(m.tier, count[key(m.name) + "|" + m.tier]);
    const ev = base + boost + serial + depth;
    const ruledOut = m.out || /^(OUT|DOUBTFUL|SUSPENSION|INJURY_RESERVE)$/i.test(p.inj || "");
    const dtd = /^DAY_TO_DAY$/i.test(p.inj || "");
    const k = key(m.name);
    if (!best[k] || ev > best[k].ev) best[k] = { ...m, ev, ruledOut, dtd };
  }
  const ranked = Object.values(best).filter((b) => !b.ruledOut).sort((a, b) => b.ev - a.ev || a.name.localeCompare(b.name));
  const starters = ranked.slice(0, 5);
  const rest = ranked.slice(5);
  // The bench only matters if a starter is ruled out: prefer one whose game starts no earlier than
  // the latest day-to-day starter's, so he can still come in (lib/hardcourt/scoring.ts).
  const risky = starters.filter((s) => s.dtd).map((s) => s.tip || "").sort().pop();
  const bench = (risky ? rest.find((r) => (r.tip || "") >= risky) : undefined) || rest[0] || null;
  return { starters, bench, missing };
}`

export const HARDCOURT_PICKER_SOURCE = String.raw`(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  if (!/hardcourt\.io$/.test(location.hostname) || location.pathname !== "/lineup") return JSON.stringify({ error: "wrong_page" });
  if (typeof window.__rpcProj !== "string" || !window.__rpcProj.includes("~")) return JSON.stringify({ error: "no_projections" });
  for (let i = 0; i < 30 && !document.querySelector("main"); i++) await sleep(500);
  await sleep(2500);
  const main = () => document.querySelector("main");
  const T0 = main().innerText;
  if (/sign in|log in/i.test(T0.slice(0, 600)) && !/YOUR LINEUP/.test(T0)) return JSON.stringify({ error: "signed_out" });
  // A lineup already set tonight is left alone — check BEFORE the long load below (12-10: the load
  // takes minutes on a 1,000+ Moment night; no reason to spend it on a lineup we will not touch).
  const filled0 = (T0.match(/(\d) \/ 5 starters/) || [])[1];
  if (filled0 && filled0 !== "0") return JSON.stringify({ skipped: "lineup_already_set" });
  const addBtns = () => [...main().querySelectorAll('button[aria-label^="Add "]')];
  // Load every Moment playing tonight. The list is VIRTUALISED (12-07: "298 moments · sorted by
  // name a–z", ~40 buttons in the DOM at any time, "Loading more moments…" at the bottom): the old
  // loop counted the buttons IN THE DOM, saw ~40 twice, stopped, and scored only the A–B names
  // (Adebayo/Nembhard/Nesmith/Wiggins/Horford instead of Giannis/Barnes/Haliburton/Siakam/Giddey).
  // So COLLECT each button's label + text into a map while scrolling in steps, until it stops growing.
  const pool = new Map();
  const grab = () => { for (const b of addBtns()) { const al = b.getAttribute("aria-label") || ""; if (!pool.has(al)) pool.set(al, b.innerText || ""); } };
  // 12-10: the list was NOT virtualised that night — it APPENDS a batch only once the page reaches
  // its bottom ("Loading more moments…", ~1–2 s a batch; 1,065 Moments ≈ 150,000 px). Stepping 600 px
  // and stopping after 8 steps with no NEW buttons quit ~40 steps above the bottom: it scored 175 of
  // 1,065 (A–C names) and picked Anthony Davis over Jokić / Giannis / Barnes / Avdija / SGA. "No
  // growth" only means DONE at the true bottom, so the stop rule now counts stalls AT THE BOTTOM
  // only, or ends on the page's own count ("1065 moments · sorted by …"). Steps cover either list
  // shape (a virtualised list still renders the rows it passes). window.__hcProgress shows how far
  // it got, for a caller that polls.
  const target = Number(((T0.match(/(\d[\d,]*) moments · sorted/) || [])[1] || "0").replace(/,/g, ""));
  const atBottom = () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 80;
  window.scrollTo(0, 0); await sleep(600);
  let last = -1; let stalls = 0; const t0 = Date.now();
  for (let i = 0; i < 2000 && Date.now() - t0 < 300000; i++) {
    grab();
    main().querySelectorAll("*").forEach((el) => { if (el.scrollHeight > el.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop += 1200; });
    window.scrollBy(0, 1200);
    const more = [...main().querySelectorAll("button")].find((b) => /^(SHOW MORE|LOAD MORE)$/i.test((b.innerText || "").trim()));
    if (more) more.click();
    const bottom = atBottom();
    await sleep(bottom ? 1500 : 300); grab();
    window.__hcProgress = pool.size + (target ? " / " + target : "");
    if (target && pool.size >= target) break;
    if (bottom && atBottom()) { if (pool.size === last) stalls++; else stalls = 0; if (stalls >= 6) break; } else stalls = 0;
    last = pool.size;
  }
  const moms = [...pool.entries()].map(([aria, t]) => {
    const m = aria.match(/^Add (.+), (Common|Fandom|Rare|Legendary|Ultimate) (.+), serial (\d+)$/);
    if (!m) return null;
    const beat = t.match(/Beat ([\d.]+) /);
    const tip = (t.match(/ · (\d{1,2}:\d{2} [AP]M)/) || [])[1] || null;
    const tip24 = tip ? (() => { const [hm, ap] = tip.split(" "); let [h, mi] = hm.split(":").map(Number); if (ap === "PM" && h !== 12) h += 12; if (ap === "AM" && h === 12) h = 0; return String(h).padStart(2, "0") + ":" + String(mi).padStart(2, "0"); })() : null;
    return { aria, name: m[1], tier: m[2], playType: m[3], serial: Number(m[4]),
      beat: beat ? Number(beat[1]) : null, out: /\bOUT\b/.test(t), jersey: /JERSEY/.test(t), tip: tip24 };
  }).filter(Boolean);
  if (moms.length < 5) return JSON.stringify({ error: "pool_not_loaded", moments: moms.length });
  const hcScore = ${"$"}{HC_SCORE_PLACEHOLDER};
  const pick = hcScore(moms, window.__rpcProj);
  if (pick.starters.length < 5) return JSON.stringify({ error: "fewer_than_5_playable", missing: pick.missing });
  const slotsText = () => { const T = main().innerText; const i = T.indexOf("YOUR LINEUP"); return i < 0 ? "" : T.slice(i, T.indexOf("PROJECTED", i)); };
  // A lineup already set tonight (by Trevor, or an earlier run) is left alone: never overwrite his
  // picks. Hardcourt's bench already covers a starter ruled OUT later.
  const filled = (slotsText().match(/(\d) \/ 5 starters/) || [])[1];
  if (filled && filled !== "0") return JSON.stringify({ skipped: "lineup_already_set", lineup: slotsText().replace(/\n+/g, " | ").slice(0, 700) });
  const clicked = [];
  // A picked Moment's button exists only while its row is rendered: scroll from the top until it is.
  const findBtn = async (aria) => {
    const sel = 'button[aria-label="' + aria.replace(/"/g, '\\"') + '"]';
    window.scrollTo(0, 0); await sleep(600);
    for (let i = 0; i < 120; i++) { const b = main().querySelector(sel); if (b) return b; window.scrollBy(0, 600); await sleep(400); }
    return null;
  };
  for (const s of [...pick.starters, ...(pick.bench ? [pick.bench] : [])]) {
    const b = await findBtn(s.aria);
    if (!b) { clicked.push("missing:" + s.name); continue; }
    b.click(); await sleep(1300); clicked.push(s.name);
  }
  window.scrollTo(0, 0); await sleep(800);
  const save = [...main().querySelectorAll("button")].find((b) => /^SAVE LINEUP$/i.test((b.innerText || "").trim()));
  if (save) { save.click(); await sleep(3000); }
  return JSON.stringify({
    saved: !!save, pool: moms.length, clicked, missing: pick.missing,
    starters: pick.starters.map((s) => s.name + " (" + s.tier + " " + s.playType + " #" + s.serial + ", " + s.ev.toFixed(1) + ")"),
    bench: pick.bench ? pick.bench.name : null,
    lineup: slotsText().replace(/\n+/g, " | ").slice(0, 700),
  });
})()`.replace("${HC_SCORE_PLACEHOLDER}", "(" + HC_SCORE_JS + ")")
