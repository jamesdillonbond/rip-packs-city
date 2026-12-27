// components/item-collection/BallerzCatalog.tsx
//
// The Ballerz Market tab: all 9,902 Ballerz, filtered by number, team, body, role, look and least
// rating. Split out of ItemViews.tsx on 2026-12-24. Ballerz are never priced here.

import Link from "next/link"
import { formatCount } from "@/lib/format"
import { BALLERZ_SORTS, readBallerz, readBallerzFacets, readHeldBallerTemplates } from "@/lib/flow-items/read"
import { readBallerzTeamKept } from "@/lib/flow-items/ballerz-team"
import { readBallerzTraitBoard } from "@/lib/flow-items/ballerz-traits-read"
import { readSneakerz } from "@/lib/flow-items/sneakerz-read"
import { sneakerTeamFor } from "@/lib/flow-items/streetball-gear"
import { shortAddress } from "@/lib/flow-items/format"
import { card, field, grid, h2, muted, Pager, PastTheEnd, Unavailable } from "@/components/item-collection/ItemParts"
import { LookFilters } from "@/components/item-collection/BallerzTraitViews"
import { BallerCard, BallerzTeamHeader } from "@/components/item-collection/BallerViews"

type SP = Record<string, string | string[] | undefined>
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null
const intOrNull = (v: string | null) => (v !== null && /^\d+$/.test(v) ? Number(v) : null)

