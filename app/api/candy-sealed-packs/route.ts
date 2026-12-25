// app/api/candy-sealed-packs/route.ts
//
// GET /api/candy-sealed-packs?wallet=<solana wallet> (2026-12-24) — the sealed Candy packs a wallet holds, by product,
// with each pack's lowest confirmed ask. Public on-chain holdings, the same class the Binder shows. GET-only, no
// session. ⛔ A Solana key is case-sensitive and un-prefixed: validated and passed through untouched; a non-Solana
// address is refused (400), never answered with an empty list. A failed read is an error, never "holds none".

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { isValidAddressForChain } from "@/lib/address"
import { readCandyPackValues } from "@/lib/candy/pack-pull-server"
import { toWalletSealedPacks, withPackValues } from "@/lib/candy/wallet-sealed-packs"

export const dynamic = "force-dynamic"

const TAG = "api/candy-sealed-packs"
const FAIL = "Sealed packs are unavailable right now."

export async function GET(req: NextRequest) {
  const wallet = (req.nextUrl.searchParams.get("wallet") ?? "").trim()
  if (!isValidAddressForChain(wallet, "solana")) {
    return NextResponse.json({ error: "Candy lives on Solana — enter a Solana wallet address.", code: "bad_request", retryable: false }, { status: 400 })
  }
  try {
    const db = supabaseAdmin as unknown as { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<unknown> }
    const [res, values] = await Promise.all([boundedRead(db.rpc("get_candy_wallet_sealed_packs", { p_wallet: wallet }), TAG), readCandyPackValues()])
    if (res.error) return apiErrorResponse(res.error, TAG, FAIL)
    const packs = toWalletSealedPacks(res.data)
    if (!packs) return apiErrorResponse(new Error("sealed packs returned an unexpected shape"), TAG, FAIL)
    // Short: the Binder reads this right after its live Solana read of the same wallet.
    return NextResponse.json(withPackValues(packs, values), { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" } })
  } catch (e) {
    return apiErrorResponse(e, TAG, FAIL)
  }
}
