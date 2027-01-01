import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { apiErrorResponse, isUnresolvedIdentifierError } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { isWalletAddress } from "@/lib/chains/flow/topshot-username-resolve"
import { resolveToFlowAddress, UsernameLookupUnavailableError, usernameLookupUnavailableResponse } from "@/lib/chains/flow/flow-resolve"
import { isSupportedAddress, isValidAddressForChain } from "@/lib/address"
import { getCollectionByUuid, getCollectionUuid } from "@/lib/collections"
import { isFirstReadInProgress } from "@/lib/wallet-search/first-read"
import { isFarShortOfLastRead, isUnread } from "@/lib/wallet-search/finished-read"

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)

// #228 lever (b′) for this route, 2026-11-10 — the same one /api/collection-snapshot took 11-04.
// 8 `RPC_READ_TIMEOUT` at the 8 s default in 24 h (10:57 AM – 4:29 PM PT 11-09). pg_stat_statements
// holds PostgREST calls of `get_wallet_summary` up to 24.3 s that COMPLETED after this route had
// already answered 503 — boundedRead abandons the wait, not the query — so the 8 s bound turned a slow
// success into an error. Measured on the largest Top Shot wallet (61,617 rows): 25.0 s cold / 1.37 s warm.
// 20 s sits under the service_role 30 s statement_timeout and this route's maxDuration, so a read that is
// genuinely stuck is still reported by us as a retryable 503. Sole caller: the Collection tab's
// client fetch, which carries no deadline of its own.
export const WALLET_SUMMARY_READ_BUDGET_MS = 20_000
export const maxDuration = 30

