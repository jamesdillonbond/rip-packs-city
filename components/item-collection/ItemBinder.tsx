"use client"
// components/item-collection/ItemBinder.tsx
//
// The item-grain binder (MFL, BALLERZ): a wallet's Players / Clubs / Packs or Ballerz, read
// live from chain by /api/flow-items/holdings. Four states, never conflated:
//   no wallet given · the read failed · the wallet holds none · the holdings.

import Link from "next/link"
import { proxyIpfsImageUrl } from "@/lib/ipfs-media"
import { useEffect, useMemo, useState } from "react"
import { useSearchParams } from "next/navigation"
import { formatCount, formatCurrency } from "@/lib/format"
import { FLOW_ITEM_UNITS, type FlowItemKind } from "@/lib/flow-items/registry"
import type { CourtAnswer } from "@/lib/flow-items/streetball-court"
import { courtHref, pctLabel, pickupHref } from "@/lib/flow-items/ballerz-versus"
import type { Squad } from "@/lib/flow-items/streetball-squad"
import { traitHref, type TraitProgress } from "@/lib/flow-items/ballerz-traits"
import { ballerHref, itemHref, itemSubtitle, mergePulledPackTypes, sneakerHref, timeAgo } from "@/lib/flow-items/format"
import { teamMatch } from "@/lib/flow-items/streetball-gear"
import { fetchSavedFlowWalletForItems } from "@/lib/profile/saved-wallet-for-collection"
import type { MflWalletListings, MflWalletPulls } from "@/lib/flow-items/read"
import ShowMoreItems from "@/components/ui/ShowMoreItems"
import { field } from "@/components/item-collection/ItemParts"
import SquadValueHistory from "@/components/item-collection/SquadValueHistory"
import SquadChanges from "@/components/item-collection/SquadChanges"
import { MflSquadAlertControl } from "@/components/alerts/MflSquadAlerts"
import type { MflItemChanges } from "@/lib/flow-items/mfl-changes"
import type { SquadValueDay } from "@/lib/flow-items/mfl-squad-value"

interface Held {
  kind: FlowItemKind
  nft_id: string
  read: boolean
  name: string | null
  image_url: string | null
  overall: number | null
  positions: string[] | null
  division: number | null
  /** Ballerz only: the Gaia template (the Baller's page key) and the traits read from the wallet. */
  template_id?: number | null
  traits?: Record<string, unknown> | null
}

/** A held Baller's team and ratings, from the traits its wallet returned. Null fields were not read. */
export function ballerLine(traits: Record<string, unknown> | null | undefined): { team: string | null; overall: number | null; ratings: string | null } {
  const t = traits ?? {}
  const n = (k: string) => (t[k] === null || t[k] === undefined || t[k] === "" || !Number.isFinite(Number(t[k])) ? null : Number(t[k]))
  const r = [n("shooting"), n("playmaking"), n("defense"), n("dunks")]
  const all = r.every((x) => x !== null)
  return {
    team: typeof t.team === "string" && t.team !== "" ? t.team : null,
    overall: all ? Math.round(((r[0]! + r[1]! + r[2]! + r[3]!) / 4) * 10) / 10 : null,
    ratings: all ? `SHT ${r[0]} · PLY ${r[1]} · DEF ${r[2]} · DNK ${r[3]}` : null,
  }
}
/**
 * Teams where a wallet holds a Baller AND a Sneaker in that team's colors (2026-12-11). A Sneaker's
 * team is its `style` without the trailing code when `teamcolor` is "Yes" (Gaia's metadata).
 */
export function teamMatches(ballerTeams: Array<string | null>, items: Held[]): string[] {
  const have = new Set(ballerTeams.filter((t): t is string => !!t))
  const out = new Set<string>()
  for (const it of items) {
    if (it.kind !== "sneaker" || !it.read) continue
    const t = it.traits ?? {}
    if (t.teamcolor !== "Yes" || typeof t.style !== "string") continue
    const team = t.style.replace(/\s+\d+$/, "").trim()
    if (!team || team === t.style.trim()) continue
    // Streetball's teamMatch: "Team Flow" colors match "Team Flow (M)" and "Team Flow (W)" Ballerz.
    for (const bt of have) if (teamMatch(bt, team)) out.add(bt)
  }
  return [...out].sort()
}

