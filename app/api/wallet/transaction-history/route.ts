// app/api/wallet/transaction-history/route.ts
//
// GET /api/wallet/transaction-history?wallet=&kind=&limit=&offset=
//
// Unified per-wallet transaction timeline (moments + packs) — pack buys, pack
// opens, moment buys, moment pulls, moment sells in one reverse-chronological
// feed. Wraps the wallet-agnostic SECDEF RPC get_wallet_transaction_history.
//
// Auth: requires a Supabase user session AND that the requested wallet is one
// of the user's saved wallets (verification no longer gates — 09-06, #59) —
// the same ownership gate as /api/wallet/pack-history. This is the dashboard
// (own-wallet) surface; the future any-wallet analytics view should call the
// RPC behind its own appropriately-gated route, not this one.
//
// `kind` accepts all | packs | buys | sells | pulls ("all"/empty → NULL on the
// RPC). Note: "all" emits pack opens (summarized) but NOT individual pulls; the
// "pulls" filter surfaces the per-moment pulls (avoids double-counting opens).
// 2026-09-25: "sells" and "packs" also carry `pack_sell` rows (on-chain seller
// rows plus the Dapper marketplace index, never both for one pack) and "packs"
// carries the marketplace pack buys the on-chain table missed
// (20260925143056) — the SELLS tab used to list 42 moment sells and none of
// the 502 packs the wallet sold.
// 2026-12-30: every sell row carries `cost` (what the wallet paid; lib/wallet/sale-costs.ts). `costs_failed: true`
// means some costs could not be read, so a missing one is not "unknown". `pack_costs=0` skips the pack half.
// 2026-12-31: `summary=1` answers the last 30 days of sales as totals instead (lib/wallet/sale-summary.ts).

import { normalizeAddress } from "@/lib/address"
import { NextRequest, NextResponse } from "next/server"
import { apiErrorResponse } from "@/lib/api-error";
import { boundedRead } from "@/lib/api/bounded-read";
import { supabaseAdmin } from "@/lib/supabase"
import { attachSaleCosts } from "@/lib/wallet/sale-costs"
import { readSaleSummary } from "@/lib/wallet/sale-summary"
import { requireUser } from "@/lib/auth/supabase-server"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb: any = supabaseAdmin

// 2026-12-21: the 8 s default answered Trevor "taking longer than it should" during an IO spell while the query was
// still running (boundedRead abandons the wait, not the query). Same lever as /api/wallet/pack-history: 20 s sits
// at the function's own statement_timeout and under this route's maxDuration.
export const TRANSACTION_HISTORY_READ_BUDGET_MS = 20_000
// The summary's pages of sales share this; the costs take up to 12 s more, inside maxDuration.
const SUMMARY_READ_BUDGET_MS = 16_000
export const maxDuration = 30

const VALID_KINDS = new Set(["packs", "buys", "sells", "pulls"])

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
  const kindRaw = (url.searchParams.get("kind") ?? "").trim().toLowerCase()
  const limitRaw = parseInt(url.searchParams.get("limit") ?? "50", 10)
  const offsetRaw = parseInt(url.searchParams.get("offset") ?? "0", 10)

  if (!wallet) {
    return NextResponse.json({ error: "wallet required" }, { status: 400 })
  }

  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 50
  const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0

  // kind=all/empty → NULL, otherwise must be in the allowlist.
  let kind: string | null = null
  if (kindRaw && kindRaw !== "all") {
    if (!VALID_KINDS.has(kindRaw)) {
      return NextResponse.json({ error: "invalid kind: " + kindRaw }, { status: 400 })
    }
    kind = kindRaw
  }

  // Wallet ownership check (same shape as /api/wallet/pack-history).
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
    .limit(1), "api/wallet/transaction-history/saved_wallets")

  if (lookupErr) {
    console.error("[wallet/transaction-history] verify lookup", lookupErr.message)
    return apiErrorResponse(lookupErr, "api/wallet/transaction-history");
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
      "api/wallet/transaction-history/get_wallet_activity_stamp",
    )
    if (stampErr) return apiErrorResponse(stampErr, "api/wallet/transaction-history")
    return NextResponse.json({ stamp: typeof stamp === "string" ? stamp : null }, {
      headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
    })
  }

  if (url.searchParams.get("summary") === "1") {
    try {
      const summary = await readSaleSummary(sb, wallet, SUMMARY_READ_BUDGET_MS)
      return NextResponse.json({ summary }, { headers: { "Cache-Control": "no-cache, no-store, must-revalidate" } })
    } catch (err) {
      return apiErrorResponse(err, "api/wallet/transaction-history")
    }
  }

  try {
    const { data, error } = await boundedRead(sb.rpc("get_wallet_transaction_history", {
      p_wallet: wallet,
      p_limit: limit,
      p_offset: offset,
      p_kind: kind,
    }), "api/wallet/transaction-history/get_wallet_transaction_history", TRANSACTION_HISTORY_READ_BUDGET_MS)
    if (error) {
      console.error("[wallet/transaction-history]", error.message)
      return apiErrorResponse(error, "api/wallet/transaction-history");
    }
    const events = Array.isArray(data?.events) ? data.events : null
    const costs = events
      ? await attachSaleCosts(sb, wallet, events, { packs: url.searchParams.get("pack_costs") !== "0" })
      : null
    return NextResponse.json(costs ? { ...data, events: costs.events, costs_failed: costs.failed } : data ?? {}, {
      headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error("[wallet/transaction-history] unexpected", msg)
    return apiErrorResponse(err, "api/wallet/transaction-history");
  }
}
