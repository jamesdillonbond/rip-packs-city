// components/item-collection/SneakerViews.tsx
//
// BALLERZ Sneakerz (Gaia set 7, 2026-12-11): the catalog card, a page for every one of the
// 20,735 Sneakerz (keyed by Gaia template, like a Baller's), the catalog view and the overview
// panel. Same rules as BallerViews: a failed read says so, an empty read says what that means,
// holder numbers are worded as what RPC has found, and nothing is a price.

import Link from "next/link"
import { proxyIpfsImageUrl } from "@/lib/ipfs-media"
import { formatCount, formatCurrency } from "@/lib/format"
import { readBallerAsks, readBallerTemplatesForNfts, readBallerz, readSales, type BallerAsk, type BallerRow, type Read } from "@/lib/flow-items/read"
import { horseForSneaker, horseLetters, readStreetballSummary, rumbleForSneaker, rumblePlaceLabel } from "@/lib/flow-items/streetball"
import { ballerHref } from "@/lib/flow-items/format"
import { BALLERZ_COLLECTION_ID } from "@/lib/flow-items/registry"
import { gaiaEvmTokenHref, isEvmAddress, openSeaFlowItemUrl, shortAddress, timeAgo, topPercent } from "@/lib/flow-items/format"
import { card, grid, h2, muted, PastTheEnd, SalesTable, Stat, Unavailable } from "@/components/item-collection/ItemParts"
import { askSentence, BallerCard } from "@/components/item-collection/BallerViews"
import { boostLine, gearBoost } from "@/lib/flow-items/streetball-gear"
import {
  SNEAKERZ_SORTS,
  readSneakerProfile,
  readSneakerTemplateForNft,
  readSneakerz,
  readSneakerzFacets,
  sneakerHref,
  sneakerTitle,
  type SneakerRow,
  type SneakerzSummary,
} from "@/lib/flow-items/sneakerz-read"

const pixel: React.CSSProperties = { imageRendering: "pixelated" }
const NOT_PRICED = "Sneakerz are not priced: there are too few recent sales to price one fairly."
const binderHref = (wallet: string) => `/ballerz/collection?wallet=${encodeURIComponent(wallet)}`
const marketHref = (p: Record<string, string>) => `/ballerz/market?${new URLSearchParams({ kind: "sneaker", ...p }).toString()}`

export function SneakerCard({ s }: { s: SneakerRow }) {
  const title = sneakerTitle(s)
  return (
    <Link href={sneakerHref(s.template_id)} prefetch={false} className="rpc-card" style={{ padding: 8, display: "block", color: "inherit", textDecoration: "none" }} data-sneaker-template={s.template_id}>
      {s.image_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={proxyIpfsImageUrl(s.image_url, 320) ?? undefined} alt={title} width={140} height={140} style={{ width: "100%", height: "auto", borderRadius: 6, ...pixel }} loading="lazy" />
      ) : null}
      <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, marginTop: 6, textTransform: "uppercase" }}>{title}</div>
      <div className="rpc-label">{`${s.rarity ?? "—"}${s.rarity_rank != null ? ` · Rarity #${formatCount(s.rarity_rank)}` : ""}`}</div>
      <div style={{ ...muted, fontSize: 12 }}>{[s.design, s.team ? `${s.team} colors` : null].filter(Boolean).join(" · ") || "—"}</div>
      <div style={{ ...muted, fontSize: 12 }}>{`Jump ${s.jump ?? "—"} · Drip ${s.dripfactor ?? "—"}${s.enhancement && s.enhancement !== "None" ? ` · ${s.enhancement}` : ""}`}</div>
    </Link>
  )
}

