// lib/insider/one-row-per-sweep.ts
//
// One buyer's burst of purchases is one signal, however many hours the detector went on reporting it.
// The floor-sweep detector runs hourly over sales that are still arriving, so a burst is written again each time it
// has grown: on 2026-12-28 the Top Shot overview listed one buyer's 8:48 PM burst as "119 moments" and again as
// "244 moments", in a list of eight. Over the 14 days before, 117 of 518 sweep alerts repeated a burst already told.
//
// Two sweep alerts are the same burst when collection and buyer match and their first-to-last-purchase windows
// overlap. The one with the most Moments is kept (it was read last, with the most sales in). Every other kind of
// alert, and a sweep whose buyer or times are missing, passes through untouched. Order is kept.

export interface SweepLike {
  alert_type?: string | null
  generated_at?: string | null
  evidence_jsonb?: Record<string, unknown> | null
}

interface Burst { key: string; first: number; last: number; moments: number; at: number }

function burstOf(a: SweepLike): Burst | null {
  if (a?.alert_type !== "floor_sweep") return null
  const ev = a.evidence_jsonb
  const buyer = ev?.["buyer_address"]
  const first = Date.parse(String(ev?.["first_buy"] ?? ""))
  const last = Date.parse(String(ev?.["last_buy"] ?? ""))
  if (typeof buyer !== "string" || !buyer || !Number.isFinite(first) || !Number.isFinite(last)) return null
  const moments = Number(ev?.["moments"])
  const at = Date.parse(String(a.generated_at ?? ""))
  return {
    key: `${String(ev?.["collection_slug"] ?? "")}|${buyer}`,
    first,
    last,
    moments: Number.isFinite(moments) ? moments : -1,
    at: Number.isFinite(at) ? at : -1,
  }
}

export function oneRowPerSweep<T extends SweepLike>(alerts: readonly T[]): T[] {
  const bursts = alerts.map(burstOf)
  // Fullest first, so a burst is only ever dropped for one that tells more of it.
  const order = bursts
    .map((b, i) => ({ b, i }))
    .filter((x): x is { b: Burst; i: number } => x.b !== null)
    .sort((x, y) => y.b.moments - x.b.moments || y.b.at - x.b.at || x.i - y.i)
  const kept: Burst[] = []
  const drop = new Set<number>()
  for (const { b, i } of order) {
    if (kept.some((k) => k.key === b.key && k.first <= b.last && b.first <= k.last)) drop.add(i)
    else kept.push(b)
  }
  return alerts.filter((_, i) => !drop.has(i))
}
