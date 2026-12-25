// components/item-collection/BallerzPickup.tsx
//
// Three on three (2026-12-24), at /ballerz/market?kind=pickup&a1=…&sa1=…&b1=…: the odds of a Streetball
// Pickup game between two squads, by the contract's own rules. One squad alone is set against three
// Ballerz with middle ratings. Nothing here is a price; "salary" is a game rule.

import Link from "next/link"
import type { BallerRow, Read } from "@/lib/flow-items/read"
import { sneakerHref, type SneakerRow } from "@/lib/flow-items/sneakerz-read"
import { gameSkills, isRated, readBallerSide, readCourtSquad, readSneakerSide, type CourtPlayer, type Side } from "@/lib/flow-items/streetball-sides"
import { readBallerzTraitBoard } from "@/lib/flow-items/ballerz-traits-read"
import { courtHref, pctLabel } from "@/lib/flow-items/ballerz-versus"
import { DEFAULT_SALARY_CAP, pickupSalary, SQUAD_SIZE, type FullSkills } from "@/lib/flow-items/streetball-squad"
import { pickupOdds } from "@/lib/flow-items/streetball-pickup-odds"
import { readStreetballSummary } from "@/lib/flow-items/streetball"
import { ballerHref, timeAgo } from "@/lib/flow-items/format"
import { ballerTitle } from "@/components/item-collection/BallerViews"
import { boxValue, NumberRows, SideNote } from "@/components/item-collection/BallerzVersus"
import { card, h2, muted } from "@/components/item-collection/ItemParts"

type SP = Record<string, string | string[] | undefined>
const param = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null
const small: React.CSSProperties = { ...muted, fontSize: 12, marginTop: 8 }
const strong: React.CSSProperties = { color: "var(--rpc-text-primary)" }

interface Seat { baller: Side<BallerRow>; sneaker: Side<SneakerRow> }
interface Player { b: BallerRow; g: SneakerRow | null }

const readSquad = (sp: SP, side: "a" | "b"): Promise<Seat[]> => Promise.all(Array.from({ length: SQUAD_SIZE }, async (_, i) => {
  const [baller, sneaker] = await Promise.all([readBallerSide(param(sp[`${side}${i + 1}`])), readSneakerSide(param(sp[`s${side}${i + 1}`]))])
  return { baller, sneaker }
}))

/** The three players, once every box that was filled in was read and rated; null otherwise. */
function players(seats: Seat[]): Player[] | null {
  const out: Player[] = []
  for (const s of seats) {
    if (s.baller.state !== "ok" || !isRated(s.baller.row) || (s.sneaker.state !== "ok" && s.sneaker.state !== "empty")) return null
    out.push({ b: s.baller.row, g: s.sneaker.state === "ok" ? s.sneaker.row : null })
  }
  return out
}

const skillsOf = (squad: Player[]): FullSkills[] => gameSkills(squad.map((p) => ({ baller: p.b, sneaker: p.g })))
/** The waiting squad as filled-in boxes. */
const courtSeats = (squad: CourtPlayer[]): Seat[] => squad.map((p) => ({ baller: { state: "ok", row: p.baller, twins: [] }, sneaker: p.sneaker ? { state: "ok", row: p.sneaker, twins: [] } : { state: "empty" } }))

/** Why the contract would turn these squads away, in its own rules. */
export function pickupProblems(a: Player[], b: Player[] | null, cap: number): string[] {
  const out: string[] = []
  const twice = (ids: number[]) => new Set(ids).size !== ids.length
  for (const [name, squad] of [["Squad 1", a], ["Squad 2", b]] as const) {
    if (!squad) continue
    if (twice(squad.map((p) => p.b.template_id))) out.push(`${name} has the same Baller twice.`)
    if (twice(squad.flatMap((p) => (p.g ? [p.g.template_id] : [])))) out.push(`${name} has one Sneaker on two Ballerz.`)
    const pay = squad.reduce((n, p) => n + (pickupSalary(p.b) ?? 0), 0)
    if (pay > cap) out.push(`${name} costs ${pay}, over the salary cap of ${cap}.`)
  }
  if (b && a.some((p) => b.some((q) => q.b.template_id === p.b.template_id))) out.push("A Baller cannot play for both squads.")
  return out
}

