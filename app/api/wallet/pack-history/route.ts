// app/api/wallet/pack-history/route.ts
//
// GET /api/wallet/pack-history?wallet=&collection=&status=&limit=&offset=&q=&tier=&outcome=&sort=
//
// Auth: requires a Supabase user session; verifies the requested wallet
// is SAVED on the user's account (saved_wallets; verification no longer gates — 09-06, #59).
//
// Wraps get_wallet_pack_history(p_wallet, p_collection_slug, p_status,
// p_limit, p_offset). `status` accepts all | ripped | flipped | sold | held |
// transferred | other; "all" or empty maps to NULL on the RPC. `collection` accepts the
// underscore-form DB slug (nba_top_shot, …) or the hyphen-form URL slug
// (nba-top-shot, …); both are normalized via SLUG_TO_DB_SLUG.

import { normalizeAddress } from "@/lib/address"
import { NextRequest, NextResponse, after } from "next/server"
import { apiErrorResponse } from "@/lib/api-error";
import { readOldSaleHeavy } from "@/lib/packs/old-sale-share"
import { packEvAsk } from "@/lib/packs-wallet-view-format"
import { boundedRead } from "@/lib/api/bounded-read";
import { supabaseAdmin } from "@/lib/supabase"
import { requireUser } from "@/lib/auth/supabase-server"
import { SLUG_TO_DB_SLUG } from "@/lib/collections"
import { ownLookup } from "@/lib/safe-lookup"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb: any = supabaseAdmin

