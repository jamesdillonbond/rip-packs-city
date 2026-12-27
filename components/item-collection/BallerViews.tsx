// components/item-collection/BallerViews.tsx
//
// BALLERZ server views (2026-12-06): the catalog card, a page for EVERY minted Baller (keyed by
// Gaia template, so it needs no NFT id), and the overview panels (top-rated, holders, recorded
// sales, teams). Same three-state rule as ItemViews: a failed read says so, an empty read says
// what that means, and nothing here is a price — Ballerz are not priced.
//
// ⚠ "Located" is not "all": the holder census scans the Flow wallets RPC knows. Every holder
// number on these views is worded as what RPC has found.

import Link from "next/link"
import { proxyIpfsImageUrl } from "@/lib/ipfs-media"
import { formatCount, formatCurrency } from "@/lib/format"
import {
  readBallerAsks,
  readBallerProfile,
  readBallerTemplateForNft,
  readBallerTemplatesForNfts,
  readBallerz,
  readSales,
  type BallerAsk,
  type BallerRow,
  type BallerzFacets,
  type BallerzSummary,
  type BallerzTeam,
  type HolderBoard,
  type Read,
} from "@/lib/flow-items/read"
import { BALLERZ_COLLECTION_ID } from "@/lib/flow-items/registry"
import { ballerHref, ballerzOfficialUrl, sneakerHref, gaiaEvmTokenHref, isEvmAddress, openSeaFlowItemUrl, shortAddress, shortDatePt, timeAgo, topPercent } from "@/lib/flow-items/format"
import { boostLine, boostOn, rumblePower, shootoutExpected, sneakerTeamFor, withBoost } from "@/lib/flow-items/streetball-gear"
import { card, grid, h2, muted, SalesTable, Stat, Unavailable } from "@/components/item-collection/ItemParts"
import { horseForBaller, horseLetters, racksForBaller, readStreetballSummary, rumbleForBaller, rumblePlaceLabel, streetballDayLabel, topRacks, type StreetballRead } from "@/lib/flow-items/streetball"
import { readHeldSneakerz, readSneakerTemplateForNft } from "@/lib/flow-items/sneakerz-read"
import { pickupSalary, SQUAD_SIZE } from "@/lib/flow-items/streetball-squad"
import { BestSneakerz } from "@/components/item-collection/BestSneakerz"
import { courtHref } from "@/lib/flow-items/ballerz-versus"
import { readSneakerzGearGroups } from "@/lib/flow-items/sneakerz-best-read"
import { accessoriesOf, ballerzTeamHref, traitHref, traitLines } from "@/lib/flow-items/ballerz-traits"
import { readBallerzTraitBoard, readSimilarBallerz } from "@/lib/flow-items/ballerz-traits-read"
import { SimilarBallerz } from "@/components/item-collection/BallerzTraitViews"
import { CompareWith } from "@/components/item-collection/BallerzVersus"
import InteractiveSlab from "@/components/InteractiveSlab"
import { finishFromBadges } from "@/lib/slab-3d"

/** Ballerz art is 24×24-style pixel art: scale it with hard edges, never smoothed. */
const pixel: React.CSSProperties = { imageRendering: "pixelated" }

const NOT_PRICED = "Ballerz are not priced: there are too few recent sales to price one fairly."

export function ballerTitle(b: Pick<BallerRow, "title" | "baller_number">): string {
  return b.baller_number != null ? `Baller #${b.baller_number}` : (b.title ?? "Baller")
}

const marketHref = (p: Record<string, string>) => `/ballerz/market?${new URLSearchParams(p).toString()}`
const binderHref = (wallet: string) => `/ballerz/collection?wallet=${encodeURIComponent(wallet)}`
const fmtOverall = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n.toFixed(1))

export function BallerCard({ b, held = false }: { b: BallerRow; held?: boolean }) {
  const title = ballerTitle(b)
  return (
    <Link href={ballerHref(b.template_id)} prefetch={false} className="rpc-card" data-held={held ? "true" : undefined} style={{ padding: 8, display: "block", color: "inherit", textDecoration: "none", ...(held ? { outline: "2px solid var(--rpc-accent, currentColor)", outlineOffset: -2 } : {}) }}>
      {b.image_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={proxyIpfsImageUrl(b.image_url, 320) ?? undefined} alt={title} width={140} height={140} style={{ width: "100%", height: "auto", borderRadius: 6, ...pixel }} loading="lazy" />
      ) : null}
      <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, marginTop: 6, textTransform: "uppercase" }}>{title}</div>
      {held ? <div className="rpc-label">In this wallet</div> : null}
      {b.set_id !== 2 ? <div className="rpc-label">{`Gaia set ${b.set_id}`}</div> : null}
      <div style={{ ...muted, fontSize: 12 }}>{b.team ?? "—"}</div>
      <div style={{ ...muted, fontSize: 12 }}>{`${fmtOverall(b.overall)} OVR · SHT ${b.shooting ?? "—"} · PLY ${b.playmaking ?? "—"} · DEF ${b.defense ?? "—"} · DNK ${b.dunks ?? "—"}`}</div>
      {b.rarity_rank != null ? <div style={{ ...muted, fontSize: 12 }} data-rarity-rank={b.rarity_rank}>{`Rarity #${formatCount(b.rarity_rank)}`}</div> : null}
    </Link>
  )
}

function rankCaption(rank: number, total: number): string {
  const pct = topPercent(rank, total)
  return `Rank ${formatCount(rank)} of ${formatCount(total)}${pct !== null ? ` · top ${pct}%` : ""}`
}

/**
 * One Baller. `templateId` is the page's own key; `nftId` is the older NFT-id URL, resolved to
 * its template first. Renders the same page either way.
 */
