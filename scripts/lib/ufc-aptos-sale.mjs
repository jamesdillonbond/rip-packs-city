// scripts/lib/ufc-aptos-sale.mjs — reading ONE UFC Strike sale out of its Aptos transaction (pure, no network).
//
// Split out of scripts/ufc-aptos-sales-ingest.mjs on 2026-12-24 so the two defects found that day are pinned:
//   1. BUYER AND SELLER WERE SWAPPED on every accepted Rarible offer. OfferAccepted names a `proposer` and a
//      `counterparty`; when the proposer GIVES APT and WANTS the Moment, the proposer is the buyer. The script had it
//      the other way round (5 of 5 rows: e.g. Khabib UFC 205 #93, 12-15, 50 APT, recorded as bought BY UFC Strike's
//      store; the chain moved it store -> collector). The token's last transfer in the transaction now settles it.
//   2. A SALE ON THE STILL-OPEN UTC DAY WAS LOST. Its APT/USD close does not exist yet, so it was skipped, and the
//      cursor moved past it for good (14 single purchases / accepted offers, 12-13 -> 12-17). See holdCursorAt.

export const TRADEPORT = "0xe11c12ec495f3989c35e1c6a0af414451223305b579291fc8f3d9d0575a23c26"
export const RARIBLE = "0xe7201624dc99aee9a6d5f6e9bb3cf2061c4facc92e2aa0c05bf9057508deee77"

const inner = (v) => (v && typeof v === "object" ? v.inner : v)
// ⚠ Aptos addresses come in two spellings: the indexer zero-pads to 64 hex digits
// ("0x0dda0bce…"), event data drops leading zeros ("0xdda0bce…"). Comparing them raw
// skipped every sale of a token whose address starts with 0x0 — 7 of ~50 in the first dry
// run (2026-11-15, Claude Code), all "no marketplace event for token" although the
// BuyEvent was there. Compare normalised; nft_id is still stored as the indexer gives it.
export const addr = (v) => {
  const s = String(inner(v) ?? "").toLowerCase().replace(/^0x/, "")
  return s ? "0x" + s.padStart(64, "0") : ""
}

/** { octas, buyer, seller } or { skip: reason }. */
export function priceFromEvents(tx, tokenId) {
  const p = priceFromMarketEvent(tx, tokenId)
  if (p.skip) return p
  // Where the Moment ended up in THIS transaction is who bought it, whatever the event calls its parties. (Some
  // events, e.g. Tradeport unlist_and_accept_collection_bid, carry no buyer at all.)
  const hops = (tx.events ?? []).filter((e) => e.type === "0x1::object::Transfer" && addr(e.data?.object) === addr(tokenId))
  const gotIt = hops.length ? hops[hops.length - 1].data.to : null
  if (gotIt && addr(p.buyer) !== addr(gotIt)) {
    if (addr(p.seller) === addr(gotIt)) p.seller = p.buyer
    p.buyer = gotIt
  }
  return p
}

function priceFromMarketEvent(tx, tokenId) {
  const tok = addr(tokenId)
  for (const ev of tx.events ?? []) {
    const t = ev.type, d = ev.data ?? {}
    if (!(t.startsWith(TRADEPORT) || t.startsWith(RARIBLE))) continue
    if (t.endsWith("::bundles::BundleSold")) {
      if ((d.tokens ?? []).map(addr).includes(tok)) return { skip: "bundle (no per-token price)" }
      continue
    }
    if (t.endsWith("::offers::OfferAccepted")) {
      const give = (d.give_tokens ?? []).map(addr), want = (d.want_tokens ?? []).map(addr)
      if (!give.includes(tok) && !want.includes(tok)) continue
      // APT for exactly this one token, in either direction; anything else is a swap. The party giving the APT buys.
      if (give.length === 1 && give[0] === tok && want.length === 0 && Number(d.want_apt) > 0 && Number(d.give_apt) === 0)
        return { octas: Number(d.want_apt), buyer: d.counterparty, seller: d.proposer }
      if (want.length === 1 && want[0] === tok && give.length === 0 && Number(d.give_apt) > 0 && Number(d.want_apt) === 0)
        return { octas: Number(d.give_apt), buyer: d.proposer, seller: d.counterparty }
      return { skip: "offer swap (tokens on both sides or multi-token)" }
    }
    // Tradeport BuyEvent / Accept*BidEvent, Rarible Sold: one token, one price
    if (d.price != null && addr(d.token) === tok)
      return { octas: Number(d.price), buyer: d.buyer ?? d.bid_buyer, seller: d.seller ?? d.bid_seller }
  }
  return { skip: "no marketplace event for token" }
}

/**
 * Where the cursor may rest after a window. `waiting` = versions of sales that cannot be priced YET (their UTC day has
 * no APT/USD close). The cursor stops AT the oldest of them (windows are read from the cursor inclusive), so the next
 * run reads it again; sales already written are deduped by (transaction_hash, nft_id).
 */
export function holdCursorAt(windowEnd, waiting) {
  return waiting.length ? Math.min(windowEnd, ...waiting) : windowEnd
}

/**
 * The newest version a window may end at: the fullnode's ledger head, but never past what the INDEXER says it has
 * processed. Ending at the ledger head while the indexer lags reads "no events" for versions it has not reached, and
 * the cursor moves past them.
 */
export function indexedHead(ledgerVersion, processorVersion) {
  const l = Number(ledgerVersion), p = Number(processorVersion)
  if (!(l > 0) || !(p > 0)) throw new Error(`no usable chain head (ledger ${ledgerVersion}, indexer ${processorVersion})`)
  return Math.min(l, p)
}
export const PROCESSOR_QUERY = `query{processor_status(where:{processor:{_eq:"token_v2_processor"}}){last_success_version}}`
