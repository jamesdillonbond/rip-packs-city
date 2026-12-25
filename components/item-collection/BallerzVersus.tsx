// components/item-collection/BallerzVersus.tsx
//
// Two Ballerz head to head (2026-12-24), at /ballerz/market?kind=versus&a=…&b=…. A side is a Baller
// number as people know it, or t<template id> in links RPC writes (127 numbers are shared, a template
// is not); sa and sb are the Sneakerz they lace, if any. Nothing here is a price.

import Link from "next/link"
import { formatCount } from "@/lib/format"
import type { BallerRow } from "@/lib/flow-items/read"
import { sneakerHref, type SneakerRow } from "@/lib/flow-items/sneakerz-read"
import { readBallerSide, readSneakerSide, type Side } from "@/lib/flow-items/streetball-sides"
import { horseOdds, pctLabel, rumbleOdds, versusHref, type HorseOdds } from "@/lib/flow-items/ballerz-versus"
import { boostLine, boostOn, rumblePower, shootoutExpected, withBoost, type Skills } from "@/lib/flow-items/streetball-gear"
import { pickupSalary } from "@/lib/flow-items/streetball-squad"
import { ballerTitle, BallerCard } from "@/components/item-collection/BallerViews"
import { card, field, grid, h2, muted, Unavailable } from "@/components/item-collection/ItemParts"

type SP = Record<string, string | string[] | undefined>
const param = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null
const small: React.CSSProperties = { ...muted, fontSize: 12, marginTop: 8 }
const num: React.CSSProperties = { textAlign: "right", whiteSpace: "nowrap" }

export function SideNote({ side, what }: { side: Side<unknown>; what: string }) {
  if (side.state === "failed") return <Unavailable what={what} />
  const name = what.charAt(0).toUpperCase() + what.slice(1)
  if (side.state === "bad") return <p style={muted} data-state="bad-number">{`${name}: type its number, like 1769.`}</p>
  if (side.state === "none") return <p style={muted} data-state="empty">{`${name}: nothing minted has ${side.asked}.`}</p>
  return null
}

/** The value a box shows for a chosen row: its number, or the t<id> form when it has none. */
export const boxValue = (n: number | null | undefined, template: number | undefined): string => (n != null ? String(n) : template !== undefined ? `t${template}` : "")

export interface NumberRow { ballerName: string; baller: string; ballerAria: string; sneakerName: string; sneaker: string; sneakerAria: string }

/** Rows of two number boxes, Baller and Sneaker side by side, so six players still fit a phone. */
export function NumberRows({ rows }: { rows: NumberRow[] }) {
  const box: React.CSSProperties = { ...field, width: "100%", minWidth: 0, boxSizing: "border-box" }
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, width: "100%", maxWidth: 320 }}>
      <span className="rpc-label" aria-hidden="true">Baller #</span>
      <span className="rpc-label" aria-hidden="true">Sneaker #</span>
      {rows.map((r) => [
        <input key={r.ballerName} name={r.ballerName} defaultValue={r.baller} inputMode="numeric" placeholder="e.g. 1769" aria-label={r.ballerAria} style={box} />,
        <input key={r.sneakerName} name={r.sneakerName} defaultValue={r.sneaker} inputMode="numeric" placeholder="none" aria-label={r.sneakerAria} style={box} />,
      ])}
    </div>
  )
}

