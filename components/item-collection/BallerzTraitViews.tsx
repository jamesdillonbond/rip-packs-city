// components/item-collection/BallerzTraitViews.tsx
//
// BALLERZ stats and traits (2026-12-24, Trevor: "Figure out how we can incorporate Ballerz stats and
// traits"): the Teams tab, a page per team, the Traits tab, and a Baller's look-alikes. Same rules as
// BallerViews: a failed read says so (or shows nothing), "found" is what the holder census located,
// and nothing here is a price.

import Link from "next/link"
import { notFound } from "next/navigation"
import { formatCount } from "@/lib/format"
import { readBallerz, type BallerRow, type Read } from "@/lib/flow-items/read"
import { readBallerzTeamKept } from "@/lib/flow-items/ballerz-team"
import { readSneakerz } from "@/lib/flow-items/sneakerz-read"
import { ballerHref } from "@/lib/flow-items/format"
import { sneakerTeamFor } from "@/lib/flow-items/streetball-gear"
import { latestPlayedSeason, readStreetballSummary, seasonLinesForTeam, seasonStandings, type StreetballRead, type StreetballSeasonTable } from "@/lib/flow-items/streetball"
import { RATING_KEYS, ballerzTeamHref, teamRanking, traitHref, traitLines, type BallerTrait, type RatingKey, type TraitBoard, type TraitLine } from "@/lib/flow-items/ballerz-traits"
import { ballerzTeamFromSlug, readBallerzTraitBoard, type SimilarBaller } from "@/lib/flow-items/ballerz-traits-read"
import { BallerCard, BallerzTeamHeader } from "@/components/item-collection/BallerViews"
import { card, field, grid, h2, muted, Stat, Unavailable } from "@/components/item-collection/ItemParts"

