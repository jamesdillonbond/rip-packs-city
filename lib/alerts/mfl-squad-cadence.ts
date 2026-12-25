// lib/alerts/mfl-squad-cadence.ts: how often an MFL squad alert may write. Pure; the page and the route share it.
// The mfl_squad_alerts CHECK allows exactly these.
export const SQUAD_CADENCES = ["daily", "weekly"] as const
export type SquadCadence = (typeof SQUAD_CADENCES)[number]
export const SQUAD_CADENCE_LABEL: Record<SquadCadence, string> = { daily: "Daily", weekly: "Weekly" }