export async function BallerzCatalog({ searchParams, page }: { searchParams: SP; page: number }) {
  const team = one(searchParams.team)
  const body = one(searchParams.body)
  const role = one(searchParams.role)
  const number = intOrNull(one(searchParams.number))
  // 2026-12-24 (Trevor: "incorporate Ballerz stats and traits"): look and minimum-rating filters.
  const hair = one(searchParams.hair)
  const face = one(searchParams.face)
  const accessory = one(searchParams.accessory)
  const jersey = one(searchParams.jersey)
  const minOf = (k: string) => { const v = intOrNull(one(searchParams[`min_${k}`])); return v !== null && v > 0 && v <= 99 ? v : null }
  const mins = { overall: minOf("overall"), shooting: minOf("shooting"), playmaking: minOf("playmaking"), defense: minOf("defense"), dunks: minOf("dunks") }
  const sortRaw = one(searchParams.sort)
  const sort = BALLERZ_SORTS.find((s) => s === sortRaw) ?? "number"
  const per = 48
  // ?wallet=0x… marks the Ballerz that wallet held at the census's last check (binder → team links carry it).
  const walletRaw = (one(searchParams.wallet) ?? "").trim().toLowerCase()
  const wallet = /^0x[0-9a-f]{16}$/.test(walletRaw) ? walletRaw : null
  const [list, facets, teamHead, teamSneakerz, traitBoard] = await Promise.all([
    readBallerz({ team, body, role, number, hair, face, accessory, jersey, min: mins, sort, limit: per, offset: (page - 1) * per }),
    readBallerzFacets(),
    // 2026-12-26: the kept reader. ?team= is the visitor's text; a name no Baller is on is never kept.
    team ? readBallerzTeamKept(team) : Promise.resolve(null),
    // 2026-12-11: Sneakerz in this team's colors (a Streetball team match for its Ballerz).
    team ? readSneakerz({ team: sneakerTeamFor(team), limit: 1 }) : Promise.resolve(null),
    readBallerzTraitBoard(),
  ])
  const minParams = Object.fromEntries(Object.entries(mins).map(([k, v]) => [`min_${k}`, v]))
  const q = (p: Record<string, string | number | null>) => {
    const u = new URLSearchParams()
    const merged = { number, team, body, role, hair, face, accessory, jersey, ...minParams, sort: sort === "number" ? null : sort, wallet, page: null, ...p }
    for (const [k, v] of Object.entries(merged)) if (v !== null && v !== undefined && v !== "") u.set(k, String(v))
    const s = u.toString()
    return `/ballerz/market${s ? `?${s}` : ""}`
  }
  const minCount = Object.values(mins).filter((v) => v !== null).length
  const moreFilters = (hair ? 1 : 0) + (face ? 1 : 0) + (accessory ? 1 : 0) + (jersey ? 1 : 0) + minCount
  const filtered = !!(team || body || role || number !== null) || moreFilters > 0
  const held = wallet && list.ok ? await readHeldBallerTemplates(wallet, list.value.rows.map((b) => b.template_id)) : null
  return (
    <section className="rpc-card" style={card} aria-label="BALLERZ catalog">
      <h2 style={h2}>BALLERZ catalog</h2>
      <p style={{ ...muted, marginBottom: 8 }}><Link href="/ballerz/market?kind=sneaker">Sneakerz catalog →</Link>{" · "}<Link href="/ballerz/traits">Every trait and how rare it is →</Link>{" · "}<Link href="/ballerz/market?kind=versus">Compare two Ballerz →</Link>{" · "}<Link href="/ballerz/market?kind=pickup">Three on three odds →</Link></p>
      <form method="get" action="/ballerz/market" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12, alignItems: "center" }}>
        <label style={muted}>
          {"Baller # "}
          <input name="number" inputMode="numeric" pattern="[0-9]*" defaultValue={number ?? ""} placeholder="e.g. 1769" size={7} aria-label="Baller number" style={field} />
        </label>
        <label style={muted}>
          {"Team "}
          <select name="team" defaultValue={team ?? ""} aria-label="Team" style={{ ...field, maxWidth: 220 }}>
            <option value="">All teams</option>
            {facets.ok ? facets.value.teams.map((t) => <option key={t.team} value={t.team}>{`${t.team} (${t.n})`}</option>) : null}
          </select>
        </label>
        <label style={muted}>
          {"Body "}
          <select name="body" defaultValue={body ?? ""} aria-label="Body" style={field}>
            <option value="">Any</option>
            {facets.ok ? facets.value.bodies.map((t) => <option key={t.v} value={t.v}>{`${t.v} (${formatCount(t.n)})`}</option>) : null}
          </select>
        </label>
        <label style={muted}>
          {"Role "}
          <select name="role" defaultValue={role ?? ""} aria-label="Role" style={field}>
            <option value="">Any</option>
            {facets.ok ? facets.value.roles.map((t) => <option key={t.v} value={t.v}>{`${t.v} (${formatCount(t.n)})`}</option>) : null}
          </select>
        </label>
        <label style={muted}>
          {"Sort "}
          <select name="sort" defaultValue={sort} aria-label="Sort" style={field}>
            <option value="number">Baller #</option>
            <option value="overall">Overall</option>
            <option value="rarity">Rarity</option>
            <option value="shootout">Shootout (expected rack)</option>
            <option value="shooting">Shooting</option>
            <option value="playmaking">Playmaking</option>
            <option value="defense">Defense</option>
            <option value="dunks">Dunks</option>
          </select>
        </label>
        <LookFilters board={traitBoard} hair={hair} face={face} accessory={accessory} jersey={jersey} mins={mins} set={moreFilters} />
        {wallet ? <input type="hidden" name="wallet" value={wallet} /> : null}
        <button type="submit" className="rpc-chip">Apply</button>
        {filtered ? <Link href={wallet ? `/ballerz/market?wallet=${wallet}` : "/ballerz/market"} style={muted}>Clear</Link> : null}
      </form>
      {!facets.ok ? <p style={{ ...muted, marginBottom: 8 }} data-state="read-failed">{"Team, body and role filters couldn't load right now; the catalog below is complete."}</p> : null}
      {teamHead ? <BallerzTeamHeader team={teamHead} sneakerz={teamSneakerz} /> : null}
      {wallet && held ? (
        held.ok ? (
          <p style={{ ...muted, marginBottom: 12 }} data-ballerz-held-for={wallet}>
            {`Outlined: the Ballerz on this page that `}
            <Link href={`/ballerz/collection?wallet=${wallet}`} prefetch={false}>{shortAddress(wallet)}</Link>
            {` held at RPC's last daily check (${formatCount(held.value.size)} of ${formatCount(list.ok ? list.value.rows.length : 0)} shown). `}
            <Link href={q({ wallet: null })}>Stop marking</Link>
          </p>
        ) : (
          <p style={{ ...muted, marginBottom: 12 }} data-state="read-failed">{"Couldn't read which of these Ballerz that wallet holds right now, so none are marked."}</p>
        )
      ) : null}
      {!list.ok ? <Unavailable what="the catalog" /> : list.value.rows.length === 0 && page > 1 ? (
        <PastTheEnd page={page} firstHref={q({})} />
      ) : list.value.rows.length === 0 ? (
        <p style={muted} data-state="empty">{number !== null && !team && !body && !role && moreFilters === 0 ? `No minted Baller has the number ${number}.` : "No Ballerz match these filters."}</p>
      ) : (
        <>
          <div style={grid(150)}>
            {list.value.rows.map((b) => <BallerCard key={b.template_id} b={b} held={held?.ok === true && held.value.has(b.template_id)} />)}
          </div>
          <Pager page={page} hasMore={list.value.total !== null ? page * per < list.value.total : list.value.rows.length === per} total={list.value.total} hrefFor={(p) => q({ page: p })} prev="← Previous" next="Next →" />
        </>
      )}
    </section>
  )
}