/** A number box for each side's Baller and the Sneaker it laces (optional). */
export function VersusForm({ a, b, ga, gb }: { a: BallerRow | null; b: BallerRow | null; ga: SneakerRow | null; gb: SneakerRow | null }) {
  const row = (name: "a" | "b", x: BallerRow | null, g: SneakerRow | null, which: string): NumberRow => ({
    ballerName: name, baller: boxValue(x?.baller_number, x?.template_id), ballerAria: `${which} Baller number`,
    sneakerName: `s${name}`, sneaker: boxValue(g?.sneaker_number, g?.template_id), sneakerAria: `${which} Baller's Sneaker number, optional`,
  })
  return (
    <form method="get" action="/ballerz/market" style={{ display: "grid", gap: 8, marginBottom: 12, justifyItems: "start" }}>
      <input type="hidden" name="kind" value="versus" />
      <NumberRows rows={[row("a", a, ga, "First"), row("b", b, gb, "Second")]} />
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

function StatTable({ a, b, na, nb, ka, kb }: { a: BallerRow; b: BallerRow; na: string; nb: string; ka: Skills; kb: Skills }) {
  const whole = (n: number) => formatCount(n)
  const lines: Line[] = [
    { label: "Overall", a: a.overall, b: b.overall, show: (n) => n.toFixed(1) },
    { label: "Shooting", a: a.shooting, b: b.shooting, show: whole },
    { label: "Playmaking", a: a.playmaking, b: b.playmaking, show: whole },
    { label: "Defense", a: a.defense, b: b.defense, show: whole },
    { label: "Dunks", a: a.dunks, b: b.dunks, show: whole },
    { label: "Rarity rank", a: a.rarity_rank, b: b.rarity_rank, show: (n) => `#${formatCount(n)}`, low: true },
    { label: "Shootout rack", a: shootoutExpected(ka), b: shootoutExpected(kb), show: (n) => n.toFixed(2) },
    { label: "Rumble power", a: rumblePower(ka), b: rumblePower(kb), show: whole },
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
  const rows: Array<[string, string | null, string | null]> = [["Team", a.team, b.team], ["Role", a.role, b.role], ["Body", a.body, b.body], ["Hair", a.hair, b.hair], ["Face", a.face ?? null, b.face ?? null], ["Kit", a.jersey, b.jersey], ["Accessories", a.accessories, b.accessories]]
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

function GameOdds({ a, b, na, nb, geared }: { a: Skills; b: Skills; na: string; nb: string; geared: boolean }) {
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
      <p style={small}>Worked out from the Streetball contracts&apos; own rules{geared ? ", with the Sneakerz above laced up" : ", with no Sneaker on either Baller"}. In H-O-R-S-E a player may rotate up to three shots; this takes one each. <a href="https://ballerz.com" target="_blank" rel="noopener noreferrer">Play on ballerz.com</a></p>
    </section>
  )
}

/** What a Sneaker does for its Baller, in one line. */
export function LacedLine({ b, g }: { b: BallerRow; g: SneakerRow }) {
  const boost = boostOn(b.team, g)
  return (
    <p style={small} data-laced={g.template_id}>
      {`${ballerTitle(b)} laces `}
      <Link href={sneakerHref(g.template_id)}>{`Sneaker #${g.sneaker_number ?? g.template_id}`}</Link>
      {`: ${boostLine(boost) || "no boost"}${boost.teamMatch ? ", team colors included" : ""}.`}
    </p>
  )
}

const rowOf = <T,>(s: Side<T>): T | null => (s.state === "ok" ? s.row : null)

export async function BallerzVersus({ searchParams }: { searchParams: SP }) {
  const [sideA, sideB, gearA, gearB] = await Promise.all([
    readBallerSide(param(searchParams.a)), readBallerSide(param(searchParams.b)), readSneakerSide(param(searchParams.sa)), readSneakerSide(param(searchParams.sb)),
  ])
  const a = rowOf(sideA), b = rowOf(sideB)
  const ga = rowOf(gearA), gb = rowOf(gearB)
  const same = a !== null && b !== null && a.template_id === b.template_id
  // One Sneaker cannot be on two Ballerz, and a Sneaker that was asked for but not read must not be left out quietly.
  const sharedGear = ga !== null && gb !== null && ga.template_id === gb.template_id
  const gearUnread = [gearA, gearB].some((g) => g.state !== "ok" && g.state !== "empty")
  const kit = (x: BallerRow, g: SneakerRow | null): Skills => (g ? withBoost(x, boostOn(x.team, g)) : x)
  const link = (na: number | null, nb: number | null) => versusHref(na, nb, ga?.template_id ?? null, gb?.template_id ?? null)
  const twinLine = (side: Side<BallerRow>, other: BallerRow | null, first: boolean) => side.state === "ok" && side.twins.length > 0 ? (
    <p style={small} data-state="shared-number">
      {`#${side.row.baller_number} belongs to more than one Baller; this is the ${side.row.team ?? "one with no team"}. Compare instead: `}
      {side.twins.map((t, i) => <span key={t.template_id}>{i > 0 ? ", " : ""}<Link href={first ? link(t.template_id, other?.template_id ?? null) : link(other?.template_id ?? null, t.template_id)}>{`${t.team ?? "no team"}${t.set_id === 2 ? "" : ` (Gaia set ${t.set_id})`}`}</Link></span>)}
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
        <VersusForm a={a} b={b} ga={ga} gb={gb} />
        <SideNote side={sideA} what="the first Baller" />
        <SideNote side={sideB} what="the second Baller" />
        <SideNote side={gearA} what="the first Baller's Sneaker" />
        <SideNote side={gearB} what="the second Baller's Sneaker" />
        {same ? <p style={muted} data-state="same-baller">That is the same Baller twice. Pick another one to compare.</p> : null}
        {sharedGear ? <p style={muted} data-state="same-sneaker">Two Ballerz cannot lace the same Sneaker. Pick another one to see the odds.</p> : null}
        {sideA.state === "empty" && sideB.state === "empty" ? <p style={muted}>Type two Baller numbers to see their ratings, looks and Streetball odds side by side. A Sneaker is optional.</p> : null}
        {a || b ? <div style={{ ...grid(130), maxWidth: 420 }}>{a ? <BallerCard b={a} /> : null}{b && !same ? <BallerCard b={b} /> : null}</div> : null}
        {a && ga ? <LacedLine b={a} g={ga} /> : null}
        {b && gb && !same ? <LacedLine b={b} g={gb} /> : null}
        {twinLine(sideA, b, true)}
        {twinLine(sideB, a, false)}
        <p style={small}><Link href="/ballerz/market?kind=pickup">Three on three: squad odds →</Link></p>
      </section>
      {a && b && !same ? (
        <>
          {gearUnread || sharedGear ? null : <GameOdds a={kit(a, ga)} b={kit(b, gb)} na={named(a, b)} nb={named(b, a)} geared={ga !== null || gb !== null} />}
          <section className="rpc-card" style={card} aria-label="Ratings side by side">
            <h2 style={h2}>Side by side</h2>
            <StatTable a={a} b={b} na={head(a, b)} nb={head(b, a)} ka={kit(a, ga)} kb={kit(b, gb)} />
            <p style={small}>{`✓ marks the better side: higher, except rarity rank (1 is the rarest) and Pickup salary, where lower leaves more room under the cap. Shootout rack is the points expected from ten shots.${ga || gb ? " Shootout and Rumble count the Sneakerz; the ratings are the Ballerz' own." : ""}`}</p>
            <LookTable a={a} b={b} na={head(a, b)} nb={head(b, a)} />
          </section>
        </>
      ) : null}
    </div>
  )
}
