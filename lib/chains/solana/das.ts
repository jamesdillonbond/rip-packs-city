// lib/chains/solana/das.ts
//
// Solana Digital Asset Standard (DAS) read client for Candy Digital (chain
// two — Metaplex Core on Solana). Every call goes through the deployed
// `helius-proxy` Cloudflare Worker so the upstream API key never ships to the
// client and Vercel/Supabase egress stays off the keyed endpoint — consistent
// with RPC's proxy-everything rule (see workers/helius-proxy/README.md).
//
// Auth surface is its OWN rotation domain: HELIUS_PROXY_SECRET sent as the
// X-Proxy-Secret header — never TS_PROXY_SECRET / INGEST_SECRET_TOKEN.
//
// This is the read path only. Nothing here mutates state. The Candy collection
// is inert (is_active=false) until Item 0 discovery lands the collection
// address + serial/edition attribute keys (see lib/chains/solana/normalize.ts).

// DAS path + HELIUS_PROXY_SECRET verified live end-to-end FROM VERCEL 2026-07-17
// (getAsset/getAssetsByGroup returned 200 via helius-proxy after reconciling the
// shared secret between Vercel + the worker; the 2026-07-16 check was worker-direct only).
import { hydrateFromJsonUri } from "@/lib/chains/solana/hydrate"
import { coreAssetToDas, fetchCoreAsset, fetchCoreAssets, indexAfterCursor, type CoreChainAsset, type CoreChainFilter } from "@/lib/chains/solana/core-chain"

const HELIUS_PROXY_URL = process.env.HELIUS_PROXY_URL || ""
const HELIUS_PROXY_SECRET = process.env.HELIUS_PROXY_SECRET || ""

// One asset as returned by DAS (interface "MplCore"). Only the fields RPC reads
// are typed; DAS returns more. `[k: string]: unknown` keeps it permissive so a
// schema drift doesn't break the type-check before discovery confirms shapes.
export interface DasAsset {
  id: string // asset mint pubkey (base58) — the per-serial id
  grouping?: Array<{ group_key: string; group_value: string }>
  content?: {
    json_uri?: string
    metadata?: {
      name?: string
      symbol?: string
      attributes?: Array<{ trait_type?: string; value?: unknown }>
    }
    files?: Array<{ uri?: string; mime?: string; cdn_uri?: string }>
    links?: { image?: string; animation_url?: string; external_url?: string }
  }
  ownership?: { owner?: string; frozen?: boolean; delegated?: boolean }
  burnt?: boolean // Metaplex Core native burn (Diamond Economy) — see normalize.isBurnt
  royalty?: { basis_points?: number }
  supply?: { print_max_supply?: number; print_current_supply?: number } | null
  [k: string]: unknown
}

interface DasPage {
  total: number
  limit: number
  page: number
  items: DasAsset[]
}

/** Per-request cap on a DAS proxy call. See the note at the `fetch` below. */
const DAS_FETCH_TIMEOUT_MS = 25_000

// ── CHAIN FALLBACK (2026-12-06) ────────────────────────────────────────────
// From 2026-12-04 11:57 AM PT the provider answered `HTTP 429: max usage reached` to every
// call and three Candy lanes went dark for two days. A Metaplex Core asset is one account on
// chain, readable with no key (lib/chains/solana/core-chain.ts), so when the provider REFUSES
// (HTTP 429) the four card reads below answer from the chain instead:
//   getAssetsByGroupCursor · getAssetsByGroup · getAssetsByOwner · getAsset
// Same page boundaries and the same cursor as the provider (byte order of the asset id —
// measured on three collections), so a walk may change source between pages. A chain asset
// has no traits and no image (it is "unhydrated"); every caller already handles that.
// A refusal is remembered for REFUSAL_HOLD_MS per process so a refused account is not asked
// again on every page. Any OTHER provider failure (timeout, 5xx, a JSON-RPC error) is thrown
// as before — only a refusal changes the source. If the chain read fails too, the error
// names both. getAssetBatch has no fallback.
const REFUSAL_HOLD_MS = 10 * 60_000
const CHAIN_MEMO_TTL_MS = 15 * 60_000
let dasRefusedUntil = 0
const sourceStats = { das_calls: 0, das_refusals: 0, chain_reads: 0, chain_pages: 0, chain_bytes: 0, chain_assets: 0, chain_metadata_fetches: 0, chain_metadata_failed: 0, page_walk_restarts: 0 }

