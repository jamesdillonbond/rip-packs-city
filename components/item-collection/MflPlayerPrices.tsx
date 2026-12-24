// components/item-collection/MflPlayerPrices.tsx
//
// The /insights/mfl-player-prices board (2026-12-24): rating, age and a recent pull, each against the sale price.
// Data and honesty rules: lib/insights/mfl-player-prices.ts. A part that was not read says so; a part read with too
// few sales says that instead.

import Link from "next/link"
import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { mflSeasonNow, seasonDateLabel } from "@/lib/flow-items/mfl-season"
import { formatCount } from "@/lib/format"
import type { AgeEffect, AgePriceRow, MflPlayerPrices, PulledPremium, WindowPace } from "@/lib/insights/mfl-player-prices"

const body: React.CSSProperties = { margin: 0, fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)", lineHeight: 1.6 }
const right: React.CSSProperties = { textAlign: "right" }

/** $61, $5.50, $1: whole dollars from $10 up, so five columns fit a phone. */
export function shortUsd(n: number): string {
  const whole = n >= 10 || Number.isInteger(n)
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 })}`
}

/** "3.3×". */
export const times = (r: number): string => `${r >= 1 ? r.toFixed(1) : r.toFixed(2)}×`

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} data-panel={id} style={{ background: "var(--rpc-surface)", border: "1px solid var(--rpc-border-subtle)", borderRadius: 8, padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 20, textTransform: "uppercase", color: "var(--rpc-text-primary)" }}>{title}</h2>
      {children}
    </section>
  )
}

const NotRead = () => <p style={body} data-state="not-read">RPC couldn&rsquo;t read this part right now. Try again in a few minutes.</p>
const TooFew = ({ days }: { days: number }) => <p style={body} data-state="too-few">{`Too few sales in the last ${days} days to compare.`}</p>

function Pulled({ rows, p }: { rows: PulledPremium[]; p: MflPlayerPrices }) {
  return (
    <>
      <p style={body}>{`What Players pulled from a Pack in the ${p.pulled_days} days before the sale sold for, beside everyone else. Both sides use the same mix of ratings and positions.`}</p>
      <div className="rpc-table-wrapper">
        <table className="rpc-table rpc-table--fit">
          <thead><tr><th scope="col">Rating</th><th scope="col" style={right}>Just pulled</th><th scope="col" style={right}>Everyone else</th><th scope="col" style={right}>Difference</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.tier}>
                <td className="rpc-table-cell--mono">{r.tier}</td>
                <td className="rpc-table-cell--mono" style={right} title={`${formatCount(r.pulled_sales)} sales`}>{shortUsd(r.pulled_usd)}</td>
                <td className="rpc-table-cell--mono" style={right} title={`${formatCount(r.other_sales)} sales`}>{shortUsd(r.other_usd)}</td>
                <td className="rpc-table-cell--mono" style={right}>{times(r.ratio)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p style={body}>Pulled Players also tend to be younger, so age explains part of the gap. The next two tables show how much age matters.</p>
    </>
  )
}

function ByAge({ rows, p }: { rows: AgePriceRow[]; p: MflPlayerPrices }) {
  // A column no row fills (28 or over: MFL mints few) is left out rather than drawn as dashes.
  const cols = p.mint_ages.map((label, i) => ({ label, i })).filter(({ i }) => rows.some((r) => r.cells[i]))
  return (
    <>
      <p style={body}>{`The middle sale of a just-pulled Player, by rating and by age when it was minted. Prices with fewer than ${p.min_sales} sales behind them are left blank.`}</p>
      <div className="rpc-table-wrapper">
        <table className="rpc-table rpc-table--fit">
          <thead><tr><th scope="col">Rating</th>{cols.map((c) => <th key={c.label} scope="col" style={right}>{c.label}</th>)}</tr></thead>
          <ShowMoreRows initial={12}>
            {rows.map((r) => (
              <tr key={r.overall}>
                <td className="rpc-table-cell--mono">{r.overall}</td>
                {cols.map((c) => {
                  const cell = r.cells[c.i]
                  return <td key={c.label} className="rpc-table-cell--mono" style={right} title={cell ? `${formatCount(cell.sales)} sales` : undefined}>{cell ? shortUsd(cell.median_usd) : "—"}</td>
                })}
              </tr>
            ))}
          </ShowMoreRows>
        </table>
      </div>
    </>
  )
}

function Age({ rows, now }: { rows: AgeEffect[]; now?: number }) {
  const next = mflSeasonNow(now)?.dates.find((d) => d.id === "next-season")
  return (
    <>
      <p style={body}>How a Player&rsquo;s price compares with other Players of the same rating and position, by age when it sold. 1.0× is the same price. Just-pulled Players are left out.</p>
      <div className="rpc-table-wrapper">
        <table className="rpc-table rpc-table--fit">
          <thead><tr><th scope="col">Age</th><th scope="col" style={right}>Price</th><th scope="col" style={right}>Sales</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.age}>
                <td className="rpc-table-cell--mono">{r.age}</td>
                <td className="rpc-table-cell--mono" style={right}>{times(r.ratio)}</td>
                <td className="rpc-table-cell--mono" style={right}>{formatCount(r.sales)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {next ? <p style={body}>{`Every Player turns a year older when a new season starts. ${next.label} ${seasonDateLabel(next.date)}.`}</p> : null}
    </>
  )
}

function Pace({ pace }: { pace: WindowPace }) {
  return (
    <p style={body} data-fact="window-pace">
      {`Sales follow MFL's transfer window. ${formatCount(pace.open)} a day sold from ${seasonDateLabel(pace.open_from)} to ${seasonDateLabel(pace.open_to)}, while it was open; ${formatCount(pace.closed)} a day from ${seasonDateLabel(pace.closed_from)} to ${seasonDateLabel(pace.closed_to)}, after it closed.${pace.reopens ? ` It reopens ${seasonDateLabel(pace.reopens)}.` : ""} These counts include Clubs and Packs.`}
    </p>
  )
}

export default function MflPlayerPricesBoard({ data, now }: { data: MflPlayerPrices; now?: number }) {
  return (
    <div data-testid="mfl-player-prices" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Section id="just-pulled" title="Just pulled against everyone else">
        {data.pulled_vs_others === null ? <NotRead /> : data.pulled_vs_others.length === 0 ? <TooFew days={data.days} /> : <Pulled rows={data.pulled_vs_others} p={data} />}
      </Section>
      <Section id="rating-and-age" title="Pulled Players by rating and age">
        {data.pulled_by_age === null ? <NotRead /> : data.pulled_by_age.length === 0 ? <TooFew days={data.days} /> : <ByAge rows={data.pulled_by_age} p={data} />}
      </Section>
      <Section id="age" title="What age does to a price">
        {data.age_effect === null ? <NotRead /> : data.age_effect.length === 0 ? <TooFew days={75} /> : <Age rows={data.age_effect} now={now} />}
      </Section>
      {!data.pace_read || data.pace ? (
        <Section id="window" title="When Players sell">
          {data.pace ? <Pace pace={data.pace} /> : <NotRead />}
        </Section>
      ) : null}
      <p style={body}>
        <Link href="/mfl/market">Find a Player</Link>{" to see its own price range, or "}<Link href="/mfl/collection">open your squad</Link>{"."}
      </p>
    </div>
  )
}
