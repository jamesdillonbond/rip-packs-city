// components/fast-break/FieldRecap.tsx
//
// SERVER component: "How the field did" — for each finished Fast Break night, how many
// lineups were entered and how many met the target. Totals only, from Top Shot's own
// contest stats (lib/fast-break/field-recap.ts); no lineup or collector is shown.
//
// Three states, decided by the caller's read:
//   ok:false           one line saying RPC could not load it (never "no nights")
//   ok:true, no nights nothing at all: an empty panel would be a claim about the schedule
//   ok:true, nights    the table

import type { FieldNight } from "@/lib/fast-break/field-recap"

const CARD: React.CSSProperties = {
  background: "var(--rpc-surface)",
  border: "1px solid var(--rpc-border)",
  borderRadius: "var(--radius-lg)",
  padding: 20,
  marginTop: 24,
}

const TITLE: React.CSSProperties = {
  fontFamily: "var(--font-display)",
  fontWeight: 700,
  fontSize: 18,
  letterSpacing: "0.04em",
  color: "var(--rpc-text-primary)",
  margin: 0,
}

const NOTE: React.CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 12,
  color: "var(--rpc-text-secondary)",
  lineHeight: 1.6,
  margin: "6px 0 0",
}

const TH: React.CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 10,
  letterSpacing: "0.1em",
  textTransform: "uppercase",
  color: "var(--rpc-text-muted)",
  textAlign: "left",
  padding: "8px 10px 6px 0",
  borderBottom: "1px solid var(--rpc-border)",
  whiteSpace: "nowrap",
}

const TD: React.CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 12,
  color: "var(--rpc-text-primary)",
  padding: "8px 10px 8px 0",
  borderBottom: "1px solid var(--rpc-border)",
  verticalAlign: "top",
}

/** `2026-12-17` -> `Thu, Dec 17`. The date is Top Shot's name for the night, so it is read as a plain calendar date. */
export function nightLabel(gameDate: string): string {
  const d = new Date(`${gameDate}T12:00:00Z`)
  if (Number.isNaN(d.getTime())) return gameDate
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(d)
}

export default function FieldRecap({
  ok,
  nights,
  mode,
}: {
  ok: boolean
  nights: FieldNight[]
  mode: "classic" | "pro"
}) {
  const modeName = mode === "pro" ? "Pro" : "Classic"

  if (!ok) {
    return (
      <section aria-label="How the field did" data-testid="fast-break-field-recap" data-state="unavailable" style={CARD}>
        <h2 style={TITLE}>How the field did</h2>
        <p style={NOTE}>
          Couldn&apos;t load the finished nights. This is a problem on our side, not a statement about the results.
        </p>
      </section>
    )
  }

  if (nights.length === 0) return null

  return (
    <section aria-label="How the field did" data-testid="fast-break-field-recap" data-state="ready" style={CARD}>
      <h2 style={TITLE}>How the field did</h2>
      <p style={NOTE}>
        Finished {modeName} nights: lineups entered, and how many met the night&apos;s target.
      </p>
      <div style={{ overflowX: "auto", marginTop: 10 }}>
        {/* rpc-fb-recap-table (app/rpc-tokens.css): at phone width the four columns were crushed to
            their narrowest (a row ran ~180px, the section 1,626px at 390px). There the table keeps
            a 420px minimum and scrolls sideways in this wrapper, like the site's other tables. */}
        <table className="rpc-fb-recap-table" style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th scope="col" style={TH}>Night</th>
              <th scope="col" style={TH}>Target</th>
              <th scope="col" style={{ ...TH, textAlign: "right" }}>Lineups</th>
              <th scope="col" style={{ ...TH, textAlign: "right", paddingRight: 0 }}>Cleared</th>
            </tr>
          </thead>
          <tbody>
            {nights.map((n) => (
              <tr key={n.gameDate} data-night={n.gameDate}>
                <th scope="row" style={{ ...TD, fontWeight: 700, textAlign: "left", whiteSpace: "nowrap" }}>
                  {nightLabel(n.gameDate)}
                </th>
                <td style={TD}>
                  {n.objective ?? <span style={{ color: "var(--rpc-text-muted)" }}>Target not read</span>}
                  {n.requirement && (
                    <div style={{ color: "var(--rpc-text-secondary)", marginTop: 2 }}>{n.requirement}</div>
                  )}
                  {n.topUsed && n.topUsed.length > 0 && (
                    <div data-most-fielded style={{ color: "var(--rpc-text-secondary)", marginTop: 4 }}>
                      Most fielded: {n.topUsed.map((p) => `${p.name} ${p.pct}%`).join(" · ")}
                    </div>
                  )}
                </td>
                <td style={{ ...TD, textAlign: "right", whiteSpace: "nowrap" }}>{n.entries.toLocaleString("en-US")}</td>
                <td style={{ ...TD, textAlign: "right", whiteSpace: "nowrap", paddingRight: 0 }}>
                  {n.clearedPct === null || n.cleared === null || n.scored === null ? (
                    <span style={{ color: "var(--rpc-text-muted)" }} title="Top Shot gave no cleared count for this night">
                      —
                    </span>
                  ) : (
                    <>
                      <strong>{n.clearedPct}%</strong>
                      {/* Under the percentage on a phone (app/rpc-tokens.css): beside it, this
                          nowrap column took the width the Target column needs. */}
                      <span className="rpc-fb-cleared-count" style={{ color: "var(--rpc-text-secondary)" }}>
                        {" "}
                        ({n.cleared.toLocaleString("en-US")} of {n.scored.toLocaleString("en-US")})
                      </span>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p style={{ ...NOTE, color: "var(--rpc-text-muted)" }}>
        Totals for the whole field, as Top Shot counts them once a night is final. Most fielded = the three
        players in the most lineups, with the share of lineups that used each. Data from NBA Top Shot.
      </p>
    </section>
  )
}
