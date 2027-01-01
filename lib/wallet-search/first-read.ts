// Is this wallet being read from the chain for the FIRST time, right now?
//
// 2026-12-31 (X, @TopShotHotShot1): a 10,603-Moment All Day wallet RPC had never walked printed
// "Collection value $0 · Moments 0" for the 70 s its first walk took, and a summary read mid-walk
// (6,200 of 10,603) was edge-cached under a 6 h stale window. Rows land in chunks, so "more than
// zero" is not "finished": only the walk's terminal pipeline_runs row says that.
//
// Evidence, both halves required:
//   1. an open walk: a `<pipeline>-heartbeat` row with no terminal row of the same started_at;
//   2. no cached row from before that walk, so a routine re-walk of a known wallet (hundreds a
//      day) never counts and its summary stays edge-cached.
// A failed or slow look answers false: this only ever adds "still reading", never an error.

/** Collection UUID → the pipeline name its walk logs under. */
export const WALK_PIPELINE_BY_COLLECTION: Record<string, string> = {
  "95f28a17-224a-4025-96ad-adf8a4c63bfd": "wallet-backfill",
  "dee28451-5d62-409e-a1ad-a83f763ac070": "wallet-backfill-allday",
  // 2026-12-31: Golazos' look-up gives no chain count, so an open walk is the only sign the 0 is unread.
  "06248cc4-b85f-47cd-af67-1855d14acd75": "wallet-backfill-golazos",
  // Not "wallet-backfill-pinnacle": a look-up's first read has its own faster path and its own row.
  "7dd9dd11-e8b6-45c4-ac99-71331f959714": "pinnacle-first-read",
}

/** Just over the longest walk route's maxDuration (600 s); an older open heartbeat is a killed walk. */
export const FIRST_READ_WINDOW_MS = 11 * 60_000
/** The look-up that starts a walk caches the page it served moments before the walk logs its start. */
const SEED_GRACE_MS = 5 * 60_000
export const FIRST_READ_LOOK_BUDGET_MS = 2_000

type RunRow = { pipeline: string; started_at: string }

/** The newest walk start that has no terminal row, or null. Pure. */
export function openWalkStart(rows: RunRow[], pipeline: string): string | null {
  const done = new Set(rows.filter((r) => r.pipeline === pipeline).map((r) => Date.parse(r.started_at)))
  const open = rows
    .filter((r) => r.pipeline === pipeline + "-heartbeat" && !done.has(Date.parse(r.started_at)))
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
  return open[0]?.started_at ?? null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function isFirstReadInProgress(client: any, wallet: string, collectionId: string): Promise<boolean> {
  const pipeline = Object.hasOwn(WALK_PIPELINE_BY_COLLECTION, collectionId) ? WALK_PIPELINE_BY_COLLECTION[collectionId] : null
  if (!pipeline) return false
  const look = async (): Promise<boolean> => {
    const runs = await client
      .from("pipeline_runs")
      .select("pipeline, started_at")
      .in("pipeline", [pipeline, pipeline + "-heartbeat"])
      .gte("started_at", new Date(Date.now() - FIRST_READ_WINDOW_MS).toISOString())
      .eq("extra->>wallet", wallet)
      .order("started_at", { ascending: false })
      .limit(50)
    if (runs.error || !Array.isArray(runs.data)) return false
    const start = openWalkStart(runs.data as RunRow[], pipeline)
    if (!start) return false
    const before = await client
      .from("wallet_moments_cache")
      .select("id")
      .eq("wallet_address", wallet)
      .eq("collection_id", collectionId)
      .lt("created_at", new Date(Date.parse(start) - SEED_GRACE_MS).toISOString())
      .limit(1)
    return !before.error && Array.isArray(before.data) && before.data.length === 0
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      look(),
      new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), FIRST_READ_LOOK_BUDGET_MS) }),
    ])
  } catch {
    return false
  } finally {
    if (timer) clearTimeout(timer)
  }
}
