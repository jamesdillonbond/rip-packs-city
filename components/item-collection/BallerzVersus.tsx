// components/item-collection/BallerzVersus.tsx
//
// Two Ballerz head to head (2026-12-24), at /ballerz/market?kind=versus&a=…&b=…. A side is a Baller
// number as people know it, or t<template id> in links RPC writes (127 numbers are shared, a template
// is not). Nothing here is a price.

import Link from "next/link"
import { formatCount } from "@/lib/format"
import { readBallerz, readBallerzByTemplate, type BallerRow } from "@/lib/flow-items/read"
import { horseOdds, parseBallerRef, pctLabel, rumbleOdds, versusHref, type HorseOdds } from "@/lib/flow-items/ballerz-versus"
import { rumblePower, shootoutExpected } from "@/lib/flow-items/streetball-gear"
import { pickupSalary } from "@/lib/flow-items/streetball-squad"
import { ballerTitle, BallerCard } from "@/components/item-collection/BallerViews"
import { card, field, grid, h2, muted, Unavailable } from "@/components/item-collection/ItemParts"

type SP = Record<string, string | string[] | undefined>
const param = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null
const small: React.CSSProperties = { ...muted, fontSize: 12, marginTop: 8 }
const num: React.CSSProperties = { textAlign: "right", whiteSpace: "nowrap" }

/** One side: the Baller, the others that share its number, or why there is none. */
type Side =
  | { state: "empty" }
  | { state: "bad" }
  | { state: "failed" }
  | { state: "none"; asked: string }
  | { state: "ok"; baller: BallerRow; twins: BallerRow[] }

async function readSide(raw: string | null): Promise<Side> {
  if (!raw || raw.trim() === "") return { state: "empty" }
  const ref = parseBallerRef(raw)
  if (!ref) return { state: "bad" }
  if ("template" in ref) {
    const r = await readBallerzByTemplate([ref.template])
    if (!r.ok) return { state: "failed" }
    const baller = r.value.get(ref.template)
    return baller ? { state: "ok", baller, twins: [] } : { state: "none", asked: "that id" }
  }
  const r = await readBallerz({ number: ref.number, limit: 12 })
  if (!r.ok) return { state: "failed" }
  // The main set (Gaia set 2) first: it is the Baller most people mean by a shared number.
  const rows = [...r.value.rows].sort((x, y) => Number(y.set_id === 2) - Number(x.set_id === 2) || x.template_id - y.template_id)
  return rows.length === 0 ? { state: "none", asked: `the number ${ref.number}` } : { state: "ok", baller: rows[0], twins: rows.slice(1) }
}

function SideNote({ side, label }: { side: Side; label: string }) {
  if (side.state === "failed") return <Unavailable what={`the ${label} Baller`} />
  if (side.state === "bad") return <p style={muted} data-state="bad-number">{`Type the ${label} Baller's number, like 1769.`}</p>
  if (side.state === "none") return <p style={muted} data-state="empty">{`No minted Baller has ${side.asked}.`}</p>
  return null
}

/** Two boxes for the two numbers; a side already chosen by link stays chosen. */
export function VersusForm({ a, b }: { a: BallerRow | null; b: BallerRow | null }) {
  const box = (name: "a" | "b", x: BallerRow | null, label: string) => (
    <label style={muted}>
      {`${label} # `}
      <input name={name} defaultValue={x ? (x.baller_number ?? `t${x.template_id}`) : ""} inputMode="numeric" placeholder="e.g. 1769" size={8} aria-label={`${label} number`} style={field} />
    </label>
  )
  return (
    <form method="get" action="/ballerz/market" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 12 }}>
      <input type="hidden" name="kind" value="versus" />
      {box("a", a, "Baller")}
      {box("b", b, "Against")}
      <button type="submit" className="rpc-chip">Compare</button>
    </form>
  )
}

/** The small form on a Baller's own page: this one is side A, the visitor types side B. */
export function CompareWith({ templateId }: { templateId: number }) {
  return (
    <form method="get" action="/ballerz/market" data-compare-with={templateId} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 12 }}>
      <input type="hidden" name="kind" value="versus" />
      <input type="hidden" name="a" value={`t${templateId}`} />
      <label style={muted}>
        {"Compare with Baller # "}
        <input name="b" inputMode="numeric" placeholder="e.g. 1769" size={8} aria-label="Baller number to compare with" style={field} />
      </label>
      <button type="submit" className="rpc-chip">Compare</button>
    </form>
  )
}

