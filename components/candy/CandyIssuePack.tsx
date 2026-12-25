// components/candy/CandyIssuePack.tsx
//
// What a sealed single-comic DC pack holds (2026-12-24): the versions, the odds of each, and what a pack is worth when
// the prices allow it. On the issue's set page. Pure props (lib/candy/issue-packs.ts). No advice, no FMV tier.

import { perPackLabel } from "@/lib/candy/pack-pull-model"
import { ISSUE_ODDS_SOURCE, issuePackValue, issueShareWorthAtLeast, issueTierLabel, type IssuePack } from "@/lib/candy/issue-packs"

const usd = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const count = (n: number) => n.toLocaleString("en-US")

export default function CandyIssuePack({ pack, asks, lowestAskUsd, asksFailed }: { pack: IssuePack; asks: number | null; lowestAskUsd: number | null; asksFailed: boolean }) {
  const v = issuePackValue(pack)
  const share = issueShareWorthAtLeast(pack, lowestAskUsd)
  const missing = `${count(v.unpriced)} of ${count(pack.comics.length)} versions ${v.unpriced === 1 ? "has" : "have"} no price`
  const tiles = [
    { label: "Typical pack", value: v.typicalUsd === null ? "—" : usd(v.typicalUsd), sub: v.typicalUsd === null ? missing : "half of packs hold this or more" },
    { label: "Average pack", value: v.averageUsd === null ? "—" : usd(v.averageUsd), sub: v.averageUsd === null ? missing : "across every pack made" },
    {
      label: "Lowest ask",
      value: lowestAskUsd === null ? "—" : usd(lowestAskUsd),
      sub: asksFailed ? "asks couldn’t load" : asks === null ? "asks not checked yet" : asks === 0 ? "none confirmed" : `${count(asks)} confirmed on Magic Eden`,
    },
    { label: "Packs made", value: count(pack.packs), sub: "one comic each" },
  ]
  return (
    <div data-testid="candy-issue-pack">
      <div className="rpc-cp-tiles">
        {tiles.map((t) => (
          <div key={t.label} className="rpc-cp-tile">
            <div className="rpc-cp-label">{t.label}</div>
            <div className="rpc-cp-value">{t.value}</div>
            <div className="rpc-cp-sub">{t.sub}</div>
          </div>
        ))}
      </div>
      {share !== null ? (
        <p className="rpc-cp-note" data-testid="candy-issue-pack-share">
          At RPC&rsquo;s prices {v.unpriced > 0 ? "at least" : "about"} {share}% of packs hold a comic worth {usd(lowestAskUsd!)} or more, before selling fees.
        </p>
      ) : null}
      <div className="rpc-cp-scroll">
        <table className="rpc-cp-table">
          <thead>
            <tr>
              <th scope="col">Rarity</th>
              <th scope="col">Odds</th>
              <th scope="col">Copies</th>
              <th scope="col">Price</th>
            </tr>
          </thead>
          <tbody>
            {pack.comics.map((c) => (
              <tr key={c.key}>
                <th scope="row">{issueTierLabel(c.tier)}</th>
                <td>{c.supply === pack.packs ? "every pack" : perPackLabel(c.supply / pack.packs)}</td>
                <td>{count(c.supply)}</td>
                <td>{c.price === null ? "—" : usd(c.price)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="rpc-cp-note">
        Counted from the comics minted, which add up to the packs made
        {pack.left ? ` once the ${issueTierLabel(pack.left.tier)} version (${count(pack.left.supply)} ${pack.left.supply === 1 ? "copy" : "copies"}) is left out, so that one was not in the packs` : ""}.{" "}
        <a href={ISSUE_ODDS_SOURCE} target="_blank" rel="noopener noreferrer">
          Candy&rsquo;s drop page for Summer of Superman Special #1
        </a>{" "}
        lists its odds the same way. These comics seldom sell, so some prices rest on a sale from months ago.
      </p>
    </div>
  )
}
