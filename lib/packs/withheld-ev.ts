// NFL All Day only (2026-12-30): `v_allday_pack_ev_corrected` answers ev_method 'withheld' with a NULL
// EV when a drop has no copies-left count and 30+ opened packs paid 3x more or less than its estimate
// (dist 1113: $25.41 estimated, $3.40 paid over 160 opens). A reader must then show NO rip EV: the
// usual "no corrected figure, use the raw one" fallback would republish the same bad estimate.
export function isWithheldEv(row: { ev_method?: string | null } | null | undefined): boolean {
  return row?.ev_method === "withheld"
}

type AllDayEvRow = { dist_id: string | number; corrected_gross_ev: number | string | null; ev_method?: string | null }

/**
 * Pack rows from `pack_table_rows` carry All Day's RAW EV. Swap in the figure the site shows
 * (`v_allday_pack_detail_ev`) and drop a withheld drop. `corrected: null` = that read failed: every All Day
 * row is dropped, since the raw figure is the one this exists to replace. Other collections pass through.
 * The raw row's own ratio and +EV flag were computed from the raw EV, so they go with it.
 */
export function applyAllDayEv<T extends { collection_slug?: string | null; dist_id?: string | number | null }>(
  rows: T[],
  corrected: AllDayEvRow[] | null,
): T[] {
  const byDist = new Map((corrected ?? []).map((c) => [String(c.dist_id), c]))
  return rows.flatMap((r) => {
    if (r.collection_slug !== "nfl_all_day" && r.collection_slug !== "nfl-all-day") return [r]
    if (corrected === null) return []
    const c = byDist.get(String(r.dist_id))
    if (isWithheldEv(c)) return []
    if (!c || c.corrected_gross_ev == null) return [r]
    return [{ ...r, gross_ev: Number(c.corrected_gross_ev), value_ratio: null, is_positive_ev: null }]
  })
}