// ⚠ `get_wallet_summary` takes a Flow ADDRESS. The Collection tab calls this
// route with whatever the reader typed — and the front door tells them to
// "paste a Top Shot username". Measured 2026-09-06 on the founder's own wallet
// (`jamesdillonbond`, 15,284 Moments): the RPC answered the username with
// {total_moments: 0, wallet_fmv: 0, …} under HTTP 200, and the page published
// WALLET FMV $0 · UNLOCKED $0 · 0 unlocked · LOCKED $0 · 0 locked in four tiles
// while the Moment table below them summed to $28,480. A read that resolved
// nothing rendered as a fact about the collection — the honesty canon's worst
// sub-class, a false claim about the reader's own account.
//
// Resolve a username through the same cached ladder /api/collection-moments
// uses; if nothing resolves, say so (404 with the unresolved shape) rather than
// forwarding the RPC's zeros.
export async function GET(req: NextRequest) {
  const wallet = req.nextUrl.searchParams.get("wallet")
  if (!wallet || !wallet.trim()) return NextResponse.json({ error: "wallet required" }, { status: 400 })

  // ⛔ 2026-09-25 — a NAMED collection is never substituted. The route read
  // `collection_id` alone and defaulted to Top Shot, so `?collection=nfl-all-day`
  // (the slug the collection tab also sends) answered with the wallet's TOP SHOT
  // summary — identical bytes for two collections, every helper satisfied. The
  // live caller happens to pass both, which is why it never showed. An ABSENT
  // parameter may still default; a present-but-unknown one is refused.
  const rawCollectionId = req.nextUrl.searchParams.get("collection_id")
  const rawSlug = req.nextUrl.searchParams.get("collection")
  let collectionId: string
  if (rawCollectionId) {
    collectionId = rawCollectionId
  } else if (rawSlug) {
    const fromSlug = getCollectionUuid(rawSlug)
    if (!fromSlug) {
      return NextResponse.json(
        { error: "collection_not_supported", message: `No collection named ${rawSlug}.` },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      )
    }
    collectionId = fromSlug
  } else {
    collectionId = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
  }

  let address = wallet.trim()
  // ⛔ 2026-09-19 — `isWalletAddress` is the FLOW shape (`0x` + 16 hex) and it
  // lives in lib/chains/flow/, where being Flow-only is correct. What was wrong
  // was using it alone as the is-this-an-address test on a route that takes a
  // `collection_id` and serves every chain: a Candy MLB base58 wallet was sent
  // to the Top Shot username ladder and came back 404 — *"That Top Shot
  // username is not in our index yet — try the 0x wallet address."* — to a
  // reader who had pasted an address, about a collection Top Shot does not
  // index. `isSupportedAddress` recognises Cadence, EVM and base58, and the
  // username ladder now runs only for input that is not an address at all.
  if (!isWalletAddress(address) && !isSupportedAddress(address)) {
    // 2026-09-29: the shared ladder (cache → live Atlas → Top Shot GQL), the same
    // one /api/collection-moments now uses — the collection tab calls both, and a
    // cache-only lookup here would 404 the summary of a wallet whose moments the
    // other route had just resolved and shown.
    try {
      address = await resolveToFlowAddress(address)
    } catch (e) {
      if (e instanceof UsernameLookupUnavailableError) return usernameLookupUnavailableResponse()
      if (isUnresolvedIdentifierError(e)) {
        return NextResponse.json(
          { error: "unresolved", message: "We couldn't find that Top Shot username. Check the spelling, or try the 0x wallet address." },
          { status: 404, headers: { "Cache-Control": "no-store" } }
        )
      }
      return apiErrorResponse(e, "api/wallet-summary/resolve-username")
    }
  }

  // ⛔ 2026-09-25 — a Flow address against Candy MLB (or a Solana address
  // against Top Shot) came back 200 with a COMPLETE OBJECT OF ZEROS: "0
  // moments · $0" about a wallet that cannot hold that collection at all —
  // CLAUDE.md's chain-two footgun, verbatim ("a complete object of ZEROS
  // echoing the mangled wallet back"). The chain is the registry's, and an
  // address of the wrong chain is refused, never answered.
  const mismatch = chainMismatch(address, collectionId)
  if (mismatch) {
    return NextResponse.json(mismatch, { status: 400, headers: { "Cache-Control": "no-store" } })
  }

  const started = Date.now()
  // 2026-11-14: the wallet-wide Best Offer Total is read BESIDE the summary, never inside it, so
  // a slow or failed offer read cannot cost the reader the summary. Its failure only omits the
  // fields (the tile then falls back to its complete-rows-only client sum).
  const offersRead = boundedRead(supabase.rpc("get_wallet_edition_bid_total", {
    p_wallet: address,
    p_collection_id: collectionId,
  }), "api/wallet-summary/get_wallet_edition_bid_total", BEST_OFFER_READ_BUDGET_MS)
    .then(function(r) { return r.error ? null : r.data }, function() { return null })
  // 2026-12-31: asked BEFORE the summary is read, so a walk that finishes in between is still called
  // unfinished (the next read corrects it) and never the other way round.
  const firstRead = await isFirstReadInProgress(supabase, address, collectionId)
  const { data, error } = await boundedRead(supabase.rpc("get_wallet_summary", {
    p_wallet: address,
    p_collection_id: collectionId,
  }), "api/wallet-summary/get_wallet_summary", WALLET_SUMMARY_READ_BUDGET_MS)

  if (error) {
    // 2026-11-09: name the wallet, collection and wait — the shared error line carried none,
    // so 6 timeouts in 6 h (2:08–4:29 PM PT) could not be told apart as "cold whale" vs "write
    // spell" (measured: a 61,617-row Top Shot wallet runs 25 s cold / 1.4 s warm). Same line
    // shape as /api/collection-snapshot (#228). A chain address is public data.
    console.warn(
      `[api/wallet-summary] read_failed wallet=${address.slice(0, 64)} collection=${collectionId} elapsed_ms=${Date.now() - started}`,
    )
    return apiErrorResponse(error, "api/wallet-summary")
  }
  const offers = bestOfferFields(await offersRead)
  // 2026-12-12 (#228 lever (b), the one /api/collection-snapshot took 11-08): a long STALE window, so
  // the CDN answers a whale's summary at once and recomputes it in the background. Measured 12-12: all
  // 7 `read exceeded 20000ms` since the 12-09 per-wallet-plan fix were ONE wallet (0xbd94cade097e50ac,
  // 85k buffers / 5.8 s cold on a quiet minute), 6 of them inside the ~3:30–7 PM PT IO spell, and 4
  // came 22 min – 1 h 12 min apart on one evening — each ran cold in front of the reader. Fresh stays
  // 5 min; stale up to 6 h, the wallet cache's own staleness bound. `generated_at` is stamped at
  // compute time, so a copy served stale still says when it was true. Only a success is ever stored:
  // a failure is apiErrorResponse (no-store), and an EMPTY summary (0 / absent total_moments, e.g. a
  // wallet whose backfill has not landed yet) is no-store too, so a zero can never be pinned at the edge.
  // 2027-01-01: no walk is open and none has ever finished, so the figures are not the wallet's. The page says so.
  const held = Number((data as { total_moments?: unknown } | null)?.total_moments ?? 0) || 0
  const unread = !firstRead && (await isUnread(supabase, address, collectionId, held))
  const maybePart = !firstRead && !unread && (await isFarShortOfLastRead(supabase, address, collectionId, held))
  const body = { ...withoutLockStateForChainsThatHaveNone(data, collectionId), ...offers, resolved_wallet: address, ...(firstRead ? { first_read: true } : {}), ...(unread ? { unread: true } : {}), ...(maybePart ? { maybe_part: true } : {}) }
  return NextResponse.json(
    { ...body, generated_at: new Date().toISOString() },
    { headers: { "Cache-Control": walletSummaryCacheControl(body) } },
  )
}

