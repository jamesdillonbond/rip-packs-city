// lib/insights/trade-in-open-auctions.ts
//
// The "Open on Top Shot now" panel of /insights/trade-in-auctions: the trade-in auctions open on Top Shot's own
// auction list, with Top Shot's OFFICIAL bid value for each auction's highest-valued eligible editions.
//
// Source: public.get_topshot_open_trade_in_auctions (one read; migration audit_20261218_open_trade_in_auctions_reader)
// over topshot_atlas_auctions / topshot_atlas_auction_prices, which topshot_atlas_auctions_tick fills hourly from
// Atlas AuctionService (ListAuctions, GetAuctionEditionPrices).
//
// WHY THE OFFICIAL VALUE AND NOT RPC'S ESTIMATE HERE. RPC's board value is a reconstruction of Top Shot's published
// rule and keeps moving with every sale. Top Shot's value for an auction's eligible editions did not move: on the
// open auction, 2026-12-16 8:14 PM → 12-18 2:56 AM PT, 0 of 99 official values changed while 33 of those editions
// had a sale, and RPC's estimate went from matching 68 of the 99 to the cent to matching 59. So for an OPEN auction
// the official number is the one a bid is counted at; RPC's estimate sits beside it for comparison.
//
// HONESTY. Three states, never two: a failed read (null → the page's degraded notice), a read that is too old to
// call anything "open" (list_read_at older than OPEN_AUCTION_LIST_MAX_AGE_MS → the panel renders nothing, which
// claims nothing), and a fresh read with no auction open (also nothing). The panel never says "no auctions open".
// A missing ask or estimate stays null and renders "—", never $0.

export type OpenAuctionEdition = {
  external_id: string
  player_name: string | null
  set_name: string | null
  printing: string
  tier: string | null
  /** Top Shot's own bid value for this edition in this auction, US dollars. */
  official_value: number
  /** RPC's reconstruction of the same rule; null when RPC has none. */
  rpc_estimate: number | null
  low_ask: number | null
}

export type OpenAuction = {
  auction_id: string
  title: string
  opens_at: string | null
  closes_at: string | null
  /** Top Shot's count of eligible editions; null when the list did not carry one. */
  eligible_editions: number | null
  /** null = the eligible values have not been read yet (NOT "no eligible editions"). */
  values_read_at: string | null
  values_read: number
  editions: OpenAuctionEdition[]
}

export type OpenAuctions = { list_read_at: string | null; auctions: OpenAuction[] }

/** Editions shown per auction; the rest are counted, not listed (a long list must not bury the board below). */
export const OPEN_AUCTION_TOP = 12
/** The list lane runs hourly. Past this age nothing is called "open". */
export const OPEN_AUCTION_LIST_MAX_AGE_MS = 3 * 60 * 60 * 1000

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null
}
function positive(v: unknown): number | null {
  const n = num(v)
  return n != null && n > 0 ? n : null
}

/** An answer that is not the function's object shape is a FAILED read (null), never "nothing open". */
export function normalizeOpenAuctions(raw: unknown): OpenAuctions | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const j = raw as Record<string, unknown>
  if (!Array.isArray(j.auctions)) return null
  const auctions: OpenAuction[] = []
  for (const a of j.auctions as Array<Record<string, unknown>>) {
    if (!a || typeof a !== "object") continue
    const id = str(a.auction_id)
    const title = str(a.title)
    if (!id || !title) continue
    const editions: OpenAuctionEdition[] = []
    for (const e of Array.isArray(a.editions) ? (a.editions as Array<Record<string, unknown>>) : []) {
      if (!e || typeof e !== "object") continue
      const ext = str(e.external_id)
      const official = positive(e.official_value)
      // a row without a positive official value is dropped, never rendered as $0
      if (!ext || official == null) continue
      editions.push({
        external_id: ext,
        player_name: str(e.player_name),
        set_name: str(e.set_name),
        printing: str(e.printing) ?? "Standard",
        tier: str(e.tier),
        official_value: official,
        rpc_estimate: positive(e.rpc_estimate),
        low_ask: positive(e.low_ask),
      })
    }
    auctions.push({
      auction_id: id,
      title,
      opens_at: str(a.opens_at),
      closes_at: str(a.closes_at),
      eligible_editions: num(a.eligible_editions),
      values_read_at: str(a.values_read_at),
      values_read: num(a.values_read) ?? 0,
      editions,
    })
  }
  return { list_read_at: str(j.list_read_at), auctions }
}

/**
 * The auctions the panel may call open at `nowMs`: none when the list read is missing or older than
 * OPEN_AUCTION_LIST_MAX_AGE_MS, and never one whose end time has passed (the page is cached for minutes).
 */
export function openAuctionsToShow(d: OpenAuctions | null, nowMs: number): OpenAuction[] {
  if (!d || !d.list_read_at) return []
  const readMs = Date.parse(d.list_read_at)
  if (!Number.isFinite(readMs) || nowMs - readMs > OPEN_AUCTION_LIST_MAX_AGE_MS) return []
  return d.auctions.filter((a) => {
    if (!a.closes_at) return true
    const end = Date.parse(a.closes_at)
    return !Number.isFinite(end) || end > nowMs
  })
}

export type OpenAuctionsClient = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
}

export async function fetchOpenTradeInAuctions(
  db: OpenAuctionsClient,
  top: number = OPEN_AUCTION_TOP,
): Promise<{ data: OpenAuctions | null; error: { message?: string } | null }> {
  const { data, error } = await db.rpc("get_topshot_open_trade_in_auctions", { p_top: top })
  if (error) return { data: null, error }
  const d = normalizeOpenAuctions(data)
  if (!d) return { data: null, error: { message: "unexpected open-auctions read shape" } }
  return { data: d, error: null }
}