interface Line { label: string; a: number | null; b: number | null; show: (n: number) => string; low?: boolean }

function StatTable({ a, b, na, nb }: { a: BallerRow; b: BallerRow; na: string; nb: string }) {
  const whole = (n: number) => formatCount(n)
  const lines: Line[] = [
    { label: "Overall", a: a.overall, b: b.overall, show: (n) => n.toFixed(1) },
    { label: "Shooting", a: a.shooting, b: b.shooting, show: whole },
    { label: "Playmaking", a: a.playmaking, b: b.playmaking, show: whole },
    { label: "Defense", a: a.defense, b: b.defense, show: whole },
    { label: "Dunks", a: a.dunks, b: b.dunks, show: whole },
    { label: "Rarity rank", a: a.rarity_rank, b: b.rarity_rank, show: (n) => `#${formatCount(n)}`, low: true },
    { label: "Shootout rack", a: shootoutExpected(a), b: shootoutExpected(b), show: (n) => n.toFixed(2) },
    { label: "Rumble power", a: rumblePower(a), b: rumblePower(b), show: whole },
    { label: "Pickup salary", a: pickupSalary(a), b: pickupSalary(b), show: whole, low: true },
  ]
  const cell = (l: Line, me: number | null, other: number | null) => {
    const better = me !== null && other !== null && me !== other && (l.low ? me < other : me > other)
    return (
      <td className="rpc-table-cell--mono" style={num}>
        {better ? <strong style={{ color: "var(--rpc-text-primary)" }} data-better>{`${l.show(me)} ✓`}</strong> : <span style={{ color: "var(--rpc-text-secondary)" }}>{me === null ? "—" : l.show(me)}</span>}
      </td>
    )
  }
  return (
    <div className="rpc-table-wrapper">
      <table className="rpc-table rpc-table--binder rpc-table--fit">
        <thead><tr><th scope="col">Stat</th><th scope="col" style={{ textAlign: "right" }}>{na}</th><th scope="col" style={{ textAlign: "right" }}>{nb}</th></tr></thead>
        <tbody>{lines.map((l) => <tr key={l.label}><th scope="row" style={{ textAlign: "left", fontWeight: 400 }}>{l.label}</th>{cell(l, l.a, l.b)}{cell(l, l.b, l.a)}</tr>)}</tbody>
      </table>
    </div>
  )
}

function LookTable({ a, b, na, nb }: { a: BallerRow; b: BallerRow; na: string; nb: string }) {
  const rows: Array<[string, string | null, string | null]> = [["Team", a.team, b.team], ["Role", a.role, b.role], ["Body", a.body, b.body], ["Hair", a.hair, b.hair], ["Kit", a.jersey, b.jersey], ["Accessories", a.accessories, b.accessories]]
  return (
    <div className="rpc-table-wrapper">
      <table className="rpc-table rpc-table--binder rpc-table--fit">
        <thead><tr><th scope="col">Look</th><th scope="col">{na}</th><th scope="col">{nb}</th></tr></thead>
        <tbody>
          {rows.map(([label, x, y]) => <tr key={label}><th scope="row" style={{ textAlign: "left", fontWeight: 400 }}>{x !== null && x === y ? `${label} (same)` : label}</th><td>{x ?? "—"}</td><td>{y ?? "—"}</td></tr>)}
        </tbody>
      </table>
    </div>
  )
}

