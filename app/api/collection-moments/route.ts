import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { isUnresolvedIdentifierError, unresolvedIdentifierResponse } from "@/lib/api-error"
import { isUpstreamDown, noteUpstreamFailure, noteUpstreamSuccess } from "@/lib/upstream/host-circuit"
import { getCollection } from "@/lib/collections"
import { bucketAcquisitionCounts } from "@/lib/analytics/shape"
import { resolveToFlowAddress, UsernameLookupUnavailableError } from "@/lib/chains/flow/flow-resolve"
import { fetchEditionTypes } from "@/lib/pinnacle/edition-types"
import { boundedRead } from "@/lib/api/bounded-read"
// The Pinnacle serial-multiplier read claims no premium when it fails, and nothing logged it (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead } from "@/lib/api/logged-bounded-read"
import { pinnacleSerialFmv, pinnacleSerialFmvData, toMultiplierMap } from "@/lib/pinnacle/serial-fmv"
import { isSerialisedEditionType } from "@/lib/pinnacle/serialisation"
import { isSupportedAddress, isValidAddressForChain } from "@/lib/address"
import { cleanScopeSlug } from "@/lib/panini/scope"

/**
 * GET /api/collection-moments
 *
 * Server-side paginated collection moments from wallet_moments_cache,
 * joined with editions + fmv_snapshots in a single SQL query so that
 * ORDER BY fmv_usd DESC happens BEFORE pagination.
 *
 * Uses the Postgres function get_wallet_moments_with_fmv() which joins:
 *   wallet_moments_cache → editions (on external_id = edition_key)
 *                        → fmv_snapshots (on edition_id = editions.id, latest per edition)
 *
 * Query params:
 *   wallet  - Flow address (required)
 *   page    - page number (default 1)
 *   limit   - rows per page (default 50, max 200)
 *   sortBy  - fmv_desc | fmv_asc | serial_asc | price_asc | price_desc | recent | recent_asc | paid_desc | paid_asc (default fmv_desc)
 *             recent/recent_asc order by the acquired date the grid displays
 *   player  - filter by player name (optional)
 *   series  - filter by series number (optional)
 *   tier    - filter by tier/rarity (optional)
 *   totals  - "0" skips the wallet-wide total and acquisition stats (both null in the answer): they are the same on
 *             every page, so the Collection tab asks for them once, with page 1
 */

const VALID_SORTS = new Set([
  "fmv_desc", "fmv_asc", "serial_asc", "price_asc", "price_desc", "recent", "recent_asc",
  "paid_desc", "paid_asc",
])

const TOPSHOT_GQL_URL = "https://public-api.nbatopshot.com/graphql"
const TOPSHOT_GQL_HOST = "public-api.nbatopshot.com"

// How long one observed host failure suppresses the fallback ON THIS INSTANCE.
// Sized against the failure it exists for: this host has been 530/1033 for
// ~36 h, so anything in minutes is equivalent for the outage case, and the
// number that matters is the recovery lag — a fix is picked up within one
// cooldown. 5 min keeps that lag small while removing essentially all of the
// waste, and it needs no deploy to un-stick.
const GQL_CIRCUIT_COOLDOWN_MS = 5 * 60 * 1000

const GQL_GET_MOMENT = `
  query GetMomentMeta($id: ID!) {
    getMintedMoment(momentId: $id) {
      data {
        play {
          stats { playerName teamAtMoment }
        }
        set { flowName }
        tier
      }
    }
  }
`

type GqlMomentResponse = {
  getMintedMoment?: {
    data?: {
      play?: { stats?: { playerName?: string; teamAtMoment?: string } }
      set?: { flowName?: string }
      tier?: string
    } | null
  } | null
}