function PickupForm({ a, b }: { a: Seat[]; b: Seat[] }) {
  const squad = (side: "a" | "b", seats: Seat[], title: string) => (
    <fieldset style={{ border: "1px solid var(--rpc-border)", borderRadius: 8, padding: 10, margin: 0, minWidth: 0 }}>
      <legend className="rpc-label">{title}</legend>
      <NumberRows rows={seats.map((s, i) => ({
        ballerName: `${side}${i + 1}`, baller: s.baller.state === "ok" ? boxValue(s.baller.row.baller_number, s.baller.row.template_id) : "", ballerAria: `${title}, Baller ${i + 1} number`,
        sneakerName: `s${side}${i + 1}`, sneaker: s.sneaker.state === "ok" ? boxValue(s.sneaker.row.sneaker_number, s.sneaker.row.template_id) : "", sneakerAria: `${title}, Sneaker ${i + 1} number, optional`,
      }))} />
    </fieldset>
  )
  return (
    <form method="get" action="/ballerz/market" style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))", marginBottom: 12 }}>
      <input type="hidden" name="kind" value="pickup" />
      {squad("a", a, "Squad 1")}
      {squad("b", b, "Squad 2")}
      <div style={{ gridColumn: "1 / -1" }}><button type="submit" className="rpc-chip">See the odds</button></div>
    </form>
  )
}

function Roster({ title, squad, cap }: { title: string; squad: Player[]; cap: number }) {
  const skills = skillsOf(squad)
  const team = squad[0].b.team
  const oneTeam = team !== null && squad.every((p) => p.b.team === team)
  const captains = squad.filter((p) => p.b.role === "Captain").length
  return (
    <div data-squad={title}>
      <h3 className="rpc-label" style={{ margin: "12px 0 4px" }}>{`${title} · salary ${squad.reduce((n, p) => n + (pickupSalary(p.b) ?? 0), 0)} of ${cap}`}</h3>
      <ul style={{ ...muted, margin: 0, paddingLeft: 18 }}>
        {squad.map((p, i) => (
          <li key={i}>
            <Link href={ballerHref(p.b.template_id)}>{ballerTitle(p.b)}</Link>
            {p.g ? <>{" in "}<Link href={sneakerHref(p.g.template_id)}>{`Sneaker #${p.g.sneaker_number ?? p.g.template_id}`}</Link></> : null}
            {`: SHT ${skills[i].shooting} · PLY ${skills[i].playmaking} · DEF ${skills[i].defense} · DNK ${skills[i].dunks}`}
          </li>
        ))}
      </ul>
      {oneTeam || captains > 0 ? <p style={{ ...small, marginTop: 4 }}>{[oneTeam ? `All ${team}: +1 to every skill.` : null, captains > 0 ? "A Captain gives the other two +1 playmaking and +1 defense." : null].filter(Boolean).join(" ")}</p> : null}
    </div>
  )
}

