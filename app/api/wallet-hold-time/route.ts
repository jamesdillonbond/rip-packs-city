// app/api/wallet-hold-time/route.ts
//
// GET /api/wallet-hold-time?wallet=0x...|username&collection=<slug>
// Buckets a wallet's TopShot acquisitions by hold time. Non-TopShot returns
// an empty payload with reason='acquisition_data_unavailable' (200, not 404)
// so the consuming card can hide gracefully.

import { NextRequest, NextResponse } from "next/server"
import { apiErrorResponse } from "@/lib/api-error";
import { boundedRead } from "@/lib/api/bounded-read";
import { supabaseAdmin } from "@/lib/supabase"
import { COLLECTION_UUID_BY_SLUG } from "@/lib/collections"
import { isCadenceAddress, isSolanaAddress, normalizeAddress } from "@/lib/address"
import { resolveToFlowAddress, UsernameLookupUnavailableError, usernameLookupUnavailableResponse } from "@/lib/chains/flow/flow-resolve"
import { ownLookup } from "@/lib/safe-lookup"

const TOPSHOT_UUID = "95f28a17-224a-4025-96ad-adf8a4c63bfd"

const BUCKET_ORDER = ["0-30d", "30-90d", "90-180d", "180-365d", "365d+"] as const
type Bucket = (typeof BUCKET_ORDER)[number]

async function resolveWallet(input: string): Promise<string> {
  const t = input.trim()
  // On-chain addresses pass through, normalised per chain (Flow hex folds, a
  // Candy base58 key stays verbatim), so a Candy wallet reaches the honest
  // "unavailable for this collection" answer below instead of failing in the
  // Top Shot username lookup.
  if (isCadenceAddress(t) || isSolanaAddress(t)) return normalizeAddress(t)
  // 2026-09-29: the shared ladder (cache → live Atlas → Top Shot GQL). The local
  // copy went cache → the dead Top Shot host only, so a username not already
  // cached could never resolve here. A miss throws "Could not resolve …"; a
  // failure to look throws UsernameLookupUnavailableError (answered 503).
  return resolveToFlowAddress(t)
}


export async function GET(req: NextRequest) {
  try {
    const walletInput = req.nextUrl.searchParams.get("wallet")
    if (!walletInput) return NextResponse.json({ error: "wallet required" }, { status: 400 })

    const collectionSlug = req.nextUrl.searchParams.get("collection")?.trim() || ""
    const collectionUuid = ownLookup(COLLECTION_UUID_BY_SLUG, collectionSlug)
    if (!collectionUuid) {
      return NextResponse.json({ error: `unknown collection: ${collectionSlug}` }, { status: 400 })
    }

    const wallet = await resolveWallet(walletInput)

    if (collectionUuid !== TOPSHOT_UUID) {
      return NextResponse.json(
        { wallet, collection: collectionSlug, rows: [], reason: "acquisition_data_unavailable" },
        { headers: { "Cache-Control": "public, max-age=300, stale-while-revalidate=600" } }
      )
    }

    // 2026-12-02: ONE aggregate (get_wallet_hold_time_buckets, 20261203022119) in place of paging
    // moment_acquisitions 1,000 rows at a time (ORDER BY id + OFFSET, up to 50 sequential reads) just
    // to count them into five buckets — 17 reads on a 16k-row wallet hit the 8 s bound (6:20 PM PT
    // 12-02); the aggregate is ~18 ms. Bucket edges are the SQL function's, pinned in
    // supabase/tests/get_wallet_hold_time_buckets.sql. ⚠ `throw error` keeps the read's code, so a
    // timeout answers a retryable 503 — it was rethrown as `new Error(message)` and answered 500.
    const { data, error } = await boundedRead(
      (supabaseAdmin as any).rpc("get_wallet_hold_time_buckets", { p_wallet: wallet, p_collection_id: TOPSHOT_UUID }),
      "api/wallet-hold-time/get_wallet_hold_time_buckets",
    )
    if (error) throw error
    const d = (data ?? null) as Record<string, unknown> | null
    const KEYS: Record<Bucket, string> = { "0-30d": "b0_30", "30-90d": "b30_90", "90-180d": "b90_180", "180-365d": "b180_365", "365d+": "b365" }
    const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN)
    const total = num(d?.total)
    const counts = {} as Record<Bucket, number>
    for (const b of BUCKET_ORDER) counts[b] = num(d?.[KEYS[b]])
    // An unreadable payload is a failed read, never a wallet with no acquisitions.
    if (!Number.isFinite(total) || BUCKET_ORDER.some((b) => !Number.isFinite(counts[b]))) {
      throw new Error("get_wallet_hold_time_buckets returned an unexpected shape")
    }

    const buckets = BUCKET_ORDER.map((b) => ({ bucket: b, count: counts[b] }))

    console.log("[wallet-hold-time]", wallet, collectionSlug, total)

    return NextResponse.json(
      { wallet, collection: collectionSlug, total, buckets },
      { headers: { "Cache-Control": "public, max-age=300, stale-while-revalidate=600" } }
    )
  } catch (err) {
    console.log("[wallet-hold-time] error:", err instanceof Error ? err.message : String(err))
    if (err instanceof UsernameLookupUnavailableError) return usernameLookupUnavailableResponse();
    return apiErrorResponse(err, "api/wallet-hold-time");
  }
}
