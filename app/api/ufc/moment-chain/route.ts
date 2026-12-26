// app/api/ufc/moment-chain/route.ts
//
// GET ?edition=<editions.id>&serial=<n> → where ONE UFC Strike Moment lives now (2026-11-26, Trevor: "we
// give them a Flow or Aptos tag to identify where that asset lives").
//
// Migrating burned the Flow Moment and minted the same edition + serial on Aptos (serials survived the
// burn-and-mint), so the Aptos indexer is authoritative for whether a given serial exists on Aptos:
//   - found         → { chain: "aptos", token_data_id, rarible_url, explorer_url, held_by_ufc }
//   - not found     → { chain: "flow" }   (the edition IS mapped to Aptos and that serial was never minted there)
//   - edition not mapped to any Aptos collection → { chain: null }   (cannot say — never "flow")
//   - a failed read → 5xx                                              (never a chain claim)
// 2026-12-24: answered from RPC's own copy first (get_ufc_moment_chain over ufc_aptos_census, which the change feed
// keeps minutes old). The chain's indexer is asked only when that copy says it is not current, or cannot be read:
// production has no Aptos key, and the anonymous limit cost visitors the answer.
// The Aptos owner is NOT returned: on a Flow Moment's page it would publish the Flow→Aptos owner link that
// RPC keeps internal (claude/ufc-reopen-on-aptos-plan-2026-11-16.md). `held_by_ufc` names only UFC Strike's
// own account, the one that mints.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
// The own-copy read falls through to the indexer when it fails; nothing logged that (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead } from "@/lib/api/logged-bounded-read"
import { UFC_APTOS_KNOWN_WALLETS, raribleAptosCollectionUrl } from "@/lib/ufc-aptos"

export const dynamic = "force-dynamic"
export const maxDuration = 30

const APTOS_INDEXER = "https://api.mainnet.aptoslabs.com/v1/graphql"
const Q = `query($c:[String!],$p:jsonb){current_token_ownerships_v2(where:{amount:{_gt:"0"},current_token_data:{collection_id:{_in:$c},token_properties:{_contains:$p}}},limit:2){owner_address token_data_id current_token_data{collection_id}}}`
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type OwnCopy = { mapped?: unknown; current?: unknown; token_data_id?: unknown; aptos_collection_id?: unknown; ufc_wallet?: unknown }

function aptosAnswer(tokenDataId: string, collectionId: string | null, holder: string) {
  const owner = holder.toLowerCase()
  return NextResponse.json(
    {
      chain: "aptos",
      token_data_id: tokenDataId,
      rarible_url: raribleAptosCollectionUrl(collectionId),
      explorer_url: `https://explorer.aptoslabs.com/token/${tokenDataId}?network=mainnet`,
      held_by_ufc: Object.prototype.hasOwnProperty.call(UFC_APTOS_KNOWN_WALLETS, owner) ? UFC_APTOS_KNOWN_WALLETS[owner] : null,
    },
    { headers: { "Cache-Control": "public, s-maxage=300" } },
  )
}

/** The answer from RPC's own copy, or null when that copy cannot answer (not current, unmapped, failed read). */
async function fromOwnCopy(edition: string, serial: number): Promise<NextResponse | null> {
  try {
    const { data, error } = await loggedBoundedRead(
      supabaseAdmin.rpc("get_ufc_moment_chain", { p_edition_id: edition, p_serial: serial }),
      "api/ufc/moment-chain/get_ufc_moment_chain",
    )
    const c = (error ? null : data) as OwnCopy | null
    if (!c || c.current !== true || c.mapped !== true) return null
    if (typeof c.token_data_id !== "string") {
      return NextResponse.json({ chain: "flow" }, { headers: { "Cache-Control": "public, s-maxage=300" } })
    }
    return aptosAnswer(c.token_data_id, typeof c.aptos_collection_id === "string" ? c.aptos_collection_id : null, typeof c.ufc_wallet === "string" ? c.ufc_wallet : "")
  } catch {
    return null
  }
}

export async function GET(req: NextRequest) {
  const edition = req.nextUrl.searchParams.get("edition") ?? ""
  const serial = Number(req.nextUrl.searchParams.get("serial"))
  if (!UUID.test(edition) || !Number.isInteger(serial) || serial <= 0) {
    return NextResponse.json({ error: "edition (uuid) and serial (positive integer) are required" }, { status: 400 })
  }
  try {
    const own = await fromOwnCopy(edition, serial)
    if (own) return own
    const { data, error } = await boundedRead(
      supabaseAdmin.from("ufc_aptos_collections").select("aptos_collection_id").eq("edition_id", edition).order("aptos_collection_id"),
      "api/ufc/moment-chain/ufc_aptos_collections",
    )
    if (error) return apiErrorResponse(error, "api/ufc/moment-chain", "Couldn't check where this Moment lives.")
    const collections = ((data ?? []) as Array<{ aptos_collection_id: string | null }>).map((r) => r.aptos_collection_id).filter((x): x is string => !!x)
    if (collections.length === 0) return NextResponse.json({ chain: null }, { headers: { "Cache-Control": "public, s-maxage=300" } })

    const key = process.env.APTOS_API_KEY
    // 2026-12-13: production has no APTOS_API_KEY (the GitHub ingest has one as a repo secret), so
    // this runs on the indexer's anonymous rate limit: 7 visitors got "aptos indexer 429" in the 12 h
    // to 7:30 AM PT. One retry after 400 ms on a 429 or 5xx; anything else, or a second failure, is
    // still the honest error below. Both attempts share the one 10 s bound.
    const signal = AbortSignal.timeout(10_000)
    const ask = () =>
      fetch(APTOS_INDEXER, {
        method: "POST",
        headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ query: Q, variables: { c: collections, p: { "Serial Number": String(serial) } } }),
        signal,
        cache: "no-store",
      })
    let res = await ask()
    if (res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, 400))
      res = await ask()
    }
    if (!res.ok) throw new Error(`aptos indexer ${res.status}`)
    const j = (await res.json()) as { data?: { current_token_ownerships_v2?: Array<{ owner_address: string; token_data_id: string; current_token_data?: { collection_id?: string } }> }; errors?: unknown }
    const rows = j.data?.current_token_ownerships_v2
    if (j.errors || !rows) throw new Error("aptos indexer error")
    if (rows.length === 0) return NextResponse.json({ chain: "flow" }, { headers: { "Cache-Control": "public, s-maxage=300" } })
    const t = rows[0]
    return aptosAnswer(t.token_data_id, t.current_token_data?.collection_id ?? collections[0], t.owner_address ?? "")
  } catch (err) {
    return apiErrorResponse(err, "api/ufc/moment-chain", "Couldn't check where this Moment lives.")
  }
}