export async function BallerzPickup({ searchParams }: { searchParams: SP }) {
  const [seatsA, typedB, streetball, board] = await Promise.all([readSquad(searchParams, "a"), readSquad(searchParams, "b"), readStreetballSummary(), readBallerzTraitBoard()])
  // ?b=court (2026-12-24): Squad 2 is whoever waits on the Pickup court now.
  const wantCourt = param(searchParams.b) === "court"
  const court: Read<CourtPlayer[] | null> | null = wantCourt ? await readCourtSquad(streetball) : null
  const seatsB = court?.ok && court.value ? courtSeats(court.value) : typedB
  const cap = (streetball.ok ? streetball.value.pickupSalaryCap : null) ?? DEFAULT_SALARY_CAP
  const waiting = streetball.ok ? streetball.value.pickupWaiting.length : 0
  const bEmpty = seatsB.every((s) => s.baller.state === "empty" && s.sneaker.state === "empty")
  const a = players(seatsA), b = players(seatsB)
  const problems = a ? pickupProblems(a, b, cap) : []
  // Only a rule that makes the matchup impossible hides the odds; a payroll over the cap is said beside them.
  const impossible = problems.some((x) => !x.includes("salary cap"))
  const mid = board.ok ? board.value.ratings : null
  const middle: FullSkills | null = mid?.dunks && mid.shooting && mid.playmaking && mid.defense
    ? { dunks: mid.dunks.p50, shooting: mid.shooting.p50, playmaking: mid.playmaking.p50, defense: mid.defense.p50 } : null
  const rival = b ? skillsOf(b) : bEmpty && middle ? [middle, middle, middle] : null
  const odds = a && rival && !impossible ? pickupOdds(skillsOf(a), rival) : null
  const anything = [...seatsA, ...seatsB].some((s) => s.baller.state !== "empty")
  const notes = ([["Squad 1", seatsA], ["Squad 2", seatsB]] as const).flatMap(([name, seats]) => seats.flatMap((s, i) => [
    <SideNote key={`${name}b${i}`} side={s.baller} what={`${name}, Baller ${i + 1}`} />, <SideNote key={`${name}s${i}`} side={s.sneaker} what={`${name}, Sneaker ${i + 1}`} />,
  ]))
  const away = b ? "Squad 2" : "three average Ballerz"
  return (
    <div data-ballerz-pickup={odds ? odds.chanceA.toFixed(4) : "open"}>
      <section className="rpc-card" style={card} aria-label="Three on three odds">
        <h1 style={{ ...h2, fontSize: 26 }}>Three on three</h1>
        <p style={{ ...muted, marginBottom: 12 }}>{`Who wins a Streetball Pickup game: three Ballerz a side, first to 11, under a salary cap of ${cap}. Leave Squad 2 empty to see how Squad 1 does against three average Ballerz.`}</p>
        <PickupForm a={seatsA} b={seatsB} />
        {notes}
        {court && !court.ok ? <p style={muted} data-state="read-failed">{"Couldn't read the squad on the court right now."}</p> : null}
        {court?.ok && court.value === null ? <p style={muted} data-state="court-empty">No squad is waiting on the court right now.</p> : null}
        {court?.ok && court.value ? <p style={muted} data-court="1">{`Squad 2 is the one waiting on the Pickup court, read from Flow ${streetball.ok ? timeAgo(streetball.value.readAt) : "just now"}.`}</p> : null}
        {anything && !a && seatsA.every((s) => s.baller.state === "ok" || s.baller.state === "empty") ? <p style={muted} data-state="short-squad">Squad 1 needs three Ballerz.</p> : null}
        {a && !b && !bEmpty && seatsB.every((s) => s.baller.state === "ok" || s.baller.state === "empty") ? <p style={muted} data-state="short-squad">Squad 2 needs three Ballerz, or none.</p> : null}
        {problems.map((x) => <p key={x} style={muted} data-state="not-allowed">{`${x} The game would not let ${x.startsWith("Squad") ? "it" : "them"} on the court.`}</p>)}
        <p style={small}>{!wantCourt && waiting === SQUAD_SIZE ? <><Link href={courtHref()} prefetch={false}>Play the squad on the court now →</Link>{" · "}</> : null}<Link href="/ballerz/market?kind=versus">One on one: head to head →</Link></p>
      </section>
      {a && !impossible ? (
        <section className="rpc-card" style={card} aria-label="The odds">
          <h2 style={h2}>The odds</h2>
          {odds ? (
            <p style={muted} data-pickup-odds>
              <strong style={strong}>{odds.chanceA >= 0.5 ? `Squad 1 wins ${pctLabel(odds.chanceA)} of the time` : `${b ? away : "Three average Ballerz"} win${b ? "s" : ""} ${pctLabel(1 - odds.chanceA)} of the time`}</strong>
              {`, by ${Math.max(odds.scoreA, odds.scoreB).toFixed(1)} to ${Math.min(odds.scoreA, odds.scoreB).toFixed(1)} on average.`}
            </p>
          ) : bEmpty ? <p style={muted} data-state="read-failed">{"Couldn't read the average ratings right now. Fill in Squad 2 to see odds."}</p> : null}
          <Roster title="Squad 1" squad={a} cap={cap} />
          {b ? <Roster title="Squad 2" squad={b} cap={cap} /> : middle && bEmpty ? <p style={small}>{`An average Baller here has the middle rating of all Ballerz: SHT ${middle.shooting} · PLY ${middle.playmaking} · DEF ${middle.defense} · DNK ${middle.dunks}.`}</p> : null}
          <p style={small}>Worked out from the Pickup contract&apos;s own rules for every possession: who gets the ball, steals, shots, rebounds. Skills shown include Sneakerz and squad lifts. <a href="https://ballerz.com" target="_blank" rel="noopener noreferrer">Play on ballerz.com</a></p>
        </section>
      ) : null}
    </div>
  )
}
