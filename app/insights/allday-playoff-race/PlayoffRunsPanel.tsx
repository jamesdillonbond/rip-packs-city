// app/insights/allday-playoff-race/PlayoffRunsPanel.tsx
//
// "What past runs did to prices": one row per finished season, champion / losing finalist / other playoff teams / teams that
// missed. Every count in the sentences comes from the rows. Not advice: the champion is only known afterwards.

import type { CSSProperties } from "react"
import { RUN_GROUPS, priceTally, ratioPct, runSeasons, type RunGroup, type RunRow, type RunTally } from "@/lib/insights/allday-playoff-race"

const HEAD: Record<RunGroup, string> = { champion: "Champion", runner_up: "Lost the final", playoff: "Other 12 in the playoffs", missed: "Missed the playoffs" }
const th: CSSProperties = { padding: "8px 5px", fontWeight: 600, verticalAlign: "bottom" }
const td: CSSProperties = { padding: "10px 5px", verticalAlign: "top" }
/** "Seattle Seahawks" → "Seahawks": the city would push the comparison off a phone. */
const nick = (name: string): string => name.split(" ").pop() ?? name

/** "in 3 of 4 seasons (level in 1)" / "in none of 4 seasons (worse in 4)" — only the parts that are true. */
function tallyWords(t: RunTally): string {
  const rest = [t.level > 0 ? `level in ${t.level}` : "", t.worse > 0 ? `worse in ${t.worse}` : ""].filter(Boolean).join(" and ")
  return `in ${t.better === 0 ? "none" : t.better} of ${t.seasons} seasons${rest ? ` (${rest})` : ""}`
}

export default function PlayoffRunsPanel({ runs, failed, names }: { runs: RunRow[]; failed: boolean; names: Record<string, string> }) {
  const seasons = runSeasons(runs)
  const champ = priceTally(seasons, "champion", "missed")
  const field = priceTally(seasons, "playoff", "missed")
  return (
    <section aria-labelledby="runs-h" style={{ marginTop: 40 }} data-testid="playoff-runs">
      <h2 id="runs-h" style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 24, textTransform: "uppercase", margin: "0 0 8px" }}>
        What past runs did to prices
      </h2>
      {failed ? (
        <p style={{ color: "var(--rpc-text-muted)", fontSize: 14 }}>Couldn&apos;t load the past seasons just now. This says nothing about what happened in them.</p>
      ) : seasons.length === 0 ? (
        <p style={{ color: "var(--rpc-text-muted)", fontSize: 14 }}>No finished postseason is recorded yet.</p>
      ) : (
        <>
          <p style={{ color: "var(--rpc-text-secondary)", fontSize: 14, lineHeight: 1.55, maxWidth: 760, margin: "0 0 8px" }}>
            {champ.seasons > 0 ? <>The champion&apos;s Moments held their price better than Moments of teams that missed the playoffs {tallyWords(champ)}. </> : null}
            {field.seasons > 0 ? <>The other playoff teams, finalists aside, beat the teams that missed {tallyWords(field)}. </> : null}
          </p>
          <p style={{ color: "var(--rpc-text-primary)", fontSize: 14, lineHeight: 1.55, maxWidth: 760, margin: "0 0 14px" }}>
            <strong>This is not a tip.</strong> Nobody knows the champion beforehand, and the samples are small.
          </p>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: "left", color: "var(--rpc-text-muted)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.03em" }}>
                  <th scope="col" style={th}>Super Bowl</th>
                  {RUN_GROUPS.map((g) => <th key={g} scope="col" style={{ ...th, textAlign: "right" }}>{HEAD[g]}</th>)}
                </tr>
              </thead>
              <tbody>
                {seasons.map((s) => (
                  <tr key={s.season} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                    <th scope="row" style={{ ...td, textAlign: "left", fontWeight: 600, color: "var(--rpc-text-primary)", whiteSpace: "nowrap" }}>
                      {new Date(`${s.super_bowl}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", year: "numeric" })}
                    </th>
                    {RUN_GROUPS.map((g) => {
                      const r = s.groups[g]
                      const one = r && r.teams.length === 1 ? nick(names[r.teams[0]] ?? r.teams[0]) : null
                      return (
                        <td key={g} style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>
                          {one ? <div style={{ color: "var(--rpc-text-primary)" }}>{one}</div> : null}
                          {r ? (
                            <>
                              <div style={{ fontWeight: 800, fontSize: 14, color: "var(--rpc-text-primary)" }}>{ratioPct(r.price_ratio) ?? "—"}</div>
                              <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>
                                {r.priced_editions.toLocaleString("en-US")} {r.priced_editions === 1 ? "Moment" : "Moments"}
                              </div>
                            </>
                          ) : "—"}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p style={{ marginTop: 12, fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>
            Price: the median change in a Moment edition&apos;s median sale, from the 14 days before the Wild Card round to the 14 days after the
            Super Bowl, for editions with two or more sales in both; the count under each figure is how many. Editions first sold after
            the playoffs began don&apos;t count. Teams are the team on the Moment.
          </p>
        </>
      )}
    </section>
  )
}
