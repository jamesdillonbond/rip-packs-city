// lib/candy/issue-packs-server.ts
//
// Server read behind lib/candy/issue-packs.ts (2026-12-24): one 30-minute answer for every DC single-comic pack.
// null = the read failed: the caller leaves the figure out or says so, never "this pack has no value".

import { unstable_cache } from "next/cache"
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

const cached = unstable_cache(() => computeIssuePacks(supabaseAdmin), ["candy-issue-packs-v1"], { revalidate: 1800, tags: ["candy-pack-pulls"] })

export async function readIssuePacks(load: () => Promise<IssuePack[]> = cached): Promise<IssuePack[] | null> {
  try {
    return await load()
  } catch (e) {
    console.error("[candy] issue packs", e instanceof Error ? e.message : e)
    return null
  }
}
