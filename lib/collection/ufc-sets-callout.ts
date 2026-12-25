// lib/collection/ufc-sets-callout.ts
//
// The UFC Strike sets behind the Collection tab's "Close to completing" callout (2026-12-24).
// /api/ufc-set-progress already speaks the callout's shape (totalMissingCost from live Aptos asks,
// unpricedMissingCount for the rest), so nothing is renamed. What UFC needs is an ORDER: most of its sets
// are a handful of Moments, so a collector is often one away from dozens of them, and the callout shows
// three. The three cheapest to finish come first; a set nobody is selling the last piece of comes last.

import { fetchJson } from "@/lib/analytics/fetch-json"

export interface UfcCalloutSet {
  setId: string
  setName: string
  missingCount: number
  completionPct: number
  totalMissingCost: number | null
  unpricedMissingCount: number
}

/** Fully priced sets by cost, then partly priced ones (their cost is a lower bound), then unpriced. */
export function orderUfcCalloutSets<T extends Pick<UfcCalloutSet, "totalMissingCost" | "unpricedMissingCount">>(sets: T[]): T[] {
  const rank = (s: T) => (s.totalMissingCost == null ? 2 : (s.unpricedMissingCount ?? 0) > 0 ? 1 : 0)
  return [...sets].sort((a, b) => rank(a) - rank(b) || (a.totalMissingCost ?? 0) - (b.totalMissingCost ?? 0))
}

/** null when the read failed (no callout, no claim); `{ sets: [] }` only when it succeeded with none. */
export async function loadUfcCalloutSets(wallet: string, fetcher: typeof fetchJson = fetchJson): Promise<{ sets: UfcCalloutSet[] } | null> {
  const r = await fetcher<{ sets?: unknown }>("/api/ufc-set-progress?wallet=" + encodeURIComponent(wallet))
  if (!r.ok || !r.json || !Array.isArray(r.json.sets)) return null
  return { sets: orderUfcCalloutSets(r.json.sets as UfcCalloutSet[]) }
}
