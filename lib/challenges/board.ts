// lib/challenges/board.ts
//
// Shapes and pure helpers behind /nba-top-shot/challenges (2026-12-24): the challenge cards, the per-challenge
// list of Moments, and the wallet check. The reads live in hub-fetchers.ts (server) and /api/topshot/* (client).
//
// HONESTY RULES HERE
//  · A race challenge's first reward is gone once enough collectors have finished. The reward shown is the first step
//    of the ladder not used up; with no ladder on file it is called the TOP reward, never "the reward".
//  · A step can ask for several Moments ("lock 5"). `momentsRequired` says the reader counted them; an answer without
//    it came from a reader that prices one Moment per step, so a one-step challenge's cost is unknown, not cheap.
//  · walletIndexed === false means RPC has never read that wallet. It is never "you hold none".

export interface RewardTier {
  label: string | null
  /** How many finishers this step covers; null = no limit. */
  cap: number | null
  claimed: number | null
}

export interface ChallengeRow {
  challengeId: string
  slug: string
  name: string
  challengeType: string
  endsAt: string | null
  rewardKind: string | null
  rewardLabel: string | null
  rewardTiers?: RewardTier[] | null
  totalRewardAllocation: number | null
  completedCount: number | null
  /** Steps that must be finished (some quests list several and ask for any one). */
  totalRequired: number
  totalSlots?: number
  ownedCount?: number
  missingCount: number
  /** Moments across all required steps; undefined = the reader did not count them, null = any-one-step quest. */
  momentsRequired?: number | null
  momentsHeld?: number | null
  unresolvedSlots?: number
  completionPct: number | null
  costToComplete: number | null
  rewardValue: number | null
  netEv: number | null
  worthIt: boolean | null
}

export interface PlanPick {
  externalId: string
  playerName: string | null
  setName: string | null
  printing: string | null
  tier: string | null
  lowAsk: number | null
  fmvUsd: number | null
}

export interface PlanSlot {
  slotOrder: number
  label: string
  target: number
  have: number
  /** null = the reader did not say (not "none locked"). */
  locked: number | null
  filled: boolean
  eligibleCount: number
  /** What the step still needs, at today's lowest asks; null = unknown or finished. */
  cost: number | null
  picks: PlanPick[]
}

export interface ChallengePlan {
  description: string | null
  walletIndexed: boolean | null
  costToComplete: number | null
  totalRequired: number
  totalSlots: number
  ownedCount: number
  slots: PlanSlot[]
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null
}

/** A challenge answered by a reader that prices one Moment per step cannot be costed when it is a single step. */
export function withKnownCostOnly(c: ChallengeRow): ChallengeRow {
  if (c.momentsRequired !== undefined || c.totalRequired !== 1) return c
  return { ...c, costToComplete: null, netEv: null, worthIt: null }
}

/** "What does finishing earn?" — never a step someone has already used up. */
export function rewardNow(c: Pick<ChallengeRow, "rewardLabel" | "rewardTiers">): { heading: string; label: string } | null {
  const tiers = Array.isArray(c.rewardTiers) ? c.rewardTiers : []
  if (tiers.length > 0) {
    const open = tiers.find((t) => t.cap == null || t.claimed == null || t.claimed < t.cap)
    if (!open) return { heading: "Reward", label: "Every reward claimed" }
    return open.label ? { heading: "Reward for finishing now", label: open.label } : null
  }
  return c.rewardLabel ? { heading: "Top reward", label: c.rewardLabel } : null
}

/** One line per ladder step: "Hardcourt /50: 25 of 25 claimed". */
export function ladderLines(tiers: RewardTier[] | null | undefined): Array<{ text: string; gone: boolean }> {
  if (!Array.isArray(tiers)) return []
  return tiers
    .filter((t) => !!t?.label)
    .map((t) => {
      if (t.cap == null) return { text: `${t.label}: everyone else who finishes`, gone: false }
      if (t.claimed == null) return { text: `${t.label}: ${t.cap.toLocaleString("en-US")} available`, gone: false }
      return {
        text: `${t.label}: ${Math.min(t.claimed, t.cap).toLocaleString("en-US")} of ${t.cap.toLocaleString("en-US")} claimed`,
        gone: t.claimed >= t.cap,
      }
    })
}

/** "30 Moments", "any 1 of 2 sets" — what the challenge asks for. */
export function needsText(c: Pick<ChallengeRow, "totalRequired" | "totalSlots" | "momentsRequired">): string {
  const steps = c.totalRequired
  if (c.totalSlots != null && c.totalSlots > steps) return `Any ${steps} of ${c.totalSlots} listed steps`
  const n = c.momentsRequired ?? null
  if (n != null) return `${n.toLocaleString("en-US")} locked ${n === 1 ? "Moment" : "Moments"}`
  return `${steps.toLocaleString("en-US")} ${steps === 1 ? "step" : "steps"}`
}

export function fmtEndsPt(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return (
    d.toLocaleString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " PT"
  )
}

function pick(raw: unknown): PlanPick | null {
  if (!raw || typeof raw !== "object") return null
  const p = raw as Record<string, unknown>
  const id = str(p.externalId)
  if (!id) return null
  return {
    externalId: id,
    playerName: str(p.playerName),
    setName: str(p.setName),
    printing: str(p.printing),
    tier: str(p.tier),
    lowAsk: num(p.lowAsk),
    fmvUsd: num(p.fmvUsd),
  }
}

/** An answer without a slots array is a FAILED read (null), never "nothing needed". */
export function normalizePlan(raw: unknown): ChallengePlan | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const j = raw as Record<string, unknown>
  if (!Array.isArray(j.slots)) return null
  let uncosted = false
  const slots: PlanSlot[] = []
  for (const s of j.slots as Array<Record<string, unknown>>) {
    if (!s || typeof s !== "object") continue
    const counted = num(s.targetCount)
    // the older reader carries the size only as text ("lock 5") and prices one Moment
    const target = counted ?? num(/^lock (\d+)$/.exec(str(s.helpText) ?? "")?.[1]) ?? 1
    const filled = counted == null && target > 1 ? false : s.filled === true
    if (counted == null && target > 1) uncosted = true
    const one = pick(s.pick)
    const many = Array.isArray(s.picks) ? (s.picks.map(pick).filter(Boolean) as PlanPick[]) : null
    const picks = filled ? [] : many ?? (one ? [one] : [])
    slots.push({
      slotOrder: num(s.slotOrder) ?? slots.length + 1,
      label: str(s.label) ?? "Moment",
      target,
      have: num(s.haveCount) ?? (filled ? target : 0),
      locked: num(s.lockedCount),
      filled,
      eligibleCount: num(s.eligibleCount) ?? 0,
      cost: filled ? null : counted != null ? num(s.slotCost) : target > 1 || !one ? null : one.lowAsk ?? one.fmvUsd,
      picks,
    })
  }
  const required = num(j.totalRequired) ?? slots.length
  return {
    description: str(j.description),
    walletIndexed: typeof j.walletIndexed === "boolean" ? j.walletIndexed : null,
    costToComplete: uncosted ? null : num(j.costToComplete),
    totalRequired: required,
    totalSlots: num(j.totalSlots) ?? slots.length,
    ownedCount: uncosted ? slots.filter((s) => s.filled).length : num(j.ownedCount) ?? slots.filter((s) => s.filled).length,
    slots,
  }
}

/** Steps listed before "Show all" (Trevor, 11-28: a long list must not bury what is under it). */
export const PLAN_SLOTS_SHOWN = 8
