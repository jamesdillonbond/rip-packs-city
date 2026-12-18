// Which of a wallet's Moments Top Shot will take as a trade-in auction bid.
//
// SOURCE: Top Shot's own support article "NBA Top Shot Trade-In Auctions"
// (support.nbatopshot.com/hc/en-us/articles/49103376222099), read 2026-12-18. It says a
// locked Moment can be bid if it qualifies, and a Moment listed for sale cannot be bid
// until the listing is removed. It also confirms what RPC measured on 12-18: a Moment's
// bid value is set when the auction opens and holds until it closes.
//
// Until 12-18 three surfaces said this was "decided in the Top Shot app (locked, or still
// in a pack)" — true, and less than Top Shot publishes. A locked Moment was the case a
// collector was most likely to wonder about, and the answer is that it counts.
//
// ⚠ This is another party's rule stated in a fixed sentence, which is the shape that went
// stale on /analytics/listings. It is kept to ONE constant so a change to Top Shot's rule
// is one edit, and it says whose rule it is. RPC's eligible totals are BY EDITION and do
// not check whether a Moment is listed; the sentence says that too rather than implying a
// check that is not made. A Moment still in an unopened pack is not in a wallet's Moments
// at all, so the old "still in a pack" clause described nothing RPC could show.
export const TRADE_IN_MOMENT_RULE =
  "Per Top Shot's auction rules, a locked Moment can be bid if its edition qualifies, and a Moment listed for sale has to be delisted first. RPC does not check listings."