export const WALLET_SUMMARY_CACHE_CONTROL = "public, s-maxage=300, stale-while-revalidate=21600"

/**
 * The edge-cache header for a SUCCESSFUL summary: public + long stale window, unless it is empty or
 * the wallet's first walk is still landing. 2026-12-31: 6,200 of 10,603 Moments ($2,259 of $3,825) was
 * pinned this way, and every visit for up to 6 h would have been shown it first.
 */
export function walletSummaryCacheControl(body: Record<string, unknown>): string {
  if (body.first_read === true || body.unread === true || body.maybe_part === true) return "no-store"
  const n = Number(body.total_moments)
  return Number.isFinite(n) && n > 0 ? WALLET_SUMMARY_CACHE_CONTROL : "no-store"
}

export const BEST_OFFER_READ_BUDGET_MS = 8_000

/**
 * 2026-11-14 — the wallet-wide bid total from get_wallet_edition_bid_total, attached ONLY when the
 * function found at least one bid. It reads edition_offers / badge_editions; a collection whose
 * offers live elsewhere (Pinnacle: marketplace_offers) comes back as 0 editions, and publishing
 * that as "$0 in bids" would conclude from a source that cannot see the collection. Absent fields
 * mean "not known here", never zero.
 */
export function bestOfferFields(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object") return {}
  const r = raw as Record<string, unknown>
  const editions = Number(r.best_offer_editions)
  const total = Number(r.best_offer_total)
  const pairedFmv = Number(r.best_offer_paired_fmv)
  const pairedOffer = Number(r.best_offer_paired_offer)
  if (!Number.isFinite(editions) || editions <= 0 || !Number.isFinite(total) || total <= 0) return {}
  const out: Record<string, number> = { best_offer_total: total, best_offer_editions: editions }
  if (Number.isFinite(pairedFmv) && pairedFmv > 0 && Number.isFinite(pairedOffer)) {
    out.best_offer_paired_fmv = pairedFmv
    out.best_offer_paired_offer = pairedOffer
  }
  return out
}

/**
 * 2026-09-24 — Solana (Candy MLB) has NO locking concept, so "UNLOCKED FMV $0 ·
 * 0 unlocked · LOCKED FMV $0 · 0 locked" on a 338-moment Candy wallet was a
 * measured zero of a property the chain does not have. Mirror the Pinnacle
 * route: NULL the lock fields (the tiles render "n/a for this collection").
 * Decided by the registry's `dbChain`, never by a hardcoded collection.
 */
export function withoutLockStateForChainsThatHaveNone(data: unknown, collectionId: string): Record<string, unknown> {
  const base = (data && typeof data === "object" ? data : {}) as Record<string, unknown>
  const chain = getCollectionByUuid(collectionId)?.dbChain
  if (chain !== "solana") return base
  return {
    ...base,
    locked_fmv: null,
    locked_count: null,
    unlocked_fmv: null,
    unlocked_count: null,
    lock_unknown_fmv: null,
    lock_unknown_count: null,
  }
}

/**
 * `{ error: "chain_mismatch", message }` when `address` is a supported address
 * of a DIFFERENT chain than the collection's, else null. A username that the
 * ladder resolved is a Flow address by construction; an unknown collection id
 * (no registry row) refuses nothing — the RPC answers for it as before.
 */
export function chainMismatch(
  address: string,
  collectionId: string,
): { error: "chain_mismatch"; message: string } | null {
  const col = getCollectionByUuid(collectionId)
  if (!col?.dbChain) return null
  if (!isSupportedAddress(address)) return null
  if (isValidAddressForChain(address, col.dbChain)) return null
  const chainName = col.dbChain === "solana" ? "Solana" : col.dbChain === "ethereum" ? "Ethereum" : "Flow"
  return {
    error: "chain_mismatch",
    message: `${col.label} lives on ${chainName}; that wallet address is not a ${chainName} address, so it cannot hold ${col.label} moments.`,
  }
}