/** A held Sneaker's rarity, design and jump, from the traits its wallet returned (2026-12-11). */
export function sneakerLine(traits: Record<string, unknown> | null | undefined): string {
  const t = traits ?? {}
  const str = (k: string) => (typeof t[k] === "string" && t[k] !== "" ? (t[k] as string) : null)
  const parts = [str("rarity"), str("design"), str("jump") ? `Jump ${str("jump")}` : null].filter(Boolean)
  return parts.length > 0 ? parts.join(" · ") : "Traits not read"
}

/** The rarest Baller among a wallet's read items (lowest rarity rank), or null when none has a rank. */
export function rarestOf(items: Held[], rarity: Record<string, { rank: number; score: number }>): { template_id: number; rank: number; name: string } | null {
  let best: { template_id: number; rank: number; name: string } | null = null
  for (const it of items) {
    if (it.kind !== "baller" || it.template_id == null) continue
    const r = rarity[String(it.template_id)]
    if (r && (best === null || r.rank < best.rank)) best = { template_id: it.template_id, rank: r.rank, name: it.name ?? `Baller (template ${it.template_id})` }
  }
  return best
}
/** How an MFL binder can be ordered (2026-12-24). "held" is the order the wallet returned. */
export const MFL_BINDER_SORTS = [
  { id: "held", label: "As held" },
  { id: "rating", label: "Highest rated" },
  { id: "value", label: "Highest value" },
  { id: "division", label: "Top division" },
  { id: "name", label: "Name" },
] as const
export type MflBinderSort = (typeof MFL_BINDER_SORTS)[number]["id"]

/** Find and sort controls show once a wallet holds more than this many items. */
export const BINDER_CONTROLS_MIN = 12

const foldName = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()

/** Pure: held items matching a typed name, position or city, in the chosen order. Items without the sorted value go last, never as 0. */
export function arrangeHeld(items: Held[], q: string, sort: MflBinderSort, valueOf: (i: Held) => number | null): Held[] {
  const needle = foldName(q.trim())
  const hit = needle
    ? items.filter((i) => foldName(i.name ?? "").includes(needle) || (i.positions ?? []).some((p) => p.toLowerCase() === needle) || i.nft_id === needle)
    : items
  if (sort === "held") return hit
  const name = (a: Held, b: Held) => (a.name ?? "").localeCompare(b.name ?? "", "en", { sensitivity: "base" })
  if (sort === "name") return [...hit].sort((a, b) => Number(!a.name) - Number(!b.name) || name(a, b))
  const key = (i: Held): number | null => (sort === "rating" ? i.overall : sort === "division" ? (i.division === null ? null : -i.division) : valueOf(i))
  return [...hit].sort((a, b) => {
    const x = key(a), y = key(b)
    if (x === null || y === null) return x === y ? name(a, b) : x === null ? 1 : -1
    return y - x || name(a, b)
  })
}

interface CompValue { p25_usd: number; p75_usd: number; sales: number }
type ClubValue = { kind: "typical"; median_usd: number; sales: number } | { kind: "range"; p25_usd: number; p75_usd: number; sales: number }
interface Answer {
  counts: Partial<Record<FlowItemKind, number>>
  capped: boolean
  unread: number
  items: Held[]
  priced: { value_usd: number; priced: number; players: number } | null
  ladder_error: string | null
  values: Record<string, CompValue | null>
  club_values?: Record<string, ClubValue | null>
  club_ladder_error?: string | null
  /** BALLERZ: Ballerz per team; null when that read failed. */
  team_sizes?: Record<string, number> | null
  /** BALLERZ: trait-rarity rank by template id; null when that read failed (no rarity shown). */
  rarity?: Record<string, { rank: number; score: number }> | null
  /** BALLERZ: the wallet's Streetball record (on-chain games); null when the chain read failed. */
  streetball?: {
    played: boolean
    record: {
      pickup: { wins: number; losses: number } | null
      horse: { wins: number; losses: number } | null
      shootout: { racks: number; points: number; best: number } | null
      rumbleTitles: number
    } | null
    players: string[]
  } | null
  /** MFL: the squad estimate by day; days null = that read failed; absent on an older cached answer. */
  squad_value?: { days: SquadValueDay[] | null; since: string }
  /** MFL (2026-12-24): rating and division changes seen in the last 7 days; null = that read failed; absent on an older cached answer. */
  changes?: MflItemChanges | null
  /** BALLERZ (2026-12-24): the wallet's best Pickup squad under the salary cap; null = no three fit. */
  squad?: Squad | null
  /** BALLERZ (2026-12-24): its best squad against the one waiting on the Pickup court; null = nothing to show. */
  court?: CourtAnswer | null
  /** BALLERZ (2026-12-24): looks held and missing; null = the trait catalog could not be read. */
  traits?: TraitProgress[] | null
  /** MFL: place by Players held among the squads RPC found; null/absent = not stated. */
  squad_rank?: { rank: number; of: number; counted_at: string } | null
  /** MFL (2026-12-11): Packs this wallet opened and Players MFL delivered to it; null = the read failed. */
  pulls?: MflWalletPulls | null
  listed?: ({ state: "ok" } & MflWalletListings) | { state: "stale" } | { state: "unavailable" }
}