async function fetchMomentMetaFromGql(momentId: string): Promise<{
  player_name: string | null
  set_name: string | null
  tier: string | null
} | null> {
  try {
    const res = await fetch(TOPSHOT_GQL_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "sports-collectible-tool/0.1",
      },
      body: JSON.stringify({ query: GQL_GET_MOMENT, variables: { id: momentId } }),
      signal: AbortSignal.timeout(6000),
    })
    if (!res.ok) {
      // A 5xx/429 is the HOST being unavailable; trip the circuit so the rest of
      // this page (and the next few minutes of requests on this instance) skip
      // the wait. A 4xx is about THIS id, not the host, so it must not trip it —
      // otherwise one bad moment id disables enrichment for everyone.
      if (res.status >= 500 || res.status === 429) noteUpstreamFailure(TOPSHOT_GQL_HOST)
      console.log("[collection-moments] GQL fetch failed for moment " + momentId + ": HTTP " + res.status)
      return null
    }
    noteUpstreamSuccess(TOPSHOT_GQL_HOST)
    const json = await res.json()
    if (json?.errors) {
      console.log("[collection-moments] GQL errors for moment " + momentId + ": " + JSON.stringify(json.errors).slice(0, 200))
    }
    const data = (json?.data as GqlMomentResponse)?.getMintedMoment?.data
    if (!data) {
      console.log("[collection-moments] GQL returned no data for moment " + momentId)
      return null
    }
    return {
      player_name: data.play?.stats?.playerName ?? null,
      set_name: data.set?.flowName ?? null,
      tier: data.tier ?? null,
    }
  } catch (err) {
    // Includes the 6 s AbortSignal timeout — the single most expensive shape on
    // this path, and the one a dead host produces.
    noteUpstreamFailure(TOPSHOT_GQL_HOST)
    console.log("[collection-moments] GQL exception for moment " + momentId + ": " + (err instanceof Error ? err.message : String(err)))
    return null
  }
}

// ⛔ 2026-09-19 — THIS WAS FLOW-ONLY AND IT GATED THE WHOLE COLLECTION TAB.
// The test was `value.startsWith("0x") && value.length === 18`, so a Candy MLB
// (Solana, base58) wallet was not recognised as an address at all: it fell
// through to `resolveWalletAddress`, which sent it to Top Shot's USERNAME
// resolver, and the route answered 503 — *"Top Shot's username lookup is
// unavailable right now. Try the wallet address (0x…) instead."* Told to a
// reader who had just pasted their wallet address.
//
// ⭐ THE DATA PATH BEHIND IT ALREADY WORKED. Called directly with that exact
// base58 wallet before this change, `get_wallet_moments_with_fmv` returned
// `total_count 5` (Jacob Misiorowski #149, FMV $6.53) and `get_wallet_total_fmv`
// returned $12.04 — and this route contains no `.toLowerCase()` anywhere, so
// base58 survives it intact. The gate was the only thing in the way.
//
// Flow is kept as its own first branch so that path cannot shift.
function isWalletAddress(value: string): boolean {
  const v = value.trim()
  return (v.startsWith("0x") && v.length === 18) || isSupportedAddress(v)
}