/** What the DAS client did in this process: provider calls, refusals, and reads served from the chain. */
export function dasSourceStats(): typeof sourceStats {
  return { ...sourceStats }
}

/**
 * The same counters for ONE run: pass the snapshot taken when the run began. The counters are per
 * process, and a warm lambda serves many runs — the first production rows (12-06 10:36 AM PT) showed a
 * wallet with no cards "reading 707 chain assets" that an earlier run in the same lambda had read.
 */
export function dasSourceStatsSince(before: ReturnType<typeof dasSourceStats>): typeof sourceStats {
  const now = dasSourceStats()
  const out = { ...now }
  for (const k of Object.keys(now) as Array<keyof typeof sourceStats>) out[k] = now[k] - (before[k] ?? 0)
  return out
}

/** Test seam. */
export function resetDasFallbackState(): void {
  dasRefusedUntil = 0
  chainMemo = null
  chainHydratedMemo = null
  pageWalkSource.clear()
  for (const k of Object.keys(sourceStats) as Array<keyof typeof sourceStats>) sourceStats[k] = 0
}

export const isProviderRefusalMessage = (msg: string): boolean => /\bHTTP 429\b/.test(msg)

// One list at a time: the census walks one collection, then the next. 387k assets ≈ 150 MB.
let chainMemo: { key: string; at: number; assets: CoreChainAsset[] } | null = null

async function chainList(filter: CoreChainFilter): Promise<CoreChainAsset[]> {
  const key = "collection" in filter ? `c:${filter.collection}` : `o:${filter.owner}`
  if (chainMemo && chainMemo.key === key && Date.now() - chainMemo.at < CHAIN_MEMO_TTL_MS) return chainMemo.assets
  chainMemo = null
  const read = await fetchCoreAssets(filter)
  sourceStats.chain_reads++
  sourceStats.chain_bytes += read.bytes
  sourceStats.chain_assets += read.assets.length
  chainMemo = { key, at: Date.now(), assets: read.assets }
  return read.assets
}

// A whole collection from the chain, each asset completed from its edition group's off-chain JSON (see
// getAssetsByGroup). Kept apart from chainMemo: the cursor walk wants the bare list, this wants metadata.
let chainHydratedMemo: { key: string; at: number; items: DasAsset[] } | null = null

async function chainListHydrated(collection: string): Promise<DasAsset[]> {
  if (chainHydratedMemo && chainHydratedMemo.key === collection && Date.now() - chainHydratedMemo.at < CHAIN_MEMO_TTL_MS) return chainHydratedMemo.items
  chainHydratedMemo = null
  const bare = (await chainList({ collection })).map(coreAssetToDas)
  const h = await hydrateFromJsonUri(bare)
  sourceStats.chain_metadata_fetches += h.fetches
  sourceStats.chain_metadata_failed += h.failed.length
  const byId = new Map(h.hydrated.map((a) => [a.id, a]))
  // Order is the chain list's (byte order); a card whose JSON failed keeps its bare, unhydrated form.
  const items = bare.map((a) => byId.get(a.id) ?? a)
  chainHydratedMemo = { key: collection, at: Date.now(), items }
  return items
}

/** Run a provider read; on a REFUSAL (or inside the hold after one) run the chain read instead. */
async function withChainFallback<T>(provider: () => Promise<T>, chain: () => Promise<T>): Promise<T> {
  let refusal: string | null = null
  if (Date.now() >= dasRefusedUntil) {
    try {
      return await provider()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (!isProviderRefusalMessage(msg)) throw e
      sourceStats.das_refusals++
      dasRefusedUntil = Date.now() + REFUSAL_HOLD_MS
      refusal = msg
    }
  }
  try {
    const out = await chain()
    sourceStats.chain_pages++
    return out
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    throw new Error(`${refusal ?? "DAS refused earlier in this run (HTTP 429)"}; chain fallback failed: ${msg}`.slice(0, 400))
  }
}

