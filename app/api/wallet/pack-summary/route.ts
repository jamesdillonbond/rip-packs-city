// app/api/wallet/pack-summary/route.ts
//
// GET /api/wallet/pack-summary?wallet=<addr>
//
// Auth: requires a Supabase user session; verifies the requested wallet
// is SAVED on the user's account (saved_wallets; verification no longer gates — 09-06, #59).
//
// Wraps get_wallet_pack_summary(p_wallet text) which returns jsonb with
// { totals, by_currency, by_collection, note, wallet, computed_at }.

import { normalizeAddress } from "@/lib/address"
import { NextRequest, NextResponse, after } from "next/server"
import { apiErrorResponse } from "@/lib/api-error";
import { boundedRead } from "@/lib/api/bounded-read";
import { supabaseAdmin } from "@/lib/supabase"
import { requireUser } from "@/lib/auth/supabase-server"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb: any = supabaseAdmin

// #228 lever (b′) for this route, 2026-11-10 — the one /api/wallet-summary and /api/collection-snapshot took.
// Two `RPC_READ_TIMEOUT` at the 8 s default (latest 11:49 AM PT 11-10, pack-summary and pack-history
// together for one reader). pg_stat_statements holds PostgREST calls of `get_wallet_pack_summary` up to
// 14.9 s (120 calls since 08-12, mean 2.2 s) that COMPLETED after this route had already answered 503 —
// boundedRead abandons the wait, not the query — so the 8 s bound turned a slow success into an error.
// 20 s sits under the service_role 30 s statement_timeout and this route's maxDuration, so a read that is
// genuinely stuck is still reported by us as a retryable 503. Callers (PackHistoryClient, WalletPacksView)
// carry no deadline of their own.
export const PACK_SUMMARY_READ_BUDGET_MS = 20_000
export const maxDuration = 30
// 2026-12-22: how long the live read gets when a last good copy can stand in for it (the pack-history rule: a warm
// read takes well under a second, and past 3 s a cold one takes far longer, so waiting only delays the copy).
export const PACK_SUMMARY_READ_BUDGET_WITH_COPY_MS = 3_000

type SummaryCopy = { result: Record<string, unknown>; computed_at: string; age_seconds: number }

export async function GET(req: NextRequest) {
  let user
  try {
    user = await requireUser()
  } catch (res) {
    return res as Response
  }

  // normalizeAddress, never a bare fold: a saved Candy (Solana) key is base58 and
  // case-sensitive, so a folded copy matches no saved_wallets row and reads as
  // "wallet not saved on this account". Hex is folded exactly as before.
  const wallet = normalizeAddress(req.nextUrl.searchParams.get("wallet") ?? "")
  if (!wallet) {
    return NextResponse.json({ error: "wallet required" }, { status: 400 })
  }

  // Wallet ownership check: the requested wallet must appear in the caller's
  // saved_wallets. We collapse across collections so a wallet saved under any
  // collection unlocks history reads.
  // 2026-09-06 (Trevor delegated the decision): the gate is "SAVED on this
  // account", no longer "VERIFIED". Verification-by-listing has had no live data
  // source since ~08-28 (public-api.nbatopshot.com is gone), so 0 wallets could
  // verify and this route was unreachable for every new user — while everything
  // it returns is public on-chain data. Ownership of the READ still requires the
  // wallet to be on the caller's account. known-issues #59.
  const { data: matches, error: lookupErr } = await boundedRead(sb
    .from("saved_wallets")
    .select("wallet_addr, verified_at")
    .eq("user_id", user.id)
    .eq("wallet_addr", wallet)
    .limit(1), "api/wallet/pack-summary/saved_wallets")

  if (lookupErr) {
    console.error("[wallet/pack-summary] verify lookup", lookupErr.message)
    return apiErrorResponse(lookupErr, "api/wallet/pack-summary");
  }
  if (!matches || matches.length === 0) {
    return NextResponse.json(
      { error: "wallet not saved on this account" },
      { status: 403 },
    )
  }

  // The last good summary: it stands in for a slow or failed live read, labelled with its time and `stale: true`,
  // and never replaces a live read that worked. A failed copy read just leaves the live read its full budget.
  let copy: SummaryCopy | null = null
  try {
    const { data: g, error: gErr } = await boundedRead(sb.rpc("read_wallet_pack_summary_last_good", { p_wallet: wallet }),
      "api/wallet/pack-summary/read_wallet_pack_summary_last_good", 3_000)
    if (gErr) console.error("[wallet/pack-summary] last good read", gErr.message)
    else if (g && typeof g === "object" && g.result) copy = g
  } catch (err) {
    console.error("[wallet/pack-summary] last good read threw", err instanceof Error ? err.message : String(err))
  }

  const saveLastGood = async (result: unknown) => {
    try {
      const { error: saveErr } = await sb.rpc("save_wallet_pack_summary_last_good", { p_wallet: wallet, p_result: result })
      if (saveErr) console.error("[wallet/pack-summary] last good save", saveErr.message)
    } catch (err) {
      console.error("[wallet/pack-summary] last good save threw", err instanceof Error ? err.message : String(err))
    }
  }

  try {
    // One promise, awaited twice below: the supabase builder sends a new request on every await.
    const live = Promise.resolve(sb.rpc("get_wallet_pack_summary", { p_wallet: wallet }))
    const { data, error } = await boundedRead(live, "api/wallet/pack-summary/get_wallet_pack_summary",
      copy ? PACK_SUMMARY_READ_BUDGET_WITH_COPY_MS : PACK_SUMMARY_READ_BUDGET_MS)
    if (error) {
      console.error("[wallet/pack-summary]", error.message)
      if (copy) {
        after(async () => {
          try {
            const late = await boundedRead(live, "api/wallet/pack-summary/get_wallet_pack_summary (after the copy)", PACK_SUMMARY_READ_BUDGET_MS)
            if (late.error) console.error("[wallet/pack-summary] live read after the copy", late.error.message)
            else if (late.data && typeof late.data === "object") await saveLastGood(late.data)
          } catch (err) {
            console.error("[wallet/pack-summary] live read after the copy threw", err instanceof Error ? err.message : String(err))
          }
        })
        return NextResponse.json(
          { ...copy.result, cache: { computed_at: copy.computed_at, age_seconds: copy.age_seconds, stale: true } },
          { headers: { "Cache-Control": "no-cache, no-store, must-revalidate" } },
        )
      }
      return apiErrorResponse(error, "api/wallet/pack-summary");
    }
    if (data && typeof data === "object") after(() => saveLastGood(data))
    return NextResponse.json(data ?? {}, {
      headers: { "Cache-Control": "no-cache, no-store, must-revalidate" },
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error("[wallet/pack-summary] unexpected", msg)
    return apiErrorResponse(err, "api/wallet/pack-summary");
  }
}
