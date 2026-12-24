// components/candy/CandyPackPull.tsx
//
// What a sealed Candy pack holds and what that is worth (2026-12-24): the All-Star Game and Postseason packs, on the
// Packs tab and on each set's page. Pure props (lib/candy/pack-pull-model.ts), usable from server and client.
// Typical beside average, always: the average is lifted by cards most packs never hold. No advice, no FMV tier.

import { perPackLabel, shareWorthAtLeast, type CandyPackPullView } from "@/lib/candy/pack-pull-model"

const usd = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? "—" : "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const count = (n: number) => n.toLocaleString("en-US")

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rpc-cp-tile">
      <div className="rpc-cp-label">{label}</div>
      <div className="rpc-cp-value">{value}</div>
      <div className="rpc-cp-sub">{sub}</div>
    </div>
  )
}

export default function CandyPackPull({ pack }: { pack: CandyPackPullView }) {
  const { pull } = pack
  // A pool that does not add up is our gap: say nothing here (it is logged), never a number from a wrong pool.
  if (pull.status === "mismatch") return null
  if (pull.status === "waiting") {
    return (
      <p className="rpc-cp-note" data-testid="candy-pack-pull-waiting">
        Candy&rsquo;s price is {usd(pack.priceUsd)} for {pack.slots} cards. A pull value appears here once these cards have prices:{" "}
        {count(pull.priced)} of the {count(pull.needed)} regular cards do so far.
      </p>
    )
  }
  const share = shareWorthAtLeast(pull.quantiles, pack.lowestAskUsd)
  return (
    <div data-testid="candy-pack-pull">
      <div className="rpc-cp-tiles">
        <Tile label="Typical pack" value={usd(pull.typicalUsd)} sub="half of packs hold more, half less" />
        <Tile label="Average pack" value={usd(pull.averageUsd)} sub="lifted by the rare cards" />
        <Tile
          label="Lowest ask"
          value={usd(pack.lowestAskUsd)}
          sub={pack.asksFailed ? "asks couldn’t load" : pack.asks === null ? "asks not checked yet" : pack.asks === 0 ? "none confirmed" : `${count(pack.asks)} confirmed on Magic Eden`}
        />
        <Tile label="Candy’s price" value={usd(pack.priceUsd)} sub={`${count(pack.packs)} packs, ${pack.slots} cards each`} />
      </div>
      {share !== null ? (
        <p className="rpc-cp-note" data-testid="candy-pack-pull-share">
          At today&rsquo;s prices about {share}% of packs hold {usd(pack.lowestAskUsd)} or more in cards, before selling fees.
        </p>
      ) : null}
      <div className="rpc-cp-scroll">
        <table className="rpc-cp-table">
          <thead>
            <tr>
              <th scope="col">Card</th>
              <th scope="col">In a pack</th>
              <th scope="col">Average price</th>
              <th scope="col">Adds</th>
            </tr>
          </thead>
          <tbody>
            {pull.groups.map((g) => (
              <tr key={g.label}>
                <th scope="row">{g.label}</th>
                <td>{perPackLabel(g.perPack)}</td>
                <td>{usd(g.avgPrice)}</td>
                <td>{usd(g.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="rpc-cp-note">
        Counted from every card minted and the {count(pack.packs)} packs{" "}
        <a href={pack.sourceUrl} target="_blank" rel="noopener noreferrer">
          Candy announced
        </a>
        , at RPC&rsquo;s prices.
        {pull.unpricedCards > 0 ? ` ${count(pull.unpricedCards)} ${pull.unpricedCards === 1 ? "card has" : "cards have"} no price yet and ${pull.unpricedCards === 1 ? "counts" : "count"} as $0.` : ""} Few of
        these cards sell in a day, so a whole pack&rsquo;s cards would likely bring less than this.
      </p>
    </div>
  )
}
