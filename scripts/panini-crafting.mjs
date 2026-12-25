// scripts/panini-crafting.mjs — Panini's crafting events (burn a Common, earn Block Points), 2026-12-24.
//
// One page load of /game-on/burn.html?sport=All. The event rows are what Panini's own query answered (the runner's
// onResponse hands every answer to craftEventsIn); the points paid so far are only on the page, so those are read from
// its text. Readable signed out. This never presses "start crafting": nothing is selected, burned or confirmed.

export const CRAFTING_PATH = "/game-on/burn.html?sport=All";

const intOf = (v) => { const n = typeof v === "string" ? Number(v.replace(/,/g, "")) : v; return Number.isSafeInteger(n) && n >= 0 ? n : null; };

/** Every crafting event inside one answered query: objects that carry a burn_card_config_id, wherever they sit. */
export function craftEventsIn(d, depth = 0, out = []) {
  if (!d || typeof d !== "object" || depth > 6) return out;
  if (Array.isArray(d)) { for (const x of d.slice(0, 500)) craftEventsIn(x, depth + 1, out); return out; }
  if (d.burn_card_config_id != null && d.cid != null) { out.push(d); return out; }
  for (const k of Object.keys(d)) craftEventsIn(d[k], depth + 1, out);
  return out;
}

/** "2027-01-31 19:22:44" is UTC (the page's countdown agrees to the second). */
export function utcIso(v) {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/.exec(String(v ?? "").trim());
  const t = m ? Date.parse(`${m[1]}T${m[2]}Z`) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** One Panini event + the points its card on the page says were paid → the row RPC keeps; null when it does not hold together. */
export function craftRow(e, pointsByName = {}) {
  const name = String(e?.event_name || e?.cname || "").replace(/\s+/g, " ").trim();
  const row = {
    cid: intOf(e?.cid), craft_type: String(e?.craft_type ?? ""), name, rarity: String(e?.rarity ?? "").trim(),
    lifetime_supply: intOf(e?.lifetime_supply), burn_count: intOf(e?.burn_count), remaining: intOf(e?.remaining_burnable_count),
    burnable_total: intOf(e?.total_burnable_count), ends_at: utcIso(e?.end_date), points_paid: intOf(pointsByName[name]),
  };
  if (!row.cid || !row.craft_type || !name || !row.rarity || row.burn_count === null || row.remaining === null || !row.ends_at) return null;
  return String(e?.status ?? "LIVE").toUpperCase() === "LIVE" ? row : null;
}

/** In the page: each event's name (from its button's label) → the points paid, from the smallest block that names both. */
export function readPoints() {
  const out = {};
  for (const b of document.querySelectorAll("main button[aria-label]")) {
    const m = /^start crafting for (.+)$/i.exec(b.getAttribute("aria-label") || "");
    if (!m) continue;
    let el = b.parentElement;
    for (let i = 0; i < 8 && el; i++, el = el.parentElement) {
      const all = (el.innerText || "").match(/[\d,]+\s*points\b/gi);
      if (all) { if (all.length === 1) out[m[1].replace(/\s+/g, " ").trim()] = all[0].replace(/[^\d]/g, ""); break; }
    }
  }
  return out;
}

/** `events` is the runner's live capture array; it is emptied first so an earlier page's answer is never reused. */
export async function collectCrafting(page, { base, wait, events }) {
  events.length = 0;
  await page.goto(`${base}${CRAFTING_PATH}`, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  const stopAt = Date.now() + 20000;
  let last = -1;
  while (Date.now() < stopAt) { await wait(1500); if (events.length > 0 && events.length === last) break; last = events.length; }
  const points = events.length ? await page.evaluate(readPoints).catch(() => ({})) : {};
  const rows = new Map();
  for (const e of events) { const r = craftRow(e, points); if (r) rows.set(`${r.cid}|${r.craft_type}`, r); }
  return { seen: events.length, rows: [...rows.values()], with_points: [...rows.values()].filter((r) => r.points_paid !== null).length };
}
