// Panini collecting challenges (2026-12-24): which ones are live, and exactly which cards each asks for.
//
// The list (/game-on/challenges.html) shows every live challenge but links none of them: a click routes either to
// /challenge-details/<id> or, for a multi-step "Rainbow" series, to an in-between page (Panini spells it
// /challange-intermediate/<n>) whose steps DO link /challenge-details/<id>. The detail page links every required
// card as /marketplace-details/<psku>.html, the key panini_editions uses. Read signed in, 12-24: 19 challenges,
// 25 of 25 cards linked on the largest, no paging.
//
// ⛔ The page also says which cards the signed-in ACCOUNT holds ("0/25", HAVE / NEED). That is never read out.
// ⛔ A challenge whose links do not add up to its own "Collect all N cards" is sent with cards: null, never short:
// a short list would price the challenge below what it costs.

const LIST_PATH = "/game-on/challenges.html?tab=active&type=0&sport=All";
const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/** "Collect all 25 cards to earn this reward!" → 25; null when the text does not say. */
export function requiredCards(text) {
  const m = squash(text).match(/collect all (\d{1,3}) cards/i);
  return m ? Number(m[1]) : null;
}
/** "ENDS IN 3 D 18 H 39 M 27 S" (with or without colons) → milliseconds; null when there is no countdown. */
export function countdownMs(text) {
  const m = squash(text).match(/ends in\s*:?\s*(\d{1,3})\s*D[\s:]*(\d{1,2})\s*H[\s:]*(\d{1,2})\s*M[\s:]*(\d{1,2})\s*S/i);
  if (!m) return null;
  const [d, h, mi, s] = m.slice(1).map(Number);
  return ((d * 24 + h) * 60 + mi) * 60000 + s * 1000;
}
/** Countdown + clock → the end time, to the nearest 5 minutes (Panini ends challenges on the hour). */
export function endsAtIso(ms, nowMs) {
  const step = 5 * 60000;
  return new Date(Math.round((nowMs + ms) / step) * step).toISOString();
}
/** "CHALLENGE #2/4" → { step: 2, steps: 4 }; nulls for a one-off challenge. */
export function stepOf(text) {
  const m = squash(text).match(/challenge\s*#\s*(\d{1,2})\s*\/\s*(\d{1,2})/i);
  return m ? { step: Number(m[1]), steps: Number(m[2]) } : { step: null, steps: null };
}
/** A card link → its edition key. An owned card may link one serial ("…__5_49"); the serial is dropped. */
export function pskuOfHref(href) {
  const m = String(href ?? "").match(/\/marketplace-details\/(packcard-\d+(?:_\d+)+?)(?:__[\d_]+)?(?:\.html)?(?:[?#].*)?$/);
  return m ? m[1] : null;
}
export const challengeIdOf = (url) => { const m = String(url ?? "").match(/\/challenge-details\/(\d+)/); return m ? Number(m[1]) : null; };

/** What the detail page showed → the row that is posted; null when it is not a readable challenge. */
export function challengeRow(id, raw, nowMs) {
  const required = requiredCards(raw?.text);
  const left = countdownMs(raw?.text);
  const title = squash(raw?.title);
  if (!Number.isSafeInteger(id) || !title || !required || left === null || left <= 0) return null;
  const cards = [...new Set((raw.hrefs ?? []).map(pskuOfHref).filter(Boolean))];
  const media = (raw.media ?? []).map((u) => String(u).split("#")[0]).find((u) => /^https:\/\/assets\.paniniamerica\.net\/.+\/challenge\//.test(u)) ?? null;
  return { id, title: title.slice(0, 200), ...stepOf(raw.text), cards_required: required, ends_at: endsAtIso(left, nowMs), reward_media_url: media, cards: cards.length === required ? cards : null };
}

// ── In the browser ─────────────────────────────────────────────────────────────────────────────────────

const readList = () => [...document.querySelectorAll("main a")].filter((a) => /collect all \d+ cards/i.test(a.textContent)).map((a) => (a.querySelector("h1,h2,h3")?.textContent ?? "").replace(/\s+/g, " ").trim());
const clickListed = (i) => {
  const a = [...document.querySelectorAll("main a")].filter((x) => /collect all \d+ cards/i.test(x.textContent))[i];
  if (a) (a.querySelector("img,video,h2") ?? a).click();
  return !!a;
};
const readSteps = () => [...document.querySelectorAll('main a[href*="/challenge-details/"]')].map((a) => ({ href: a.getAttribute("href"), title: (a.querySelector("h1,h2,h3")?.textContent ?? "").replace(/\s+/g, " ").trim() }));
const readDetail = () => {
  const m = document.querySelector("main");
  if (!m) return null;
  return {
    title: [...m.querySelectorAll("h1,h2")].map((h) => h.textContent).find((t) => /panini/i.test(t)) ?? "",
    text: m.innerText,
    hrefs: [...m.querySelectorAll('a[href*="/marketplace-details/"]')].map((a) => a.getAttribute("href")),
    media: [...m.querySelectorAll("video,source,img")].map((x) => x.currentSrc || x.src || x.poster || ""),
  };
};

async function until(fn, ok, ms, wait) {
  const end = Date.now() + ms;
  let v = await fn().catch(() => null);
  while (!ok(v) && Date.now() < end) { await wait(400); v = await fn().catch(() => null); }
  return v;
}

/**
 * Walk the live challenges. Returns { listed, rows, unread, complete }: `complete` only when every listed title was
 * opened and every challenge gave its full card list. Never throws; a page that fails is counted in `unread`.
 */
export async function collectChallenges(page, { base, wait, mark = () => {}, budgetMs = 8 * 60000, now = () => Date.now() }) {
  const stopAt = Date.now() + budgetMs;
  const openList = async () => {
    await page.goto(`${base}${LIST_PATH}`, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
    let last = -1;
    // The list renders in pieces: accept it once two reads agree.
    return (await until(() => page.evaluate(readList), (v) => { const same = Array.isArray(v) && v.length > 0 && v.length === last; last = v?.length ?? -1; return same; }, 20000, wait)) ?? [];
  };
  const titles = await openList();
  const done = new Set();
  const ids = [];
  const addId = (id) => { if (id && !ids.includes(id)) ids.push(id); };
  let unread = 0, fresh = true;
  for (let i = 0; i < titles.length; i++) {
    if (done.has(titles[i])) continue;
    if (Date.now() > stopAt) { unread++; continue; }
    mark(`list ${i + 1}/${titles.length}`);
    if (!fresh) { const again = await openList(); if (again[i] !== titles[i]) { unread++; continue; } }
    fresh = false;
    await page.evaluate(clickListed, i).catch(() => false);
    const url = await until(async () => page.url(), (u) => /\/challenge-details\/\d+|\/chall[ae]nge-intermediate\/\d+/.test(String(u)), 12000, wait);
    const direct = challengeIdOf(url);
    if (direct) { addId(direct); done.add(titles[i]); continue; }
    const steps = (await until(() => page.evaluate(readSteps), (v) => Array.isArray(v) && v.length > 0, 12000, wait)) ?? [];
    for (const s of steps) { addId(challengeIdOf(s.href)); if (s.title) done.add(s.title); }
    if (steps.length) done.add(titles[i]); else unread++;
  }
  const rows = [];
  for (const id of ids) {
    if (Date.now() > stopAt) { unread++; continue; }
    mark(`challenge ${id}`);
    await page.goto(`${base}/challenge-details/${id}`, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
    const raw = await until(() => page.evaluate(readDetail), (v) => { const n = requiredCards(v?.text); return !!n && v.hrefs.length >= n && countdownMs(v.text) !== null; }, 15000, wait);
    const row = challengeRow(id, raw, now());
    if (row) rows.push(row);
    if (!row || !row.cards) unread++;
  }
  return { listed: titles.length, rows, unread, complete: titles.length > 0 && unread === 0 };
}
