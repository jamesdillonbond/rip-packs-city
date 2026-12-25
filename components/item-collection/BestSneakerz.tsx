// components/item-collection/BestSneakerz.tsx — the Sneakerz that would add most to one Baller, on its
// page (2026-12-24). Sneakerz are not priced here.

import Link from "next/link"
import { formatCount } from "@/lib/format"
import type { BallerRow, Read } from "@/lib/flow-items/read"
import { sneakerHref } from "@/lib/flow-items/format"
import { bestSneakerz, type BestSneaker, type GearGroups } from "@/lib/flow-items/sneakerz-best"
import { boostLine, sneakerTeamFor } from "@/lib/flow-items/streetball-gear"
import { versusHref } from "@/lib/flow-items/ballerz-versus"
import { card, h2, muted } from "@/components/item-collection/ItemParts"

const PickList = ({ picks }: { picks: BestSneaker[] }) => (
  <ul style={{ margin: 0, paddingLeft: 18 }}>
    {picks.map((p) => (
      <li key={p.templateId} style={{ marginBottom: 4 }}>
        <Link href={sneakerHref(p.templateId)} prefetch={false}>{p.number !== null ? `Sneaker #${p.number}` : "Sneaker"}</Link>
        <span style={muted}>{`${p.rarity ? ` (${p.rarity})` : ""}: +${p.gain} skill ${p.gain === 1 ? "point" : "points"}, from ${boostLine(p.boost)}${p.gain < p.boost.total ? " (a skill stops at 99)" : ""}`}</span>
      </li>
    ))}
  </ul>
)

/** A failed read shows no section, never "no Sneaker helps". */
export function BestSneakerz({ b, gear }: { b: BallerRow; gear: Read<GearGroups> }) {
  const best = gear.ok ? bestSneakerz(b, gear.value) : null
  if (!best) return null
  // 11 of the 55 teams have no Sneakerz in their colors.
  const colors = b.team && (best.team || best.picks.some((p) => p.boost.teamMatch)) ? sneakerTeamFor(b.team) : null
  return (
    <section className="rpc-card" style={card} aria-label="Best Sneakerz for this Baller" data-best-sneakerz={best.picks[0].gain}>
      <h2 style={h2}>Best Sneakerz for this Baller</h2>
      <p style={{ ...muted, marginBottom: 8 }}>{`Of all ${formatCount(best.total)} Sneakerz, the ones that would add most to it in Streetball:`}</p>
      <PickList picks={best.picks} />
      {best.team && colors ? (
        <div data-team-sneakerz={best.team.same}>
          <p style={{ ...muted, margin: "12px 0 8px" }}>{`In ${colors} colors, where a match adds +1 playmaking and +1 defense:`}</p>
          <PickList picks={best.team.picks} />
        </div>
      ) : null}
      <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>
        <Link href={versusHref(b.template_id, null, best.picks[0].templateId)} prefetch={false}>Its odds wearing the first one →</Link>
        {colors ? <>{" · "}<Link href={`/ballerz/market?${new URLSearchParams({ kind: "sneaker", team: colors }).toString()}`} prefetch={false}>{`All Sneakerz in ${colors} colors →`}</Link></> : null}
      </p>
    </section>
  )
}
