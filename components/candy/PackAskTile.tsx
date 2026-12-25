// components/candy/PackAskTile.tsx
//
// The lowest confirmed ask on a sealed Candy pack, linked to the listing (2026-12-24). Four states in words: couldn't
// load, not checked yet, none, and an ask with its venue.

const usd = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export interface PackAsk {
  asks: number | null
  lowestAskUsd: number | null
  asksFailed: boolean
  askVenue?: string | null
  askUrl?: string | null
}

export default function PackAskTile({ asks, lowestAskUsd, asksFailed, askVenue, askUrl }: PackAsk) {
  const sub = asksFailed
    ? "asks couldn\u2019t load"
    : asks === null
      ? "asks not checked yet"
      : asks === 0
        ? "none confirmed"
        : `${asks.toLocaleString("en-US")} confirmed${askVenue ? `${asks === 1 ? "" : ", lowest"} on ${askVenue}` : ""}`
  const value = lowestAskUsd === null ? "\u2014" : usd(lowestAskUsd)
  return (
    <div className="rpc-cp-tile">
      <div className="rpc-cp-label">Lowest ask</div>
      <div className="rpc-cp-value">
        {askUrl && lowestAskUsd !== null ? (
          <a href={askUrl} target="_blank" rel="noopener noreferrer" style={{ color: "inherit" }}>
            {value} ↗
          </a>
        ) : (
          value
        )}
      </div>
      <div className="rpc-cp-sub">{sub}</div>
    </div>
  )
}
