// app/api/public/wallet-collections/route.ts
//
// GET ?wallet=<Flow address> → which published Flow collections RPC has holdings
// for, by slug. Backs the pointer under an EMPTY binder: a wallet with no Golazos
// but 900 Top Shot Moments used to get "No moments found" and nowhere to go.
//
// ⚠ This is what RPC has READ, not what the wallet owns: a collection missing from
// the list may simply never have been walked. The caller may say "holds X", never
// "holds nothing else". A failed probe fails the whole answer (503) — a partial
// list would be indistinguishable from a complete one.
//
// Existence probes (one row each, on the (wallet_address, collection_id) index),
// never counts: a whale's cache holds 100k+ rows.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { normalizeFlowAddressStrict } from "@/lib/address"
import { getCollectionUuid, publishedCollections } from "@/lib/collections"

export const dynamic = "force-dynamic"

export async function GET(req: NextRequest) {
  const wallet = normalizeFlowAddressStrict(req.nextUrl.searchParams.get("wallet")?.trim() ?? "")
  if (!wallet) {
    return NextResponse.json({ error: "wallet must be a Flow address" }, { status: 400 })
  }
  const client: any = supabaseAdmin
  try {
    const held = await Promise.all(
      publishedCollections()
        .filter((c) => c.dbChain === "flow")
        .map(async (c) => {
          const uuid = getCollectionUuid(c.id)
          if (!uuid) return null
          const { data, error } = await boundedRead<any>(
            client
              .from("wallet_moments_cache")
              .select("collection_id")
              .eq("wallet_address", wallet)
              .eq("collection_id", uuid)
              .limit(1),
            `api/public/wallet-collections/${c.id}`,
          )
          if (error) throw error
          return Array.isArray(data) && data.length > 0 ? c.id : null
        }),
    )
    const collections = held.filter((id): id is string => id !== null)
    return NextResponse.json(
      { wallet, collections },
      {
        headers: {
          // An empty list is often a wallet whose first read is still running, so it is never pinned.
          "Cache-Control": collections.length > 0 ? "public, s-maxage=300, stale-while-revalidate=3600" : "no-store",
        },
      },
    )
  } catch (e) {
    return apiErrorResponse(e, "api/public/wallet-collections")
  }
}
