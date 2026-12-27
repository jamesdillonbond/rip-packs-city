// The "recently sold" second walker's list (2026-12-06).
//
// The scheduled Panini walk prices ~9.5k editions a day against 62k, a ~6.5-day pass, so a sale reaches
// RPC days after it happened. The cards that matter for price are the ones that are trading: 11,031
// editions had a sale in the last 30 days. The runner can start a second process beside a scheduled run
// (scripts/panini-focus-child.mjs); this picks what that process walks.
//
// The window is the point. An edition seen under `minAgeHours` ago needs no walk. An edition seen over
// `maxAgeHours` ago is about to be walked by the scheduled run (which goes stalest-first), and both
// processes read their lists at the start of a run, so serving it here would walk it twice.
import { pskuSetId } from "@/lib/chains/panini/ingest-normalize";

export const PANINI_HOT_SOLD_DAYS = 30;
export const PANINI_HOT_MIN_AGE_HOURS = 36;
export const PANINI_HOT_MAX_AGE_HOURS = 120;
// 600 since 2026-12-13 (1,200 from 12-06). The 12-13 week read: sale lag fell (p50 38 h on the settled day,
// from 80-145 h) but both walkers share one capacity, so cards with no recent sale were priced 4,800-7,500
// a day against 8,560 before, and 15,903 editions went more than 7 days unseen (0 on 12-06). Trevor chose
// to halve the list. What 600 recovers is not measured yet; read `panini_editions.last_seen_at` after a week.
export const PANINI_HOT_CAP = 600;

/**
 * Editions sold recently, in an admitted product, last seen inside the age window — stalest first, capped.
 * `rows` must be the catalogue stalest-first (NULL `last_seen_at` first), as the route reads it. A row
 * with no readable `last_seen_at` is never served: its age is unknown, and it is the scheduled walk's.
 */
export function selectHotPskus(opts: {
  rows: { external_id: string; last_seen_at: string | null }[];
  sold: ReadonlySet<string>;
  admitted: ReadonlySet<number>;
  nowMs: number;
  minAgeHours?: number;
  maxAgeHours?: number;
  cap?: number;
}): string[] {
  const minMs = (opts.minAgeHours ?? PANINI_HOT_MIN_AGE_HOURS) * 3_600_000;
  const maxMs = (opts.maxAgeHours ?? PANINI_HOT_MAX_AGE_HOURS) * 3_600_000;
  const cap = opts.cap ?? PANINI_HOT_CAP;
  const out: string[] = [];
  if (!opts.sold.size || !(cap > 0)) return out;
  for (const r of opts.rows) {
    if (out.length >= cap) break;
    const seen = r.last_seen_at ? Date.parse(r.last_seen_at) : NaN;
    if (!Number.isFinite(seen)) continue;
    const age = opts.nowMs - seen;
    if (age > maxMs) continue; // the scheduled walk's next targets
    if (age < minMs) break; // stalest-first: every later row is fresher still
    if (!opts.sold.has(r.external_id)) continue;
    const sid = pskuSetId(r.external_id);
    if (sid === null || !opts.admitted.has(sid)) continue;
    out.push(r.external_id);
  }
  return out;
}

export const PANINI_SOLD_UNCATALOGUED_CAP = 50;

/**
 * SOLD-BUT-UNCATALOGUED (2026-12-26). A sale can name a card RPC has never read: it sits on neither walk
 * list (the catalogue, held cards, the grid), so nothing opened its page and the sale stayed nameless and
 * off Top Sales. Measured: 24 such sales since 09-28, up to $5,555. `sold` is the 30-day sold list the
 * route already reads, so finding them costs no extra query.
 *
 * `first` (capped) leads the whole walk; `rest` joins the held list, so a flood, or pages that never
 * answer, cannot take a run over. Returns nothing on a truncated catalogue: absence proves nothing there.
 */
export function selectSoldUncatalogued(opts: {
  sold: readonly string[];
  catalogued: ReadonlySet<string>;
  walkSet: ReadonlySet<number>;
  catalogueComplete: boolean;
  cap?: number;
}): { first: string[]; rest: string[] } {
  if (!opts.catalogueComplete) return { first: [], rest: [] };
  const all: string[] = [];
  for (const ps of new Set(opts.sold)) {
    if (opts.catalogued.has(ps)) continue;
    const sid = pskuSetId(ps);
    if (sid !== null && opts.walkSet.has(sid)) all.push(ps);
  }
  const cap = opts.cap ?? PANINI_SOLD_UNCATALOGUED_CAP;
  return { first: all.slice(0, cap), rest: all.slice(cap) };
}