async function resolveWalletAddress(input: string): Promise<string> {
  const trimmed = input.trim()
  if (isWalletAddress(trimmed)) return trimmed

  // 2026-09-29: the shared ladder (cache → live Atlas → Top Shot GQL). The local
  // copy went cache → the dead Top Shot host only, so every username not already
  // cached came back "lookup unavailable". A confirmed miss still throws
  // "Could not resolve …"; a failure to look keeps its UsernameLookupUnavailable tag.
  try {
    return await resolveToFlowAddress(trimmed)
  } catch (err) {
    if (err instanceof UsernameLookupUnavailableError) {
      const e = new Error("Username lookup unavailable: " + err.message)
      e.name = "UsernameLookupUnavailable"
      throw e
    }
    throw err
  }
}

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams
    const walletInput = sp.get("wallet")
    if (!walletInput || walletInput.trim() === "") {
      return NextResponse.json({ message: "wallet parameter is required" }, { status: 400 })
    }

    // Resolve username to wallet address if needed
    const wallet = await resolveWalletAddress(walletInput)
    console.log("[collection-moments] resolved wallet input %s → %s", walletInput, wallet)

    const page = Math.max(1, parseInt(sp.get("page") ?? "1", 10) || 1)
    // fabricated-divisor: intentional — `|| 50` is a PARSE fallback for a
    // caller-supplied page size, not a substitution for a measured quantity.
    // `total_pages` below divides by it, and dividing a real total by the page
    // size actually in effect is the correct answer, not an invented one.
    const limit = Math.min(200, Math.max(1, parseInt(sp.get("limit") ?? "50", 10) || 50))
    const sortBy = VALID_SORTS.has(sp.get("sortBy") ?? "") ? sp.get("sortBy")! : "fmv_desc"
    const playerFilter = sp.get("player")?.trim() || null
    const seriesFilter = sp.get("series") ? parseInt(sp.get("series")!, 10) : null
    const tierFilter = sp.get("tier")?.trim() || null
    const collectionSlug = sp.get("collection")?.trim() || null
    const offset = (page - 1) * limit

    // Resolve collection slug to UUID if provided
    let collectionId: string | null = null
    if (collectionSlug) {
      const collectionObj = getCollection(collectionSlug)
      // ⛔ THE SECOND FLOW-SHAPED GATE, and it would have made the first fix
      // useless on its own: the slug→UUID hop went through
      // `flowContractName` → `collection_config.flow_contract_name`. Candy is
      // on Solana and has NO flowContractName, so `collectionId` stayed null
      // and the query would not have scoped to Candy even once the address was
      // accepted.
      //
      // ⚠ VERIFIED EQUIVALENT BEFORE BEING PREFERRED, not assumed: every row of
      // `collection_config` maps to exactly the UUID the registry already
      // carries as `supabaseCollectionId` (TopShot 95f28a17… · AllDay
      // dee28451… · Golazos 06248cc4… · UFC 9b4824a8… · Pinnacle 7dd9dd11…,
      // read 2026-09-19). So reading the registry first is byte-identical for
      // all five Flow collections and additionally correct for Candy. The DB
      // lookup stays as the fallback rather than being deleted — it is the
      // source of record for anything the registry has not been told about.
      collectionId = collectionObj?.supabaseCollectionId ?? null
      const contractName = collectionObj?.flowContractName
      if (!collectionId && contractName) {
        const { data: config } = await (supabaseAdmin as any)
          .from("collection_config")
          .select("collection_id")
          .eq("flow_contract_name", contractName)
          .single()
        if (config?.collection_id) collectionId = config.collection_id
      }
      // ⛔ SUBSTITUTION (2026-10-10 audit). A PRESENT slug that resolves to no
      // collection left collectionId null, so p_collection_id was never sent:
      // the moments came from get_wallet_moments_with_fmv's Top Shot default,
      // total FMV covered every collection and the acquisition stats were Top
      // Shot — three scopes under one label. Refuse; an ABSENT slug still means
      // the RPC defaults.
      if (!collectionId) {
        return NextResponse.json(
          { error: "unsupported_collection", collection: collectionSlug },
          { status: 400, headers: { "Cache-Control": "no-store" } },
        )
      }
    }

    // ⛔ 2026-09-25 — a Flow address against Candy MLB answered 200 with
    // `moments: [] · total_count 0 · total_fmv 0` and a full acquisitionStats
    // object of zeros: "this wallet holds nothing" about a wallet that cannot
    // hold that collection at all (CLAUDE.md's chain-two footgun). The wrong
    // chain is refused, never answered.
    if (collectionId && collectionSlug) {
      const dbChain = getCollection(collectionSlug)?.dbChain
      if (dbChain && isSupportedAddress(wallet) && !isValidAddressForChain(wallet, dbChain)) {
        const chainName = dbChain === "solana" ? "Solana" : dbChain === "ethereum" ? "Ethereum" : "Flow"
        return NextResponse.json(
          {
            error: "chain_mismatch",
            message: `${getCollection(collectionSlug)?.label ?? collectionSlug} lives on ${chainName}; that wallet address is not a ${chainName} address, so it cannot hold its moments.`,
          },
          { status: 400, headers: { "Cache-Control": "no-store" } },
        )
      }
    }

    // ── Candy league / brand filter (2026-11-26): ?property=<slug> ───────────────────────────────────────
    // Candy is nine brands. The slug must be one of Candy's publisher_properties rows: an unknown one — or
    // any slug on another collection — is a 400, and a failed lookup a 503. Never the whole Binder under a
    // brand's name. The page then comes from get_candy_wallet_cards_for_property (migration 20261126225745),
    // the shared RPC's Candy arm plus the brand predicate; same row shape, same sorts. (It does not compute
    // the 30-day price band — one Candy edition qualified for it on 11-26.)
    const propertyRaw = sp.get("property")?.trim() ?? ""
    let candyProperty: string | null = null
    if (propertyRaw) {
      const slug = cleanScopeSlug(propertyRaw)
      if (!slug || collectionSlug !== "candy-mlb") {
        return NextResponse.json({ error: "unknown_league", message: "That league or brand is not part of this collection." }, { status: 400, headers: { "Cache-Control": "no-store" } })
      }
      const known = await boundedRead(
        (supabaseAdmin as unknown as { from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { eq: (c: string, v: string) => { limit: (n: number) => PromiseLike<unknown> } } } } })
          .from("publisher_properties").select("slug").eq("publisher", "candy").eq("slug", slug).limit(1),
        "collection-moments/candy_property",
      )
      if (known.error || !Array.isArray(known.data)) {
        return NextResponse.json({ error: "Database query failed" }, { status: 503, headers: { "Cache-Control": "no-store" } })
      }
      if (known.data.length === 0) {
        return NextResponse.json({ error: "unknown_league", message: "That league or brand is not part of this collection." }, { status: 400, headers: { "Cache-Control": "no-store" } })
      }
      candyProperty = slug
    }

    // Compute total portfolio FMV in parallel (non-blocking for pagination).
    //
    // ⚠ 2026-11-30: both side reads below now START BEFORE the page read is
    // awaited. They used to begin only after it returned, so a whale binder
    // (KnotBean, 9,208 Moments) paid page + total + stats back to back. A
    // failed page read still returns 500; these two are caught to null, so an
    // abandoned promise cannot throw.
    const totalFmvRpcParams: Record<string, any> = { p_wallet: wallet }
    if (collectionId) totalFmvRpcParams.p_collection_id = collectionId

    const wantTotals = sp.get("totals") !== "0"
    const totalFmvPromise = !wantTotals ? Promise.resolve(null) : (supabaseAdmin as any)
      .rpc("get_wallet_total_fmv", totalFmvRpcParams)
      .then(function (res: any) {
        // ⚠ A failed total is NULL, never 0 — `?? 0` on a failed read is the
        // fabricated-number shape (CLAUDE.md), and the client treats a numeric
        // total as a fact about the wallet (2026-09-06).
        if (res.error) { console.log("[collection-moments] total_fmv error:", res.error.message); return null }
        return res.data ?? null
      })
      .catch(function () { return null })

    // ⚠ STARTED HERE, NOT AT ITS USE SITE, and that is the whole point. The
    // comment at the use site said "Fire get_acquisition_stats in parallel
    // (non-blocking)" while the code `await`ed it AFTER `await totalFmvPromise`
    // — fully sequential. `get_acquisition_stats` measured **6,593 ms mean over
    // 15 calls** in the 71 min to 2026-08-30 05:00Z (pg_stat_statements diffed
    // against the 03:50Z snapshot, so post- not pre-fix), which was being added
    // to a route the same night's work had just brought to ~2 s.
    //
    // Kicking it off alongside the total-FMV read makes the comment true: the
    // two RPCs and the row-shaping now overlap instead of queueing. Errors are
    // still swallowed to null — this panel is decoration, and `acquisitionStats`
    // is rendered only when it is non-null with `total_count > 0`, so a failure
    // hides the panel rather than publishing a zeroed one.
    const acqParams: Record<string, any> = { p_wallet: wallet }
    if (collectionId) acqParams.p_collection_id = collectionId
    const acquisitionStatsPromise = !wantTotals ? Promise.resolve(null) : (supabaseAdmin as any)
      .rpc("get_acquisition_stats", acqParams)
      .then(function (res: any) { return res.error ? null : res.data })
      .catch(function (err: unknown) {
        console.log("[collection-moments] acquisition-stats lookup failed:", err instanceof Error ? err.message : String(err))
        return null
      })

    // Single SQL call: joins wallet_moments_cache → editions → fmv_snapshots,
    // sorts by real FMV BEFORE pagination, returns one page + total count.
    const rpcParams: Record<string, any> = {
      p_wallet: wallet,
      p_sort_by: sortBy,
      p_limit: limit,
      p_offset: offset,
      p_player: playerFilter || null,
      p_series: seriesFilter !== null && !isNaN(seriesFilter) ? seriesFilter : null,
      p_tier: tierFilter || null,
    }
    if (collectionId) rpcParams.p_collection_id = collectionId

    const pageDb = supabaseAdmin as any
    const { data, error: rpcError } = await (candyProperty
      ? pageDb.rpc("get_candy_wallet_cards_for_property", {
          p_wallet: wallet, p_property: candyProperty, p_sort_by: sortBy, p_limit: limit, p_offset: offset,
          p_player: playerFilter || null,
          p_tier: tierFilter || null,
        })
      : pageDb.rpc("get_wallet_moments_with_fmv", rpcParams))

    if (rpcError) {
      console.error("[collection-moments] RPC error:", JSON.stringify(rpcError))
      return NextResponse.json({ error: "Database query failed" }, { status: 500 })
    }

    // PostgREST wraps RETURNS json in an array — unwrap if needed
    const rpcResult = (Array.isArray(data) ? data[0] : data) as { moments: any[]; total_count: number } | null
    const rawMoments: any[] = rpcResult?.moments ?? []
    const totalCount = Number(rpcResult?.total_count ?? 0)


    // Add thumbnail URLs: prefer RPC thumbnail_url, fall back to edition_key construction, then moment media URL
    //
    // ⛔ 2026-09-27 — the two fallbacks below build TOP SHOT asset URLs, so they
    // run only for Top Shot (or an unscoped read). A moment_id is unique only
    // within a collection (CLAUDE.md), so on any other collection's tab the
    // `assets.nbatopshot.com/media/<id>` fallback is a different NFT's art — or
    // a 404 — shown as this one's. No thumbnail is the honest answer there.
    const isTopShotScope = !collectionSlug || collectionSlug === "nba-top-shot"
    const isPinnacle = collectionSlug === "disney-pinnacle"
    const moments = rawMoments.map(function (row: any) {
      let thumbnailUrl: string | null = row.thumbnail_url ?? null
      if (!thumbnailUrl && isTopShotScope) {
        const ek = row.edition_key as string | null
        if (ek) {
          const parts = ek.split(":")
          if (parts.length === 2) {
            thumbnailUrl = "https://assets.nbatopshot.com/resize/editions/" + parts[0] + "_" + parts[1] + "/play" + parts[1] + "_capture_Hero_Black_2880_2880_default.jpg?width=100&quality=80"
          }
        }
      }
      // Final fallback: moment flow ID media URL (reliable for all Top Shot moments)
      if (!thumbnailUrl && isTopShotScope && row.moment_id) {
        thumbnailUrl = "https://assets.nbatopshot.com/media/" + row.moment_id + "?width=256"
      }
      return {
        moment_id: row.moment_id,
        edition_key: row.edition_key ?? null,
        serial_number: row.serial_number != null ? Number(row.serial_number) : null,
        fmv_usd: row.fmv_usd != null ? Number(row.fmv_usd) : null,
        confidence: row.confidence ?? null,
        low_ask: row.low_ask != null ? Number(row.low_ask) : null,
        player_name: row.player_name ?? null,
        set_name: row.set_name ?? null,
        team_name: row.team_name ?? null,
        tier: row.tier ?? null,
        series_number: row.series_number != null ? Number(row.series_number) : null,
        circulation_count: row.circulation_count != null ? Number(row.circulation_count) : null,
        thumbnail_url: thumbnailUrl,
        acquired_at: row.acquired_at ?? null,
        last_seen_at: row.last_seen_at ?? null,
        buy_price: row.buy_price != null ? Number(row.buy_price) : null,
        acquisition_method: row.acquisition_method ?? null,
        acquisition_source: row.acquisition_source ?? null,
        acquisition_confidence: row.acquisition_confidence ?? null,
        loan_principal: row.loan_principal != null ? Number(row.loan_principal) : null,
        source_address: row.source_address ?? null,
        // ⛔ NOT `row.is_locked === true`, which collapses "never checked"
        // into "not locked". `lock_known` comes from the source's own
        // check timestamp (register #112); without it the lock is UNKNOWN
        // and must reach the client as null so it renders as such.
        is_locked: row.lock_known === true ? row.is_locked === true : null,
        lock_known: row.lock_known === true,
        // Phase 2 serial-adjusted FMV (additive #1/perfect-mint premium estimate).
        serial_fmv: row.serial_fmv ?? null,
        // Cleaned 30d price band {low,high,n} — only present for high-volume
        // LOW/MEDIUM editions (the cohort whose bare "LOW" reads as wrong).
        price_band_30d: row.price_band_30d ?? null,
        // Disney Pinnacle: the exact `pinnacle_catalog` render the pin's own
        // page is keyed on. Null on every other collection.
        render_id: row.render_id ?? null,
        // Disney Pinnacle only, filled below: true / false / null ("cannot say").
        is_serialised: null as boolean | null,
      }
    })

    // Disney Pinnacle: most editions carry no serial numbers at all (Open /
    // Open Event / Starter), and a bare "#-" reads as data we failed to index.
    // Same keyed lookup /api/pinnacle-wallet makes; fails soft to null.
    if (isPinnacle && moments.length > 0) {
      // #1 / perfect serial premium (2026-09-27): the same SerialFmvData shape the
      // shared table's badge renders for every collection, from Pinnacle's own
      // render-keyed model (get_wallet_moments_with_fmv has no Pinnacle model —
      // Pinnacle has no `editions` rows). A failed multiplier read claims no
      // premium: the badge is simply absent.
      const multRes = await loggedBoundedRead(
        (supabaseAdmin as any).from("pinnacle_serial_fmv_multipliers").select("band, multiplier, is_reliable"),
        "api/collection-moments/pinnacle_serial_fmv_multipliers",
      )
      const serialMults = toMultiplierMap(multRes.error ? null : multRes.data)
      for (const m of moments as any[]) {
        const est = pinnacleSerialFmv(m.serial_number, m.circulation_count, m.fmv_usd, serialMults, {
          applyMinMintGuard: true,
          baseConfidence: m.confidence ?? null,
        })
        m.serial_fmv = pinnacleSerialFmvData(est)
      }
      const editionTypes = await fetchEditionTypes(
        Array.from(new Set(moments.map(function (m: any) { return m.edition_key as string | null }).filter(Boolean))) as string[],
        "api/collection-moments",
      )
      for (const m of moments) {
        m.is_serialised = m.edition_key ? isSerialisedEditionType(editionTypes.get(m.edition_key) ?? null) : null
      }
    }

    // GQL fallback for moments in current page missing player_name
    // (Top Shot's GraphQL — so Top Shot / unscoped reads only; another
    // collection's edition key means nothing there.)
    const missingByEditionKey = new Map<string, number[]>()
    for (let i = 0; i < (isTopShotScope ? moments.length : 0); i++) {
      const m = moments[i]
      if (!m.player_name && m.moment_id) {
        const key = m.edition_key ?? m.moment_id
        if (!missingByEditionKey.has(key)) {
          missingByEditionKey.set(key, [])
        }
        missingByEditionKey.get(key)!.push(i)
      }
    }

    if (missingByEditionKey.size > 0) {
      console.log("[collection-moments] GQL fallback needed for " + missingByEditionKey.size + " edition keys")
      const gqlCache = new Map<string, { player_name: string | null; set_name: string | null; tier: string | null }>()

      const entries = [...missingByEditionKey.entries()]
      const BATCH = 10
      for (let i = 0; i < entries.length; i += BATCH) {
        // ⚠ ONE guard, checked at the TOP OF EVERY BATCH — including the first,
        // which is why there is no separate pre-loop check. An earlier version
        // had both; mutation testing killed the pre-loop one (removing it changed
        // nothing, because this check already fires at i === 0), and a branch no
        // test can kill is a branch that will rot. The per-batch position is the
        // load-bearing part: a 200-row page needs several batches, and without
        // re-checking, a request that learns on batch 1 that the host is dead
        // still pays the full 6 s wall for every remaining batch.
        if (isUpstreamDown(TOPSHOT_GQL_HOST, GQL_CIRCUIT_COOLDOWN_MS)) {
          console.log(
            "[collection-moments] GQL fallback " + (i === 0 ? "SKIPPED" : "ABANDONED after " + i) +
            "/" + entries.length + " edition keys — " + TOPSHOT_GQL_HOST +
            " failed within the last " + GQL_CIRCUIT_COOLDOWN_MS / 1000 + "s on this instance",
          )
          break
        }
        const batch = entries.slice(i, i + BATCH)
        const promises = batch.map(function ([editionKey, indices]) {
          const momentId = moments[indices[0]].moment_id
          return fetchMomentMetaFromGql(momentId).then(function (result) {
            return { editionKey, result }
          })
        })
        const results = await Promise.all(promises)
        for (const { editionKey, result } of results) {
          if (result) {
            gqlCache.set(editionKey, result)
          }
        }
      }

      let gqlHits = 0
      for (const [editionKey, indices] of missingByEditionKey.entries()) {
        const gqlData = gqlCache.get(editionKey)
        if (!gqlData) continue
        gqlHits++
        for (const idx of indices) {
          if (gqlData.player_name) moments[idx].player_name = gqlData.player_name
          if (gqlData.set_name) moments[idx].set_name = gqlData.set_name
          if (gqlData.tier && !moments[idx].tier) moments[idx].tier = gqlData.tier
        }
      }
      console.log("[collection-moments] GQL fallback resolved " + gqlHits + "/" + missingByEditionKey.size + " edition keys")
    }

    const totalFmv = await totalFmvPromise

    // Awaited here; the RPC was DISPATCHED far above, alongside the total-FMV
    // read, so by this point it has been running for the whole row-shaping pass.
    let acquisitionStats: {
      pack_pull_count: number
      marketplace_count: number
      challenge_reward_count: number
      gift_count: number
      trade_count: number
      total_count: number
      locked_count: number
      total_spent: number
    } | null = null
    try {
      const acqRaw = await acquisitionStatsPromise
      if (acqRaw) {
        const result = (Array.isArray(acqRaw) ? acqRaw[0] : acqRaw) as { breakdown?: Array<{ method: string; count: number; total_spent?: number }>; total_moments?: number; total_spent?: number; locked_count?: number }
        const counts = bucketAcquisitionCounts(result?.breakdown)
        acquisitionStats = {
          pack_pull_count: counts.pack_pull,
          marketplace_count: counts.marketplace,
          challenge_reward_count: counts.challenge_reward,
          gift_count: counts.gift,
          trade_count: counts.trade,
          total_count: Number(result?.total_moments ?? 0),
          locked_count: Number(result?.locked_count ?? 0),
          total_spent: Number(result?.total_spent ?? 0),
        }
      }
    } catch (err) {
      console.log("[collection-moments] acquisition-stats lookup failed:", err instanceof Error ? err.message : String(err))
    }

    return NextResponse.json({
      moments,
      total_count: totalCount,
      total_fmv: totalFmv === null ? null : Number(totalFmv),
      page,
      limit,
      total_pages: Math.ceil(totalCount / limit),
      wallet,
      acquisitionStats,
    }, {
      // Short private cache so a background prewarm (WarmupContext) makes the
      // logged-in user's own collection load land a browser-cache HIT on nav.
      headers: { "Cache-Control": "private, max-age=30, stale-while-revalidate=60" },
    })
  } catch (err) {
    console.log("[collection-moments] error:", err instanceof Error ? err.message : String(err))
    // 2026-09-04: an unresolvable username is the reader's input, not our
    // outage — the fixed 400 copy (never a 500 "Internal server error" that
    // reads as "the site is broken"), the same contract the sibling wallet
    // routes already publish.
    if (isUnresolvedIdentifierError(err)) return unresolvedIdentifierResponse()
    if (err instanceof Error && err.name === "UsernameLookupUnavailable") {
      // Honest and actionable: we could not ASK, so we do not know. The wallet
      // address always works (no lookup involved).
      return NextResponse.json(
        { error: "Top Shot's username lookup is unavailable right now. Try the wallet address (0x…) instead.", code: "upstream_unavailable", retryable: true },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      )
    }
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
