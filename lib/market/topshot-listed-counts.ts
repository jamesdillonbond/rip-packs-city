// Top Shot's OWN count of copies for sale, per edition, for the Market tab's
// "# Listed" column. (2026-12-18, migration 20261218215948)
//
// ── WHERE THE NUMBER COMES FROM ─────────────────────────────────────────────
// `topshot_atlas_edition_listed.num_listed` is the `numListed` field of the
// SearchEditions page the catalogue walk already downloads (kept since
// 20261218211716). It is Top Shot's figure, not an RPC count: RPC's own
// `ts_listings` is a 24-hour window over a feed that re-reports only CHANGED
// listings (#149), so it cannot count a book, and before this the column was an
// em-dash on every Top Shot row.
//
// `get_topshot_listed_counts(text[])` answers only counts read within 6 hours —
// the same freshness rule the edition page's "% Listed" uses — and an edition
// without one is ABSENT from the answer, never zero.
//
// ── THREE STATES, AND WHAT THE COLUMN SHOWS FOR EACH ────────────────────────
//   read failed                → `{ ok: false }`; the caller shows "—" on every
//                                row and logs it. The listings themselves are
//                                still true, so a failed decoration never fails
//                                the market read.
//   read ok, edition absent    → no entry in the map; "—" for that row.
//   read ok, count present     → the count.
//
// ⚠ A ZERO IS NOT PUT IN THE MAP. Every Market row is an edition RPC is showing
// an ASK for, so "0 listed" beside that ask can only mean the two were read at
// different moments (the copy was listed after the count was read, or sold
// after the ask was). Neither reading is "nothing is listed", so the row gets
// "—" — the count is unknown for that row, not zero.

import { boundedRead } from "@/lib/api/bounded-read"

export const TOPSHOT_LISTED_COUNT_CHUNK = 500
/** A decoration on a read that already succeeded: it gets a short budget of its own. */
export const TOPSHOT_LISTED_COUNT_TIMEOUT_MS = 3000

export type TopshotListedCountRead =
  | { ok: true; counts: Map<string, number> }
  | { ok: false; error: string }

/**
 * Top Shot's listed count for each `external_id` in `keys`.
 * Blank keys are dropped and duplicates collapsed before chunking; the id list
 * goes in ≤500-id slices because PostgREST clamps a set-returning RPC's result
 * at 1,000 rows, silently.
 */
export async function readTopshotListedCounts(
  supa: { rpc: (fn: string, args: Record<string, unknown>) => unknown },
  keys: readonly (string | null | undefined)[],
  label = "api/market/topshot_listed_counts",
): Promise<TopshotListedCountRead> {
  const unique = [...new Set(keys.filter((k): k is string => typeof k === "string" && k.trim() !== ""))]
  const counts = new Map<string, number>()
  if (unique.length === 0) return { ok: true, counts }

  const chunks: string[][] = []
  for (let i = 0; i < unique.length; i += TOPSHOT_LISTED_COUNT_CHUNK) {
    chunks.push(unique.slice(i, i + TOPSHOT_LISTED_COUNT_CHUNK))
  }
  const results = await Promise.all(
    chunks.map((chunk, i) =>
      boundedRead(
        supa.rpc("get_topshot_listed_counts", { p_external_ids: chunk }) as never,
        `${label}#${i}`,
        TOPSHOT_LISTED_COUNT_TIMEOUT_MS,
      ),
    ),
  )
  for (const { data, error } of results) {
    if (error) {
      const msg = typeof error?.message === "string" && error.message ? error.message : String(error?.code ?? "unknown error")
      return { ok: false, error: msg }
    }
    if (!Array.isArray(data)) {
      return { ok: false, error: `unexpected get_topshot_listed_counts payload: ${data === null ? "null" : typeof data}` }
    }
    for (const row of data as { external_id?: unknown; num_listed?: unknown }[]) {
      if (!row || typeof row.external_id !== "string" || row.external_id === "") continue
      if (row.num_listed == null) continue
      const n = Number(row.num_listed)
      // See the header: a zero beside an ask is "unknown for this row", not "none listed".
      if (!Number.isInteger(n) || n <= 0) continue
      counts.set(row.external_id, n)
    }
  }
  return { ok: true, counts }
}