// PAGE-numbered walks (getAssetsByOwner / getAssetsByGroup page mode) must take EVERY page from ONE
// source. The provider's page order is not the chain's byte order, so page 1 from the provider joined to
// page 2 from the chain repeats some assets and never returns others — and a walk that looks complete
// then retires what it "did not see". 2026-12-06 11:57 AM PT: the provider answered page 1 of a
// 1,761-asset wallet and refused page 2; the chain's page 2 mostly repeated page 1, the walk reported
// complete, and 736 held cards were retired. (The CURSOR walk is exempt: its order IS the byte order,
// verified 3 of 3 against the provider's own stored cursor.)
//   page 1   — provider, or the chain on a refusal; the source is remembered for this walk key.
//   page N>1 — the SAME source as page 1. Provider-sourced and now refused → the walk fails (the caller
//              restarts from page 1, which the hold then serves from the chain). Page 1 never seen by
//              this process → provider only.
const PAGE_WALK_TTL_MS = 30 * 60_000
const pageWalkSource = new Map<string, { source: "das" | "chain"; at: number }>()

async function pagedWithFallback<T>(walkKey: string, page: number, provider: () => Promise<T>, chain: () => Promise<T>): Promise<T> {
  if (page <= 1) {
    if (pageWalkSource.size > 500) pageWalkSource.clear()
    let source: "das" | "chain" = "chain"
    const out = await withChainFallback(async () => { const r = await provider(); source = "das"; return r }, chain)
    pageWalkSource.set(walkKey, { source, at: Date.now() })
    return out
  }
  const w = pageWalkSource.get(walkKey)
  if (w && w.source === "chain" && Date.now() - w.at < PAGE_WALK_TTL_MS) {
    const out = await chain()
    sourceStats.chain_pages++
    return out
  }
  try {
    return await provider()
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    if (!isProviderRefusalMessage(msg)) throw e
    sourceStats.das_refusals++
    dasRefusedUntil = Date.now() + REFUSAL_HOLD_MS
    throw new Error(`${msg} — refused mid-walk at page ${page}; provider pages and chain pages cannot be joined, restart from page 1`)
  }
}

/**
 * Low-level JSON-RPC call through helius-proxy. Returns the `result` field;
 * throws on a JSON-RPC `error`, a non-2xx proxy response, or a timeout.
 */
export async function dasCall<T = unknown>(
  method: string,
  params: Record<string, unknown>
): Promise<T> {
  if (!HELIUS_PROXY_URL || !HELIUS_PROXY_SECRET) {
    throw new Error(
      "helius-proxy not configured (HELIUS_PROXY_URL / HELIUS_PROXY_SECRET missing)"
    )
  }
  sourceStats.das_calls++
  const resp = await fetch(HELIUS_PROXY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Proxy-Secret": HELIUS_PROXY_SECRET,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    // 25s cap. `fetch()` has no default timeout, so a proxy that accepts the
    // connection and holds it open consumes the CALLER's entire lambda budget —
    // and every caller of this helper is a candy ingest route running inside
    // `after()`, where a maxDuration kill writes NO terminal pipeline_runs row
    // at all. The failure is therefore invisible and reads as "the cron never
    // fired". That exact outage was measured on the sibling
    // /api/candy-listings-indexer on 2026-08-27: 15 heartbeats, ONE terminal row
    // in 48h, and a PUBLIC board 44 hours stale.
    //
    // ⚠ Deliberately looser than the 8s used for CoinGecko below: a DAS page
    // (getAssetsByGroup at limit 1000) is real work, not a price lookup, so a
    // tight cap would convert working behaviour into failure. This bounds a
    // HANG, it does not police latency.
    //
    // ⚠ This helper THROWS on abort, like every other failure here, and callers
    // already handle a throw. `candy-sales-indexer` budgets 400 asset fetches a
    // tick — unbounded, one stuck call could eat all 300s on its own.
    signal: AbortSignal.timeout(DAS_FETCH_TIMEOUT_MS),
  })
  if (!resp.ok) {
    const text = await resp.text().catch(() => "")
    throw new Error(`DAS ${method} HTTP ${resp.status}: ${text.slice(0, 200)}`)
  }
  const json = (await resp.json()) as { result?: T; error?: { message?: string } }
  if (json.error) {
    throw new Error(`DAS ${method} error: ${json.error.message ?? "unknown"}`)
  }
  return json.result as T
}