/**
 * How close a wallet is to holding every Baller of a team: the teams it holds, most complete
 * first (then most held). A team whose size is unknown is left out rather than shown "n of ?".
 */
export function teamProgress(teams: Array<string | null>, sizes: Record<string, number> | null | undefined): Array<{ team: string; held: number; size: number }> {
  if (!sizes) return []
  const held = new Map<string, number>()
  for (const t of teams) if (t) held.set(t, (held.get(t) ?? 0) + 1)
  return [...held.entries()]
    .filter(([t]) => Number.isFinite(sizes[t]) && sizes[t] > 0)
    .map(([team, n]) => ({ team, held: Math.min(n, sizes[team]), size: sizes[team] }))
    .sort((a, b) => b.held / b.size - a.held / a.size || b.held - a.held || a.team.localeCompare(b.team))
}

/** A Club's value line: a failed ladder read is "unavailable", never "no comparable sales". */
function clubLine(d: Answer, id: string): string {
  if (d.club_ladder_error) return "Club prices unavailable"
  const c = d.club_values?.[id]
  if (!c) return "No comparable sales"
  return c.kind === "typical" ? `Typical: ${formatCurrency(c.median_usd)}` : `Division sold: ${formatCurrency(c.p25_usd)}–${formatCurrency(c.p75_usd)}`
}

type Result = { wallet: string; kind: "failed" } | { wallet: string; kind: "ok"; data: Answer }
type State = { kind: "idle" } | { kind: "loading" } | { kind: "failed" } | { kind: "ok"; data: Answer }

const muted: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-secondary)", lineHeight: 1.6 }
const h2: React.CSSProperties = { fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: "0 0 12px" }

/** A plain GET form: the page reads ?wallet=, so no client routing is needed. */
function WalletForm({ collection, initial }: { collection: "mfl" | "ballerz"; initial?: string | null }) {
  return (
    <form method="get" action={`/${collection}/collection`} style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }} role="search" aria-label="Look up a Flow wallet">
      <input name="wallet" defaultValue={initial ?? ""} placeholder="Flow wallet address (0x…)" aria-label="Flow wallet address" spellCheck={false} autoCapitalize="none" autoCorrect="off" pattern="^(0x)?[0-9a-fA-F]{16}$" required style={{ flex: "1 1 260px", maxWidth: 420, padding: "8px 10px" }} />
      <button type="submit" className="rpc-chip">{"Look up"}</button>
    </form>
  )
}