function GameOdds({ a, b, na, nb }: { a: BallerRow; b: BallerRow; na: string; nb: string }) {
  const horse: HorseOdds | null = horseOdds(a, b)
  const rumble = rumbleOdds(a, b)
  if (!horse && rumble === null) return null
  const sentence = (p: number) => (Math.abs(p - 0.5) < 0.005 ? "an even game" : p > 0.5 ? `${na} wins ${pctLabel(p)} of the time` : `${nb} wins ${pctLabel(1 - p)} of the time`)
  return (
    <section className="rpc-card" style={card} aria-label="If they played">
      <h2 style={h2}>If they played</h2>
      <ul style={{ ...muted, paddingLeft: 18, margin: 0 }}>
        {horse ? <li data-horse={horse.chanceA.toFixed(4)}><strong style={{ color: "var(--rpc-text-primary)" }}>H-O-R-S-E:</strong>{` ${sentence(horse.chanceA)}, with ${na} calling the ${horse.callA} and ${nb} the ${horse.callB}, the best shot for each here.`}</li> : null}
        {rumble !== null ? <li data-rumble={rumble.toFixed(4)}><strong style={{ color: "var(--rpc-text-primary)" }}>Rumble:</strong>{` ${sentence(rumble)}. The game adds a random 0 to 399 to each one's power, so an upset is common.`}</li> : null}
      </ul>
      <p style={small}>Worked out from the Streetball contracts&apos; own rules, with no Sneaker on either Baller. In H-O-R-S-E a player may rotate up to three shots; this takes one each. <a href="https://ballerz.com" target="_blank" rel="noopener noreferrer">Play on ballerz.com</a></p>
    </section>
  )
}

export async function BallerzVersus({ searchParams }: { searchParams: SP }) {
  const [sa, sb] = await Promise.all([readSide(param(searchParams.a)), readSide(param(searchParams.b))])
  const a = sa.state === "ok" ? sa.baller : null
  const b = sb.state === "ok" ? sb.baller : null
  const same = a !== null && b !== null && a.template_id === b.template_id
  const twinLine = (side: Side, other: BallerRow | null, first: boolean) => side.state === "ok" && side.twins.length > 0 ? (
    <p style={small} data-state="shared-number">
      {`#${side.baller.baller_number} belongs to more than one Baller; this is the ${side.baller.team ?? "one with no team"}. Compare instead: `}
      {side.twins.map((t, i) => <span key={t.template_id}>{i > 0 ? ", " : ""}<Link href={first ? versusHref(t.template_id, other?.template_id ?? null) : versusHref(other?.template_id ?? null, t.template_id)}>{`${t.team ?? "no team"}${t.set_id === 2 ? "" : ` (Gaia set ${t.set_id})`}`}</Link></span>)}
    </p>
  ) : null
  // Two Ballerz can carry one number, so the column heads say the team when the titles match.
  const named = (x: BallerRow, y: BallerRow) => (ballerTitle(x) === ballerTitle(y) ? `${ballerTitle(x)} (${x.team ?? `t${x.template_id}`})` : ballerTitle(x))
  // Column heads stay short enough for a phone: "#518", or the team when both carry one number.
  const head = (x: BallerRow, y: BallerRow) => (x.baller_number !== null && x.baller_number !== y.baller_number ? `#${x.baller_number}` : x.team ?? ballerTitle(x))
  return (
    <div data-ballerz-versus={a && b && !same ? `${a.template_id}-${b.template_id}` : "open"}>
      <section className="rpc-card" style={card} aria-label="Compare two Ballerz">
        <h1 style={{ ...h2, fontSize: 26 }}>Head to head</h1>
        <VersusForm a={a} b={b} />
        <SideNote side={sa} label="first" />
        <SideNote side={sb} label="second" />
        {same ? <p style={muted} data-state="same-baller">That is the same Baller twice. Pick another one to compare.</p> : null}
        {sa.state === "empty" && sb.state === "empty" ? <p style={muted}>Type two Baller numbers to see their ratings, looks and Streetball odds side by side.</p> : null}
        {a || b ? <div style={{ ...grid(130), maxWidth: 420 }}>{a ? <BallerCard b={a} /> : null}{b && !same ? <BallerCard b={b} /> : null}</div> : null}
        {twinLine(sa, b, true)}
        {twinLine(sb, a, false)}
      </section>
      {a && b && !same ? (
        <>
          <GameOdds a={a} b={b} na={named(a, b)} nb={named(b, a)} />
          <section className="rpc-card" style={card} aria-label="Ratings side by side">
            <h2 style={h2}>Side by side</h2>
            <StatTable a={a} b={b} na={head(a, b)} nb={head(b, a)} />
            <p style={small}>✓ marks the better side: higher, except rarity rank (1 is the rarest) and Pickup salary, where lower leaves more room under the cap. Shootout rack is the points expected from ten shots.</p>
            <LookTable a={a} b={b} na={head(a, b)} nb={head(b, a)} />
          </section>
        </>
      ) : null}
    </div>
  )
}
