// lib/candy/pack-pull-server.ts
//
// Server read behind the pull value of the Candy packs RPC can model besides the Base Series pack (2026-12-24):
// get_candy_pack_pull_inputs() → lib/candy/pack-pull-model.ts, plus each pack's confirmed asks. The model runs once
// per 30 minutes for everyone (20,000 simulated packs a product); the asks are read fresh and fail on their own.
// `{ ok:false }` = the card read failed: the caller says so, never "this pack has no pull value".

import { keptReader } from "@/lib/analytics/kept-read"
import { supabaseAdmin } from "@/lib/supabase"
import { boundedRead } from "@/lib/api/bounded-read"
import { packAskUrl, packVenueLabel } from "@/lib/candy/pack-ask"
import { issuePackValue, type IssuePack } from "@/lib/candy/issue-packs"
import { readIssuePacks } from "@/lib/candy/issue-packs-server"
import { CANDY_BASE_PACK_SLUG, CANDY_PACK_SPECS, candyPackPull, type CandyPackCard, type CandyPackPull, type CandyPackPullView } from "@/lib/candy/pack-pull-model"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

export type CandyPackPullsRead = { ok: true; packs: CandyPackPullView[] } | { ok: false; packs: null }

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** null = not the expected shape. */
export function toPackCards(data: unknown): CandyPackCard[] | null {
  if (!Array.isArray(data)) return null
  const out: CandyPackCard[] = []
  for (const raw of data) {
    const r = raw as Record<string, unknown> | null
    if (!r || typeof r.set_id !== "string") return null
    const price = num(r.price_usd)
    out.push({
      setId: r.set_id,
      tier: typeof r.tier === "string" ? r.tier : null,
      badges: Array.isArray(r.badges) ? r.badges.filter((b): b is string => typeof b === "string") : [],
      supply: num(r.supply),
      price: price !== null && price > 0 ? price : null,
    })
  }
  return out
}

/** Every modelled pack's pull; throws on a failed read, so a failure is never cached as an answer. */
export async function computeCandyPackPulls(db: Db): Promise<Record<string, CandyPackPull>> {
  const { data, error } = await boundedRead(
    db.rpc("get_candy_pack_pull_inputs", { p_set_ids: [...new Set(CANDY_PACK_SPECS.flatMap((s) => s.setIds))] }),
    "candy/pack-pull-inputs",
  )
  if (error) throw new Error(`candy pack pull inputs: ${(error as { message?: string }).message ?? String(error)}`)
  const cards = toPackCards(data)
  if (!cards || cards.length === 0) throw new Error("candy pack pull inputs: unexpected shape")
  const out: Record<string, CandyPackPull> = {}
  for (const s of CANDY_PACK_SPECS) {
    const pull = candyPackPull(s, cards.filter((c) => s.setIds.includes(c.setId)))
    if (pull.status === "mismatch") console.error(`[candy] pack pull ${s.setSlug}: ${pull.regular} regular cards catalogued, ${pull.expected} expected`)
    out[s.setSlug] = pull
  }
  return out
}

// 2026-12-28: past this age the kept values are worked out again before they are served. `unstable_cache` alone hands
// a request-time caller (the packs route, the concierge) an answer of any age and refreshes behind it, and a pack's
// value is a price claim with no time printed beside it.
export const CANDY_PACK_VALUE_MAX_AGE_MS = 2 * 60 * 60_000
const keptPulls = keptReader<{ pulls: Record<string, CandyPackPull>; readAt: number }>({
  // Bump when CandyPackPull changes shape: nothing else retires a kept copy.
  cacheKey: "candy-pack-pulls-v3",
  label: "candy/pack-pulls",
  keepSeconds: 1800,
  maxAgeMs: CANDY_PACK_VALUE_MAX_AGE_MS,
  read: async () => ({ pulls: await computeCandyPackPulls(supabaseAdmin), readAt: Date.now() }),
  readAtMs: (v) => (typeof v?.readAt === "number" ? v.readAt : null),
})
const cachedPulls = async () => (await keptPulls("all")).pulls

