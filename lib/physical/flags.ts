/**
 * Physical-cards switches. Everything physical is OFF unless these are set, so
 * the prototype can merge without changing the site.
 *
 *   PHYSICAL_CARDS=1          master switch for routes/pages
 *   HCI_API_KEY               HobbyCardIndex commercial key
 *   PHYSICAL_CERT_USER_DAILY  per-user cert lookups/day (default 10)
 *   PHYSICAL_CERT_GLOBAL_DAILY  site-wide cert lookups/day (default 5 = Lite's 150/month)
 */
type Env = Record<string, string | undefined>

export function physicalEnabled(env: Env = process.env): boolean {
  return env.PHYSICAL_CARDS === "1" && !!env.HCI_API_KEY
}

export function certCaps(env: Env = process.env): { perUser: number; global: number } {
  const n = (v: string | undefined, d: number) => {
    const x = Number(v)
    return Number.isInteger(x) && x > 0 ? x : d
  }
  return { perUser: n(env.PHYSICAL_CERT_USER_DAILY, 10), global: n(env.PHYSICAL_CERT_GLOBAL_DAILY, 5) }
}

/**
 * Card scanner (2026-12-22): /cards/scan and /api/physical/scan-match are 404 unless PHYSICAL_SCAN is set. Separate
 * from PHYSICAL_CARDS because the scanner needs no paid key: it matches against the TCGCSV catalogue RPC keeps.
 *   PHYSICAL_SCAN=1                      everyone signed in
 *   PHYSICAL_SCAN=users + PHYSICAL_SCAN_USERS=<uuid,uuid>   only those accounts (Trevor's preview, 2026-12-22)
 *   anything else / unset                 off
 */
export type PhysicalScanMode = "off" | "all" | "users"

export function physicalScanMode(env: Env = process.env): PhysicalScanMode {
  if (env.PHYSICAL_SCAN === "1") return "all"
  if (env.PHYSICAL_SCAN === "users") return "users"
  return "off"
}

/** Whether the switch is on at all (the route still checks the account in "users" mode). */
export function physicalScanEnabled(env: Env = process.env): boolean {
  return physicalScanMode(env) !== "off"
}

/** Whether this signed-in account may use the scanner. A missing account is never allowed in "users" mode. */
export function physicalScanAllowed(userId: string | null | undefined, env: Env = process.env): boolean {
  const mode = physicalScanMode(env)
  if (mode === "all") return !!userId
  if (mode !== "users" || !userId) return false
  const allow = (env.PHYSICAL_SCAN_USERS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
  return allow.includes(userId.toLowerCase())
}