export async function BallerDetail({ templateId, nftId }: { templateId: number | null; nftId: number | null }) {
  let tpl = templateId
  if (tpl === null && nftId !== null) {
    const r = await readBallerTemplateForNft(nftId)
    if (!r.ok) return <section className="rpc-card" style={card}><Unavailable what="this Baller" /></section>
    tpl = r.value
  }
  if (tpl === null) {
    return (
      <section className="rpc-card" style={card} data-state="unknown-nft">
        <h1 style={{ ...h2, fontSize: 26 }}>{`BALLERZ NFT #${nftId}`}</h1>
        <p style={muted}>{"RPC has not located this NFT in a wallet it knows, so it can't tell which Baller it is yet."}</p>
        <p style={{ ...muted, marginTop: 8 }}><Link href="/ballerz/market">Find a Baller by number in the catalog →</Link></p>
      </section>
    )
  }
  const profile = await readBallerProfile(tpl)
  if (!profile.ok) return <section className="rpc-card" style={card}><Unavailable what="this Baller" /></section>
  if (profile.value === null) {
    return (
      <section className="rpc-card" style={card} data-state="no-such-baller">
        <h1 style={{ ...h2, fontSize: 26 }}>No such Baller</h1>
        <p style={muted}>No minted Baller has this id.</p>
        <p style={{ ...muted, marginTop: 8 }}><Link href="/ballerz/market">Browse the catalog →</Link></p>
      </section>
    )
  }
  const p = profile.value
  const b = p.baller
  const title = ballerTitle(b)
  const [sales, mates, sameNumber, streetball, similar, traitBoard, gear] = await Promise.all([
    p.nft ? readSales(BALLERZ_COLLECTION_ID, { kind: "baller", nftId: p.nft.nft_id, limit: 50 }) : Promise.resolve(null),
    b.team ? readBallerz({ team: b.team, sort: "overall", limit: 7 }) : Promise.resolve(null),
    // Gaia gave some numbers to more than one Baller (sets 1 and 3 re-use main-set numbers, and
    // a few numbers repeat inside the main set). A failed read shows no list, never "no other".
    b.baller_number != null ? readBallerz({ number: b.baller_number, limit: 12 }) : Promise.resolve(null),
    // Streetball names a Baller by NFT id, so only a located Baller can be matched (cached 30 min).
    p.nft ? readStreetballSummary() : Promise.resolve(null),
    // 2026-12-24: look-alikes, and each accessory's own count (the profile counts the whole string).
    readSimilarBallerz(b.template_id, 6),
    readBallerzTraitBoard(),
    readSneakerzGearGroups(),
  ])
  // 2026-12-11: the Sneakerz in this Baller's own Flow wallet that add most to it in Streetball
  // (Streetball fields a Baller and a Sneaker from the same collection). Not for an EVM or a
  // project/system wallet. A failed read shows no section, never "holds no Sneakerz".
  const flowHolder = p.nft?.holder_address && !isEvmAddress(p.nft.holder_address) && !p.nft.label ? p.nft.holder_address : null
  const held = flowHolder ? await readHeldSneakerz(flowHolder) : null
  const bestGear = held?.ok
    ? held.value.rows.map((sn) => ({ sn, boost: boostOn(b.team, sn) }))
      .sort((x, y) => y.boost.total - x.boost.total || Number(y.boost.teamMatch) - Number(x.boost.teamMatch) || (x.sn.sneaker_number ?? 0) - (y.sn.sneaker_number ?? 0))
      .slice(0, 3)
    : []
  // The daily Shootout's expected rack, barefoot (2026-12-11; the contract's shot chances).
  const xp = shootoutExpected(b)
  const power = rumblePower(b)
  // What it costs in a 3-on-3 Pickup squad (2026-12-24; the contract's own salary tiers).
  const salary = pickupSalary(b)
  const cap = streetball?.ok ? streetball.value.pickupSalaryCap : null
  // A failed Streetball read shows no section (never "never played"); an empty match shows none either.
  const racks = streetball?.ok && p.nft ? racksForBaller(streetball.value, p.nft.nft_id) : []
  // Its weekly Rumble entries (2026-12-11), with the Sneaker it laced each time (linked when RPC knows its template).
  const rumble = streetball?.ok && p.nft ? rumbleForBaller(streetball.value, p.nft.nft_id) : []
  // HORSE's recent results and the squad waiting on the Pickup court, as the contracts keep them (2026-12-11).
  const horse = streetball?.ok && p.nft ? horseForBaller(streetball.value, p.nft.nft_id) : []
  const onCourt = !!(streetball?.ok && p.nft && streetball.value.pickupWaiting.some((g) => g.ballerId === p.nft!.nft_id))
  const horseOppTpl = horse.length > 0 ? await readBallerTemplatesForNfts([...new Set(horse.map((h) => h.opp.ballerId))]) : null
  const rumbleSneakerTpl = new Map<number, number>()
  for (const id of [...new Set([...rumble.map((e) => e.sneakerId), ...horse.map((h) => h.me.sneakerId)].filter((x): x is number => x !== null))].slice(0, 12)) {
    const t = await readSneakerTemplateForNft(id)
    if (t.ok && t.value !== null) rumbleSneakerTpl.set(id, t.value)
  }
  const official = ballerzOfficialUrl(b.baller_number)
  // An ask exists only for a Baller on Flow EVM (OpenSea). A failed read shows no ask, never "not listed".
  const askRead = p.nft && isEvmAddress(p.nft.holder_address) ? await readBallerAsks(p.nft.nft_id) : null
  const ask = askRead?.ok ? askRead.value[0] ?? null : null
  const twins = sameNumber?.ok ? sameNumber.value.rows.filter((m) => m.template_id !== b.template_id) : []
  const share = (n: number) => `${formatCount(n)} · ${((n / p.total) * 100).toFixed(n / p.total < 0.01 ? 2 : 1)}%`
  const traitRows: Array<{ label: string; value: string | null; n: number; href?: string }> = [
    { label: "Team", value: b.team, n: p.counts.team, href: b.team ? ballerzTeamHref(b.team) : undefined },
    { label: "Role", value: b.role, n: p.counts.role, href: b.role ? marketHref({ role: b.role, sort: "overall" }) : undefined },
    { label: "Body", value: b.body, n: p.counts.body, href: b.body ? marketHref({ body: b.body, sort: "overall" }) : undefined },
    { label: "Hair", value: b.hair, n: p.counts.hair, href: b.hair ? traitHref("hair", b.hair) : undefined },
    // Not on chain: a Baller without a known face gets no row (2026-12-24).
    ...(b.face && p.counts.face ? [{ label: "Face", value: b.face, n: p.counts.face, href: traitHref("face", b.face) }] : []),
    { label: "Jersey", value: b.jersey, n: p.counts.jersey, href: b.jersey ? traitHref("jersey", b.jersey) : undefined },
    ...accessoryRows(b.accessories, p.counts.accessories, traitBoard.ok ? new Map(traitLines(traitBoard.value, "accessory").map((t) => [t.value, t.n])) : null),
  ]
  const others = mates?.ok ? mates.value.rows.filter((m) => m.template_id !== b.template_id).slice(0, 6) : []

  return (
    <div data-item-grain="ballerz" data-item-kind="baller" data-baller-template={b.template_id}>
      <section className="rpc-card" style={{ ...card, display: "flex", gap: 16, flexWrap: "wrap" }}>
        {b.image_url ? (
          // 2026-12-11: the interactive slab every other collection's hero has (drag to spin, flip
          // for the back, ?slab=0 opts out, NEXT_PUBLIC_MOMENT_SLAB_3D=0 is the kill switch). The
          // back carries what the Baller IS — its ratings and ranks — never a price (Ballerz are not priced).
          <div style={{ width: 240, maxWidth: "100%" }}>
            <InteractiveSlab
              frameColor="var(--rpc-border)"
              title={title}
              eyebrow="BALLERZ"
              subtitle={[b.team, b.role].filter((x): x is string => !!x).join(" · ") || null}
              serialLine={b.set_id !== 2 ? `Gaia set ${b.set_id}` : null}
              finish={finishFromBadges([])}
              stats={{
                game: {
                  title: "Ratings",
                  detail: `${fmtOverall(b.overall)} overall · rank ${formatCount(p.ranks.overall)} of ${formatCount(p.total)}`,
                  chips: [
                    { label: "SHT", value: String(b.shooting ?? "—") },
                    { label: "PLY", value: String(b.playmaking ?? "—") },
                    { label: "DEF", value: String(b.defense ?? "—") },
                    { label: "DNK", value: String(b.dunks ?? "—") },
                  ],
                },
                season: null,
              }}
              rows={[
                b.rarity_rank != null ? { label: "Rarity", value: `#${formatCount(b.rarity_rank)} of ${formatCount(p.total)}` } : null,
                b.team ? { label: "On the team", value: `No. ${formatCount(p.team_rank)} of ${formatCount(p.counts.team)}` } : null,
                b.body ? { label: "Body", value: b.body } : null,
                b.jersey_number ? { label: "Jersey", value: `#${b.jersey_number}` } : null,
              ].filter((x): x is { label: string; value: string } => x !== null)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={proxyIpfsImageUrl(b.image_url, 640) ?? undefined} alt={title} width={240} height={240} style={{ display: "block", width: "100%", height: "auto", borderRadius: 8, objectFit: "contain", ...pixel }} />
            </InteractiveSlab>
          </div>
        ) : null}
        <div style={{ flex: "1 1 260px" }}>
          <div className="rpc-label">{`BALLERZ${b.team ? ` · ${b.team}` : ""}`}</div>
          <h1 style={{ ...h2, fontSize: 26, margin: "6px 0 8px" }}>{title}</h1>
          <p style={muted}>
            {[b.role, b.jersey_number ? `Jersey #${b.jersey_number}` : null, b.jersey ? `${b.jersey} kit` : null].filter(Boolean).join(" · ")}
          </p>
          {twins.length > 0 ? (
            <p style={{ ...muted, marginTop: 6 }} data-state="shared-number">
              {`${b.set_id !== 2 ? `Minted in Gaia set ${b.set_id}, a small set that re-uses Baller numbers from the main set. ` : ""}Gaia gave #${b.baller_number} to more than one Baller. The other${twins.length === 1 ? "" : "s"}: `}
              {twins.map((t, i) => (
                <span key={t.template_id}>
                  {i > 0 ? ", " : ""}
                  <Link href={ballerHref(t.template_id)}>{`${t.team ?? "no team"} (${t.set_id === 2 ? "main set" : `Gaia set ${t.set_id}`})`}</Link>
                </span>
              ))}
              {"."}
            </p>
          ) : b.set_id !== 2 ? (
            <p style={{ ...muted, marginTop: 6 }}>{`Minted in Gaia set ${b.set_id}, a small set that re-uses Baller numbers from the main set.`}</p>
          ) : null}
          <div style={{ ...grid(150), marginTop: 12 }}>
            <Stat label="Overall" value={fmtOverall(b.overall)} caption={rankCaption(p.ranks.overall, p.total)} />
            {b.team ? <Stat label="On the team" value={`No. ${formatCount(p.team_rank)}`} caption={`of ${formatCount(p.counts.team)} ${b.team} Ballerz, by overall`} /> : null}
            {b.rarity_rank != null ? <Stat label="Rarity" value={`#${formatCount(b.rarity_rank)}`} caption={`${rankCaption(b.rarity_rank, p.total)} · by its traits`} /> : null}
            {xp !== null ? <Stat label="Shootout" value={`${xp.toFixed(2)} pts`} caption="Expected per rack, no Sneaker (game max 14.87)" /> : null}
            {salary !== null ? <Stat label="Pickup salary" value={String(salary)} caption={cap !== null ? `Of a ${cap} cap for a Streetball squad of three` : "Counts against a Streetball squad's cap"} /> : null}
            {power !== null ? <Stat label="Rumble power" value={formatCount(power)} caption="Its four skills added up (240–396), before the game's roll" /> : null}
          </div>
          <p style={{ ...muted, marginTop: 12 }} data-state="not-priced">
            {NOT_PRICED}
            {p.sales.n > 0 && p.sales.last_price_usd !== null && p.sales.last_sold_at ? ` It last sold for ${formatCurrency(p.sales.last_price_usd)} on ${shortDatePt(p.sales.last_sold_at)}.` : ""}
          </p>
          {official ? (
            <p style={{ ...muted, marginTop: 8 }} data-official-link>
              <a href={official} target="_blank" rel="noopener noreferrer">{`#${b.baller_number} on ballerz.com`}</a>
              {` — the BALLERZ community's own site, where the Baller's NFT links: game ratings, highlights and its history back to the 2021 drop.${twins.length > 0 || b.set_id !== 2 ? ` It shows one Baller per number.` : ""}`}
            </p>
          ) : null}
        </div>
      </section>

      <section className="rpc-card" style={card} aria-label="Ratings">
        <h2 style={h2}>Ratings</h2>
        <div style={grid(150)}>
          <Stat label="Shooting" value={String(b.shooting ?? "—")} caption={rankCaption(p.ranks.shooting, p.total)} />
          <Stat label="Playmaking" value={String(b.playmaking ?? "—")} caption={rankCaption(p.ranks.playmaking, p.total)} />
          <Stat label="Defense" value={String(b.defense ?? "—")} caption={rankCaption(p.ranks.defense, p.total)} />
          <Stat label="Dunks" value={String(b.dunks ?? "—")} caption={rankCaption(p.ranks.dunks, p.total)} />
        </div>
        <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{`Ratings are part of the Baller, set when it was minted. Overall is their average. Ranks are among all ${formatCount(p.total)} minted Ballerz; Ballerz with the same rating share a rank.`}</p>
        <CompareWith templateId={b.template_id} />
      </section>

      <section className="rpc-card" style={card} aria-label="Traits">
        <h2 style={h2}>Traits</h2>
        {b.rarity_rank != null && b.rarity_score != null ? (
          <p style={{ ...muted, marginBottom: 8 }} data-rarity-score={b.rarity_score}>
            {`Rarity #${formatCount(b.rarity_rank)} of ${formatCount(p.total)} (score ${b.rarity_score.toFixed(1)}). Each trait scores ${formatCount(p.total)} ÷ the Ballerz that share it, and each accessory counts on its own; the scores add up. Ratings are not part of it, nor is the face. `}
            <Link href={marketHref({ sort: "rarity" })}>Rarest Ballerz →</Link>
          </p>
        ) : null}
        <div className="rpc-table-wrapper">
          <table className="rpc-table">
            <thead>
              <tr>
                <th scope="col">Trait</th>
                <th scope="col">This Baller</th>
                <th scope="col" style={{ textAlign: "right" }}>Ballerz with it</th>
              </tr>
            </thead>
            <tbody>
              {traitRows.map((t) => (
                <tr key={t.label}>
                  <td className="rpc-table-cell--muted">{t.label}</td>
                  <td>{t.value === null ? "—" : t.href ? <Link href={t.href}>{t.value}</Link> : t.value}</td>
                  <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{t.value === null ? "—" : share(t.n)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rpc-card" style={card} aria-label="Holder">
        <h2 style={h2}>Holder</h2>
        {p.nft === null ? (
          <p style={muted} data-state="not-located">{"RPC has not found this Baller in a wallet it knows. It checks every Flow wallet it has seen once a day; a wallet it has never seen isn't checked."}</p>
        ) : p.nft.holder_address === null && p.nft.holder_checked_at === null ? (
          <p style={muted} data-state="nft-known-not-located">{`RPC knows this Baller is Gaia NFT #${p.nft.nft_id} because it was once bridged to Flow EVM and brought back. It has not found the Flow wallet holding it.`}</p>
        ) : p.nft.holder_address === null ? (
          <p style={muted} data-state="moved">{`This Baller (Gaia NFT #${p.nft.nft_id}) left the wallet RPC last found it in${p.nft.holder_checked_at ? `, checked ${timeAgo(p.nft.holder_checked_at)}` : ""}, and RPC has not found it since.`}</p>
        ) : isEvmAddress(p.nft.holder_address) ? (
          <p style={muted} data-state="on-evm">
            {"Bridged to Flow EVM, where it can be listed on OpenSea. It is in wallet "}
            <a href={gaiaEvmTokenHref(p.nft.nft_id)} target="_blank" rel="noopener noreferrer">{shortAddress(p.nft.holder_address)}</a>
            {` as token #${p.nft.nft_id}${p.nft.holder_checked_at ? `, checked ${timeAgo(p.nft.holder_checked_at)}` : ""}. RPC's binder opens Flow wallets only, so this one has no binder page.`}
            {ask ? <span data-state="opensea-ask">{` ${askSentence(ask)}`}</span> : null}
            {" "}
            <a href={openSeaFlowItemUrl(p.nft.nft_id)} target="_blank" rel="noopener noreferrer">See it on OpenSea</a>
            {"."}
          </p>
        ) : p.nft.label ? (
          <p style={muted} data-state="system-wallet">
            {`In the ${p.nft.label} (`}
            <Link href={binderHref(p.nft.holder_address)}>{shortAddress(p.nft.holder_address)}</Link>
            {`), not a collector's, as Gaia NFT #${p.nft.nft_id}${p.nft.holder_checked_at ? `, checked on Flow ${timeAgo(p.nft.holder_checked_at)}` : ""}.`}
          </p>
        ) : (
          <p style={muted} data-state="located">
            {"Held by "}
            <Link href={binderHref(p.nft.holder_address)}>{p.nft.username ? `@${p.nft.username}` : shortAddress(p.nft.holder_address)}</Link>
            {` as Gaia NFT #${p.nft.nft_id}${p.nft.holder_checked_at ? `, checked on Flow ${timeAgo(p.nft.holder_checked_at)}` : ""}.`}
          </p>
        )}
      </section>

      {held?.ok && flowHolder ? (
        <section className="rpc-card" style={card} aria-label="Sneakerz to lace up" data-held-sneakerz={held.value.rows.length}>
          <h2 style={h2}>Sneakerz to lace up</h2>
          {held.value.rows.length === 0 ? (
            <p style={muted} data-state="none-held">{"RPC has found no Sneakerz in this Baller's wallet. In Streetball a Sneaker adds to its Baller's skills, more in the Baller's team colors."}</p>
          ) : (
            <>
              <p style={{ ...muted, marginBottom: 8 }}>{`Of the ${formatCount(held.value.rows.length)}${held.value.complete ? "" : "+"} Sneakerz RPC has found in this Baller's wallet, the ones that add most to it in Streetball:`}</p>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {bestGear.map(({ sn, boost }) => (
                  <li key={sn.nft_id} style={{ marginBottom: 4 }} data-sneaker-boost={boost.total}>
                    <Link href={sneakerHref(sn.template_id)} prefetch={false}>{sn.sneaker_number != null ? `Sneaker #${sn.sneaker_number}` : (sn.title ?? "Sneaker")}</Link>
                    <span style={muted}>{` — ${[sn.rarity, sn.design].filter(Boolean).join(" ")}: ${boostLine(boost) || "adds nothing"}${boost.teamMatch ? " (team match)" : ""}${(() => {
                      const laced = shootoutExpected(withBoost(b, boost))
                      const lacedPower = rumblePower(withBoost(b, boost))
                      return `${xp !== null && laced !== null && laced > xp ? `; Shootout rack ${laced.toFixed(2)} expected (+${(laced - xp).toFixed(2)})` : ""}${power !== null && lacedPower !== null && lacedPower > power ? `; Rumble power ${lacedPower} (+${lacedPower - power})` : ""}`
                    })()}`}</span>
                  </li>
                ))}
              </ul>
              <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{"From the Streetball contract's rules: jump above 60 adds dunks, rarity adds defense, each enhancement its skill, drip factor playmaking, and team colors +1 playmaking and +1 defense. Sneakerz are not priced."}</p>
            </>
          )}
        </section>
      ) : null}

      <BestSneakerz b={b} gear={gear} />

      {racks.length > 0 || rumble.length > 0 || horse.length > 0 || onCourt ? (
        <section className="rpc-card" style={card} aria-label="Streetball" data-streetball-racks={racks.length} data-streetball-rumbles={rumble.length}>
          <h2 style={h2}>Streetball</h2>
          {onCourt ? <p style={{ ...muted, marginBottom: 8 }} data-pickup-waiting="1">{"On the Pickup court right now, in the squad waiting for its next 3-on-3 game."}</p> : null}
          {horse.length > 0 ? (
            <ul style={{ margin: "0 0 8px", paddingLeft: 18 }} data-horse-games={horse.length}>
              {horse.map((h) => {
                const oppTpl = horseOppTpl?.ok ? horseOppTpl.value.get(h.opp.ballerId) : undefined
                const oppName = h.opp.ballerNumber !== null ? `Baller #${h.opp.ballerNumber}` : `Gaia NFT #${h.opp.ballerId}`
                return (
                  <li key={`h${h.game.challengeId}`} style={muted}>
                    {`H-O-R-S-E: ${h.won ? "beat" : "lost to"} `}
                    {oppTpl !== undefined ? <Link href={ballerHref(oppTpl)} prefetch={false}>{oppName}</Link> : oppName}
                    {` (${horseLetters(h.myLetters)} to ${horseLetters(h.oppLetters)})`}
                    {h.me.sneakerId === null ? ", no Sneaker" : (
                      <>
                        {", laced "}
                        {rumbleSneakerTpl.has(h.me.sneakerId)
                          ? <Link href={sneakerHref(rumbleSneakerTpl.get(h.me.sneakerId) as number)} prefetch={false}>{`Sneaker NFT #${h.me.sneakerId}`}</Link>
                          : `Sneaker NFT #${h.me.sneakerId}`}
                      </>
                    )}
                    {"."}
                  </li>
                )
              })}
            </ul>
          ) : null}
          {rumble.length > 0 ? (
            <ul style={{ margin: "0 0 8px", paddingLeft: 18 }} data-rumble-entries={rumble.length}>
              {rumble.map((e) => (
                <li key={`${e.week}-${e.index}`} style={muted}>
                  {`Rumble week ${e.week + 1}: ${rumblePlaceLabel(e, streetball?.ok ? streetball.value.rumbleWeek : null)}, power ${e.power}`}
                  {e.sneakerId === null ? ", no Sneaker" : (
                    <>
                      {", laced "}
                      {rumbleSneakerTpl.has(e.sneakerId)
                        ? <Link href={sneakerHref(rumbleSneakerTpl.get(e.sneakerId) as number)} prefetch={false}>{`Sneaker NFT #${e.sneakerId}`}</Link>
                        : `Sneaker NFT #${e.sneakerId}`}
                    </>
                  )}
                  {"."}
                </li>
              ))}
            </ul>
          ) : null}
          <p style={muted}>
            {racks.length > 0 ? `On the daily Shootout board ${formatCount(racks.length)} ${racks.length === 1 ? "time" : "times"}; best rack ${racks[0].points} points (${streetballDayLabel(racks[0].day)}). ` : ""}
            {racks.length > 0 ? "Shootout and the weekly Rumble are on-chain Streetball games the BALLERZ community runs on Flow; each day's Shootout board keeps that day's ten best racks, so those are the Baller's best days, not every rack. " : "The weekly Rumble is one of the on-chain Streetball games the BALLERZ community runs on Flow; every entry and its result are read from the chain. "}
            <a href="https://ballerz.com/streetball" target="_blank" rel="noopener noreferrer">Play on ballerz.com</a>
          </p>
        </section>
      ) : null}

      <section className="rpc-card" style={card} aria-label="Sales history">
        <h2 style={h2}>Sales history</h2>
        {p.nft === null ? (
          <p style={muted} data-state="not-located">{"Sales are recorded by NFT, and RPC doesn't know this Baller's NFT yet, so it can't list its sales."}</p>
        ) : !sales || !sales.ok ? <Unavailable what="sales history" /> : sales.value.rows.length === 0 ? (
          <p style={muted} data-state="empty">No sale of this Baller on Dapper&apos;s marketplace since December 29, 2025, or on OpenSea.</p>
        ) : (
          <SalesTable rows={sales.value.rows} urlSlug="ballerz" showItem={false} />
        )}
      </section>

      <SimilarBallerz similar={similar} />

      {b.team ? (
        <section className="rpc-card" style={card} aria-label={`More from the ${b.team}`}>
          <h2 style={h2}>{`Top ${b.team} Ballerz`}</h2>
          {mates && !mates.ok ? <Unavailable what="this team" /> : others.length === 0 ? (
            <p style={muted} data-state="empty">This is the only Baller on the team.</p>
          ) : (
            <>
              <div style={grid(150)}>{others.map((m) => <BallerCard key={m.template_id} b={m} />)}</div>
              <p style={{ ...muted, marginTop: 8 }}><Link href={ballerzTeamHref(b.team)}>{`${b.team}: all ${formatCount(p.counts.team)} Ballerz →`}</Link></p>
            </>
          )}
        </section>
      ) : null}
    </div>
  )
}

/**
 * One trait row per accessory with its own count (2026-12-24). Until then the row held the whole string
 * and counted Ballerz wearing exactly that combination. Without the counts it falls back to that row.
 */
export function accessoryRows(raw: string | null, exactCount: number, counts: Map<string, number> | null): Array<{ label: string; value: string | null; n: number; href?: string }> {
  const items = accessoriesOf(raw)
  if (items.length === 0 || counts === null || items.some((a) => !counts.has(a))) return [{ label: "Accessories", value: raw, n: exactCount, href: raw === "None" ? traitHref("accessory", "None") : undefined }]
  return items.map((a) => ({ label: "Accessory", value: a, n: counts.get(a) as number, href: traitHref("accessory", a) }))
}

/** "Listed on OpenSea for 50,000 FLOW (about $568.93), seen 2 h ago." — an ask, worded as one. */
export function askSentence(a: BallerAsk, noun = "Baller"): string {
  const native = a.price_native !== null && a.currency ? `${formatCount(a.price_native)} ${a.currency}` : null
  const usd = a.price_usd !== null ? formatCurrency(a.price_usd) : null
  const price = native && usd ? `${native} (about ${usd})` : native ?? usd
  return `Listed on OpenSea${price ? ` for ${price}` : ""}, seen ${timeAgo(a.last_seen_at)}. That is the seller's asking price, not what a ${noun} sells for.`
}

/** A team's header above its catalog page: size, ratings, and who holds the most of it among located Ballerz. */
export function BallerzTeamHeader({ team, sneakerz, page = false }: { team: Read<BallerzTeam | null>; sneakerz?: Read<{ total: number | null }> | null; /** On the team's own page: the page has the name and the ratings with their ranks. */ page?: boolean }) {
  if (!team.ok) return <p style={{ ...muted, marginBottom: 12 }} data-state="read-failed">{"Couldn't load this team's summary right now; its Ballerz are listed below."}</p>
  if (team.value === null) return null
  const t = team.value
  return (
    <div style={{ marginBottom: 16 }} data-ballerz-team={t.team}>
      {!page ? <h3 style={{ ...h2, fontSize: 16, margin: "0 0 8px" }}><Link href={ballerzTeamHref(t.team)} prefetch={false}>{t.team}</Link></h3> : null}
      <div style={grid(150)}>
        <Stat label="Ballerz" value={formatCount(t.ballerz)} />
        {!page ? <Stat label="Average overall" value={fmtOverall(t.avg_overall)} caption={`Best ${fmtOverall(t.best_overall)}`} /> : null}
        <Stat label="Found in wallets" value={`${formatCount(t.located)} of ${formatCount(t.ballerz)}`} caption={`${formatCount(t.holders)} ${t.holders === 1 ? "wallet" : "wallets"} RPC knows`} />
        {/* 2026-12-11: a failed or uncounted Sneakerz read shows no tile, never "0". */}
        {sneakerz?.ok && sneakerz.value.total !== null && sneakerz.value.total > 0 ? (
          <Link href={`/ballerz/market?kind=sneaker&team=${encodeURIComponent(sneakerTeamFor(t.team))}`} prefetch={false} style={{ color: "inherit", textDecoration: "none" }} data-team-sneakerz={sneakerz.value.total}>
            <Stat label="Sneakerz in team colors" value={formatCount(sneakerz.value.total)} caption="A Streetball team match for these Ballerz →" />
          </Link>
        ) : null}
      </div>
      {t.top.length > 0 ? (
        <p style={{ ...muted, marginTop: 8 }}>
          {"Holding the most, among wallets RPC knows: "}
          {t.top.map((h, i) => (
            <span key={h.holder_address}>
              {i > 0 ? ", " : ""}
              <Link href={binderHref(h.holder_address)} prefetch={false}>{h.username ? `@${h.username}` : shortAddress(h.holder_address)}</Link>
              {` (${formatCount(h.ballerz)})`}
            </span>
          ))}
          {"."}
        </p>
      ) : (
        <p style={{ ...muted, marginTop: 8 }} data-state="none-located">RPC has not found any of this team&apos;s Ballerz in a wallet it knows.</p>
      )}
      {/* 2026-12-26: the header is kept between visits (lib/flow-items/ballerz-team.ts), so it says when it was read. */}
      {t.read_at ? <p style={{ ...muted, marginTop: 4 }} data-team-read-at={t.read_at}>{`Wallet figures read ${timeAgo(t.read_at)}.`}</p> : null}
    </div>
  )
}

/** Overview panels below the 30-day tiles: top-rated, holders, recorded sales, teams. Sync: ItemOverview reads the data. */
/** What the Streetball panel needs: the chain summary, and NFT id → template for its Baller links. */
export interface StreetballPanelData { read: StreetballRead; templates: Read<Map<number, number>> | null }

/** The Rarest-Ballerz and Streetball reads for the overview (2026-12-11), done by the page so the panels stay synchronous. */
export async function readBallerzOverviewExtras(): Promise<{ rarest: Read<{ rows: BallerRow[]; total: number | null }>; streetball: StreetballPanelData }> {
  const [rarest, read] = await Promise.all([readBallerz({ sort: "rarity", limit: 6 }), readStreetballSummary()])
  const templates = read.ok
    ? await readBallerTemplatesForNfts([
      ...topRacks(read.value, 10).map((r) => r.ballerId), ...read.value.champs.slice(0, 10).map((c) => c.ballerId),
      ...read.value.pickupWaiting.map((g) => g.ballerId), ...read.value.horseRecent.slice(0, 5).flatMap((g) => [g.challenger.ballerId, g.defender.ballerId]),
    ])
    : null
  return { rarest, streetball: { read, templates } }
}

export function BallerzOverviewPanels({ facets, summary, board, asks, rarest, streetball }: { facets: Read<BallerzFacets> | null; summary: Read<BallerzSummary>; board: Read<HolderBoard>; asks?: Read<BallerAsk[]>; rarest?: Read<{ rows: BallerRow[]; total: number | null }>; streetball?: StreetballPanelData }) {
  return (
    <>
      <section className="rpc-card" style={card} aria-label="Top-rated Ballerz">
        <h2 style={h2}>Top-rated Ballerz</h2>
        {!summary.ok ? <Unavailable what="the top-rated Ballerz" /> : (
          <>
            <div style={grid(150)}>{summary.value.top_rated.map((b) => <BallerCard key={b.template_id} b={b} />)}</div>
            <p style={{ ...muted, marginTop: 8 }}><Link href="/ballerz/market?sort=overall">All Ballerz by overall rating →</Link></p>
          </>
        )}
      </section>

      {rarest ? <BallerzRarestPanel rarest={rarest} /> : null}

      <section className="rpc-card" style={card} aria-label="Who holds Ballerz">
        <h2 style={h2}>Who holds Ballerz</h2>
        {!board.ok ? <Unavailable what="holders" /> : board.value.located === 0 ? (
          <p style={muted} data-state="empty">RPC has not located any Ballerz in the wallets it knows yet.</p>
        ) : (
          <>
            <p style={{ ...muted, marginBottom: 12 }}>
              {`RPC has found ${formatCount(board.value.located)} of ${formatCount(board.value.total)} Ballerz in ${formatCount(board.value.holders)} wallets. It checks every Flow wallet it has seen once a day; Ballerz in wallets it has never seen are not counted, so this is not every holder.${board.value.system_held > 0 ? ` ${formatCount(board.value.system_held)} more ${board.value.system_held === 1 ? "is" : "are"} in the BALLERZ project's own wallet and ${board.value.system_held === 1 ? "is" : "are"} left off this table.` : ""}${board.value.evm_held > 0 ? ` ${formatCount(board.value.evm_held)} more ${board.value.evm_held === 1 ? "is" : "are"} bridged to Flow EVM, in ${formatCount(board.value.evm_wallets)} ${board.value.evm_wallets === 1 ? "wallet" : "wallets"} there, where OpenSea lists them.` : ""}`}
              {board.value.oldest_check ? ` Oldest check: ${timeAgo(board.value.oldest_check)}.` : ""}
            </p>
            {asks?.ok && asks.value.length > 0 ? (
              <p style={{ ...muted, marginBottom: 12 }} data-state="opensea-asks">
                {`Listed on OpenSea when RPC last looked (${timeAgo(asks.value[0].last_seen_at)}): `}
                {asks.value.map((a, i) => (
                  <span key={a.nft_id}>
                    {i > 0 ? ", " : ""}
                    {a.template_id !== null ? <Link href={ballerHref(a.template_id)} prefetch={false}>{a.name ?? `Gaia NFT #${a.nft_id}`}</Link> : (a.name ?? `Gaia NFT #${a.nft_id}`)}
                    {a.price_native !== null && a.currency ? ` for ${formatCount(a.price_native)} ${a.currency}` : ""}
                    {a.price_usd !== null ? ` (about ${formatCurrency(a.price_usd)})` : ""}
                  </span>
                ))}
                {". Asking prices, not what Ballerz sell for."}
              </p>
            ) : null}
            <div className="rpc-table-wrapper">
              <table className="rpc-table">
                <thead>
                  <tr>
                    <th scope="col">Collector</th>
                    <th scope="col" style={{ textAlign: "right" }}>Ballerz</th>
                    <th scope="col" style={{ textAlign: "right" }}>Teams</th>
                    <th scope="col" style={{ textAlign: "right" }}>Best overall</th>
                  </tr>
                </thead>
                <tbody>
                  {board.value.top.map((h) => (
                    <tr key={h.holder_address}>
                      <td><Link href={binderHref(h.holder_address)} prefetch={false}>{h.username ? `@${h.username}` : shortAddress(h.holder_address)}</Link></td>
                      <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCount(h.ballerz)}</td>
                      <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{formatCount(h.teams)}</td>
                      <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{fmtOverall(h.best_overall)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="rpc-card" style={card} aria-label="Recorded sales">
        <h2 style={h2}>Recorded sales</h2>
        {!summary.ok ? <Unavailable what="recorded sales" /> : summary.value.sales.n === 0 ? (
          <p style={muted} data-state="empty">No BALLERZ sale on Dapper&apos;s marketplace since December 29, 2025, the earliest block RPC reads.</p>
        ) : (
          <>
            <div style={grid(150)}>
              <Stat label="Sales recorded" value={formatCount(summary.value.sales.n)} caption={`${shortDatePt(summary.value.sales.first_at)} – ${shortDatePt(summary.value.sales.last_at)}`} />
              {summary.value.sales.median_usd !== null ? <Stat label="Middle sale" value={formatCurrency(summary.value.sales.median_usd)} caption="Half sold for less, half for more" /> : null}
              {summary.value.sales.max_usd !== null ? <Stat label="Highest sale" value={formatCurrency(summary.value.sales.max_usd)} /> : null}
            </div>
            <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{`Sales on Dapper's marketplace since December 29, 2025, the earliest block RPC reads, and on OpenSea for Ballerz bridged to Flow EVM. The last one was ${timeAgo(summary.value.sales.last_at)}; these are history, not a price for a Baller today.${summary.value.sales.transfers > 0 ? ` ${formatCount(summary.value.sales.transfers)} more changed wallets for a cent or two (a collector moving a Baller between wallets) and ${summary.value.sales.transfers === 1 ? "is" : "are"} left out.` : ""}`}</p>
          </>
        )}
      </section>

      {streetball ? <BallerzStreetballPanel data={streetball} /> : null}

      {facets?.ok ? (
        <section className="rpc-card" style={card} aria-label="Teams">
          <details>
            <summary style={{ ...h2, margin: 0, cursor: "pointer" }}>{`All ${formatCount(facets.value.teams.length)} teams`}</summary>
            <p style={{ ...muted, marginTop: 8 }}><Link href="/ballerz/teams">Teams by rating and Streetball record →</Link></p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
              {facets.value.teams.map((t) => (
                <Link key={t.team} href={ballerzTeamHref(t.team)} prefetch={false} className="rpc-chip">{`${t.team} · ${formatCount(t.n)}`}</Link>
              ))}
            </div>
          </details>
        </section>
      ) : null}
    </>
  )
}

/** The rarest Ballerz by trait rarity (2026-12-11). A failed read says so; it never shows an empty grid. */
function BallerzRarestPanel({ rarest }: { rarest: Read<{ rows: BallerRow[]; total: number | null }> }) {
  return (
    <section className="rpc-card" style={card} aria-label="Rarest Ballerz">
      <h2 style={h2}>Rarest Ballerz</h2>
      {!rarest.ok ? <Unavailable what="the rarest Ballerz" /> : rarest.value.rows.length === 0 ? (
        <p style={muted} data-state="empty">Rarity has not been worked out yet.</p>
      ) : (
        <>
          <div style={grid(150)}>{rarest.value.rows.map((b) => <BallerCard key={b.template_id} b={b} />)}</div>
          <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>
            {"By how few Ballerz share each of its traits — team, role, body, hair, jersey and each accessory — added up. Ratings are not part of it, nor is the face. "}
            <Link href="/ballerz/market?sort=rarity">All Ballerz by rarity →</Link>
            {" · "}
            <Link href="/ballerz/traits">Every trait and how rare it is →</Link>
          </p>
        </>
      )}
    </section>
  )
}

/**
 * Streetball (2026-12-11): the on-chain games the BALLERZ community runs on Flow, read live from the
 * contracts (cached 30 min). Best Shootout racks on the daily boards and the weekly Rumble champions.
 */
function BallerzStreetballPanel({ data }: { data: StreetballPanelData }) {
  const sb = data.read
  if (!sb.ok) {
    return (
      <section className="rpc-card" style={card} aria-label="Streetball">
        <h2 style={h2}>Streetball</h2>
        <Unavailable what="Streetball from Flow" />
      </section>
    )
  }
  const v = sb.value
  const best = topRacks(v, 10)
  const champs = v.champs.slice(0, 10)
  const tpl = data.templates
  const ballerLink = (nftId: number, number: number | null) => {
    const label = number !== null ? `Baller #${number}` : `Gaia NFT #${nftId}`
    const t = tpl?.ok ? tpl.value.get(nftId) : undefined
    return t !== undefined ? <Link href={ballerHref(t)} prefetch={false}>{label}</Link> : label
  }
  const lastDay = v.racks.length > 0 ? v.racks[0].day : null
  return (
    <section className="rpc-card" style={card} aria-label="Streetball" data-streetball-racks={v.shootoutRacks}>
      <h2 style={h2}>Streetball</h2>
      <p style={{ ...muted, marginBottom: 12 }}>
        {"Since October 5, 2026 the BALLERZ community runs games on Flow that Ballerz play from their holders' wallets: 3-on-3 Pickup, H-O-R-S-E, a daily Shootout and a weekly Rumble. Every result comes from the chain's own randomness, and RPC reads them straight from the contracts. "}
        <a href="https://ballerz.com/streetball" target="_blank" rel="noopener noreferrer">Play on ballerz.com</a>
      </p>
      <div style={grid(150)}>
        <Stat label="Shootout racks" value={formatCount(v.shootoutRacks)} caption={lastDay !== null ? `last on a board ${streetballDayLabel(lastDay)}` : undefined} />
        <Stat label="Pickup games" value={formatCount(v.pickupGames)} caption="3-on-3, called on chain" />
        <Stat label="H-O-R-S-E" value={formatCount(v.horseChallenges)} caption="challenges issued" />
        <Stat label="Rumble champions" value={formatCount(v.champs.length)} caption="weekly draws decided" />
      </div>
      {best.length > 0 ? (
        <div className="rpc-table-wrapper" style={{ marginTop: 12 }}>
          <table className="rpc-table">
            <caption style={{ ...muted, textAlign: "left", paddingBottom: 6 }}>Best Shootout racks on the daily boards</caption>
            <thead>
              <tr>
                <th scope="col">Baller</th>
                <th scope="col" style={{ textAlign: "right" }}>Points</th>
                <th scope="col">Day</th>
                <th scope="col">Player</th>
              </tr>
            </thead>
            <tbody>
              {best.map((r) => (
                <tr key={`${r.day}:${r.ballerId}:${r.points}:${r.player}`}>
                  <td>{ballerLink(r.ballerId, r.ballerNumber)}</td>
                  <td className="rpc-table-cell--mono" style={{ textAlign: "right" }}>{r.points}</td>
                  <td className="rpc-table-cell--muted">{streetballDayLabel(r.day)}</td>
                  <td className="rpc-table-cell--mono">{shortAddress(r.player)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {v.pickupWaiting.length > 0 ? (
        <p style={{ ...muted, marginTop: 12 }} data-pickup-waiting={v.pickupWaiting.length}>
          {"On the Pickup court now, waiting for the next squad to call next: "}
          {v.pickupWaiting.map((g, i) => <span key={g.ballerId}>{i > 0 ? ", " : ""}{ballerLink(g.ballerId, g.ballerNumber)}</span>)}
          {"."}
          {v.pickupWaiting.length === SQUAD_SIZE ? <>{" "}<Link href={courtHref()} prefetch={false}>Set your squad against them →</Link></> : null}
        </p>
      ) : null}
      {v.horseRecent.length > 0 ? (
        <p style={{ ...muted, marginTop: 12 }} data-horse-recent={v.horseRecent.length}>
          {"Latest H-O-R-S-E: "}
          {v.horseRecent.slice(0, 5).map((g, i) => {
            const [w, l] = g.challengerWon ? [g.challenger, g.defender] : [g.defender, g.challenger]
            return (
              <span key={g.challengeId}>
                {i > 0 ? "; " : ""}
                {ballerLink(w.ballerId, w.ballerNumber)}
                {" beat "}
                {ballerLink(l.ballerId, l.ballerNumber)}
              </span>
            )
          })}
          {`.${v.horseOpen.length > 0 ? ` ${formatCount(v.horseOpen.length)} ${v.horseOpen.length === 1 ? "challenge is" : "challenges are"} open now.` : ""}`}
        </p>
      ) : null}
      {champs.length > 0 ? (
        <p style={{ ...muted, marginTop: 12 }} data-streetball-champs={champs.length}>
          {"Rumble champions, newest first: "}
          {champs.map((c, i) => (
            <span key={c.week}>
              {i > 0 ? "; " : ""}
              {`week ${c.week + 1}, `}
              {ballerLink(c.ballerId, c.ballerNumber)}
              {`${c.team ? ` (${c.team})` : ""} of ${formatCount(c.entrants)}`}
            </span>
          ))}
          {"."}
        </p>
      ) : null}
      <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{`Each day's Shootout board keeps that day's ten best racks, so the table is the best of those, not every rack. Players are the accounts that played; a Dapper wallet plays through the Flow wallet it is linked to. Read from Flow ${timeAgo(v.readAt)}.`}</p>
    </section>
  )
}