/** Against the squad on the Pickup court now (2026-12-24, lib/flow-items/streetball-court.ts). */
export function CourtOdds({ court }: { court: CourtAnswer }) {
  const refs = court.squad.picks.map((p) => ({ baller: p.baller.templateId, sneaker: p.sneaker?.templateId ?? null }))
  const known = refs.every((x): x is { baller: number; sneaker: number | null } => x.baller !== null)
  return (
    <p style={{ ...muted, margin: "8px 0" }} data-court-odds={court.chance.toFixed(4)}>
      {"On the Pickup court now: "}
      {court.rival.map((r, i) => <span key={r.templateId}>{i > 0 ? ", " : ""}<Link href={ballerHref(r.templateId)} prefetch={false}>{r.name}</Link></span>)}
      {`. ${court.tried > 1 ? `Of this wallet's ${court.tried} strongest squads, the best against them is` : "This wallet's best squad against them is"} ${court.squad.picks.map((p) => p.baller.name).join(", ")}, winning ${pctLabel(court.chance)} of games. `}
      {known ? <Link href={courtHref(refs)} prefetch={false}>See the matchup →</Link> : null}
    </p>
  )
}

/** The three Ballerz to call next with in Streetball's 3-on-3 Pickup (2026-12-24, lib/flow-items/streetball-squad.ts). */
export function PickupSquad({ squad, partial }: { squad: Squad; partial: boolean }) {
  return (
    <details style={{ margin: "8px 0" }} data-pickup-squad={squad.total}>
      <summary style={{ ...muted, cursor: "pointer" }}>
        {`Best Pickup squad: ${squad.picks.map((p) => p.baller.name).join(", ")}, using ${squad.payroll} of the ${squad.cap} salary cap.`}
      </summary>
      <ul style={{ ...muted, margin: "8px 0 0", paddingLeft: 18 }}>
        {squad.picks.map((p) => (
          <li key={p.baller.nftId}>
            {p.baller.templateId !== null ? <Link href={ballerHref(p.baller.templateId)} prefetch={false}>{p.baller.name}</Link> : p.baller.name}
            {` (salary ${p.salary})`}
            {p.sneaker ? (
              <>
                {", laced with "}
                {p.sneaker.templateId !== null ? <Link href={sneakerHref(p.sneaker.templateId)} prefetch={false}>{p.sneaker.name}</Link> : p.sneaker.name}
              </>
            ) : null}
            {`: SHT ${p.skills.shooting} · PLY ${p.skills.playmaking} · DEF ${p.skills.defense} · DNK ${p.skills.dunks}`}
          </li>
        ))}
      </ul>
      {squad.picks.every((p) => p.baller.templateId !== null) ? (
        <p style={{ ...muted, marginTop: 8 }}><Link href={pickupHref(squad.picks.map((p) => ({ baller: p.baller.templateId as number, sneaker: p.sneaker?.templateId ?? null })))} prefetch={false}>This squad&apos;s odds →</Link></p>
      ) : null}
      <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>
        {`The three with the most skill points that fit under Streetball's salary cap (a game rule, not a price), then the Sneakerz here that add most to them.${squad.sameTeam ? ` All three are ${squad.sameTeam}, worth +1 to every skill.` : ""}${squad.captains > 0 ? " A Captain gives the other two +1 playmaking and +1 defense." : ""} The game rolls every possession, so more skill is an edge, not a win.${partial ? " Counts only what RPC read this time." : ""}`}
      </p>
    </details>
  )
}

const LOOK_NAME: Record<TraitProgress["trait"], string> = { body: "Bodies", hair: "Hairstyles", face: "Faces", accessory: "Accessories", role: "Roles" }

/** Which looks a wallet holds and which it is missing (2026-12-24): the trait checklist. */
export function LookChecklist({ traits, partial }: { traits: TraitProgress[]; partial: boolean }) {
  return (
    <details style={{ margin: "8px 0" }} data-look-checklist={traits.length}>
      <summary style={{ ...muted, cursor: "pointer" }}>{`Looks held: ${traits.map((t) => `${LOOK_NAME[t.trait].toLowerCase()} ${t.held} of ${t.of}`).join(", ")}.`}</summary>
      {traits.map((t) => (
        <p key={t.trait} style={{ ...muted, margin: "8px 0 0" }} data-look={t.trait}>
          {t.missing.length === 0 ? `${LOOK_NAME[t.trait]}: all ${t.of} held.` : (
            <>
              {`${LOOK_NAME[t.trait]} missing, rarest first: `}
              {t.missing.map((v, i) => <span key={v}>{i > 0 ? ", " : ""}<Link href={traitHref(t.trait, v)} prefetch={false}>{v}</Link></span>)}
              {"."}
            </>
          )}
        </p>
      ))}
      {partial ? <p style={{ ...muted, fontSize: 12 }}>Counts cover only the Ballerz read this time.</p> : null}
    </details>
  )
}

/** MFL binder (2026-12-11): the Packs this wallet opened and the best Players MFL delivered to it. */
const LISTED_SHOWN = 20

/** Players this wallet has listed on MFL's market (2026-12-11). Three states; never "nothing listed" from a failed or stale read. */
function ListedSection({ listed }: { listed: NonNullable<Answer["listed"]> }) {
  if (listed.state === "unavailable") return <p style={muted} data-listed="unavailable">{"Couldn't read this wallet's MFL listings right now."}</p>
  if (listed.state === "stale") return <p style={muted} data-listed="stale">{"RPC hasn't read MFL's listings in the last 30 hours, so it can't say what this wallet has listed."}</p>
  if (listed.listings.length === 0) {
    return <p style={muted} data-listed="none">{"None of this wallet's Players is in RPC's last read of MFL listings (it covers listings created in the 3 days before it)."}</p>
  }
  const shown = listed.listings.slice(0, LISTED_SHOWN)
  return (
    <details style={{ margin: "8px 0" }} data-listed="ok">
      <summary style={{ cursor: "pointer" }}>
        {`Listed on MFL: ${formatCount(listed.listings.length)} ${listed.listings.length === 1 ? "Player" : "Players"}, from ${formatCurrency(listed.listings[0].price_usd)}.`}
      </summary>
      <ul style={{ ...muted, margin: "6px 0 0", paddingLeft: 18 }}>
        {shown.map((l) => (
          <li key={l.listing_id}>
            <Link href={itemHref("mfl", "player", l.player_id)} prefetch={false}>{l.name ?? `Player #${l.player_id}`}</Link>
            {`${l.overall !== null ? ` · ${l.overall} OVR` : ""}${l.age !== null ? ` · age ${l.age}` : ""} · ${formatCurrency(l.price_usd)}`}
          </li>
        ))}
      </ul>
      <p style={{ ...muted, fontSize: 12 }}>
        {`${listed.listings.length > shown.length ? `The ${shown.length} cheapest of ${formatCount(listed.listings.length)}. ` : ""}From listings created in the 3 days before RPC's last read of MFL's market, ${timeAgo(listed.walkFinishedAt)}; Players sold since are left out.`}
      </p>
    </details>
  )
}

function PullsSection({ pulls }: { pulls: MflWalletPulls | null }) {
  if (pulls === null) return <p style={muted} data-pulls="unavailable">{"Couldn't read this wallet's Pack openings right now."}</p>
  if (pulls.opened === 0 && pulls.playersDelivered === 0) {
    return <p style={muted} data-pulls="none">{`No MFL Pack opened by this wallet in the last ${pulls.days} days.`}</p>
  }
  const types = mergePulledPackTypes(pulls.byPack)
  return (
    <details style={{ margin: "8px 0" }} data-pulls="ok">
      <summary style={{ ...muted, cursor: "pointer" }}>
        {`Packs opened · ${pulls.days} days: ${formatCount(pulls.opened)}${pulls.best[0] ? `. Best Player MFL delivered: ${pulls.best[0].name ?? `#${pulls.best[0].nft_id}`}, ${pulls.best[0].overall} OVR` : ""}.`}
      </summary>
      {types.length > 0 ? (
        <p style={{ ...muted, marginTop: 8 }}>{types.slice(0, 8).map((t) => `${t.name} ${formatCount(t.opened)}`).join(" · ")}</p>
      ) : null}
      {pulls.best.length > 0 ? (
        <ol style={{ ...muted, margin: "8px 0 0", paddingLeft: 18 }}>
          {pulls.best.map((b) => (
            <li key={b.nft_id}>
              <Link href={itemHref("mfl", "player", b.nft_id)} prefetch={false}>{b.name ?? `Player #${b.nft_id}`}</Link>
              {` · ${itemSubtitle("player", b.overall, b.positions, null)}`}
            </li>
          ))}
        </ol>
      ) : null}
      <p style={{ ...muted, marginTop: 8 }}>
        {`${formatCount(pulls.playersDelivered)} Players were delivered by MFL in that time (Pack openings, and anything else MFL sent from its distribution account); RPC has read the rating of ${formatCount(pulls.rated)}. Some may since have been sold or moved.`}
      </p>
    </details>
  )
}

export default function ItemBinder({ collection, label }: { collection: "mfl" | "ballerz"; label: string }) {
  const params = useSearchParams()
  const urlWallet = params.get("wallet") || params.get("address")
  // 2026-11-29: a signed-in collector's saved Dapper wallet opens their binder with no address
  // typed (Trevor: signed in, the MFL binder asked him for a wallet). `undefined` = still asking;
  // `null` = signed out or no Flow wallet saved — only then does the address box show.
  const [saved, setSaved] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    fetchSavedFlowWalletForItems(collection).then((addr) => live && setSaved(addr))
    return () => {
      live = false
    }
  }, [collection])
  const wallet = urlWallet || saved || null
  // Their own binder: no address box (2026-11-07 rule — none for a signed-in collector's own wallet).
  const own = !!wallet && !!saved && wallet.trim().toLowerCase() === saved
  // The last answer, tagged with the wallet it answers for: "loading" is derived (no answer
  // for THIS wallet yet), so a new wallet can never show the previous wallet's holdings.
  const [result, setResult] = useState<Result | null>(null)
  const [filter, setFilter] = useState<FlowItemKind | "all">("all")
  const [find, setFind] = useState("")
  const [sort, setSort] = useState<MflBinderSort>("held")
  const answer = result && result.wallet === wallet && result.kind === "ok" ? result.data : null
  const arranged = useMemo(() => {
    if (!answer) return []
    const mine = answer.items.filter((i) => filter === "all" || i.kind === filter)
    if (collection !== "mfl") return mine
    // The middle of a Player's comparable range, or a Club's typical price (its range's middle): for ordering only.
    const valueOf = (i: Held): number | null => {
      if (i.kind === "player") { const v = answer.values[i.nft_id]; return v ? (v.p25_usd + v.p75_usd) / 2 : null }
      if (i.kind === "club") { const c = answer.club_values?.[i.nft_id]; return c ? (c.kind === "typical" ? c.median_usd : (c.p25_usd + c.p75_usd) / 2) : null }
      return null
    }
    return arrangeHeld(mine, find, sort, valueOf)
  }, [answer, filter, find, sort, collection])

  useEffect(() => {
    if (!wallet) return
    let live = true
    fetch(`/api/flow-items/holdings?collection=${collection}&wallet=${encodeURIComponent(wallet)}`)
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status))
        return (await r.json()) as Answer
      })
      .then((data) => live && setResult({ wallet, kind: "ok", data }))
      .catch(() => live && setResult({ wallet, kind: "failed" }))
    return () => {
      live = false
    }
  }, [collection, wallet])

  const state: State = !wallet
    ? saved === undefined
      ? { kind: "loading" }
      : { kind: "idle" }
    : !result || result.wallet !== wallet
      ? { kind: "loading" }
      : result.kind === "ok"
        ? { kind: "ok", data: result.data }
        : { kind: "failed" }

  if (state.kind === "idle") {
    return (
      <section className="rpc-card" style={{ padding: 16 }} data-state="no-wallet">
        <h2 style={h2}>{`Your ${label}`}</h2>
        <p style={muted}>{`Enter a Flow wallet to see its ${collection === "mfl" ? "Players, Clubs and Packs" : "Ballerz"}, read straight from the chain.`}</p>
        <WalletForm collection={collection} />
      </section>
    )
  }
  if (state.kind === "loading") return <p style={muted} role="status">Reading the wallet from Flow…</p>
  if (state.kind === "failed") {
    return <p style={muted} role="status" data-state="read-failed">{"Couldn't read this wallet from Flow right now. Try again in a minute."}</p>
  }

  // "Your MFL" only on your own binder; a looked-up wallet is somebody's, not necessarily yours.
  const heading = own || !urlWallet ? `Your ${label}` : `${label} in this wallet`
  const d = state.data
  const ballerz = collection === "ballerz" ? d.items.filter((i) => i.kind === "baller" && i.read).map((i) => ballerLine(i.traits)) : []
  const rated = ballerz.filter((x) => x.overall !== null) as Array<{ team: string | null; overall: number; ratings: string | null }>
  const ballerTeams = new Set(ballerz.map((x) => x.team).filter(Boolean)).size
  const progress = collection === "ballerz" ? teamProgress(ballerz.map((x) => x.team), d.team_sizes) : []
  const rarestHeld = collection === "ballerz" && d.rarity ? rarestOf(d.items, d.rarity) : null
  const matches = collection === "ballerz" ? teamMatches(ballerz.map((x) => x.team), d.items) : []
  const sb = collection === "ballerz" && d.streetball?.played && d.streetball.record ? d.streetball.record : null
  const kinds = (Object.keys(d.counts) as FlowItemKind[]).filter((k) => (d.counts[k] ?? 0) > 0)
  if (kinds.length === 0) {
    return (
      <section className="rpc-card" style={{ padding: 16 }} data-state="empty">
        <h2 style={h2}>{heading}</h2>
        <p style={muted}>{`This wallet holds no ${collection === "mfl" ? "MFL Players, Clubs or Packs" : "Ballerz"}.`}</p>
        {own ? null : <WalletForm collection={collection} initial={wallet} />}
      </section>
    )
  }

  return (
    <section className="rpc-card" style={{ padding: 16 }} data-state="holdings">
      <h2 style={h2}>{heading}</h2>
      {own ? null : <WalletForm collection={collection} initial={wallet} />}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "12px 0" }}>
        <button type="button" className="rpc-chip" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All</button>
        {kinds.map((k) => (
          <button key={k} type="button" className="rpc-chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>
            {`${FLOW_ITEM_UNITS[k].many} · ${formatCount(d.counts[k] ?? 0)}`}
          </button>
        ))}
      </div>
      {collection === "mfl" && d.squad_rank ? (
        <p style={muted} data-squad-rank>
          {`By Players held, this is squad #${formatCount(d.squad_rank.rank)} of the ${formatCount(d.squad_rank.of)} RPC has found. `}
          <Link href="/mfl/overview#squads" prefetch={false}>Biggest squads</Link>
        </p>
      ) : null}
      {collection === "mfl" && d.listed !== undefined ? <ListedSection listed={d.listed} /> : null}
      {collection === "mfl" && d.pulls !== undefined ? <PullsSection pulls={d.pulls} /> : null}
      {collection === "mfl" ? (
        <p style={muted}>
          {d.priced
            ? `Squad estimate from comparable sales: ${formatCurrency(d.priced.value_usd)} across ${formatCount(d.priced.priced)} of ${formatCount(d.priced.players)} Players (the average recent sale of comparable Players: the same rating and position, or for a recent pull the same rating and age when minted). One Player can sell well above or below it; Players without 3 comparable sales, Clubs and Packs are not counted.`
            : "Comparable-sales values are unavailable right now; the holdings below are complete."}
        </p>
      ) : (
        <p style={muted}>
          {rated.length > 0
            ? `${formatCount(ballerz.length)} Ballerz across ${formatCount(ballerTeams)} ${ballerTeams === 1 ? "team" : "teams"}; best overall ${Math.max(...rated.map((x) => x.overall)).toFixed(1)}, average ${(rated.reduce((a, x) => a + x.overall, 0) / rated.length).toFixed(1)}. `
            : ""}
          {rarestHeld ? (
            <>
              {"Rarest held: "}
              <Link href={ballerHref(rarestHeld.template_id)} prefetch={false}>{rarestHeld.name}</Link>
              {`, rarity #${formatCount(rarestHeld.rank)}. `}
            </>
          ) : null}
          {"Ballerz are not priced: there are too few recent sales to price one fairly."}
        </p>
      )}
      {collection === "mfl" && d.changes !== undefined && (d.counts.player ?? 0) + (d.counts.club ?? 0) > 0 ? (
        <SquadChanges changes={d.changes}>{own && saved ? <MflSquadAlertControl wallet={saved} /> : null}</SquadChanges>
      ) : null}
      {collection === "mfl" && d.squad_value && ((d.counts.player ?? 0) > 0 || (d.squad_value.days?.length ?? 0) > 0) ? <SquadValueHistory days={d.squad_value.days} since={d.squad_value.since} /> : null}
      {matches.length > 0 ? (
        <p style={muted} data-team-matches={matches.length}>
          {`Team matches: ${matches.length === 1 ? "1 team" : `${formatCount(matches.length)} teams`} where this wallet holds both a Baller and a Sneaker in that team's colors (${matches.slice(0, 4).join(", ")}${matches.length > 4 ? ", …" : ""}). In Streetball a matching Sneaker lifts the Baller wearing it.`}
        </p>
      ) : null}
      {sb ? (
        <p style={muted} data-streetball-record>
          {`Streetball record: ${[
            sb.pickup ? `Pickup ${sb.pickup.wins}-${sb.pickup.losses}` : null,
            sb.horse ? `H-O-R-S-E ${sb.horse.wins}-${sb.horse.losses}` : null,
            sb.shootout && sb.shootout.racks > 0 ? `${formatCount(sb.shootout.racks)} Shootout racks, best ${sb.shootout.best}` : null,
            sb.rumbleTitles > 0 ? `${sb.rumbleTitles} Rumble ${sb.rumbleTitles === 1 ? "title" : "titles"}` : null,
          ].filter(Boolean).join(" · ")}. `}
          {"Read from the games' contracts on Flow, counting this wallet and the Flow wallet it is linked to. "}
          <a href="https://ballerz.com/streetball" target="_blank" rel="noopener noreferrer">Streetball on ballerz.com</a>
        </p>
      ) : null}
      {collection === "ballerz" && d.squad ? <PickupSquad squad={d.squad} partial={d.unread > 0 || d.capped} /> : null}
      {collection === "ballerz" && d.court ? <CourtOdds court={d.court} /> : null}
      {collection === "ballerz" && d.traits && d.traits.length > 0 && ballerz.length > 0 ? <LookChecklist traits={d.traits} partial={d.unread > 0 || d.capped} /> : null}
      {progress.length > 0 ? (
        <details style={{ margin: "8px 0" }} data-ballerz-team-progress>
          <summary style={{ ...muted, cursor: "pointer" }}>
            {`Closest to a full team: ${progress[0].team}, ${formatCount(progress[0].held)} of ${formatCount(progress[0].size)}. Teams held: ${formatCount(progress.length)} of ${formatCount(Object.keys(d.team_sizes ?? {}).length)}.`}
          </summary>
          <ul style={{ ...muted, margin: "8px 0 0", paddingLeft: 18 }}>
            {progress.slice(0, 12).map((t) => (
              <li key={t.team}>
                <Link href={`/ballerz/market?${new URLSearchParams({ team: t.team, sort: "overall", ...(wallet && /^0x[0-9a-f]{16}$/.test(wallet.trim().toLowerCase()) ? { wallet: wallet.trim().toLowerCase() } : {}) }).toString()}`} prefetch={false}>{t.team}</Link>
                {` — ${formatCount(t.held)} of ${formatCount(t.size)}`}
              </li>
            ))}
          </ul>
          {d.unread > 0 || d.capped ? <p style={{ ...muted, fontSize: 12 }}>Counts cover only the Ballerz read this time.</p> : null}
        </details>
      ) : null}
      {d.capped ? <p style={muted}>{`Showing the newest ${formatCount(d.items.length)}; this wallet holds more.`}</p> : null}
      {d.unread > 0 ? <p style={muted}>{`${formatCount(d.unread)} items could not be read this time and show without details.`}</p> : null}
      {collection === "mfl" && d.items.length > BINDER_CONTROLS_MIN ? (
        <div role="group" aria-label="Find and sort" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
          <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Name or position" aria-label="Find in this binder" style={{ ...field, flex: "1 1 160px", maxWidth: 280 }} />
          <select value={sort} onChange={(e) => setSort(e.target.value as MflBinderSort)} aria-label="Sort this binder" style={field}>
            {MFL_BINDER_SORTS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </div>
      ) : null}
      {arranged.length === 0 && find.trim() ? <p style={{ ...muted, marginTop: 12 }} data-state="empty">{`Nothing in this binder matches "${find.trim()}".`}</p> : null}
      <ShowMoreItems key={`${filter}|${sort}|${find}`} initial={60} noun="items" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 12, marginTop: 12 }}>
        {arranged.map((i) => {
          const v = d.values[i.nft_id]
          return (
            <Link key={`${i.kind}:${i.nft_id}`} href={i.kind === "baller" && i.template_id != null ? ballerHref(i.template_id) : i.kind === "sneaker" && i.template_id != null ? sneakerHref(i.template_id) : itemHref(collection, i.kind, i.nft_id)} prefetch={false} className="rpc-card" style={{ padding: 8, color: "inherit" }}>
              {i.image_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={proxyIpfsImageUrl(i.image_url, 320) ?? undefined} alt="" width={140} height={140} style={{ width: "100%", height: "auto", borderRadius: 6, ...(i.kind === "baller" || i.kind === "sneaker" ? { imageRendering: "pixelated" as const } : {}) }} loading="lazy" />
              ) : null}
              <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, marginTop: 6 }}>{i.name ?? `${FLOW_ITEM_UNITS[i.kind].one} #${i.nft_id}`}</div>
              {i.kind === "baller" && i.read ? (() => {
                const bl = ballerLine(i.traits)
                return (
                  <>
                    <div style={{ ...muted, fontSize: 12 }}>{bl.team ?? "Team not read"}</div>
                    <div style={{ ...muted, fontSize: 12 }}>{bl.overall !== null ? `${bl.overall.toFixed(1)} OVR · ${bl.ratings}` : "Ratings not read"}</div>
                    {i.template_id != null && d.rarity?.[String(i.template_id)] ? <div style={{ ...muted, fontSize: 12 }}>{`Rarity #${formatCount(d.rarity[String(i.template_id)].rank)}`}</div> : null}
                  </>
                )
              })() : i.kind === "sneaker" && i.read ? (
                <div style={{ ...muted, fontSize: 12 }}>{sneakerLine(i.traits)}</div>
              ) : (
                <div style={{ ...muted, fontSize: 12 }}>{i.read ? itemSubtitle(i.kind, i.overall, i.positions, i.division) : "Details not read"}</div>
              )}
              {i.kind === "player" && collection === "mfl" ? (
                <div style={{ ...muted, fontSize: 12 }}>{v ? `Similar: ${formatCurrency(v.p25_usd)}–${formatCurrency(v.p75_usd)}` : "No comparable sales"}</div>
              ) : null}
              {i.kind === "club" && collection === "mfl" ? (
                <div style={{ ...muted, fontSize: 12 }}>{clubLine(d, i.nft_id)}</div>
              ) : null}
            </Link>
          )
        })}
      </ShowMoreItems>
    </section>
  )
}