/** All assets grouped under a Metaplex Core collection address, one page. */
export function getAssetsByGroup(
  collection: string,
  page = 1,
  limit = 1000
): Promise<DasPage> {
  // Chain fallback, PAGE mode (2026-12-06, second pass). The one caller is candy-editions-ingest (the five
  // registry sets), which needs each asset WITH its traits. So here the whole collection is read from the
  // chain once and completed from its off-chain JSON once — one fetch per edition GROUP, not per page — and
  // the pages are cut from that. Measured from mainnet + the Arweave gateways that day: 2026 Base 27,876
  // assets / 131 fetches / 6.5 s; All-Star Game 27,093 / 232 / 9.1 s; Gold 1,572 / 129 / 5.1 s; 0 failed;
  // 42 of 42 sampled cards carried the edition key and serial production already stores, and every edition
  // in these sets has ONE image (52,569 cards, 508 images). An asset whose JSON could not be fetched stays
  // unhydrated in the page, and the caller's own handling applies to it.
  // (A first note here said a chain page would cost "one metadata fetch per asset (~57,000 a run)". That was
  // wrong: it read the name of the first asset in the list — a PACK, "2026 MLB Base Series ICONs 2356" — as
  // every card's name. Cards are named "Player (n/size)".)
  return pagedWithFallback(
    `g:${collection}`,
    page,
    () => dasCall<DasPage>("getAssetsByGroup", {
      groupKey: "collection",
      groupValue: collection,
      page,
      limit,
    }),
    async () => {
      const all = await chainListHydrated(collection)
      const items = all.slice((page - 1) * limit, page * limit)
      return { total: items.length, limit, page, items }
    },
  )
}

/**
 * All assets grouped under a collection address, one page, CURSOR-paged (keyset on asset
 * id). Pass null for the first page, then the `cursor` the previous page returned.
 *
 * Why not `page`: DAS serves `page=N` as an OFFSET, so its cost grows with N. On 2026-11-09
 * the census read "2022 Leadoff ICONs" (~230k items) to page 227 and then failed at page
 * 228 on four consecutive hourly runs with the provider's own "canceling statement due to
 * statement timeout" — a page that can never be read, so the walk could never finish.
 * A cursor read costs the same at any depth.
 *
 * `cursor` is absent from the response when the provider did not answer in cursor mode;
 * a caller must treat a FULL page without one as an error, never as the end of the walk.
 */
export function getAssetsByGroupCursor(
  collection: string,
  cursor: string | null,
  limit = 1000
): Promise<DasPage & { cursor?: string | null }> {
  const params: Record<string, unknown> = {
    groupKey: "collection",
    groupValue: collection,
    limit,
    sortBy: { sortBy: "id", sortDirection: "asc" },
  }
  if (cursor) params.cursor = cursor
  return withChainFallback(
    () => dasCall<DasPage & { cursor?: string | null }>("getAssetsByGroup", params),
    async () => {
      const all = await chainList({ collection })
      const start = cursor ? indexAfterCursor(all, cursor) : 0
      const slice = all.slice(start, start + limit)
      // A full page always carries its last id as the cursor; the page after the last card is empty.
      return { total: slice.length, limit, page: 1, items: slice.map(coreAssetToDas), cursor: slice.length >= limit ? slice[slice.length - 1].id : null }
    },
  )
}

/** A wallet's holdings, one page (unfiltered — caller filters to Candy). */
export function getAssetsByOwner(
  owner: string,
  page = 1,
  limit = 1000
): Promise<DasPage> {
  return pagedWithFallback(
    `o:${owner}`,
    page,
    () => dasCall<DasPage>("getAssetsByOwner", { ownerAddress: owner, page, limit }),
    async () => {
      const all = await chainList({ owner })
      const items = all.slice((page - 1) * limit, page * limit).map(coreAssetToDas)
      return { total: items.length, limit, page, items }
    },
  )
}

/** One asset by mint pubkey — discovery / per-sale edition resolution. */
export function getAsset(id: string): Promise<DasAsset> {
  return withChainFallback(
    () => dasCall<DasAsset>("getAsset", { id }),
    async () => coreAssetToDas(await fetchCoreAsset(id)),
  )
}

/** Several assets (or Core collection accounts) by id, one call — up to 1,000 ids. */
export function getAssetBatch(ids: string[]): Promise<Array<DasAsset | null>> {
  return dasCall<Array<DasAsset | null>>("getAssetBatch", { ids })
}

// Walk every page of a paged DAS method, invoking onPage per page. Stops on the
// first short page (items.length < limit) or when MAX_PAGES is hit (a runaway
// guard so a bad collection address can't loop forever). Returns the total
// number of assets seen.
const MAX_PAGES = 200
const PAGE_LIMIT = 1000

