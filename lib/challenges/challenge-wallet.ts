// lib/challenges/challenge-wallet.ts
//
// "Which wallet?" for the two challenge reads: a 0x Flow address as typed, or a Top Shot username RPC already knows
// (resolve_topshot_username: the username cache, seeded and saved wallets, profiles). Three answers, never two: a
// lookup that FAILED is not "no such username".

const ADDR_RE = /^0x[a-fA-F0-9]{16}$/
/** Dapper usernames: letters, digits, _ . - ; anything else is a malformed request, not a lookup. */
const NAME_RE = /^[A-Za-z0-9_.-]{2,40}$/

export type ChallengeWallet =
  | { kind: "none" }
  | { kind: "wallet"; wallet: string }
  | { kind: "invalid" }
  | { kind: "unknown_username" }
  | { kind: "lookup_failed" }

export type UsernameDb = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
}

export async function resolveChallengeWallet(db: UsernameDb, raw: string | null | undefined): Promise<ChallengeWallet> {
  const s = (raw ?? "").trim()
  if (!s) return { kind: "none" }
  if (ADDR_RE.test(s)) return { kind: "wallet", wallet: s }
  const name = s.replace(/^@/, "")
  // a mistyped address is not a username
  if (/^0x/i.test(name) || !NAME_RE.test(name)) return { kind: "invalid" }
  try {
    const { data, error } = await db.rpc("resolve_topshot_username", { p_username: name })
    if (error) return { kind: "lookup_failed" }
    const r = data as { found?: unknown; wallet_address?: unknown } | null
    if (r?.found === true && typeof r.wallet_address === "string") {
      const w = r.wallet_address.startsWith("0x") ? r.wallet_address : `0x${r.wallet_address}`
      return ADDR_RE.test(w) ? { kind: "wallet", wallet: w } : { kind: "lookup_failed" }
    }
    return { kind: "unknown_username" }
  } catch {
    return { kind: "lookup_failed" }
  }
}

/** The error body for every non-wallet answer; `null` = go on (a wallet, or none asked). */
export function walletProblem(w: ChallengeWallet): { status: number; code: string; error: string } | null {
  if (w.kind === "invalid")
    return { status: 400, code: "invalid_wallet", error: "wallet must be a 0x + 16 hex Flow address or a Top Shot username" }
  if (w.kind === "unknown_username") return { status: 404, code: "unknown_username", error: "RPC does not know that username" }
  if (w.kind === "lookup_failed") return { status: 503, code: "lookup_failed", error: "The username lookup did not answer" }
  return null
}
