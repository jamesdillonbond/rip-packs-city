// lib/fast-break/pro-rules.ts
//
// A Pro night's LINEUP REQUIREMENTS text, turned into a test RPC can run on the collector's own
// Moments (2026-11-30). Top Shot only shows a night's qualifying cards once that night is open, so
// to plan a whole run RPC has to apply each night's rule itself. The two shapes seen live:
//
//   "Only Moments with the Top Shot Debut badge can be fielded."
//   "Only Moments with the Challenge Reward, Leaderboard Reward, or Crafting Challenge Reward badge can be fielded."
//   "Only Origins, Run It Back: Origins, Run It Back: Origins 2014-19, Equinox, Mojo, or Deck the Hoops Moments can be fielded."
//   "Only Metallic Gold LE, Holo Icon, Top Shot 50, Cosmic, or Holo MMXX Moments can be fielded."
//
// Any other wording returns null — an UNKNOWN rule, so the night is not planned (never "no rule").
// Checked against Top Shot's own qualifying lists on 11-30: 32 of 32 cards (Origins rule) and 95
// of 98 (flagship-sets rule).

export type ProRule = { kind: "sets" | "badges"; names: string[] }

function splitList(s: string): string[] {
  return s
    .split(/,\s*(?:or\s+)?|\s+or\s+/i)
    .map(x => x.trim())
    .filter(Boolean)
}

export function parseProRule(text: string | null | undefined): ProRule | null {
  const t = (text ?? "").trim().replace(/\s+/g, " ")
  if (!t) return null
  const badge = t.match(/^Only Moments with the (.+?) badges? can be fielded\.?$/i)
  if (badge) {
    const names = splitList(badge[1])
    return names.length ? { kind: "badges", names } : null
  }
  const sets = t.match(/^Only (.+?) Moments can be fielded\.?$/i)
  if (sets) {
    const names = splitList(sets[1])
    return names.length ? { kind: "sets", names } : null
  }
  return null
}

export type MomentTraits = { setNames: string[]; badges: string[] }

/** Whether any of the collector's Moments of this player satisfies the rule. */
export function qualifies(rule: ProRule, traits: MomentTraits | undefined): boolean {
  if (!traits) return false
  const want = new Set(rule.names.map(n => n.toLowerCase()))
  const have = rule.kind === "sets" ? traits.setNames : traits.badges
  return have.some(h => want.has(h.toLowerCase()))
}
