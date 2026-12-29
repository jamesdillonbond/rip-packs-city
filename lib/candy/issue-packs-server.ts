// lib/candy/issue-packs-server.ts
//
// Server read behind lib/candy/issue-packs.ts (2026-12-24): one 30-minute answer for every DC single-comic pack.
// null = the read failed: the caller leaves the figure out or says so, never "this pack has no value".

import { keptReader } from "@/lib/analytics/kept-read"
import { supabaseAdmin } from "@/lib/supabase"
import { boundedRead } from "@/lib/api/bounded-read"
import { toIssuePacks, type IssuePack } from "@/lib/candy/issue-packs"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

/** Throws on a failed read, so a failure is never cached as an answer. */
export async function computeIssuePacks(db: Db): Promise<IssuePack[]> {
  const { data, error } = await boundedRead(db.rpc("get_candy_issue_packs"), "candy/issue-packs")
  if (error) throw new Error(`candy issue packs: ${(error as { message?: string }).message ?? String(error)}`)
  const packs = toIssuePacks(data)
  if (!packs || packs.length === 0) throw new Error("candy issue packs: unexpected shape")
  return packs
}

// Never served past two hours old (2026-12-28), for the reason given in lib/candy/pack-pull-server.ts.
const kept = keptReader<{ packs: IssuePack[]; readAt: number }>({
  // Bump when IssuePack changes shape: nothing else retires a kept copy.
  cacheKey: "candy-issue-packs-v2",
  label: "candy/issue-packs",
  keepSeconds: 1800,
  maxAgeMs: 2 * 60 * 60_000,
  read: async () => ({ packs: await computeIssuePacks(supabaseAdmin), readAt: Date.now() }),
  readAtMs: (v) => (typeof v?.readAt === "number" ? v.readAt : null),
})
const cached = async () => (await kept("all")).packs

export async function readIssuePacks(load: () => Promise<IssuePack[]> = cached): Promise<IssuePack[] | null> {
  try {
    return await load()
  } catch (e) {
    console.error("[candy] issue packs", e instanceof Error ? e.message : e)
    return null
  }
}
