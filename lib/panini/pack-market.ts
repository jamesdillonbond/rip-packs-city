// lib/panini/pack-market.ts
//
// Pure parsers for /api/panini-pack-market (Panini Packs tab, 2026-09-27). Kept
// out of the route file so the route exports only handlers + segment config, and
// so the parsing is testable without a request.

import { paniniAssetUrl } from "@/lib/panini/assets"

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null
}

export interface PaniniPackLabel {
  label: string
  lines: string[]
}

/** The product's published name + guaranteed-contents/odds labels from the raw market stats. */
export function parsePackDetails(raw: unknown): { name: string | null; imageUrl: string | null; labels: PaniniPackLabel[]; topSaleUsd: number | null; listedCount: number | null } {
  if (!raw || typeof raw !== "object") return { name: null, imageUrl: null, labels: [], topSaleUsd: null, listedCount: null }
  const r = raw as Record<string, unknown>
  const labels: PaniniPackLabel[] = []
  if (Array.isArray(r.pack_label)) {
    for (const l of r.pack_label) {
      if (!l || typeof l !== "object") continue
      const label = str((l as Record<string, unknown>).label)
      const children = (l as Record<string, unknown>).children
      const lines = Array.isArray(children) ? children.map(str).filter((s): s is string => s !== null) : []
      if (label && lines.length) labels.push({ label, lines })
    }
  }
  const ms = r.market_stats && typeof r.market_stats === "object" ? (r.market_stats as Record<string, unknown>) : null
  return {
    name: str(r.pack_name),
    // Relative pack art ("pack/pack_enh_bc_1038.png") on Panini's measured asset
    // host (lib/panini/assets.ts; 200 image/png verified 2026-09-27).
    imageUrl: paniniAssetUrl(str(r.pack_img)),
    labels,
    topSaleUsd: ms ? num(ms.top_sale) : null,
    listedCount: ms ? num(ms.pack_auction_count) : null,
  }
}

export function packLabel(t: string): string {
  return t === "fotl" ? "FOTL" : t ? t.charAt(0).toUpperCase() + t.slice(1) : t
}

// ── How old may one pack's market stats be before the page says so? ─────────
//
// DERIVED FROM THE WRITER, not a number to remember. The residential runner
// (scripts/ingest-panini-runner.mjs) visits at most PANINI_PACK_PAGES_MAX pack pages a
// pack run, stalest first, and pack runs land every 8 h (measured 2026-12-04 from
// panini_pack_ev_board.updated_at: ~2 AM, 10 AM and 6 PM PT). So one pack is re-read once
// per FULL PASS of the page list, and a full pass grows with the list.
//
// The old constant was 24 h, written when there were two products ("six missed runs: the
// box is dark"). By 2026-12-04 the list was 423 pages, a full pass took 64 h, and 219 of 390
// packs carried a red "more than 24 h ago" banner by construction. It could no longer tell
// "the runner is dark" from "this pack's turn has not come".
//
// Two questions now, two answers:
//   · THIS PACK is overdue: older than a full pass plus two missed runs → `stale`.
//   · THE RUNNER is behind: the NEWEST stamp on the whole board is older than three pack
//     runs → `refresh_behind`, one notice for the board.

/** Pack pages per pack run. Mirrors the runner's PANINI_PACK_PAGES_MAX default; a test reads the runner to hold the two equal. */
export const PANINI_PACK_PAGES_PER_RUN = 60
/** Hours between pack runs. */
export const PANINI_PACK_RUN_INTERVAL_HOURS = 8
/** Runs that may be missed before a pack one full pass old is called stale. */
export const PANINI_PACK_MISSED_RUNS_TOLERATED = 2
/** The newest stamp on the board older than this means the runner itself is behind (three pack runs). */
export const PANINI_PACK_REFRESH_BEHIND_HOURS = 3 * PANINI_PACK_RUN_INTERVAL_HOURS

/**
 * Hours past which ONE pack's market stats are flagged stale, for a page list of `pageCount`.
 * 2 pages → 24 h (the original constant); 423 pages → 80 h.
 */
export function paniniPackStaleAfterHours(pageCount: number): number {
  const n = Number.isFinite(pageCount) && pageCount > 0 ? pageCount : 0
  const runsPerPass = Math.max(1, Math.ceil(n / PANINI_PACK_PAGES_PER_RUN))
  return (runsPerPass + PANINI_PACK_MISSED_RUNS_TOLERATED) * PANINI_PACK_RUN_INTERVAL_HOURS
}
