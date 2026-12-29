// lib/chains/flow/saved-wallet-trade-walks.ts
//
// 2026-12-28: a saved wallet that just BOUGHT or SOLD is re-read soon after, instead of waiting up to 12 h for the next
// wave. claim_saved_wallet_trade_walks() (migration audit_20261228_saved_wallet_walk_after_a_trade) picks at most a few
// saved wallets with a recorded trade their binder does not show, and marks them dispatched; this sends that ONE
// collection's ordinary walk.
//
// ⛔ Nothing is written to the binder from the sale record itself: about 1 in 10 buys has left the wallet again by the next
// walk, and binders decide challenge rewards. The chain read decides.
//
// Called by /api/cron/wallet-backfill-resume (every 10 min): a cron request starts outside the function chain (#245), and
// it is already authorised. A duplicate dispatch is harmless: the routes answer `skipped_in_progress`.

/** wallets per tick: 3 every 10 minutes is the ceiling on what this can add */
export const TRADE_WALKS_PER_TICK = 3
/** All Day and Pinnacle answer only when their walk ends; waiting longer than this proves nothing more */
export const TRADE_WALK_WAIT_MS = 60_000

export const TRADE_WALK_PATH: Record<string, string> = {
  nba_top_shot: "/api/wallet-backfill",
  nfl_all_day: "/api/wallet-backfill-allday",
  laliga_golazos: "/api/wallet-backfill-golazos",
  disney_pinnacle: "/api/wallet-backfill-pinnacle",
}

export interface TradeWalkResult {
  ok: boolean
  claimed: number
  /** the route answered 2xx */
  dispatched: number
  /** no answer inside TRADE_WALK_WAIT_MS: the walk was sent and may still be running */
  unanswered: number
  errors: string[]
}

type ClaimedWalk = { wallet: string; collection_slug: string }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

export async function dispatchSavedWalletTradeWalks(
  db: Db,
  origin: string,
  opts: { fetchImpl?: typeof fetch; limit?: number } = {},
): Promise<TradeWalkResult> {
  const out: TradeWalkResult = { ok: true, claimed: 0, dispatched: 0, unanswered: 0, errors: [] }
  // Before the claim: a claim marks the wallet dispatched, so claiming without a token would spend its hour on nothing.
  const token = process.env.INGEST_SECRET_TOKEN
  if (!token) return { ...out, ok: false, errors: ["INGEST_SECRET_TOKEN unset"] }
  const { data, error } = await db.rpc("claim_saved_wallet_trade_walks", { p_limit: opts.limit ?? TRADE_WALKS_PER_TICK })
  if (error) return { ...out, ok: false, errors: [`claim: ${error.message}`] }
  const rows = (data ?? []) as ClaimedWalk[]
  out.claimed = rows.length
  const doFetch = opts.fetchImpl ?? fetch
  await Promise.all(
    rows.map(async (r) => {
      const path = TRADE_WALK_PATH[r.collection_slug]
      if (!path) {
        out.errors.push(`${r.collection_slug}: no walk route`)
        return
      }
      try {
        const res = await doFetch(`${origin}${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ wallet: r.wallet, skip_cached: true }),
          signal: AbortSignal.timeout(TRADE_WALK_WAIT_MS),
        })
        if (res.ok) out.dispatched++
        else out.errors.push(`${r.collection_slug} ${r.wallet}: HTTP ${res.status}`)
      } catch (err) {
        if (err instanceof Error && err.name === "TimeoutError") out.unanswered++
        else out.errors.push(`${r.collection_slug} ${r.wallet}: ${(err instanceof Error ? err.message : String(err)).slice(0, 120)}`)
      }
    }),
  )
  out.ok = out.errors.length === 0
  return out
}