// `sold_any` is a VIRTUAL status handled inside get_wallet_pack_history —
// it means status IN ('flipped','sold'), i.e. every "sold on while sealed"
// outcome regardless of whether a matching buy row was attributable to the
// wallet. The Packs "Sold" sub-tab uses it so it can't silently hide flipped
// rows if Dapper's seller attribution improves. 'sold' keeps its exact
// meaning for existing callers (app/dashboard/packs).
/** A sealed pack whose rip EV beats its ask only on old sales says so (2026-12-30, lib/packs/old-sale-share.ts). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function markOldSaleEv(result: any): Promise<any> {
  if (!Array.isArray(result?.packs)) return result
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const above = result.packs.filter((p: any) => p?.status === "held" && (packEvAsk(p) ?? 0) >= 1)
  if (above.length === 0) return result
  const heavy = new Map<string, number>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const slug of new Set<string>(above.map((p: any) => String(p.collection_slug)))) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const read = await readOldSaleHeavy(sb, slug, above.filter((p: any) => p.collection_slug === slug).map((p: any) => p.dist_id))
    for (const [dist, pct] of read) heavy.set(`${slug}|${dist}`, pct)
  }
  if (heavy.size === 0) return result
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { ...result, packs: result.packs.map((p: any) => {
    const pct = p?.status === "held" ? heavy.get(`${p.collection_slug}|${p.dist_id}`) : undefined
    return pct == null ? p : { ...p, ev_old_sale_pct: pct }
  }) }
}

const VALID_STATUSES = new Set(["ripped", "flipped", "sold", "sold_any", "held", "transferred", "other"])

// 2026-11-26 (get_wallet_pack_history v38, Trevor: filters in the binder's Packs section). Applied in the
// RPC BEFORE the page, so total_count, the page and tab_totals agree. An unknown value is a 400 here,
// never silently dropped: a binder that asked for "winners" and got every pack would read as an answer.
export const PACK_HISTORY_SORTS = new Set([
  "recent", "oldest", "value_desc", "value_asc", "cost_desc", "cost_asc", "pl_desc", "pl_asc", "name",
  // v40: opened packs by the pulls still in the wallet, at wallet FMV
  "held_desc", "held_asc",
  // v47: sealed packs by rip EV over the floor ask
  "ev_ask_desc", "ev_ask_asc",
])
export const PACK_HISTORY_OUTCOMES = new Set(["up", "down"])
const MAX_SEARCH_LEN = 80
const TIER_RE = /^[a-z0-9][a-z0-9 _-]{0,29}$/

// #228 lever (b′) for this route, 2026-11-10 — the one /api/wallet-summary and /api/collection-snapshot took.
// Two `RPC_READ_TIMEOUT` at the 8 s default (latest 11:49 AM PT 11-10, pack-summary and pack-history
// together for one reader). pg_stat_statements holds PostgREST calls of `get_wallet_pack_history` up to
// 17.9 s (230 calls since 08-12, mean 2.0 s) that COMPLETED after this route had already answered 503 —
// boundedRead abandons the wait, not the query — so the 8 s bound turned a slow success into an error.
// 20 s sits under the service_role 30 s statement_timeout and this route's maxDuration, so a read that is
// genuinely stuck is still reported by us as a retryable 503. Callers (PackHistoryClient, WalletPacksView)
// carry no deadline of their own.
export const PACK_HISTORY_READ_BUDGET_MS = 20_000
export const maxDuration = 30
// 2026-12-21: how long the live read gets when a last good copy of the same tab can stand in for it.
// 2026-12-22: 3 s, was 8. A warm read takes about 1 s, and past that a cold one takes far longer than 8, so waiting
// only delayed the copy. The live read carries on in after() and saves its result, so the copy is never left behind.
export const PACK_HISTORY_READ_BUDGET_WITH_COPY_MS = 3_000
// A heavy wallet's precomputed first page is served when younger than this (refreshed every 2 h).
export const PACK_HISTORY_CACHE_FRESH_SECONDS = 3 * 60 * 60

export async function GET(req: NextRequest) {
  let user
  try {
    user = await requireUser()
  } catch (res) {
    return res as Response
  }

  const url = req.nextUrl
  // normalizeAddress, never a bare fold: a saved Candy (Solana) key is base58 and
  // case-sensitive, so a folded copy matches no saved_wallets row and reads as
  // "wallet not saved on this account". Hex is folded exactly as before.
  const wallet = normalizeAddress(url.searchParams.get("wallet") ?? "")
  const collectionRaw = (url.searchParams.get("collection") ?? "").trim()
  const statusRaw = (url.searchParams.get("status") ?? "").trim().toLowerCase()
  const limitRaw = parseInt(url.searchParams.get("limit") ?? "50", 10)
  const offsetRaw = parseInt(url.searchParams.get("offset") ?? "0", 10)
  const searchRaw = (url.searchParams.get("q") ?? "").trim()
  const tierRaw = (url.searchParams.get("tier") ?? "").trim().toLowerCase()
  const outcomeRaw = (url.searchParams.get("outcome") ?? "").trim().toLowerCase()
  const sortRaw = (url.searchParams.get("sort") ?? "").trim().toLowerCase()

  if (!wallet) {
    return NextResponse.json({ error: "wallet required" }, { status: 400 })
  }

  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 50
  const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0

  // Normalize collection slug: accept hyphen-form, pass DB-form to RPC.
  let collectionSlug: string | null = null
  if (collectionRaw) {
    if (ownLookup(SLUG_TO_DB_SLUG, collectionRaw)) {
      collectionSlug = ownLookup(SLUG_TO_DB_SLUG, collectionRaw) ?? null
    } else if (Object.values(SLUG_TO_DB_SLUG).includes(collectionRaw)) {
      collectionSlug = collectionRaw
    } else {
      return NextResponse.json({ error: "unknown collection: " + collectionRaw }, { status: 400 })
    }
  }

  // status=all → NULL, otherwise must be in the allowlist.
  let status: string | null = null
  if (statusRaw && statusRaw !== "all") {
    if (!VALID_STATUSES.has(statusRaw)) {
      return NextResponse.json({ error: "invalid status: " + statusRaw }, { status: 400 })
    }
    status = statusRaw
  }

  if (searchRaw.length > MAX_SEARCH_LEN) {
    return NextResponse.json({ error: `q longer than ${MAX_SEARCH_LEN} characters` }, { status: 400 })
  }
  if (tierRaw && !TIER_RE.test(tierRaw)) {
    return NextResponse.json({ error: "invalid tier: " + tierRaw }, { status: 400 })
  }
  if (outcomeRaw && outcomeRaw !== "all" && !PACK_HISTORY_OUTCOMES.has(outcomeRaw)) {
    return NextResponse.json({ error: "invalid outcome: " + outcomeRaw }, { status: 400 })
  }
  if (sortRaw && !PACK_HISTORY_SORTS.has(sortRaw)) {
    return NextResponse.json({ error: "invalid sort: " + sortRaw }, { status: 400 })
  }

  // Wallet ownership check (same shape as /api/wallet/pack-summary).
  // 2026-09-06 (Trevor delegated the decision): the gate is "SAVED on this
  // account", no longer "VERIFIED". Verification-by-listing has had no live data
  // source since ~08-28 (public-api.nbatopshot.com is gone), so 0 wallets could
  // verify and this route was unreachable for every new user — while everything
  // it returns is public on-chain data. Ownership of the READ still requires the
  // wallet to be on the caller's account. known-issues #59.
  const { data: matches, error: lookupErr } = await boundedRead(sb
    .from("saved_wallets")
    .select("wallet_addr")
    .eq("user_id", user.id)
    .eq("wallet_addr", wallet)
    .limit(1), "api/wallet/pack-history/saved_wallets")

  if (lookupErr) {
    console.error("[wallet/pack-history] verify lookup", lookupErr.message)
    return apiErrorResponse(lookupErr, "api/wallet/pack-history");
  }
  if (!matches || matches.length === 0) {
    return NextResponse.json(
      { error: "wallet not saved on this account" },
      { status: 403 },
    )
  }

  // 2026-12-21: `probe=1` answers only "has this wallet's history changed?" for the quiet refresh
  // (lib/hooks/use-quiet-refresh.ts), so the list is re-read when something moved, not every two minutes.
  if (url.searchParams.get("probe") === "1") {
    const { data: stamp, error: stampErr } = await boundedRead(
      sb.rpc("get_wallet_activity_stamp", { p_wallet: wallet }),
      "api/wallet/pack-history/get_wallet_activity_stamp",
    )
    if (stampErr) return apiErrorResponse(stampErr, "api/wallet/pack-history")
    return NextResponse.json({ stamp: typeof stamp === "string" ? stamp : null }, {
      headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
    })
  }

  // 2026-09-18: ask Dapper's pack index for this wallet's holdings in the
  // background. request_wallet_pack_sync is a no-op when a sync completed in
  // the last 12 h or one is in flight; otherwise it dispatches page 1 and the
  // pack-nft-identity lane pages the rest within a tick. The response below
  // is what we hold NOW; `identity_sync` in it says how fresh that is.
  after(async () => {
    try {
      const { error: syncErr } = await sb.rpc("request_wallet_pack_sync", { p_wallet: wallet })
      if (syncErr) console.error("[wallet/pack-history] sync request", syncErr.message)
    } catch (err) {
      console.error("[wallet/pack-history] sync request threw", err instanceof Error ? err.message : String(err))
    }
    // 2026-09-26: and for the list of moments every OPENED pack yielded
    // (searchPackNft.nfts), which prices each rip's pull value. No-op when a
    // walk completed in the last 6 h or one is in flight; the
    // rpc-wallet-pack-pulls-lane pg_cron job collects it within 5 minutes.
    try {
      const { error: pullErr } = await sb.rpc("request_wallet_pack_pulls", { p_wallet: wallet })
      if (pullErr) console.error("[wallet/pack-history] pull request", pullErr.message)
    } catch (err) {
      console.error("[wallet/pack-history] pull request threw", err instanceof Error ? err.message : String(err))
    }
  })

  const rpcArgs = {
    p_wallet: wallet,
    p_collection_slug: collectionSlug,
    p_status: status,
    p_limit: limit,
    p_offset: offset,
    p_search: searchRaw || null,
    p_tier: tierRaw || null,
    p_outcome: outcomeRaw && outcomeRaw !== "all" ? outcomeRaw : null,
    p_sort: sortRaw || null,
  }

  // 2026-12-14 (migration 20261215060000): a HEAVY wallet's first pages (>= 10,000 opened packs -- rigged's
  // Opened tab read 45-117 s against the 20 s budget) are precomputed every 2 h. A fresh copy (< 3 h) is
  // served as is; an older one only when the live read fails. Either way the response says when it was
  // computed (`cache`), never passing it off as live. A failed cache read just falls through to live.
  let cached: { result: Record<string, unknown>; computed_at: string; age_seconds: number } | null = null
  try {
    const { data: c, error: cErr } = await boundedRead(sb.rpc("read_wallet_pack_history_cache", rpcArgs),
      "api/wallet/pack-history/read_wallet_pack_history_cache", 3_000)
    if (cErr) console.error("[wallet/pack-history] cache read", cErr.message)
    else if (c && typeof c === "object" && c.result) cached = c
  } catch (err) {
    console.error("[wallet/pack-history] cache read threw", err instanceof Error ? err.message : String(err))
  }
  if (cached && cached.age_seconds < PACK_HISTORY_CACHE_FRESH_SECONDS) {
    return NextResponse.json(
      { ...cached.result, cache: { computed_at: cached.computed_at, age_seconds: cached.age_seconds, stale: false } },
      { headers: { "Cache-Control": "no-cache, no-store, must-revalidate" } },
    )
  }

  // 2026-12-21: any wallet's unfiltered first page keeps its last good copy (Trevor's "All" view took 27 s against
  // the 20 s budget during an IO spell and rendered only an error). It stands in for a slow or failed live read,
  // labelled with its time and `stale: true`; it is never served in place of a live read that worked.
  const plainFirstPage = offset === 0 && !searchRaw && !tierRaw && !rpcArgs.p_outcome && (!sortRaw || sortRaw === "recent")
  const lastGoodArgs = { p_wallet: wallet, p_collection_slug: collectionSlug, p_status: status, p_limit: limit }
  if (!cached && plainFirstPage) {
    try {
      const { data: g, error: gErr } = await boundedRead(sb.rpc("read_wallet_pack_history_last_good", lastGoodArgs),
        "api/wallet/pack-history/read_wallet_pack_history_last_good", 3_000)
      if (gErr) console.error("[wallet/pack-history] last good read", gErr.message)
      else if (g && typeof g === "object" && g.result) cached = g
    } catch (err) {
      console.error("[wallet/pack-history] last good read threw", err instanceof Error ? err.message : String(err))
    }
  }

  const saveLastGood = async (result: unknown) => {
    try {
      const { error: saveErr } = await sb.rpc("save_wallet_pack_history_last_good", { ...lastGoodArgs, p_result: result })
      if (saveErr) console.error("[wallet/pack-history] last good save", saveErr.message)
    } catch (err) {
      console.error("[wallet/pack-history] last good save threw", err instanceof Error ? err.message : String(err))
    }
  }

  try {
    // One promise, awaited twice below: the supabase builder sends a new request on every await.
    const live = Promise.resolve(sb.rpc("get_wallet_pack_history", rpcArgs))
    const { data, error } = await boundedRead(live,
      "api/wallet/pack-history/get_wallet_pack_history",
      cached ? PACK_HISTORY_READ_BUDGET_WITH_COPY_MS : PACK_HISTORY_READ_BUDGET_MS)
    if (error) {
      console.error("[wallet/pack-history]", error.message)
      if (cached) {
        if (plainFirstPage) {
          after(async () => {
            try {
              const late = await boundedRead(live, "api/wallet/pack-history/get_wallet_pack_history (after the copy)", PACK_HISTORY_READ_BUDGET_MS)
              if (late.error) console.error("[wallet/pack-history] live read after the copy", late.error.message)
              else if (late.data && typeof late.data === "object") await saveLastGood(late.data)
            } catch (err) {
              console.error("[wallet/pack-history] live read after the copy threw", err instanceof Error ? err.message : String(err))
            }
          })
        }
        return NextResponse.json(
          { ...cached.result, cache: { computed_at: cached.computed_at, age_seconds: cached.age_seconds, stale: true } },
          { headers: { "Cache-Control": "no-cache, no-store, must-revalidate" } },
        )
      }
      return apiErrorResponse(error, "api/wallet/pack-history");
    }
    if (plainFirstPage && data && typeof data === "object") after(() => saveLastGood(data))
    return NextResponse.json(await markOldSaleEv(data ?? {}), {
      headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error("[wallet/pack-history] unexpected", msg)
    return apiErrorResponse(err, "api/wallet/pack-history");
  }
}