/** True for the error a page-numbered walk throws when the provider refuses AFTER serving page 1. */
export function isMidWalkRefusal(e: unknown): boolean {
  return /refused mid-walk at page/.test(e instanceof Error ? e.message : String(e))
}

// A provider that answers page 1 and refuses page 2 fails the walk (pagedWithFallback). The walk is
// restarted ONCE from page 1, which the refusal hold now serves from the chain — every page, one source.
// `onRestart` lets the caller drop what the abandoned pages accumulated; onPage runs again for page 1.
async function paginatePaged(
  getPage: (page: number) => Promise<DasPage>,
  onPage: (items: DasAsset[], page: number) => Promise<void> | void,
  onRestart?: () => void,
): Promise<number> {
  let restarted = false
  for (;;) {
    let seen = 0
    try {
      for (let page = 1; page <= MAX_PAGES; page++) {
        const res = await getPage(page)
        const items = res.items ?? []
        if (items.length === 0) break
        await onPage(items, page)
        seen += items.length
        if (items.length < PAGE_LIMIT) break
      }
      return seen
    } catch (e) {
      if (restarted || !isMidWalkRefusal(e)) throw e
      restarted = true
      sourceStats.page_walk_restarts++
      onRestart?.()
    }
  }
}

export function paginateGroup(
  collection: string,
  onPage: (items: DasAsset[], page: number) => Promise<void> | void,
  onRestart?: () => void,
): Promise<number> {
  return paginatePaged((page) => getAssetsByGroup(collection, page, PAGE_LIMIT), onPage, onRestart)
}

export function paginateOwner(
  owner: string,
  onPage: (items: DasAsset[], page: number) => Promise<void> | void,
  onRestart?: () => void,
): Promise<number> {
  return paginatePaged((page) => getAssetsByOwner(owner, page, PAGE_LIMIT), onPage, onRestart)
}

// ── SOL → USD spot, cached per UTC day ─────────────────────────────────────
// Magic Eden activity prices are denominated in SOL. We record sales in USD, so
// we need a SOL→USD rate. CoinGecko's free simple-price endpoint is fine here —
// it's not a Flow/TopShot/Flowty host, so direct Vercel egress is allowed (no
// proxy). The rate is cached per UTC day. NOTE: a sale's `source` names the
// resolver/feed, NOT the rate basis — so solUsdOn() below refuses to price a
// days-old sale at today's spot rather than record a basis nobody can see.
//
// NOTE: solUsd() is the SPOT rate (today), suitable for live ASK/BID snapshots
// (listings/offers) whose USD value is inherently "as of now". For a realized
// SALE, use solUsdOn(saleMs) below instead — it prices the trade on the SOL/USD
// rate that prevailed on the sale's own UTC day, which matters once the drain
// re-attempts sales that are days old (deep-history backfill).
let solUsdCache: { day: string; rate: number } | null = null

export async function solUsd(): Promise<number | null> {
  const day = new Date().toISOString().slice(0, 10)
  if (solUsdCache && solUsdCache.day === day) return solUsdCache.rate
  try {
    const resp = await fetch(
      "https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd",
      // 8s cap: CoinGecko rate-limits datacenter egress hard and can hold a
      // connection open indefinitely. fetch() has no default timeout, so an
      // unbounded call here can consume a caller's ENTIRE lambda budget for a
      // value this function is happy to return from cache. On abort the catch
      // below falls through to the last cached rate (or null), which every
      // caller already handles.
      { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) }
    )
    if (!resp.ok) return solUsdCache?.rate ?? null
    const json = (await resp.json()) as { solana?: { usd?: number } }
    const rate = json.solana?.usd
    if (typeof rate === "number" && rate > 0) {
      solUsdCache = { day, rate }
      return rate
    }
  } catch {
    // fall through to the last cached rate (or null)
  }
  return solUsdCache?.rate ?? null
}