/** One Sneaker. `templateId` is the page key; `nftId` is the NFT-id URL, resolved to its template first. */
export async function SneakerDetail({ templateId, nftId }: { templateId: number | null; nftId: number | null }) {
  let tpl = templateId
  if (tpl === null && nftId !== null) {
    const r = await readSneakerTemplateForNft(nftId)
    if (!r.ok) return <section className="rpc-card" style={card}><Unavailable what="this Sneaker" /></section>
    tpl = r.value
  }
  if (tpl === null) {
    return (
      <section className="rpc-card" style={card} data-state="unknown-nft">
        <h1 style={{ ...h2, fontSize: 26 }}>{`Sneakerz NFT #${nftId}`}</h1>
        <p style={muted}>{"RPC has not located this NFT in a wallet it knows, so it can't tell which Sneaker it is yet."}</p>
        <p style={{ ...muted, marginTop: 8 }}><Link href="/ballerz/market?kind=sneaker">Find a Sneaker by number in the catalog →</Link></p>
      </section>
    )
  }
  const profile = await readSneakerProfile(tpl)
  if (!profile.ok) return <section className="rpc-card" style={card}><Unavailable what="this Sneaker" /></section>
  // An OpenSea ask exists only for a Sneaker on Flow EVM (2026-12-11). A failed read shows no ask, never "not listed".
  const evmNft = profile.value?.nft && isEvmAddress(profile.value.nft.holder_address) ? profile.value.nft.nft_id : null
  const [askRead, sales, streetball] = await Promise.all([
    evmNft !== null ? readBallerAsks(evmNft, undefined, "sneaker") : Promise.resolve(null),
    // Sales are recorded by NFT (2026-12-11: Dapper's marketplace, and OpenSea for bridged Sneakerz).
    profile.value?.nft ? readSales(BALLERZ_COLLECTION_ID, { kind: "sneaker", nftId: profile.value.nft.nft_id, limit: 50 }) : Promise.resolve(null),
    // The weekly Rumble records the Sneaker each entrant laced (2026-12-11; cached 30 min). Needs the NFT id.
    profile.value?.nft ? readStreetballSummary() : Promise.resolve(null),
  ])
  const worn = streetball?.ok && profile.value?.nft ? rumbleForSneaker(streetball.value, profile.value.nft.nft_id) : []
  const wornHorse = streetball?.ok && profile.value?.nft ? horseForSneaker(streetball.value, profile.value.nft.nft_id) : []
  const wornBallerTpl = worn.length + wornHorse.length > 0 ? await readBallerTemplatesForNfts([...new Set([...worn.map((e) => e.ballerId), ...wornHorse.flatMap((h) => [h.me.ballerId, h.opp.ballerId])])]) : null
  const ask = askRead?.ok && askRead.value.length > 0 ? askRead.value[0] : null
  if (profile.value === null) {
    return (
      <section className="rpc-card" style={card} data-state="no-such-sneaker">
        <h1 style={{ ...h2, fontSize: 26 }}>No such Sneaker</h1>
        <p style={muted}>No minted Sneaker has this id.</p>
        <p style={{ ...muted, marginTop: 8 }}><Link href="/ballerz/market?kind=sneaker">Browse the Sneakerz →</Link></p>
      </section>
    )
  }
  const p = profile.value
  const s = p.sneaker
  const title = sneakerTitle(s)
  // A team colorway pairs with its team's Ballerz (a Streetball "team match"). A failed read shows no list.
  // Team Flow and Team Dapper Ballerz carry " (M)" / " (W)" (Streetball's teamMatch), so those read both teams.
  const ballerTeams = s.team ? (SUFFIXED_TEAMS.has(s.team) ? [`${s.team} (M)`, `${s.team} (W)`] : [s.team]) : []
  const teamReads = await Promise.all(ballerTeams.map((team) => readBallerz({ team, sort: "overall", limit: 6 })))
  const teammates: Read<{ rows: BallerRow[] }> | null = ballerTeams.length === 0 ? null
    : teamReads.every((r) => r.ok)
      ? { ok: true, value: { rows: teamReads.flatMap((r) => (r.ok ? r.value.rows : [])).sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0) || a.template_id - b.template_id).slice(0, 6) } }
      : { ok: false, error: "team read failed" }
  const boost = gearBoost(s)
  const share = (n: number) => `${formatCount(n)} · ${((n / p.total) * 100).toFixed(n / p.total < 0.01 ? 2 : 1)}%`
  const traits: Array<{ label: string; value: string | null; n: number; href?: string }> = [
    { label: "Rarity", value: s.rarity, n: p.counts.rarity, href: s.rarity ? marketHref({ rarity: s.rarity }) : undefined },
    { label: "Design", value: s.design, n: p.counts.design, href: s.design ? marketHref({ design: s.design }) : undefined },
    { label: "Enhancement", value: s.enhancement, n: p.counts.enhancement, href: s.enhancement ? marketHref({ enhancement: s.enhancement }) : undefined },
    { label: "Accessory", value: s.accessory, n: p.counts.accessory },
    { label: "Background", value: s.background, n: p.counts.background },
    { label: "Drip factor", value: s.dripfactor != null ? String(s.dripfactor) : null, n: p.counts.dripfactor },
    { label: "Team colors", value: s.team, n: p.counts.team, href: s.team ? marketHref({ team: s.team }) : undefined },
  ]
  const pct = topPercent(p.jump_rank, p.total)

  return (
    <div data-item-grain="ballerz" data-item-kind="sneaker" data-sneaker-template={s.template_id}>
      <section className="rpc-card" style={{ ...card, display: "flex", gap: 16, flexWrap: "wrap" }}>
        {s.image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={proxyIpfsImageUrl(s.image_url, 640) ?? undefined} alt={title} width={240} height={240} style={{ borderRadius: 8, objectFit: "contain", maxWidth: "100%", height: "auto", ...pixel }} />
        ) : null}
        <div style={{ flex: "1 1 260px" }}>
          <div className="rpc-label">{`BALLERZ · SNEAKERZ${s.rarity ? ` · ${s.rarity}` : ""}`}</div>
          <h1 style={{ ...h2, fontSize: 26, margin: "6px 0 8px" }}>{title}</h1>
          <p style={muted}>{[s.design, s.team ? `${s.team} colorway` : null, s.enhancement && s.enhancement !== "None" ? s.enhancement : null].filter(Boolean).join(" · ")}</p>
          <div style={{ ...grid(150), marginTop: 12 }}>
            <Stat label="Jump" value={String(s.jump ?? "—")} caption={`Rank ${formatCount(p.jump_rank)} of ${formatCount(p.total)}${pct !== null ? ` · top ${pct}%` : ""}`} />
            <Stat label="Drip factor" value={s.dripfactor != null ? String(s.dripfactor) : "—"} caption={`${formatCount(p.counts.dripfactor)} Sneakerz share it`} />
            {s.rarity ? <Stat label="Rarity" value={s.rarity} caption={`${formatCount(p.counts.rarity)} of ${formatCount(p.total)} Sneakerz`} /> : null}
            {s.rarity_rank != null ? <Stat label="Trait rarity" value={`#${formatCount(s.rarity_rank)}`} caption={`of ${formatCount(p.total)}; 1 is the rarest`} /> : null}
          </div>
          <p style={{ ...muted, marginTop: 12 }} data-state="not-priced">{NOT_PRICED}</p>
          {s.sneaker_number != null ? (
            <p style={{ ...muted, marginTop: 8 }} data-official-link>
              <a href={`https://ballerz.com/sneakerz/${s.sneaker_number}`} target="_blank" rel="noopener noreferrer">{`#${s.sneaker_number} on ballerz.com`}</a>
              {" — the BALLERZ community's own site, where the Sneaker's NFT links."}
            </p>
          ) : null}
        </div>
      </section>

      <section className="rpc-card" style={card} aria-label="Traits">
        <h2 style={h2}>Traits</h2>
        <div className="rpc-table-wrapper">
          <table className="rpc-table">
            <thead>
              <tr>
                <th scope="col">Trait</th>
                <th scope="col">This Sneaker</th>
                <th scope="col" style={{ textAlign: "right" }}>Sneakerz with it</th>
              </tr>
            </thead>
            <tbody>
              {traits.map((t) => (
                <tr key={t.label}>
                  <td className="rpc-table-cell--muted">{t.label}</td>
                  <td>{t.value === null ? "—" : t.href ? <Link href={t.href}>{t.value}</Link> : t.value}</td>
                  <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{t.value === null ? "—" : share(t.n)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{`Traits are part of the Sneaker, set when it was minted. Trait rarity adds up how few Sneakerz share each one (rarity, design, colorway, enhancement, accessory, background, drip factor; jump is a rating and is left out). In Streetball, the BALLERZ community's on-chain games, a Sneaker gives the Baller wearing it a lift, and a team colorway matches Ballerz of that team.`}</p>
      </section>

      <section className="rpc-card" style={card} aria-label="Holder">
        <h2 style={h2}>Holder</h2>
        {p.nft === null ? (
          <p style={muted} data-state="not-located">{"RPC has not found this Sneaker in a wallet it knows. It checks every Flow wallet it has seen once a day; a wallet it has never seen isn't checked."}</p>
        ) : p.nft.holder_address === null ? (
          <p style={muted} data-state="moved">{`This Sneaker (Gaia NFT #${p.nft.nft_id}) left the wallet RPC last found it in${p.nft.holder_checked_at ? `, checked ${timeAgo(p.nft.holder_checked_at)}` : ""}, and RPC has not found it since.`}</p>
        ) : isEvmAddress(p.nft.holder_address) ? (
          <p style={muted} data-state="on-evm">
            {"Bridged to Flow EVM, where it can be listed on OpenSea. It is in wallet "}
            <a href={gaiaEvmTokenHref(p.nft.nft_id)} target="_blank" rel="noopener noreferrer">{shortAddress(p.nft.holder_address)}</a>
            {` as token #${p.nft.nft_id}${p.nft.holder_checked_at ? `, checked ${timeAgo(p.nft.holder_checked_at)}` : ""}. RPC's binder opens Flow wallets only, so this one has no binder page. `}
            {ask ? <span data-state="opensea-ask">{`${askSentence(ask, "Sneaker")} `}</span> : null}
            <a href={openSeaFlowItemUrl(p.nft.nft_id)} target="_blank" rel="noopener noreferrer">See it on OpenSea</a>
            {"."}
          </p>
        ) : p.nft.label ? (
          <p style={muted} data-state="system-wallet">
            {`In the ${p.nft.label} (`}
            <Link href={binderHref(p.nft.holder_address)}>{shortAddress(p.nft.holder_address)}</Link>
            {`), not a collector's, as Gaia NFT #${p.nft.nft_id}.`}
          </p>
        ) : (
          <p style={muted} data-state="located">
            {"Held by "}
            <Link href={binderHref(p.nft.holder_address)}>{p.nft.username ? `@${p.nft.username}` : shortAddress(p.nft.holder_address)}</Link>
            {` as Gaia NFT #${p.nft.nft_id}${p.nft.holder_checked_at ? `, checked on Flow ${timeAgo(p.nft.holder_checked_at)}` : ""}.`}
          </p>
        )}
      </section>

      <section className="rpc-card" style={card} aria-label="Sales history">
        <h2 style={h2}>Sales history</h2>
        {p.nft === null ? (
          <p style={muted} data-state="not-located">{"Sales are recorded by NFT, and RPC doesn't know this Sneaker's NFT yet, so it can't list its sales."}</p>
        ) : !sales || !sales.ok ? <Unavailable what="sales history" /> : sales.value.rows.length === 0 ? (
          <p style={muted} data-state="empty">No sale of this Sneaker on Dapper&apos;s marketplace since December 29, 2025, or on OpenSea.</p>
        ) : (
          <SalesTable rows={sales.value.rows} urlSlug="ballerz" showItem={false} />
        )}
      </section>

      <section className="rpc-card" style={card} aria-label="In Streetball">
        <h2 style={h2}>In Streetball</h2>
        {wornHorse.length > 0 ? (
          <ul style={{ margin: "0 0 8px", paddingLeft: 18 }} data-horse-worn={wornHorse.length}>
            {wornHorse.map((h) => {
              const link = (id: number, num: number | null) => {
                const t = wornBallerTpl?.ok ? wornBallerTpl.value.get(id) : undefined
                const name = num !== null ? `Baller #${num}` : `Gaia NFT #${id}`
                return t !== undefined ? <Link href={ballerHref(t)} prefetch={false}>{name}</Link> : name
              }
              return (
                <li key={`h${h.game.challengeId}-${h.me.ballerId}`} style={muted}>
                  {"Laced in H-O-R-S-E by "}{link(h.me.ballerId, h.me.ballerNumber)}
                  {`, who ${h.won ? "beat" : "lost to"} `}{link(h.opp.ballerId, h.opp.ballerNumber)}
                  {` (${horseLetters(h.myLetters)} to ${horseLetters(h.oppLetters)}).`}
                </li>
              )
            })}
          </ul>
        ) : null}
        {worn.length > 0 ? (
          <ul style={{ margin: "0 0 8px", paddingLeft: 18 }} data-rumble-worn={worn.length}>
            {worn.map((e) => {
              const tpl = wornBallerTpl?.ok ? wornBallerTpl.value.get(e.ballerId) : undefined
              const name = e.ballerNumber != null ? `Baller #${e.ballerNumber}` : `Gaia NFT #${e.ballerId}`
              return (
                <li key={`${e.week}-${e.index}`} style={muted}>
                  {`Laced in Rumble week ${e.week + 1} by `}
                  {tpl !== undefined ? <Link href={ballerHref(tpl)} prefetch={false}>{name}</Link> : name}
                  {` (${e.team}, power ${e.power}): ${rumblePlaceLabel(e, streetball?.ok ? streetball.value.rumbleWeek : null)}.`}
                </li>
              )
            })}
          </ul>
        ) : null}
        <p style={muted} data-gear-boost={boostLine(boost) || "none"}>
          {boostLine(boost)
            ? `Laced up on any Baller, this Sneaker adds ${boostLine(boost)}.`
            : "Laced up on a Baller, this Sneaker adds nothing to its skills (its jump, rarity, enhancement and drip factor are all below what the game counts)."}
          {s.team ? ` On a ${s.team} Baller it adds Playmaking +1 and Defense +1 more: a team match.` : ""}
        </p>
        <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>
          {"From the Streetball contract's own rules (jump above 60 adds dunks, rarity adds defense, each enhancement its skill, drip factor playmaking). The game caps each skill at its maximum. "}
          <a href="https://ballerz.com/streetball" target="_blank" rel="noopener noreferrer">Play on ballerz.com</a>
        </p>
      </section>

      {s.team ? (
        <section className="rpc-card" style={card} aria-label={`${s.team} Ballerz`}>
          <h2 style={h2}>{`${s.team} Ballerz`}</h2>
          {!teammates || !teammates.ok ? <Unavailable what="this team's Ballerz" /> : teammates.value.rows.length === 0 ? (
            <p style={muted} data-state="empty">No Baller plays for this team.</p>
          ) : (
            <>
              <p style={{ ...muted, marginBottom: 8 }}>{`A ${s.team} colorway: in Streetball it is a team match for these Ballerz. The top-rated:`}</p>
              <div style={grid(150)}>{teammates.value.rows.map((b) => <BallerCard key={b.template_id} b={b} />)}</div>
              <p style={{ ...muted, marginTop: 8 }}>
                {ballerTeams.map((team, i) => (
                  <span key={team}>{i > 0 ? " · " : ""}<Link href={`/ballerz/market?${new URLSearchParams({ team, sort: "overall" }).toString()}`}>{`All ${team} Ballerz →`}</Link></span>
                ))}
              </p>
            </>
          )}
        </section>
      ) : null}
    </div>
  )
}

/** Sneaker teams whose Ballerz carry " (M)" / " (W)" (Streetball's teamMatch; read 12-11). */
const SUFFIXED_TEAMS = new Set(["Team Flow", "Team Dapper"])

type SP = Record<string, string | string[] | undefined>
const one = (v: string | string[] | undefined): string | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)
const intOrNull = (v: string | null) => (v !== null && /^\d+$/.test(v) ? Number(v) : null)

/** The Sneakerz catalog (`/ballerz/market?kind=sneaker`). */
export async function SneakerzMarket({ searchParams }: { searchParams: SP }) {
  const page = Math.max(1, intOrNull(one(searchParams.page)) ?? 1)
  const rarity = one(searchParams.rarity)
  const design = one(searchParams.design)
  const enhancement = one(searchParams.enhancement)
  const team = one(searchParams.team)
  const number = intOrNull(one(searchParams.number))
  const sortRaw = one(searchParams.sort)
  const sort = SNEAKERZ_SORTS.find((s) => s === sortRaw) ?? "number"
  const per = 48
  const [list, facets] = await Promise.all([
    readSneakerz({ rarity, design, enhancement, team, number, sort, limit: per, offset: (page - 1) * per }),
    readSneakerzFacets(),
  ])
  const q = (p: Record<string, string | number | null>) => {
    const u = new URLSearchParams({ kind: "sneaker" })
    const merged = { number, rarity, design, enhancement, team, sort: sort === "number" ? null : sort, page: null, ...p }
    for (const [k, v] of Object.entries(merged)) if (v !== null && v !== undefined && v !== "") u.set(k, String(v))
    return `/ballerz/market?${u.toString()}`
  }
  const filtered = !!(rarity || design || enhancement || team || number !== null)
  const total = list.ok ? list.value.total : null
  return (
    <section className="rpc-card" style={card} aria-label="Sneakerz catalog">
      <h2 style={h2}>Sneakerz catalog</h2>
      <form method="get" action="/ballerz/market" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12, alignItems: "center" }}>
        <input type="hidden" name="kind" value="sneaker" />
        <label style={muted}>
          {"Sneaker # "}
          <input name="number" inputMode="numeric" pattern="[0-9]*" defaultValue={number ?? ""} placeholder="e.g. 9965" size={7} aria-label="Sneaker number" />
        </label>
        <label style={muted}>
          {"Rarity "}
          <select name="rarity" defaultValue={rarity ?? ""} aria-label="Rarity">
            <option value="">Any</option>
            {facets.ok ? facets.value.rarities.map((f) => <option key={f.v} value={f.v}>{`${f.v} (${formatCount(f.n)})`}</option>) : null}
          </select>
        </label>
        <label style={muted}>
          {"Design "}
          <select name="design" defaultValue={design ?? ""} aria-label="Design">
            <option value="">Any</option>
            {facets.ok ? facets.value.designs.map((f) => <option key={f.v} value={f.v}>{`${f.v} (${formatCount(f.n)})`}</option>) : null}
          </select>
        </label>
        <label style={muted}>
          {"Enhancement "}
          <select name="enhancement" defaultValue={enhancement ?? ""} aria-label="Enhancement">
            <option value="">Any</option>
            {facets.ok ? facets.value.enhancements.map((f) => <option key={f.v} value={f.v}>{`${f.v} (${formatCount(f.n)})`}</option>) : null}
          </select>
        </label>
        <label style={muted}>
          {"Team colors "}
          <select name="team" defaultValue={team ?? ""} aria-label="Team colors" style={{ maxWidth: 220 }}>
            <option value="">Any</option>
            {facets.ok ? facets.value.teams.map((f) => <option key={f.v} value={f.v}>{`${f.v} (${formatCount(f.n)})`}</option>) : null}
          </select>
        </label>
        <label style={muted}>
          {"Sort "}
          <select name="sort" defaultValue={sort} aria-label="Sort">
            <option value="number">Sneaker #</option>
            <option value="rarity">Rarity tier</option>
            <option value="traits">Trait rarity</option>
            <option value="jump">Jump</option>
            <option value="drip">Drip factor</option>
          </select>
        </label>
        <button type="submit" className="rpc-chip">Apply</button>
        {filtered ? <Link href="/ballerz/market?kind=sneaker" style={muted}>Clear</Link> : null}
      </form>
      <p style={{ ...muted, marginBottom: 12 }}>
        {facets.ok ? `${formatCount(facets.value.total)} Sneakerz, Gaia's footwear set for Ballerz. ` : ""}
        <Link href="/ballerz/market">Ballerz catalog →</Link>
      </p>
      {!facets.ok ? <p style={{ ...muted, marginBottom: 8 }} data-state="read-failed">{"Filters couldn't load right now; the catalog below is complete."}</p> : null}
      {!list.ok ? <Unavailable what="the Sneakerz catalog" /> : list.value.rows.length === 0 && page > 1 ? (
        <PastTheEnd page={page} firstHref={q({})} />
      ) : list.value.rows.length === 0 ? (
        <p style={muted} data-state="empty">{number !== null && !rarity && !design && !enhancement && !team ? `No Sneaker has the number ${number}.` : "No Sneakerz match these filters."}</p>
      ) : (
        <>
          <div style={grid(150)}>{list.value.rows.map((s) => <SneakerCard key={s.template_id} s={s} />)}</div>
          <nav style={{ display: "flex", gap: 12, marginTop: 12, alignItems: "center" }} aria-label="Pages">
            {page > 1 ? <Link href={q({ page: page - 1 })}>← Previous</Link> : null}
            <span style={muted}>{`Page ${formatCount(page)}${total !== null ? ` of ${formatCount(Math.max(1, Math.ceil(total / per)))}` : ""}`}</span>
            {(total !== null ? page * per < total : list.value.rows.length === per) ? <Link href={q({ page: page + 1 })}>Next →</Link> : null}
          </nav>
        </>
      )}
    </section>
  )
}

