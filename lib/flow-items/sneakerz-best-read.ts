// lib/flow-items/sneakerz-best-read.ts — the server read behind sneakerz-best.ts (2026-12-24).

import { unstable_cache } from "next/cache"
// Every bounded read in this file is the LOGGED one: these readers hand a failure back as
// `{ ok: false }` and their callers do not log it (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead as boundedRead } from "@/lib/api/logged-bounded-read"
import { supabaseAdmin } from "@/lib/supabase"
import { parseGearGroups, type GearGroups } from "@/lib/flow-items/sneakerz-best"
import type { Read } from "@/lib/flow-items/read"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as any

async function readUncached(): Promise<GearGroups> {
  const { data, error } = await boundedRead(db.rpc("get_sneakerz_gear_groups"), "flow-items/sneakerz-gear-groups")
  if (error) throw new Error(String((error as { message?: string }).message ?? error))
  return parseGearGroups(data)
}
// Every Sneaker is minted and its traits never change. A failed read throws, so it is never cached.
const cached = unstable_cache(readUncached, ["sneakerz-gear-groups-v1"], { revalidate: 86400, tags: ["sneakerz-gear"] })

export async function readSneakerzGearGroups(): Promise<Read<GearGroups>> {
  try {
    return { ok: true, value: await cached() }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