// ── SOL → USD for a specific sale's UTC day (historical) ────────────────────
// Resolves the SOL/USD rate that prevailed on the UTC day a sale actually
// traded, so a realized `sales` row is priced on its own day even when it is
// ingested (or re-attempted by the dead-letter drain) days after the fact.
//
// Basis policy (known-issues "solUsdOn", fixed 2026-11-03):
//   - no usable timestamp, or a sale from today / the future → live SPOT;
//   - a past-day sale → that day's settled close (HISTORICAL);
//   - history unavailable AND the sale is under SPOT_FALLBACK_MAX_AGE_MS old →
//     SPOT (within a day, spot ≈ the day's close: 0 of 1,878 sales in the 60 d
//     to 11-02 were priced later than that);
//   - history unavailable AND the sale is OLDER → null. Both callers park a
//     null-rate sale ("no_sol_rate") and retry it, so the sale is delayed, never
//     dropped — and never written at a rate from a different week. (Before this,
//     it silently took today's spot and nothing downstream could tell.)
// A failed history day is negative-cached for NEGATIVE_TTL_MS only, so a
// rate-limited endpoint costs one call per day per window rather than one per
// sale, and a warm lambda still retries later instead of never.
export type SolUsdBasis = "historical" | "spot"

const SPOT_FALLBACK_MAX_AGE_MS = 24 * 3_600_000
const NEGATIVE_TTL_MS = 15 * 60_000

const solUsdDayCache = new Map<string, number>()
const solUsdDayMiss = new Map<string, number>() // day → expiry (ms)

// CoinGecko's /coins/{id}/history endpoint keys on a dd-mm-yyyy (UTC) date.
function coingeckoHistoryDate(atMs: number): string {
  const d = new Date(atMs)
  const dd = String(d.getUTCDate()).padStart(2, "0")
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0")
  const yyyy = d.getUTCFullYear()
  return `${dd}-${mm}-${yyyy}`
}

async function spotWithBasis(): Promise<{ rate: number; basis: SolUsdBasis } | null> {
  const rate = await solUsd()
  return rate == null ? null : { rate, basis: "spot" }
}

export async function solUsdOnWithBasis(
  atMs: number | null | undefined
): Promise<{ rate: number; basis: SolUsdBasis } | null> {
  // No usable timestamp → treat as "now".
  if (typeof atMs !== "number" || !Number.isFinite(atMs)) return spotWithBasis()

  const nowMs = Date.now()
  const saleDay = new Date(atMs).toISOString().slice(0, 10) // yyyy-mm-dd (UTC)
  const today = new Date(nowMs).toISOString().slice(0, 10)
  // ISO yyyy-mm-dd strings order lexicographically. Today or later has no
  // settled historical close — use the live spot rate.
  if (saleDay >= today) return spotWithBasis()

  const cached = solUsdDayCache.get(saleDay)
  if (cached != null) return { rate: cached, basis: "historical" }

  const missUntil = solUsdDayMiss.get(saleDay)
  if (missUntil == null || missUntil <= nowMs) {
    try {
      const resp = await fetch(
        `https://api.coingecko.com/api/v3/coins/solana/history?date=${coingeckoHistoryDate(atMs)}&localization=false`,
        // Same 8s cap as solUsd(): CoinGecko rate-limits datacenter egress hard.
        { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) }
      )
      if (resp.ok) {
        const json = (await resp.json()) as {
          market_data?: { current_price?: { usd?: number } }
        }
        const rate = json.market_data?.current_price?.usd
        if (typeof rate === "number" && rate > 0) {
          solUsdDayCache.set(saleDay, rate)
          solUsdDayMiss.delete(saleDay)
          return { rate, basis: "historical" }
        }
      }
    } catch {
      // fall through to the negative-cache + age-gated fallback below
    }
    solUsdDayMiss.set(saleDay, nowMs + NEGATIVE_TTL_MS)
  }

  // History unavailable. Spot is an acceptable stand-in only for a recent sale.
  if (nowMs - atMs < SPOT_FALLBACK_MAX_AGE_MS) return spotWithBasis()
  return null
}

/** Rate only — see solUsdOnWithBasis for the basis policy (null = park the sale). */
export async function solUsdOn(atMs: number | null | undefined): Promise<number | null> {
  return (await solUsdOnWithBasis(atMs))?.rate ?? null
}