/** The Sneakerz overview panel: how many there are by rarity, how many RPC found, who holds them. */
export function SneakerzOverviewPanel({ summary, asks }: { summary: Read<SneakerzSummary>; asks?: Read<BallerAsk[]> | null }) {
  return (
    <section className="rpc-card" style={card} aria-label="Sneakerz">
      <h2 style={h2}>Sneakerz</h2>
      {!summary.ok ? <Unavailable what="Sneakerz" /> : (
        <>
          <p style={{ ...muted, marginBottom: 12 }}>
            {`${formatCount(summary.value.total)} Sneakerz — Gaia's footwear set for Ballerz, with a rarity, a design, a jump rating and a drip factor; some carry an enhancement or a team's colors, which in Streetball lift the Baller wearing them. `}
            {summary.value.located > 0
              ? `RPC has found ${formatCount(summary.value.located)} of them in ${formatCount(summary.value.holders)} wallets it knows (not every holder).${summary.value.evm_held > 0 ? ` ${formatCount(summary.value.evm_held)} more ${summary.value.evm_held === 1 ? "is" : "are"} bridged to Flow EVM, in ${formatCount(summary.value.evm_wallets)} ${summary.value.evm_wallets === 1 ? "wallet" : "wallets"} there, where OpenSea lists them.` : ""}${summary.value.oldest_check ? ` Oldest check: ${timeAgo(summary.value.oldest_check)}.` : ""}`
              : "RPC's daily wallet check has not located any yet."}
            {" "}
            <Link href="/ballerz/market?kind=sneaker">Browse all Sneakerz →</Link>
          </p>
          {asks?.ok && asks.value.length > 0 ? (
            <p style={{ ...muted, marginBottom: 12 }} data-state="opensea-asks">
              {`Listed on OpenSea when RPC last looked (${timeAgo(asks.value[0].last_seen_at)}): `}
              {asks.value.map((a, i) => (
                <span key={a.nft_id}>
                  {i > 0 ? ", " : ""}
                  {a.template_id !== null ? <Link href={sneakerHref(a.template_id)} prefetch={false}>{a.name ?? `Gaia NFT #${a.nft_id}`}</Link> : (a.name ?? `Gaia NFT #${a.nft_id}`)}
                  {a.price_native !== null && a.currency ? ` for ${formatCount(a.price_native)} ${a.currency}` : ""}
                  {a.price_usd !== null ? ` (about ${formatCurrency(a.price_usd)})` : ""}
                </span>
              ))}
              {". Asking prices, not what Sneakerz sell for."}
            </p>
          ) : null}
          <div style={grid(130)}>
            {summary.value.by_rarity.map((r) => (
              <Link key={r.rarity} href={marketHref({ rarity: r.rarity })} prefetch={false} style={{ color: "inherit", textDecoration: "none" }}>
                <Stat label={r.rarity} value={formatCount(r.n)} caption={summary.value.located > 0 ? `${formatCount(r.located)} found` : undefined} />
              </Link>
            ))}
          </div>
          {summary.value.top.length > 0 ? (
            <div className="rpc-table-wrapper" style={{ marginTop: 12 }}>
              <table className="rpc-table">
                <caption style={{ ...muted, textAlign: "left", paddingBottom: 6 }}>Most Sneakerz among the wallets RPC knows</caption>
                <thead>
                  <tr>
                    <th scope="col">Collector</th>
                    <th scope="col" style={{ textAlign: "right" }}>Sneakerz</th>
                    <th scope="col" style={{ textAlign: "right" }}>Iconic</th>
                    <th scope="col" style={{ textAlign: "right" }}>Legendary</th>
                    <th scope="col" style={{ textAlign: "right" }}>Team colors</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.value.top.map((h) => (
                    <tr key={h.holder_address}>
                      <td><Link href={binderHref(h.holder_address)} prefetch={false}>{h.username ? `@${h.username}` : shortAddress(h.holder_address)}</Link></td>
                      <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCount(h.sneakerz)}</td>
                      <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCount(h.iconic)}</td>
                      <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCount(h.legendary)}</td>
                      <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCount(h.team_colorways)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{NOT_PRICED}</p>
        </>
      )}
    </section>
  )
}

