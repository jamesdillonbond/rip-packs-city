"use client"

// lib/panini/catalogue-client.ts — the browser's one copy of the Panini catalogue (/api/panini-catalogue, edge-cached),
// shared by the browse sheet and the tabs' one-product filter (2026-12-24).

import { fetchJson } from "@/lib/analytics/fetch-json"
import { toCatalogue, type PaniniCatalogue } from "@/lib/panini/catalogue"

const ENDPOINT = "/api/panini-catalogue"
let loaded: PaniniCatalogue | null = null
let inflight: Promise<PaniniCatalogue | null> | null = null

/** What this visit already holds; null = not read yet, or the read failed. */
export const cachedCatalogue = (): PaniniCatalogue | null => loaded

/** One request per visit. null = the read failed; a failure is not remembered, so the next ask retries. */
export function loadCatalogue(): Promise<PaniniCatalogue | null> {
  if (loaded) return Promise.resolve(loaded)
  inflight ??= fetchJson<unknown>(ENDPOINT).then((r) => {
    loaded = r.ok ? toCatalogue(r.json) : null
    inflight = null
    return loaded
  })
  return inflight
}
/** Tests only. */
export function resetCatalogueCache() {
  loaded = null
  inflight = null
}
