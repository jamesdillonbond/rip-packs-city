import type { RealizedPulls as RealizedPullsData, RealizedPullsResult } from "@/lib/packs/realized-pulls"
import { REALIZED_PULLS_MIN_OPENS } from "@/lib/packs/realized-pulls"

/**
 * "What packs actually pulled" — measured value bands for a drop, from every valued
 * on-chain opening (lib/packs/realized-pulls.ts). Server component; no client JS.
 *
 * Three states, never two: the read failed (say so), the drop has too few valued
 * openings (say how many), or a distribution to show. A drop where every opening
 * pulled the same value gets one plain sentence instead of empty bands.
 */

const CARD: React.CSSProperties = {
  background: "var(--rpc-surface)",
  border: "1px solid var(--rpc-border-subtle)",
  borderRadius: 8,
  padding: "16px 18px",
}
const H2: React.CSSProperties = {
  margin: 0,
  fontFamily: "var(--font-display)",
  fontWeight: 800,
  fontSize: 18,
  letterSpacing: "0.06em",
  color: "var(--rpc-text-primary)",
  textTransform: "uppercase",
}
const MONO_MUTED: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }

function money(v: number): string {
  if (v === Math.trunc(v)) return `$${v.toLocaleString("en-US")}`
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
      <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 22, color: "var(--rpc-text-primary)" }}>{value}</span>
      <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-secondary)" }}>{label}</span>
    </div>
  )
}

function Body({ d, unit }: { d: RealizedPullsData; unit: string }) {
  if (d.kind === "thin") {
    return (
      <p style={{ margin: 0, fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)" }}>
        {d.n === 0
          ? "No valued openings of this pack yet."
          : `Only ${d.n.toLocaleString("en-US")} valued opening${d.n === 1 ? "" : "s"} so far — we show this once a pack has ${REALIZED_PULLS_MIN_OPENS}.`}
      </p>
    )
  }
  if (d.kind === "flat") {
    return (
      <p style={{ margin: 0, fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)" }}>
        Every one of the {d.n.toLocaleString("en-US")} valued openings pulled {unit} worth {money(d.value)} today.
      </p>
    )
  }
  const priceWord = d.priceKind === "drop" ? "drop price" : "current market price"
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 12 }}>
        <Stat label="half of packs pulled at least" value={money(d.median)} />
        <Stat label="1 in 10 pulled at least" value={money(d.p90)} />
        {d.p99 !== null && <Stat label="1 in 100 pulled at least" value={money(d.p99)} />}
        {d.price !== null && (
          <Stat
            label={`pulled at least the ${priceWord} (${money(d.price)})`}
            value={d.atLeastPriceUnder1 ? "under 1%" : `${d.atLeastPricePct}%`}
          />
        )}
      </div>
      {d.bands && d.price !== null && (
        <div data-testid="realized-pull-bands" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {d.bands.map((b) => {
            const w = b.pct === null ? 0 : Math.max(b.pct, 1)
            return (
              <div key={b.label} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 64px", gap: 8, alignItems: "center" }}>
                <div style={{ position: "relative", minWidth: 0, borderRadius: 4, overflow: "hidden", background: "var(--rpc-surface-raised, var(--rpc-border-subtle))" }}>
                  <div aria-hidden style={{ position: "absolute", inset: 0, width: `${w}%`, background: "var(--rpc-red)", opacity: 0.28 }} />
                  <div style={{ position: "relative", padding: "6px 10px", fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {b.label} <span style={{ color: "var(--rpc-text-muted)" }}>· {b.range}</span>
                  </div>
                </div>
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, textAlign: "right", color: "var(--rpc-text-primary)" }}>
                  {b.pct === null ? "<1%" : `${b.pct}%`}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default function RealizedPulls({ result, unit = "Moments" }: { result: RealizedPullsResult; unit?: string }) {
  if (result.ok && result.data === null) return null
  const d = result.ok ? result.data : null
  return (
    <section id="realized-pulls" data-jump-section="What packs pulled" data-testid="realized-pulls" style={CARD}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
        <h2 style={H2}>What packs actually pulled</h2>
        {d && d.kind !== "thin" && (
          <span style={MONO_MUTED}>from {d.n.toLocaleString("en-US")} opened packs</span>
        )}
      </div>
      {!result.ok || !d ? (
        <p style={{ margin: 0, fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-muted)" }}>
          Couldn&apos;t load what this pack&apos;s openings pulled. Reload to try again.
        </p>
      ) : (
        <Body d={d} unit={unit} />
      )}
      {d && d.kind !== "thin" && (
        <p style={{ ...MONO_MUTED, margin: "12px 0 0" }}>
          Measured from every opening we&apos;ve valued, not promised odds. Values are what the pulled {unit} are worth today,
          not on the day they were opened, and count the {unit} only.
          {d.computedAt && Number.isFinite(Date.parse(d.computedAt))
            ? ` Updated ${new Date(d.computedAt).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} PT.`
            : null}
        </p>
      )}
    </section>
  )
}
