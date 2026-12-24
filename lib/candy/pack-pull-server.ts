// lib/candy/pack-pull-server.ts
//
// Server read behind the pull value of the Candy packs RPC can model besides the Base Series pack (2026-12-24):
// get_candy_pack_pull_inputs() → lib/candy/pack-pull-model.ts, plus each pack's confirmed asks. The model runs once
// per 30 minutes for everyone (20,000 simulated packs a product); the asks are read fresh and fail on their own.
// `{ ok:false }` = the card read failed: the caller says so, never "this pack has no pull value".

import { unstable_cache } from "next/cache"
import { supabaseAdmin } from "@/lib/supabase"
import { boundedRead } from "@/lib/api/bounded-read"
import { CANDY_PACK_SPECS, candyPackPull, type CandyPackCard, type CandyPackPull, type CandyPackPullView } from "@/lib/candy/pack-pull-model"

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

const cachedPulls = unstable_cache(() => computeCandyPackPulls(supabaseAdmin), ["candy-pack-pulls-v1"], { revalidate: 1800, tags: ["candy-pack-pulls"] })

export async function readCandyPackPulls(opts: { setSlug?: string; db?: Db; pulls?: () => Promise<Record<string, CandyPackPull>> } = {}): Promise<CandyPackPullsRead> {
  const db: Db = opts.db ?? supabaseAdmin
  const specs = CANDY_PACK_SPECS.filter((s) => !opts.setSlug || s.setSlug === opts.setSlug)
  if (specs.length === 0) return { ok: true, packs: [] }
  try {
    const [pulls, asksRes] = await Promise.all([
      (opts.pulls ?? cachedPulls)(),
      boundedRead(
        db.from("candy_product_pack_asks").select("pack_collection, asks, lowest_ask_usd").in("pack_collection", specs.map((s) => s.address)).limit(50),
        "candy/pack-pull-asks",
      ),
    ])
    if (asksRes.error) console.error("[candy] pack pull asks", asksRes.error)
    const asks = new Map(((asksRes.error ? [] : asksRes.data ?? []) as Record<string, unknown>[]).map((r) => [String(r.pack_collection), r]))
    return {
      ok: true,
      packs: specs.map((s) => ({
        setSlug: s.setSlug, name: s.name, address: s.address, packs: s.packs, priceUsd: s.priceUsd, slots: s.slots, sourceUrl: s.sourceUrl,
        pull: pulls[s.setSlug],
        asks: num(asks.get(s.address)?.asks),
        lowestAskUsd: num(asks.get(s.address)?.lowest_ask_usd),
        asksFailed: !!asksRes.error,
      })),
    }
  } catch (e) {
    console.error("[candy] pack pulls", e instanceof Error ? e.message : e)
    return { ok: false, packs: null }
  }
}