// ── Prime the per-day cache from ONE range call ─────────────────────────────
// 2026-11-08: the later-set walks parked 2,273 Candy sales across 48 trade days
// (08-12 → 10-10), all `no_sol_rate`. solUsdOnWithBasis asks /history once per
// DAY, so a drain over a multi-week backlog makes dozens of calls per tick and
// CoinGecko throttles this egress after the first few; every miss is then
// negative-cached for 15 min and the sale re-parked. One /market_chart/range call
// returns the whole window.
//
// SAME BASIS, measured: /history?date=12-08-2026 answered 76.21620473970299 and
// the range series' point at 2026-08-12T00:00:00Z is 76.21620473970299 — /history
// is the 00:00 UTC snapshot. So only a point sitting EXACTLY on a day's 00:00 UTC
// (within 60 s) primes that day; a day without one is left alone and falls back
// to the per-day /history call, unchanged. Today is never primed (it has no
// settled snapshot yet — spot policy above). Returns the number of days primed;
// any failure returns 0 and changes nothing.
const DAY_MS = 86_400_000

// ── Prime the per-day cache from public.sol_usd_daily (DB egress) ───────────
// 2026-11-10: CoinGecko's /history and /market_chart/range both FAIL from Vercel's
// egress (sol_days_primed = 0 on every drain; 2,528 Candy sales parked no_sol_rate
// from 08-16). The same range call from the DATABASE's egress answers, so a pg_cron
// tick (sol_usd_daily_tick) stores the 00:00 UTC point per day — the exact basis
// /history serves (see primeSolUsdHistory) — and this loads it before any CoinGecko
// call. Never today (no settled close; spot policy). Fails SOFT: a failed read (or
// the table not existing yet) primes nothing and returns the error, so the callers
// fall back to CoinGecko exactly as before — never "no rate" from a read failure.
export async function primeSolUsdFromTable(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  fromMs: number,
  toMs: number = Date.now(),
): Promise<{ primed: number; error: string | null }> {
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return { primed: 0, error: null }
  const todayStart = Math.floor(Date.now() / DAY_MS) * DAY_MS
  const from = new Date(Math.floor(fromMs / DAY_MS) * DAY_MS).toISOString().slice(0, 10)
  const toDay = Math.min(Math.floor(toMs / DAY_MS) * DAY_MS, todayStart - DAY_MS)
  if (toDay < Math.floor(fromMs / DAY_MS) * DAY_MS) return { primed: 0, error: null }
  const to = new Date(toDay).toISOString().slice(0, 10)
  try {
    const { data, error } = await db
      .from("sol_usd_daily")
      .select("day, usd")
      .gte("day", from)
      .lte("day", to)
      .order("day", { ascending: true })
      .limit(1000)
    if (error) return { primed: 0, error: error.message ?? String(error) }
    let primed = 0
    for (const r of (data ?? []) as Array<{ day: string; usd: number | string }>) {
      const usd = Number(r.usd)
      if (!r.day || !(usd > 0) || solUsdDayCache.has(r.day)) continue
      solUsdDayCache.set(r.day, usd)
      solUsdDayMiss.delete(r.day)
      primed++
    }
    return { primed, error: null }
  } catch (e) {
    return { primed: 0, error: e instanceof Error ? e.message : String(e) }
  }
}

export async function primeSolUsdHistory(fromMs: number, toMs: number = Date.now()): Promise<number> {
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0
  const todayStart = Math.floor(Date.now() / DAY_MS) * DAY_MS
  const from = Math.floor(fromMs / DAY_MS) * DAY_MS
  const to = Math.min(Math.floor(toMs / DAY_MS) * DAY_MS, todayStart - DAY_MS)
  if (from > to) return 0
  try {
    const resp = await fetch(
      `https://api.coingecko.com/api/v3/coins/solana/market_chart/range?vs_currency=usd&from=${Math.floor(from / 1000)}&to=${Math.floor((to + 3_600_000) / 1000)}`,
      { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) }
    )
    if (!resp.ok) return 0
    const json = (await resp.json()) as { prices?: unknown }
    if (!Array.isArray(json.prices)) return 0
    let primed = 0
    for (const p of json.prices) {
      if (!Array.isArray(p) || p.length < 2) continue
      const ms = Number(p[0])
      const usd = Number(p[1])
      if (!Number.isFinite(ms) || !(usd > 0)) continue
      const dayStart = Math.floor(ms / DAY_MS) * DAY_MS
      if (ms - dayStart >= 60_000 || dayStart < from || dayStart > to) continue
      const day = new Date(dayStart).toISOString().slice(0, 10)
      if (solUsdDayCache.has(day)) continue
      solUsdDayCache.set(day, usd)
      solUsdDayMiss.delete(day)
      primed++
    }
    return primed
  } catch {
    return 0
  }
}
