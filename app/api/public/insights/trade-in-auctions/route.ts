// app/api/public/insights/trade-in-auctions/route.ts
//
// PUBLIC INSIGHTS — Top Shot Trade-In Auction bid values. Per edition: the bid value RPC reconstructs from Top Shot's
// published median rule (see lib/insights/trade-in-bid-board.ts), the lowest live ask, and bid value per dollar of
// ask. Backed by v_insights_trade_in_bid (security_invoker = on, anon-granted; migration 20261212002341).
// No FMV and no confidence by design.
//
// Lives under /api/public/* so proxy.ts lets it through with no auth.
//
// Query params:
//   player=<text>          ilike match on player_name
//   sort=ratio|bid|edge    default ratio (most bid value per $1 of ask)
//   min_bid=<usd>          only editions whose bid value is at least this
//   league=all|nba|wnba    default all (WNBA Vault Pack auctions take WNBA Moments)
//   set=<text>             ilike match on set_name (set-specific auctions, e.g. Rookie Debut)
//   limit=<1..500>         default 100
//   wallet=0x…             INSTEAD of the board: the wallet's Moments at their bid value
//                          (get_topshot_trade_in_bid_wallet, one read)
//
// CACHE: 10-minute s-maxage on the board (the writer runs every 10 min); the wallet arm is no-store.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boundedRead } from "@/lib/api/bounded-read"
import { boardUnavailable } from "@/lib/insights/board-error"
import { boardRowMeta } from "@/lib/insights/board-meta"
import { normalizeFlowAddress } from "@/lib/address"
import {
  BID_SORTS,
  BID_WALLET_TOP,
  cleanBidPlayer,
  fetchBidBoard,
  fetchBidWallet,
  parseBidLeague,
  parseMinBid,
  type BidRow,
  type BidSort,
} from "@/lib/insights/trade-in-bid-board"
import {
  annotateOfficialValues,
  fetchOpenAuctionsWallet,
  fetchOpenTradeInAuctions,
  openAuctionWalletToShow,
  openAuctionsToShow,
  type OpenAuctionWalletView,
} from "@/lib/insights/trade-in-open-auctions"

/** What the board arm says about the auctions open on Top Shot now. `null` = that read failed (says nothing). */
type OpenAuctionSummary = { title: string; closes_at: string | null; eligible_editions: number | null; values_read_at: string | null }

const RULE = "median of the edition's sales in the last 30 days or its last 10 sales (whichever is more), under a year old, one per buyer, sell-backs excluded"

export async function GET(req: NextRequest) {
  const startedAt = Date.now()
  const sp = new URL(req.url).searchParams

  const walletRaw = sp.get("wallet")
  if (walletRaw != null) {
    const wallet = normalizeFlowAddress(walletRaw)
    // a malformed address is refused, never answered with an empty wallet
    if (!wallet) return NextResponse.json({ error: "wallet must be a Flow 0x address", code: "bad_request" }, { status: 400 })
    // The open-auction read runs beside the wallet read and is its own panel: its failure is reported as
    // `open_auctions.ok = false` and never fails (or empties) the wallet answer.
    const openRead: Promise<OpenAuctionWalletView> = boundedRead(
      fetchOpenAuctionsWallet(supabase as never, wallet),
      "insights/trade-in-auctions wallet open-auctions",
      8000,
    )
      .then((r): OpenAuctionWalletView =>
        r.error || !r.data
          ? { ok: false }
          : { ok: true, wallet_has_moments: r.data.wallet_has_moments, auctions: openAuctionWalletToShow(r.data, Date.now()) },
      )
      .catch((): OpenAuctionWalletView => ({ ok: false }))
    let result
    try {
      result = await boundedRead(fetchBidWallet(supabase as never, wallet), "insights/trade-in-auctions wallet", 8000)
    } catch (e) {
      return boardUnavailable(e, "insights/trade-in-auctions wallet")
    }
    if (result.error || !result.data) return boardUnavailable(result.error, "insights/trade-in-auctions wallet")
    const openAuctions = await openRead
    const res = NextResponse.json({
      meta: {
        fetched_at: new Date().toISOString(),
        source: "get_topshot_trade_in_bid_wallet",
        rule: RULE,
        estimate: true,
        limit: BID_WALLET_TOP,
        elapsed_ms: Date.now() - startedAt,
      },
      wallet: result.data,
      open_auctions: openAuctions,
    })
    res.headers.set("Cache-Control", "no-store")
    return res
  }

  const player = cleanBidPlayer(sp.get("player"))
  const sortRaw = sp.get("sort")?.trim().toLowerCase() || "ratio"
  const sort: BidSort = (BID_SORTS as readonly string[]).includes(sortRaw) ? (sortRaw as BidSort) : "ratio"
  const minBid = parseMinBid(sp.get("min_bid"))
  const league = parseBidLeague(sp.get("league"))
  const set = cleanBidPlayer(sp.get("set"))
  const limit = Math.max(1, Math.min(500, Number(sp.get("limit")) || 100))

  // The auctions open now ride along in `meta` (the concierge reads `meta`): their own read, started beside the
  // board's. A failure is `open_auctions: null` — never an empty list, which would say "nothing is open".
  const openRead: Promise<OpenAuctionSummary[] | null> = boundedRead(fetchOpenTradeInAuctions(supabase as never, 1), "insights/trade-in-auctions open-auctions", 4000)
    .then((r) =>
      r.error || !r.data
        ? null
        : openAuctionsToShow(r.data, Date.now()).map((a) => ({ title: a.title, closes_at: a.closes_at, eligible_editions: a.eligible_editions, values_read_at: a.values_read_at })),
    )
    .catch(() => null)
  let result
  try {
    result = await boundedRead(fetchBidBoard(supabase as never, { player, sort, minBid, league, set, limit }), "insights/trade-in-auctions", 8000)
  } catch (e) {
    return boardUnavailable(e, "insights/trade-in-auctions")
  }
  if (result.error || !result.data) return boardUnavailable(result.error, "insights/trade-in-auctions")
  // Top Shot's own value for rows eligible in an open auction. A failed annotate leaves the rows as they are.
  const rows = await annotateOfficialValues(supabase as never, result.data as BidRow[])
  const openAuctions = await openRead

  const elapsedMs = Date.now() - startedAt
  console.log(`[public/insights/trade-in-auctions] returned=${rows.length} player=${player || "-"} sort=${sort} min_bid=${minBid} league=${league} set=${set || "-"} elapsedMs=${elapsedMs}`)

  const res = NextResponse.json({
    meta: {
      fetched_at: new Date().toISOString(),
      source: "v_insights_trade_in_bid",
      rule: RULE,
      estimate: true,
      ...boardRowMeta(rows.length, limit),
      elapsed_ms: elapsedMs,
      filters: { player: player || null, sort, min_bid: minBid, league, set: set || null, limit },
      // Rows eligible in one of these carry `official_value` (Top Shot's own figure, not an estimate) and `official_auction`.
      open_auctions: openAuctions,
    },
    rows,
  })
  res.headers.set("Cache-Control", "public, s-maxage=600, stale-while-revalidate=120")
  return res
}
