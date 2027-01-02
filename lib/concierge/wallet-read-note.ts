// lib/concierge/wallet-read-note.ts
//
// A concierge answer that counts or adds up a wallet says when RPC has read only part of it (2027-01-01).
//
// check_wallet learned to name what is unread; the other wallet tools had not. Asked about a wallet 15 s into its first
// read, check_wallet_squeeze answered with the exposure of its first 200 Moments, and the set tools listed what it was
// "missing" from them. Each tool tells never-read from read, and none told read from half-read.
//
// So executeTool runs every wallet tool through this one place. A new tool that takes a wallet must be listed here:
// __tests__/concierge-wallet-answers-say-when-half-read.test.ts.

import { normalizeFlowAddress } from "@/lib/address"
import { toDbSlug } from "@/lib/collections"
import { ACCOUNT_COLLECTIONS, readUnfinished } from "@/lib/wallet-search/account-read"

type Payload = Record<string, unknown>
/** The DB slugs an answer covers. null = every collection RPC holds for a Flow wallet. */
type Scope = (asked: string | null, payload: Payload) => string[] | null

const db = (slug: unknown): string | null => (typeof slug === "string" && slug ? (toDbSlug(slug) ?? slug) : null)
const TOP_SHOT = "nba_top_shot"
const named: Scope = (asked, p) => [db(p.collection) ?? db(p.collectionId) ?? asked ?? TOP_SHOT]
// These answer All Day and Pinnacle from their own trackers and everything else from Top Shot.
const setTool: Scope = (asked) => [asked === "nfl_all_day" || asked === "disney_pinnacle" ? asked : TOP_SHOT]

export const WALLET_TOOLS: Record<string, Scope> = {
  get_collection_snapshot: () => null,
  get_collector_report: () => null,
  analyze_wallet_holdings: named,
  check_wallet_squeeze: named,
  find_quirky_serials: named,
  get_team_checklist: named,
  get_set_completion_cost: setTool,
  get_cheapest_sets_to_complete: setTool,
  get_challenges: () => [TOP_SHOT],
  get_trade_in: () => [TOP_SHOT],
}
/** Tools that take a wallet and need no note, and why. */
export const WALLET_TOOLS_WITH_THEIR_OWN: Record<string, string> = {
  check_wallet: "names what is unread itself (not_fully_read), and its totals are null where nothing was read",
  get_item_collection: "MFL and Ballerz: holdings are read from the chain on each request",
}

/** Statuses that state something about the wallet. An error, a not_indexed or a question back to the user does not. */
const ANSWERS = new Set(["ok", "no_results", "empty"])
/** The answer never waits long for this. Past it: nothing said, as when the record cannot be read. */
const BUDGET_MS = 2_500

function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let t: ReturnType<typeof setTimeout>
  return Promise.race([p.catch(() => null), new Promise<null>((r) => { t = setTimeout(() => r(null), ms) })]).finally(() => clearTimeout(t))
}

/**
 * Run a tool; if it answered about a Flow wallet RPC has not finished reading, say so in the answer. `asked` is the
 * collection asked about (URL or DB slug). A failed look adds nothing: "unread" is a claim too.
 */
export async function withUnreadNote(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  tool: string,
  input: Payload | null | undefined,
  asked: string | null | undefined,
  run: () => Promise<string>,
): Promise<string> {
  const scope = WALLET_TOOLS[tool]
  if (!scope) return run()
  const typed = normalizeFlowAddress(String(input?.walletAddress ?? input?.wallet ?? ""))
  const startedAt = Date.now()
  // Asked BEFORE the counts when the address is known, so a read that ends in between is still called unfinished.
  const early = typed ? within(readUnfinished(client, typed), BUDGET_MS) : null
  const out = await run()
  let payload: Payload
  try {
    const j = JSON.parse(out)
    if (!j || typeof j !== "object" || Array.isArray(j)) return out
    payload = j as Payload
  } catch {
    return out
  }
  if (payload.not_fully_read || (payload.status !== undefined && !ANSWERS.has(String(payload.status)))) return out
  const wallet = normalizeFlowAddress(String(payload.wallet ?? payload.scored_wallet ?? "")) ?? typed
  if (!wallet) return out
  const look = await (early && wallet === typed ? early : within(readUnfinished(client, wallet), BUDGET_MS))
  if (!look?.unfinished) return out
  const covered = scope(db(asked), payload)
  const unread = ACCOUNT_COLLECTIONS.filter(
    (c) =>
      (!covered || covered.includes(c.slug)) &&
      // Looked up after the counts (a username): a read that ended since they began may have missed them.
      (look.unfinished!.some((u) => u.slug === c.slug) || Date.parse(look.reads?.[c.slug]?.at ?? "") >= startedAt),
  ).map((c) => c.name)
  if (unread.length === 0) return out
  return JSON.stringify({
    ...(payload.status === undefined ? {} : { status: payload.status }),
    not_fully_read: unread,
    not_fully_read_note: `RPC has not finished reading ${unread.join(", ")} for this wallet. Every count, value, percentage, cost and "missing" item below covers only what has been read so far, whatever another field here says. Say "so far" with any number and name what is still being read; never say the wallet holds none, or is missing something, as a fact. Link https://www.rippackscity.com/share/${wallet}, which reads the rest when opened, and say to ask again in a few minutes.`,
    ...payload,
  })
}