export async function readCandyPackPulls(opts: { setSlug?: string; db?: Db; pulls?: () => Promise<Record<string, CandyPackPull>> } = {}): Promise<CandyPackPullsRead> {
  const db: Db = opts.db ?? supabaseAdmin
  const specs = CANDY_PACK_SPECS.filter((s) => !opts.setSlug || s.setSlug === opts.setSlug)
  if (specs.length === 0) return { ok: true, packs: [] }
  try {
    const [pulls, asksRes] = await Promise.all([
      (opts.pulls ?? cachedPulls)(),
      boundedRead(
        db.from("candy_product_pack_asks").select("pack_collection, asks, lowest_ask_usd, lowest_ask_venue, lowest_ask_mint").in("pack_collection", specs.map((s) => s.address)).limit(50),
        "candy/pack-pull-asks",
      ),
    ])
    if (asksRes.error) console.error("[candy] pack pull asks", asksRes.error)
    const asks = new Map(((asksRes.error ? [] : asksRes.data ?? []) as Record<string, unknown>[]).map((r) => [String(r.pack_collection), r]))
    return {
      ok: true,
      // A pack added to the list after the cached answer was made has no pull yet: left out until the next one.
      packs: specs.filter((s) => pulls[s.setSlug]).map((s) => ({
        line: s.line, setSlug: s.setSlug, name: s.name, address: s.address, packs: s.packs, priceUsd: s.priceUsd, slots: s.slots, sourceUrl: s.sourceUrl,
        pull: pulls[s.setSlug],
        asks: num(asks.get(s.address)?.asks),
        lowestAskUsd: num(asks.get(s.address)?.lowest_ask_usd),
        asksFailed: !!asksRes.error,
        ...askPlace(asks.get(s.address)),
      })),
    }
  } catch (e) {
    console.error("[candy] pack pulls", e instanceof Error ? e.message : e)
    return { ok: false, packs: null }
  }
}

/** What half of a product's packs hold, by set page slug: the modelled packs, the DC single-comic packs, and the 2026
 *  Base Series pack, which has a model of its own (candy_pack_ev_model). null = no read answered. */
export async function readCandyPackValues(opts: { db?: Db; pulls?: () => Promise<Record<string, CandyPackPull>>; issues?: () => Promise<IssuePack[] | null> } = {}): Promise<Record<string, { typicalUsd: number }> | null> {
  const db: Db = opts.db ?? supabaseAdmin
  const fail = (e: unknown) => {
    console.error("[candy] pack values", e instanceof Error ? e.message : e)
    return null
  }
  const base = async () => {
    const { data, error } = await boundedRead(db.from("candy_pack_ev_model").select("typical_pull_ev_usd").limit(1), "candy/base-pack-value")
    if (error) throw new Error(String((error as { message?: string }).message ?? error))
    return num(((data ?? []) as Record<string, unknown>[])[0]?.typical_pull_ev_usd)
  }
  const [pulls, baseUsd, issues] = await Promise.all([(opts.pulls ?? cachedPulls)().catch(fail), base().catch(fail), (opts.issues ?? readIssuePacks)()])
  if (!pulls && baseUsd === null && !issues) return null
  const out: Record<string, { typicalUsd: number }> = {}
  for (const [slug, p] of Object.entries(pulls ?? {})) if (p.status === "ok") out[slug] = { typicalUsd: p.typicalUsd }
  for (const p of issues ?? []) {
    const { typicalUsd } = issuePackValue(p)
    if (typicalUsd !== null) out[p.setSlug] = { typicalUsd }
  }
  if (baseUsd !== null && baseUsd > 0) out[CANDY_BASE_PACK_SLUG] = { typicalUsd: baseUsd }
  return out
}

export interface PackAskPlace {
  askVenue: string | null
  askUrl: string | null
}
function askPlace(r: Record<string, unknown> | undefined): PackAskPlace {
  const venue = typeof r?.lowest_ask_venue === "string" ? r.lowest_ask_venue : null
  return { askVenue: packVenueLabel(venue), askUrl: packAskUrl(venue, typeof r?.lowest_ask_mint === "string" ? r.lowest_ask_mint : null) }
}

/** One pack product's confirmed asks. asks null = not checked yet, or `failed`. */
export async function readPackAsk(address: string, db: Db = supabaseAdmin): Promise<{ asks: number | null; lowestAskUsd: number | null; failed: boolean } & PackAskPlace> {
  try {
    const { data, error } = await boundedRead(db.from("candy_product_pack_asks").select("asks, lowest_ask_usd, lowest_ask_venue, lowest_ask_mint").eq("pack_collection", address).limit(1), "candy/pack-ask")
    if (error) throw new Error(String((error as { message?: string }).message ?? error))
    const r = ((data ?? []) as Record<string, unknown>[])[0]
    return { asks: num(r?.asks), lowestAskUsd: num(r?.lowest_ask_usd), failed: false, ...askPlace(r) }
  } catch (e) {
    console.error("[candy] pack ask", e instanceof Error ? e.message : e)
    return { asks: null, lowestAskUsd: null, failed: true, askVenue: null, askUrl: null }
  }
}

/** The sealed pack a Candy set page describes: a single-comic DC pack, a modelled pack, or neither. */
export async function readSetSealedPack(slug: string): Promise<{ issue: ({ pack: IssuePack } & Awaited<ReturnType<typeof readPackAsk>>) | null; pack: CandyPackPullView | null }> {
  const pack = (await readIssuePacks())?.find((p) => p.setSlug === slug)
  if (pack) return { issue: { pack, ...(await readPackAsk(pack.address)) }, pack: null }
  const res = await readCandyPackPulls({ setSlug: slug })
  return { issue: null, pack: res.packs?.[0] ?? null }
}