const RATING_LABEL: Record<RatingKey, string> = { overall: "Overall", shooting: "Shooting", playmaking: "Playmaking", defense: "Defense", dunks: "Dunks" }
const one = (n: number | null) => (n === null ? "—" : n.toFixed(1))
const plural = (n: number, noun: string) => `${formatCount(n)} ${noun}${n === 1 ? "" : "s"}`
const right: React.CSSProperties = { textAlign: "right" }
const small: React.CSSProperties = { ...muted, fontSize: 12, marginTop: 8 }
const marketHref = (p: Record<string, string>) => `/ballerz/market?${new URLSearchParams(p).toString()}`
const pct = (n: number, total: number) => { const v = (n / total) * 100; return `${v.toFixed(v < 1 ? 2 : 1)}%` }
const winPct = (w: number, l: number) => (w + l === 0 ? "—" : (w / (w + l)).toFixed(3).replace(/^0/, ""))
/** "Oct 5, 2026" in Pacific time, from unix seconds. */
const dayOf = (s: number) => new Date(s * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles" })

/** Sizes to its columns: `.rpc-table` alone is 900px wide, which on a phone hides every number behind a sideways scroll. */
const TABLE = "rpc-table rpc-table--binder rpc-table--fit"

function BestBaller({ t, short = false }: { t: TraitLine; short?: boolean }) {
  if (t.bestTemplate === null) return <>—</>
  return <Link href={ballerHref(t.bestTemplate)} prefetch={false} style={{ whiteSpace: "nowrap" }} title={`Overall ${one(t.best)}`}>{`${t.bestNumber !== null ? `#${t.bestNumber}` : "Baller"}${short ? "" : ` · ${one(t.best)}`}`}</Link>
}

// ───────────────────────── Teams tab ─────────────────────────

function SeasonTable({ s, season, known }: { s: StreetballSeasonTable; season: number; known: Set<string> }) {
  const rows = seasonStandings(s, season)
  const row = (t: (typeof rows)[number], i: number) => (
    <tr key={t.team}>
      <td className="rpc-table-cell--mono">{i + 1}</td>
      <td>{known.has(t.team) ? <Link href={ballerzTeamHref(t.team)} prefetch={false}>{t.team}</Link> : t.team}</td>
      <td className="rpc-table-cell--mono" style={{ ...right, whiteSpace: "nowrap" }}>{`${t.wins}-${t.losses}`}</td>
      <td className="rpc-table-cell--mono" style={right}>{winPct(t.wins, t.losses)}</td>
      <td className="rpc-table-cell--mono" style={right}>{formatCount(t.points)}</td>
    </tr>
  )
  const head = (
    <thead><tr><th scope="col">#</th><th scope="col">Team</th><th scope="col" style={right}>W-L</th><th scope="col" style={right}>Win %</th><th scope="col" style={right}>Points</th></tr></thead>
  )
  return (
    <>
      <div className="rpc-table-wrapper"><table className={TABLE}>{head}<tbody>{rows.slice(0, 10).map(row)}</tbody></table></div>
      {rows.length > 10 ? (
        <details style={{ marginTop: 8 }}>
          <summary style={{ ...muted, cursor: "pointer" }}>{`The other ${formatCount(rows.length - 10)} teams that played`}</summary>
          <div className="rpc-table-wrapper" style={{ marginTop: 8 }}><table className={TABLE}>{head}<tbody>{rows.slice(10).map((t, i) => row(t, i + 10))}</tbody></table></div>
        </details>
      ) : null}
    </>
  )
}

export function StreetballSeasonSection({ streetball, teams }: { streetball: StreetballRead; teams: string[] }) {
  const s = streetball.ok ? streetball.value.season : null
  if (s === null) {
    return <section className="rpc-card" style={card} aria-label="Streetball seasons"><h2 style={h2}>Streetball seasons</h2><Unavailable what="the Streetball standings from Flow" /></section>
  }
  const known = new Set(teams)
  // "Over" is judged at the moment the standings were read from Flow, not at render.
  const readAt = streetball.ok ? Date.parse(streetball.value.readAt) / 1000 : 0
  const latest = latestPlayedSeason(s)
  const endOf = (k: number) => s.startsAt + (k + 1) * s.lengthSeconds
  const champ = (k: number) => s.champions.find((c) => c.season === k)?.team ?? null
  // The richest table to open on: the latest season with a crowned champion, else the latest played.
  const crowned = s.champions.length > 0 ? s.champions[0].season : null
  const main = crowned ?? latest
  const others = [...new Set(s.teams.map((t) => t.season))].filter((k) => k !== main).sort((a, b) => b - a)
  const title = (k: number) => `Season ${k + 1} · ${dayOf(s.startsAt + k * s.lengthSeconds)} – ${dayOf(endOf(k))}`
  return (
    <section className="rpc-card" style={card} aria-label="Streetball seasons" data-streetball-season={s.current}>
      <h2 style={h2}>Streetball seasons</h2>
      <p style={{ ...muted, marginBottom: 12 }}>
        {"Teams earn a record in Streetball's 3-on-3 Pickup games on Flow: each Baller that plays gives its team one win or one loss. "}
        {latest === null ? "No team has played yet." : latest < s.current ? `Season ${s.current + 1} runs to ${dayOf(endOf(s.current))} and has no games yet.` : `Season ${s.current + 1} is being played now and runs to ${dayOf(endOf(s.current))}.`}
      </p>
      {main !== null ? (
        <>
          <p style={{ ...muted, marginBottom: 8 }} data-season={main}>
            {`${title(main)}. `}
            {champ(main) !== null ? <><strong>{champ(main)}</strong>{" won it, crowned on chain."}</> : readAt >= endOf(main) ? "Nobody has crowned its champion on chain." : "Still being played."}
          </p>
          <SeasonTable s={s} season={main} known={known} />
        </>
      ) : null}
      {others.map((k) => (
        <details key={k} style={{ marginTop: 12 }}>
          <summary style={{ ...muted, cursor: "pointer" }}>{`${title(k)}: ${plural(seasonStandings(s, k).length, "team")} played${champ(k) !== null ? `, won by ${champ(k)}` : ""}`}</summary>
          <div style={{ marginTop: 8 }}><SeasonTable s={s} season={k} known={known} /></div>
        </details>
      ))}
      <p style={small}>
        {`Ordered the way the contract picks a champion: teams with at least ${formatCount(s.minGames)} results first, then win share, wins and points. `}
        <a href="https://ballerz.com/streetball" target="_blank" rel="noopener noreferrer">Play on ballerz.com</a>
      </p>
    </section>
  )
}

export async function BallerzTeamsTab() {
  const [board, streetball] = await Promise.all([readBallerzTraitBoard(), readStreetballSummary()])
  if (!board.ok) return <section className="rpc-card" style={card}><Unavailable what="the BALLERZ teams" /></section>
  const teams = teamRanking(board.value)
  return (
    <div data-ballerz-teams={teams.length}>
      <StreetballSeasonSection streetball={streetball} teams={teams.map((t) => t.value)} />
      <section className="rpc-card" style={card} aria-label="Teams by rating">
        <h2 style={h2}>{`All ${formatCount(teams.length)} teams by rating`}</h2>
        <p style={{ ...muted, marginBottom: 12 }}>Averages over every Baller of the team. The big teams sit within about a point and a half of each other.</p>
        <div className="rpc-table-wrapper">
          <table className={TABLE} style={{ minWidth: 760 }}>
            <thead>
              <tr>
                <th scope="col">#</th><th scope="col">Team</th>
                {RATING_KEYS.map((k) => <th key={k} scope="col" style={right}>{RATING_LABEL[k]}</th>)}
                <th scope="col">Best Baller</th><th scope="col" style={right}>Ballerz</th><th scope="col" style={right}>Collectors found</th>
              </tr>
            </thead>
            <tbody>
              {teams.map((t, i) => (
                <tr key={t.value}>
                  <td className="rpc-table-cell--mono">{i + 1}</td>
                  <td><Link href={ballerzTeamHref(t.value)} prefetch={false}>{t.value}</Link></td>
                  {RATING_KEYS.map((k) => <td key={k} className="rpc-table-cell--mono" style={right}>{one(t[k])}</td>)}
                  <td><BestBaller t={t} /></td>
                  <td className="rpc-table-cell--mono" style={right}>{formatCount(t.n)}</td>
                  <td className="rpc-table-cell--mono" style={right}>{formatCount(t.holders)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p style={small}>Collectors found: wallets RPC has located at least one of the team&apos;s Ballerz in, not every holder. All-Stars are the custom Ballerz rated 99 across the board.</p>
      </section>
    </div>
  )
}

// ───────────────────────── One team ─────────────────────────

/** 1 = the team with the highest average of that rating; ties share a rank. */
export function teamSkillRank(teams: TraitLine[], team: string, k: RatingKey): number | null {
  const mine = teams.find((t) => t.value === team)?.[k] ?? null
  return mine === null ? null : teams.filter((t) => (t[k] ?? -1) > mine).length + 1
}

/** /ballerz/team/<slug>. An unknown team is a 404 (the segment layout sends it first); a failed read says so. */
export async function BallerzTeamRoute({ slug }: { slug: string }) {
  const team = await ballerzTeamFromSlug(slug)
  if (!team.ok) return <section className="rpc-card" style={card}><Unavailable what="this team" /></section>
  if (team.value === null) notFound()
  return <BallerzTeamPage team={team.value} />
}

/** Each section reports for itself: on this route a throw would serve Next's bare 500 (the shared team page's rule). */
export async function BallerzTeamPage({ team }: { team: string }) {
  const [board, head, top, rare, sneakerz, streetball] = await Promise.all([
    readBallerzTraitBoard(),
    readBallerzTeamKept(team),
    readBallerz({ team, sort: "overall", limit: 12 }),
    readBallerz({ team, sort: "rarity", limit: 6 }),
    readSneakerz({ team: sneakerTeamFor(team), limit: 1 }),
    readStreetballSummary(),
  ])
  const teams = board.ok ? teamRanking(board.value) : []
  const me = teams.find((t) => t.value === team) ?? null
  const season = streetball.ok ? streetball.value.season : null
  const lines = season ? seasonLinesForTeam(season, team) : []
  return (
    <div data-item-grain="ballerz" data-ballerz-team-page={team}>
      <section className="rpc-card" style={card}>
        <p style={{ ...muted, marginBottom: 8 }}><Link href="/ballerz/teams">All teams</Link></p>
        <h1 style={{ ...h2, fontSize: 26 }}>{team}</h1>
        <BallerzTeamHeader team={head} sneakerz={sneakerz} page />
        {me ? (
          <>
            <div style={grid(110)}>
              {RATING_KEYS.map((k) => <Stat key={k} label={RATING_LABEL[k]} value={one(me[k])} caption={`No. ${teamSkillRank(teams, team, k)} of ${formatCount(teams.length)} teams`} />)}
              {me.captains > 0 ? <Stat label="Captains" value={formatCount(me.captains)} caption="A Captain lifts its Streetball squad" /> : null}
            </div>
            <p style={small}>{`Averages over the team's ${formatCount(me.n)} Ballerz.`}</p>
          </>
        ) : <Unavailable what="this team's ratings" />}
      </section>

      {season && lines.length > 0 ? (
        <section className="rpc-card" style={card} aria-label="Streetball record" data-team-seasons={lines.length}>
          <h2 style={h2}>Streetball record</h2>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {lines.map((l) => {
              const place = seasonStandings(season, l.season).findIndex((t) => t.team === team) + 1
              const won = season.champions.some((c) => c.season === l.season && c.team === team)
              return <li key={l.season} style={muted}>{`Season ${l.season + 1}: ${l.wins}-${l.losses}, ${formatCount(l.points)} points, ${won ? "champions" : `No. ${place} of the ${plural(seasonStandings(season, l.season).length, "team")} that played`}.`}</li>
            })}
          </ul>
          <p style={small}>From 3-on-3 Pickup games on Flow: each Baller that plays gives its team one win or one loss. <Link href="/ballerz/teams">Season standings</Link></p>
        </section>
      ) : null}

      <section className="rpc-card" style={card} aria-label="Top-rated on the team">
        <h2 style={h2}>Top-rated on the team</h2>
        {top.ok ? <div style={grid(150)}>{top.value.rows.map((b) => <BallerCard key={b.template_id} b={b} />)}</div> : <Unavailable what="this team's Ballerz" />}
        <p style={{ ...muted, marginTop: 8 }}><Link href={marketHref({ team, sort: "overall" })}>{`${me ? `All ${formatCount(me.n)}` : "All"} ${team} Ballerz`}</Link></p>
      </section>

      {rare.ok && rare.value.rows.length > 0 ? (
        <section className="rpc-card" style={card} aria-label="Rarest on the team">
          <h2 style={h2}>Rarest on the team</h2>
          <div style={grid(150)}>{rare.value.rows.map((b) => <BallerCard key={b.template_id} b={b} />)}</div>
          <p style={{ ...muted, marginTop: 8 }}><Link href={marketHref({ team, sort: "rarity" })}>The whole team by rarity</Link></p>
        </section>
      ) : null}
    </div>
  )
}

// ───────────────────────── Traits tab ─────────────────────────

const TRAIT_TITLE: Record<Exclude<BallerTrait, "team">, string> = { body: "Body", accessory: "Accessories", hair: "Hair", face: "Face", role: "Role", jersey: "Kit" }
const TRAIT_SHOWN = 12

function TraitTable({ rows, total, trait }: { rows: TraitLine[]; total: number; trait: BallerTrait }) {
  return (
    <div className="rpc-table-wrapper">
      <table className={TABLE}>
        <thead>
          <tr>
            <th scope="col">{trait === "accessory" ? "Accessory" : TRAIT_TITLE[trait as Exclude<BallerTrait, "team">]}</th>
            <th scope="col" style={right}>Ballerz</th><th scope="col" style={right}>Share</th><th scope="col" style={right}>Avg overall</th><th scope="col">Best</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.value}>
              <td><Link href={traitHref(trait, t.value)} prefetch={false}>{t.value}</Link></td>
              <td className="rpc-table-cell--mono" style={right}>{formatCount(t.n)}</td>
              <td className="rpc-table-cell--mono" style={right}>{pct(t.n, total)}</td>
              <td className="rpc-table-cell--mono" style={right}>{one(t.overall)}</td>
              <td><BestBaller t={t} short /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * Do looks go with ratings? The lowest and highest average overall among looks at least `minN` Ballerz
 * share, All-Stars' own values (every one rated 99) left out. Null when nothing qualifies.
 */
export function lookSpread(b: TraitBoard, minN = 50): { low: TraitLine; high: TraitLine } | null {
  const rows = b.traits.filter((t) => (t.trait === "body" || t.trait === "hair" || t.trait === "face" || t.trait === "accessory") && t.n >= minN && t.overall !== null && t.overall < 99)
  if (rows.length === 0) return null
  const sorted = [...rows].sort((x, y) => (x.overall as number) - (y.overall as number))
  return { low: sorted[0], high: sorted[sorted.length - 1] }
}

export async function BallerzTraitsTab() {
  const read = await readBallerzTraitBoard()
  if (!read.ok) return <section className="rpc-card" style={card}><Unavailable what="BALLERZ stats and traits" /></section>
  return <BallerzTraits board={read.value} />
}

export function BallerzTraits({ board }: { board: TraitBoard }) {
  const spread = lookSpread(board)
  const order = ["body", "accessory", "hair", "face", "role", "jersey"] as const
  return (
    <div data-ballerz-traits={board.traits.length}>
      <section className="rpc-card" style={card} aria-label="Ratings">
        <h2 style={h2}>What a good rating is</h2>
        <p style={{ ...muted, marginBottom: 12 }}>{`Every Baller was minted with four ratings from 60 to 99; overall is their average. Half of all Ballerz rate above the middle, half below. Across all ${formatCount(board.total)}:`}</p>
        <div className="rpc-table-wrapper">
          <table className={TABLE}>
            <thead>
              <tr><th scope="col">Rating</th><th scope="col" style={right}>Middle</th><th scope="col" style={right}>Top 10%</th><th scope="col" style={right}>Top 1%</th><th scope="col" style={right}>90 or more</th></tr>
            </thead>
            <tbody>
              {RATING_KEYS.map((k) => {
                const r = board.ratings[k]
                return (
                  <tr key={k}>
                    <td><Link href={marketHref({ sort: k })} prefetch={false}>{RATING_LABEL[k]}</Link></td>
                    <td className="rpc-table-cell--mono" style={right}>{r.p50}</td>
                    <td className="rpc-table-cell--mono" style={right}>{`${r.p90}+`}</td>
                    <td className="rpc-table-cell--mono" style={right}>{`${r.p99}+`}</td>
                    <td className="rpc-table-cell--mono" style={right}><Link href={marketHref({ [`min_${k}`]: "90", sort: k })} prefetch={false}>{pct(r.n90, board.total)}</Link></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {spread ? (
          <p style={small} data-look-spread>
            {`A rare look does not mean a better player. Among looks that 50 or more Ballerz share, average overall runs only from ${one(spread.low.overall)} (${spread.low.value}) to ${one(spread.high.overall)} (${spread.high.value}).`}
          </p>
        ) : null}
        <p style={{ ...muted, marginTop: 8, display: "flex", flexWrap: "wrap", gap: 8 }}>
          {order.map((t) => <a key={t} href={`#${t}`} className="rpc-chip">{TRAIT_TITLE[t]}</a>)}
          <Link href="/ballerz/teams" className="rpc-chip">Teams</Link>
          <Link href="/ballerz/market?sort=rarity" className="rpc-chip">Rarest Ballerz</Link>
        </p>
      </section>
      {order.map((trait) => {
        const rows = traitLines(board, trait)
        return (
          <section key={trait} id={trait} className="rpc-card" style={{ ...card, scrollMarginTop: 80 }} aria-label={TRAIT_TITLE[trait]} data-trait={trait} data-trait-values={rows.length}>
            <h2 style={h2}>{`${TRAIT_TITLE[trait]} · ${formatCount(rows.length)}`}</h2>
            {trait === "accessory" ? <p style={{ ...muted, marginBottom: 8 }}>A Baller can wear several, so the shares add up to more than 100%.</p> : null}
            {trait === "face" ? <p style={{ ...muted, marginBottom: 8 }} data-face-source>Faces are not in the on-chain data. These come from the BALLERZ project&apos;s own published list, checked against the pictures. The 22 hand-drawn Ballerz have none.</p> : null}
            <TraitTable rows={rows.slice(0, rows.length > TRAIT_SHOWN + 3 ? TRAIT_SHOWN : rows.length)} total={board.total} trait={trait} />
            {rows.length > TRAIT_SHOWN + 3 ? (
              <details style={{ marginTop: 8 }}>
                <summary style={{ ...muted, cursor: "pointer" }}>{`${formatCount(rows.length - TRAIT_SHOWN)} more, by how few Ballerz have them`}</summary>
                <div style={{ marginTop: 8 }}><TraitTable rows={rows.slice(TRAIT_SHOWN)} total={board.total} trait={trait} /></div>
              </details>
            ) : null}
          </section>
        )
      })}
    </div>
  )
}

// ───────────────────────── Catalog filters ─────────────────────────

/** The catalog form's folded "Look and ratings" filters. A failed trait read keeps the filter already in the address. */
export function LookFilters({ board, hair, face, accessory, jersey, mins, set }: { board: Read<TraitBoard>; hair: string | null; face: string | null; accessory: string | null; jersey: string | null; mins: Record<RatingKey, number | null>; set: number }) {
  const row: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8, alignItems: "center" }
  return (
    <details open={set > 0} style={{ flexBasis: "100%" }} data-more-filters={set}>
      <summary style={{ ...muted, cursor: "pointer" }}>{`Look and ratings${set > 0 ? ` (${set} set)` : ""}`}</summary>
      <div style={row}>
        {([["hair", "Hair", hair], ["face", "Face", face], ["accessory", "Accessory", accessory]] as const).map(([k, label, v]) => {
          const opts = board.ok ? traitLines(board.value, k).sort((x, y) => x.value.localeCompare(y.value)) : []
          return (
            <label key={k} style={muted}>
              {`${label} `}
              <select name={k} defaultValue={v ?? ""} aria-label={label} style={{ ...field, maxWidth: 220 }}>
                <option value="">Any</option>
                {v && !opts.some((t) => t.value === v) ? <option value={v}>{v}</option> : null}
                {opts.map((t) => <option key={t.value} value={t.value}>{`${t.value} (${formatCount(t.n)})`}</option>)}
              </select>
            </label>
          )
        })}
        <label style={muted}>
          {"Kit "}
          <select name="jersey" defaultValue={jersey ?? ""} aria-label="Kit" style={field}>
            <option value="">Either</option>
            <option value="Home">Home</option>
            <option value="Away">Away</option>
          </select>
        </label>
        {RATING_KEYS.map((k) => (
          <label key={k} style={muted}>
            {`${RATING_LABEL[k]} at least `}
            <input name={`min_${k}`} inputMode="numeric" pattern="[0-9]*" defaultValue={mins[k] ?? ""} placeholder="60–99" size={5} aria-label={`Least ${RATING_LABEL[k].toLowerCase()}`} style={field} />
          </label>
        ))}
      </div>
    </details>
  )
}

// ───────────────────────── Look-alikes ─────────────────────────

/** Ballerz that share this one's rarest looks. A failed read shows no section, never "nothing looks like it". */
export function SimilarBallerz({ similar }: { similar: Read<SimilarBaller[]> | null }) {
  if (!similar?.ok || similar.value.length === 0) return null
  return (
    <section className="rpc-card" style={card} aria-label="Look-alikes" data-similar-ballerz={similar.value.length}>
      <h2 style={h2}>Look-alikes</h2>
      <div style={grid(150)}>
        {similar.value.map(({ baller, shared }: { baller: BallerRow; shared: SimilarBaller["shared"] }) => (
          <div key={baller.template_id}>
            <BallerCard b={baller} />
            <p style={{ ...muted, fontSize: 12, marginTop: 4 }}>{`Same ${shared.map((s) => s.value).join(", ")}`}</p>
          </div>
        ))}
      </div>
      <p style={small}>The Ballerz that share the most of this one&apos;s body, hair, face, role and accessories, with rarer ones counting for more.</p>
    </section>
  )
}
