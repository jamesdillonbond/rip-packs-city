import { oddsText, studyName, type SetSinglesRead } from "@/lib/sealed/set-singles"

// "What's in the packs" on /sealed/set/<id> (2026-12-24, server component). Top singles for any set with a card
// catalogue; pack hits only where a study of 1,000+ packs is on file. The hit number says what it leaves out, and that an
// average is carried by rare cards most packs never show.

const muted: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-muted)", lineHeight: 1.5 }
const h2: React.CSSProperties = { fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 22, textTransform: "uppercase", margin: "28px 0 4px", color: "var(--rpc-text-primary)" }
const usd = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export default function SetSinglesPanel({ read, set }: { read: SetSinglesRead; set: string }) {
  if (read.state === "none") return null
  if (read.state === "failed") return <p data-testid="set-singles-unavailable" style={{ ...muted, marginTop: 24 }}>Couldn&apos;t load this set&apos;s single cards just now. Reload to try again.</p>
  const d = read.data
  const showHits = d.hit_usd != null && d.study != null && d.rates.length > 0
  return (
    <section data-testid="set-singles">
      {showHits ? (
        <div data-testid="set-hits">
          <h2 style={h2}>What a pack&apos;s hits are worth</h2>
          <p style={{ ...muted, fontSize: 13, color: "var(--rpc-text-secondary)", margin: "0 0 10px" }}>
            On average {usd(d.hit_usd as number)} of hits per pack{d.pack ? `, against ${usd(d.pack.market_usd)} for the pack` : ""}. Most packs land well under the average, because a few rare cards carry it.
          </p>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {d.rates.map((r) => (
              <li key={r.rarity} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "8px 2px", borderTop: "1px solid var(--rpc-border-subtle)", fontFamily: "var(--font-mono)", fontSize: 13 }}>
                <span style={{ color: "var(--rpc-text-primary)", minWidth: 0 }}>{r.rarity}<span style={{ ...muted, display: "block", fontSize: 11 }}>{oddsText(r.per_pack)} · {r.cards} {r.cards === 1 ? "card" : "cards"}{r.priced < r.cards ? `, ${r.priced} priced` : ""}</span></span>
                <span style={{ color: "var(--rpc-text-primary)", textAlign: "right", flexShrink: 0 }}>{r.avg_usd != null ? usd(r.avg_usd) : "—"}<span style={{ ...muted, display: "block", fontSize: 11 }}>average card</span></span>
              </li>
            ))}
          </ul>
          <p style={{ ...muted, fontSize: 11, marginTop: 8 }}>
            Odds from {studyName(d.study!.source)}{d.study!.sample_packs ? `, ${d.study!.sample_packs.toLocaleString("en-US")}+ packs` : ""}{d.study!.kind === "company_study" ? "; the publisher doesn't print odds" : ""}. Commons, uncommons, regular rares and reverse holos aren&apos;t counted.
          </p>
        </div>
      ) : null}
      <h2 style={h2}>Top cards in {set}</h2>
      <p style={{ ...muted, margin: "0 0 8px" }}>TCGplayer market price for ungraded cards{d.priced_on ? `, latest ${d.priced_on}` : ""}. {d.priced.toLocaleString("en-US")} of {d.cards.toLocaleString("en-US")} cards have a price.</p>
      <ol data-testid="set-top-cards" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {d.top.map((c) => {
          const body = (
            <>
              <span style={{ width: 40, height: 56, flexShrink: 0, borderRadius: 4, overflow: "hidden", background: "var(--rpc-black)" }}>
                {c.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={c.image_url} alt="" width={40} height={56} loading="lazy" style={{ objectFit: "contain" }} />
                ) : null}
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", color: "var(--rpc-text-primary)", fontSize: 13, lineHeight: 1.3, overflowWrap: "anywhere" }}>{c.name}</span>
                <span style={{ ...muted, fontSize: 11 }}>{[c.rarity, c.card_number, c.printing && !["Holofoil", "Normal", "Foil"].includes(c.printing) ? c.printing : null].filter(Boolean).join(" · ")}</span>
              </span>
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-primary)", flexShrink: 0 }}>{usd(c.market_usd)}</span>
            </>
          )
          const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 10, padding: "8px 2px", minHeight: 44, textDecoration: "none", color: "inherit" }
          return (
            <li key={c.single_id} style={{ borderTop: "1px solid var(--rpc-border-subtle)" }}>
              {c.tcgplayer_url ? <a href={c.tcgplayer_url} target="_blank" rel="noopener noreferrer" style={row}>{body}</a> : <div style={row}>{body}</div>}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
