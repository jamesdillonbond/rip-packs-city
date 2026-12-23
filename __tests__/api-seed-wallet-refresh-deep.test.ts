import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"
import {
  makeInstrumentedSupabaseFixture,
  installFetchMock,
  jsonRoute,
  type FetchStub,
} from "./helpers/route-harness"

// Deep-drive of GET /api/seed-wallet-refresh — the 6h orchestrator that fans
// the seeded-wallet herd out to /api/wallet-backfill-multicollection. Pins the
// dispatch policy that the DBSAT and Vercel-cost incidents were about:
//   - healthy cached wallets dispatch with skip_cached=true (diff walk only);
//   - a truncation-signature cache count (24/50/100...) forces a FULL walk;
//   - username-only rows resolve via GQL, persist the address, then force-walk;
//   - the low-priority interval gate skips recently-walked discovered-herd
//     wallets but never gates high-priority or never-walked rows;
//   - cohort splitting (?cohort=K&of=N) selects by id-modulo; invalid params 400.

const state = vi.hoisted(() => ({
  afterCbs: [] as Array<() => unknown>,
  sb: null as unknown,
}))

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (cb: () => unknown) => void state.afterCbs.push(cb) }
})
vi.mock("@supabase/supabase-js", () => ({
  createClient: () =>
    new Proxy({}, { get: (_t, prop) => (state.sb as Record<PropertyKey, unknown>)[prop] }),
}))

process.env.INGEST_SECRET_TOKEN = "seed-token"

const { GET, lowPriorityHomeSlot, lastHomeAnchorMs, lowPriorityHomeWaveDue } = await import(
  "@/app/api/seed-wallet-refresh/route"
)

type Fixtures = Parameters<typeof makeInstrumentedSupabaseFixture>[0]
function install(fixtures: Fixtures) {
  const spy = makeInstrumentedSupabaseFixture(fixtures)
  state.sb = spy.fixture
  return spy
}

function req(qs = ""): NextRequest {
  return new NextRequest(`https://orchestrator.test/api/seed-wallet-refresh${qs}`, {
    method: "GET",
    headers: new Headers({ authorization: "Bearer seed-token" }),
  })
}

async function runDeferred() {
  const cbs = [...state.afterCbs]
  state.afterCbs.length = 0
  for (const cb of cbs) await cb()
}

function seeded(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: 1,
    username: "collector",
    wallet_address: "0x1111111111111111",
    display_name: null,
    tags: null,
    priority: 1,
    last_refreshed_at: null,
    last_refreshed_per_collection: null,
    cached_moment_count: 500,
    ...over,
  }
}

/** `extra` of the wave's terminal pipeline_runs row (phase "complete"), or undefined if it never wrote one. */
function terminalExtra(spy: ReturnType<typeof install>): Record<string, unknown> | undefined {
  const rows = (spy.writes.pipeline_runs ?? []).flatMap((w) => w.rows)
  const done = rows.filter(
    (r) => r.pipeline === "seed-wallet-refresh" && (r.extra as Record<string, unknown> | undefined)?.phase === "complete"
  )
  return done.at(-1)?.extra as Record<string, unknown> | undefined
}

function dispatchBodies(f: ReturnType<typeof installFetchMock>) {
  return f.calls
    .filter((c) => c.url.includes("/api/wallet-backfill-multicollection"))
    .map((c) => JSON.parse(String(c.init?.body)) as { wallet: string; skip_cached: boolean })
}

const backfillOk: FetchStub = {
  match: (url) => url.includes("/api/wallet-backfill-multicollection"),
  respond: () => ({ status: 202, json: { accepted: true } }),
}

let fetchMock: ReturnType<typeof installFetchMock> | null = null
afterEach(() => {
  fetchMock?.restore()
  fetchMock = null
})
beforeEach(() => {
  process.env.INGEST_SECRET_TOKEN = "seed-token"
  // See api-seed-wallet-refresh.test.ts: without this the 12h wave gate short-
  // circuits every assertion below to an empty dispatch, clock-dependently.
  process.env.SEED_WALLET_REFRESH_EVERY_WAVE = "1"
  process.env.TS_PROXY_URL = "https://ts-proxy.test/graphql"
  state.afterCbs.length = 0
  fetchMock = installFetchMock([backfillOk, jsonRoute("ts-proxy.test", { data: null })])
})

describe("seed-wallet-refresh — dispatch policy", () => {
  it("dispatches healthy wallets with skip_cached=true and truncation-signature wallets with a forced full walk", async () => {
    install({
      seeded_wallets: {
        data: [
          seeded({ id: 1, username: "healthy", wallet_address: "0x1111111111111111", cached_moment_count: 500 }),
          // 24 is the wallet-search default-limit truncation marker.
          seeded({ id: 2, username: "truncated", wallet_address: "0x2222222222222222", cached_moment_count: 24 }),
        ],
        error: null,
      },
    })

    const res = await GET(req())
    expect(res.status).toBe(202)
    expect((await res.json()).accepted).toBe(true)
    await runDeferred()

    const bodies = dispatchBodies(fetchMock!)
    expect(bodies).toHaveLength(2)
    const byWallet = Object.fromEntries(bodies.map((b) => [b.wallet, b.skip_cached]))
    expect(byWallet["0x1111111111111111"]).toBe(true) // diff walk
    expect(byWallet["0x2222222222222222"]).toBe(false) // forced full re-walk
  })

  it("resolves a username-only row via GQL, persists the address, and forces a full walk", async () => {
    fetchMock?.restore()
    fetchMock = installFetchMock([
      backfillOk,
      jsonRoute("ts-proxy.test", {
        data: { getUserByFlowHandle: { flowAddress: "0x3333333333333333" } },
      }),
    ])
    const spy = install({
      seeded_wallets: {
        data: [seeded({ id: 3, username: "handle-only", wallet_address: null })],
        error: null,
      },
    })

    await GET(req())
    await runDeferred()

    // Address persisted back onto the seeded row.
    const update = spy.writes.seeded_wallets?.find((w) => w.method === "update")
    expect(update?.rows[0]).toMatchObject({ wallet_address: "0x3333333333333333" })
    // The backfill fired as a forced full walk for a freshly-resolved wallet.
    const bodies = dispatchBodies(fetchMock)
    expect(bodies).toEqual([{ wallet: "0x3333333333333333", skip_cached: false }])
  })

  it("a failed username resolution dispatches nothing and writes nothing", async () => {
    const spy = install({
      seeded_wallets: {
        data: [seeded({ id: 3, username: "ghost", wallet_address: null })],
        error: null,
      },
    })

    await GET(req())
    await runDeferred()

    expect(dispatchBodies(fetchMock!)).toHaveLength(0)
    expect(spy.writes.seeded_wallets ?? []).toHaveLength(0)
  })
})

describe("seed-wallet-refresh — backstop freshness gate (?force=1)", () => {
  // The GHA backstop fires ?force=1 and, because GitHub does not honour its
  // schedule, can land right after a primary wave (2026-08-30: 08:38Z slot ran
  // at 13:58Z, re-dispatching 120 wallets the 12/13Z wave had just walked). A
  // forced wave must skip wallets walked within SEED_REFRESH_BACKSTOP_FRESH_HOURS,
  // judged by the per-collection stamp (written on EVERY child run), while an
  // unforced primary wave ignores the gate entirely.
  const oneHourAgo = () => new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString()
  const fiveHoursAgo = () => new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString()
  const sixHoursAgo = () => new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString()
  const thirteenHoursAgo = () => new Date(Date.now() - 13 * 60 * 60 * 1000).toISOString()

  it("forced wave skips wallets walked within the fresh window, whatever their priority", async () => {
    install({
      seeded_wallets: {
        data: [
          // High priority, per-collection stamp 1h old -> skipped on a forced wave.
          seeded({ id: 1, username: "highpri-fresh", wallet_address: "0x1111111111111111", priority: 1, last_refreshed_at: fiveHoursAgo(), last_refreshed_per_collection: { nfl_all_day: oneHourAgo() } }),
          // 🚨 SIX HOURS OLD -> SKIPPED, AND THIS IS THE CASE THAT WAS LEAKING.
          // Primaries run at hours 0/1 and 12/13; the GHA backstop drifts (median
          // +45 min, p90 +205 min) and landed at hours 07, 17 and 22 on
          // 2026-09-13, where the wallets a SUCCESSFUL primary had just walked
          // were 4-11 h old. Against the old 3 h window every one of them was
          // re-dispatched: three sweeps fired 403 wallet-backfill runs against
          // 303 from the four sanctioned waves, with `backstop_fresh_skipped = 0`
          // on every wave. The window is now the wave cadence, so a wallet a
          // primary already covered is skipped however late the backstop lands.
          seeded({ id: 2, username: "highpri-6h", wallet_address: "0x2222222222222222", priority: 1, last_refreshed_at: sixHoursAgo(), last_refreshed_per_collection: { nfl_all_day: sixHoursAgo() } }),
          // ⭐ OLDER THAN ONE CADENCE -> STILL REFRESHED. This is the redundancy
          // the ?force=1 bypass exists for: a wallet this stale was MISSED by a
          // primary, which is exactly when the backstop should do real work.
          // Asserting it is what stops the widened window silencing the backstop.
          seeded({ id: 5, username: "highpri-13h", wallet_address: "0x5555555555555555", priority: 1, last_refreshed_at: thirteenHoursAgo(), last_refreshed_per_collection: { nfl_all_day: thirteenHoursAgo() } }),
          // Never walked -> refreshed.
          seeded({ id: 3, username: "never", wallet_address: "0x3333333333333333", priority: 1, last_refreshed_at: null, last_refreshed_per_collection: null }),
          // Fresh but truncation-signature count -> repair bypasses the gate.
          seeded({ id: 4, username: "fresh-truncated", wallet_address: "0x4444444444444444", priority: 1, last_refreshed_at: oneHourAgo(), cached_moment_count: 24 }),
        ],
        error: null,
      },
    })

    await GET(req("?force=1"))
    await runDeferred()

    const wallets = dispatchBodies(fetchMock!).map((b) => b.wallet).sort()
    expect(wallets).toEqual(["0x3333333333333333", "0x4444444444444444", "0x5555555555555555"])
  })

  it("an unforced primary wave does not apply the backstop gate", async () => {
    install({
      seeded_wallets: {
        data: [
          seeded({ id: 1, username: "highpri-fresh", wallet_address: "0x1111111111111111", priority: 1, last_refreshed_at: oneHourAgo(), last_refreshed_per_collection: { nfl_all_day: oneHourAgo() } }),
        ],
        error: null,
      },
    })

    await GET(req())
    await runDeferred()

    expect(dispatchBodies(fetchMock!).map((b) => b.wallet)).toEqual(["0x1111111111111111"])
  })

  it("SEED_REFRESH_BACKSTOP_FRESH_HOURS=0 disables the gate", async () => {
    // The constant is read at module load, so this pins the env contract via a
    // fresh import rather than the shared module instance.
    vi.resetModules()
    process.env.SEED_REFRESH_BACKSTOP_FRESH_HOURS = "0"
    try {
      const { GET: GET0 } = await import("@/app/api/seed-wallet-refresh/route")
      install({
        seeded_wallets: {
          data: [
            seeded({ id: 1, username: "highpri-fresh", wallet_address: "0x1111111111111111", priority: 1, last_refreshed_at: oneHourAgo(), last_refreshed_per_collection: { nfl_all_day: oneHourAgo() } }),
          ],
          error: null,
        },
      })
      await GET0(req("?force=1"))
      await runDeferred()
      expect(dispatchBodies(fetchMock!).map((b) => b.wallet)).toEqual(["0x1111111111111111"])
    } finally {
      delete process.env.SEED_REFRESH_BACKSTOP_FRESH_HOURS
      vi.resetModules()
    }
  })
})

describe("seed-wallet-refresh — low-priority interval gate", () => {
  it("skips a recently-walked low-priority wallet but keeps stale and high-priority ones", async () => {
    const oneHourAgo = new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString()
    const thirtyHoursAgo = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString()
    install({
      seeded_wallets: {
        data: [
          // Low priority + fresh walk -> gated out of this wave. (The WALK stamp
          // is the per-collection one; re-pinned 2026-09-28, see below.)
          seeded({ id: 1, username: "lowpri-fresh", wallet_address: "0x1111111111111111", priority: 5, last_refreshed_at: oneHourAgo, last_refreshed_per_collection: { nba_top_shot: oneHourAgo } }),
          // Low priority but stale past the 24h interval -> refreshed.
          seeded({ id: 2, username: "lowpri-stale", wallet_address: "0x2222222222222222", priority: 5, last_refreshed_at: thirtyHoursAgo, last_refreshed_per_collection: { nba_top_shot: thirtyHoursAgo } }),
          // High priority + fresh -> ALWAYS refreshed (never gated).
          seeded({ id: 3, username: "highpri", wallet_address: "0x3333333333333333", priority: 1, last_refreshed_at: oneHourAgo }),
        ],
        error: null,
      },
    })

    await GET(req())
    await runDeferred()

    const wallets = dispatchBodies(fetchMock!).map((b) => b.wallet).sort()
    expect(wallets).toEqual(["0x2222222222222222", "0x3333333333333333"])
  })

  // ⛔ 2026-10-30 — the interval is two 12 h waves, and a walk stamps minutes after its wave, so a
  // strict `< 24h` skipped every low-priority wallet on the wave 24 h later (23h59m old) and walked it
  // at 36 h. RE-PINNED 2026-12-23: the default gate is now the HOME WAVE (below), where the same
  // promise reads "a wallet its home wave walked yesterday is due on today's home wave". The age
  // gate is what SEED_REFRESH_LOWPRI_HOME_WAVE=0 returns to, so its 10-30 property is pinned there.
  it("age gate (home wave switched off): walked 23h59m ago is due on this wave; walked 20h ago is not", async () => {
    vi.resetModules()
    process.env.SEED_REFRESH_LOWPRI_HOME_WAVE = "0"
    try {
      const { GET: GETage } = await import("@/app/api/seed-wallet-refresh/route")
      const almostDay = new Date(Date.now() - (24 * 60 - 1) * 60 * 1000).toISOString()
      const twentyHours = new Date(Date.now() - 20 * 60 * 60 * 1000).toISOString()
      const spy = install({
        seeded_wallets: {
          data: [
            seeded({ id: 1, username: "lowpri-due", wallet_address: "0x8888888888888888", priority: 5, last_refreshed_at: almostDay, last_refreshed_per_collection: { nba_top_shot: almostDay } }),
            seeded({ id: 2, username: "lowpri-recent", wallet_address: "0x9999999999999999", priority: 5, last_refreshed_at: twentyHours, last_refreshed_per_collection: { nba_top_shot: twentyHours } }),
          ],
          error: null,
        },
      })

      await GETage(req())
      await runDeferred()

      expect(dispatchBodies(fetchMock!).map((b) => b.wallet)).toEqual(["0x8888888888888888"])
      // The wave says which gate judged it, so a reader of pipeline_runs can tell the two apart.
      expect(terminalExtra(spy)).toMatchObject({ low_priority_mode: "age", low_priority_caught_up: null, low_priority_due: 1, low_priority_skipped: 1 })
    } finally {
      delete process.env.SEED_REFRESH_LOWPRI_HOME_WAVE
      vi.resetModules()
    }
  })

  // ⛔ 2026-09-28 — the starvation loop. The daily stats reconciler stamps
  // last_refreshed_at WITHOUT walking; read by this gate, that skipped the same
  // wallets on every wave and they went 5 days unwalked.
  it("⛔ a fresh last_refreshed_at from a STATS refresh does not gate a wallet whose last WALK is old", async () => {
    const oneHourAgo = new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString()
    const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString()
    install({
      seeded_wallets: {
        data: [
          seeded({ id: 1, username: "reconciled-not-walked", wallet_address: "0x6666666666666666", priority: 4, last_refreshed_at: oneHourAgo, last_refreshed_per_collection: { disney_pinnacle: fiveDaysAgo } }),
          seeded({ id: 2, username: "stamped-never-walked", wallet_address: "0x7777777777777777", priority: 5, last_refreshed_at: oneHourAgo, last_refreshed_per_collection: null }),
        ],
        error: null,
      },
    })

    await GET(req())
    await runDeferred()

    const wallets = dispatchBodies(fetchMock!).map((b) => b.wallet).sort()
    expect(wallets).toEqual(["0x6666666666666666", "0x7777777777777777"])
  })

  it("a truncation-signature count bypasses the gate even on a fresh low-priority wallet (repair first)", async () => {
    const oneHourAgo = new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString()
    install({
      seeded_wallets: {
        data: [
          seeded({ id: 1, username: "lowpri-truncated", wallet_address: "0x4444444444444444", priority: 5, last_refreshed_at: oneHourAgo, cached_moment_count: 100 }),
        ],
        error: null,
      },
    })

    await GET(req())
    await runDeferred()

    expect(dispatchBodies(fetchMock!)).toEqual([{ wallet: "0x4444444444444444", skip_cached: false }])
  })
})

// ── Low-priority HOME WAVE (2026-12-23) ──────────────────────────────────────
// The defect: the age gate let whichever wave arrived first take every low-priority
// wallet, and the wave that arrived first was the GHA backstop. On 12-21, 12-22 and
// 12-23 the forced midday wave walked 177-178 wallets in 24 minutes with
// low_priority_skipped = 0, against ~81 on each primary. Each wallet now rides ONE of
// the two daily primaries, fixed by a hash of its address.
describe("seed-wallet-refresh — low-priority home wave", () => {
  const H = 60 * 60 * 1000
  const at = (iso: string) => Date.parse(iso)
  const iso = (ms: number) => new Date(ms).toISOString()

  /** Deterministic addresses whose home slot is `slot`. */
  function addressesFor(slot: number, n: number): string[] {
    const out: string[] = []
    // Bounded: a hash that put every wallet on one primary would otherwise hang
    // this helper instead of failing a test.
    for (let i = 1; out.length < n && i <= 5000; i++) {
      const a = "0x" + i.toString(16).padStart(16, "0")
      if (lowPriorityHomeSlot(a) === slot) out.push(a)
    }
    if (out.length < n) throw new Error(`only ${out.length} of ${n} addresses hash to slot ${slot} in 5000 tries`)
    return out
  }
  const [SLOT0] = addressesFor(0, 1) // rides the UTC-hour-0 primary (4:45 PM PT in winter)
  const [SLOT1] = addressesFor(1, 1) // rides the UTC-hour-12 primary (4:45 AM PT in winter)

  function lowpri(id: number, wallet: string, walkedAtMs: number, over: Partial<Record<string, unknown>> = {}) {
    return seeded({
      id,
      username: `low-${id}`,
      wallet_address: wallet,
      priority: 5,
      last_refreshed_at: iso(walkedAtMs),
      last_refreshed_per_collection: { nba_top_shot: iso(walkedAtMs) },
      ...over,
    })
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("the two fixture addresses really are on different primaries, and the anchor is the hour the primary starts in", () => {
    expect(lowPriorityHomeSlot(SLOT0)).toBe(0)
    expect(lowPriorityHomeSlot(SLOT1)).toBe(1)
    // Same string, same slot, every call: four lambdas compute it independently.
    expect(lowPriorityHomeSlot(SLOT0)).toBe(lowPriorityHomeSlot(SLOT0))
    expect(lastHomeAnchorMs(at("2026-12-24T00:45:00Z"), 0)).toBe(at("2026-12-24T00:00:00Z"))
    expect(lastHomeAnchorMs(at("2026-12-24T00:45:00Z"), 1)).toBe(at("2026-12-23T12:00:00Z"))
    expect(lastHomeAnchorMs(at("2026-12-24T12:00:00Z"), 1)).toBe(at("2026-12-24T12:00:00Z"))
    expect(lastHomeAnchorMs(at("2026-12-24T11:59:59Z"), 1)).toBe(at("2026-12-23T12:00:00Z"))
  })

  it("the hash splits a population roughly in half (2,000 addresses: each primary gets 45-55 %)", () => {
    let slot0 = 0
    const n = 2000
    for (let i = 1; i <= n; i++) {
      // Shaped like real Flow addresses: 0x + 16 hex, varying in every position.
      const a = "0x" + ((i * 2654435761) >>> 0).toString(16).padStart(8, "0") + ((i * 40503) >>> 0).toString(16).padStart(8, "0")
      if (lowPriorityHomeSlot(a) === 0) slot0++
    }
    expect(slot0 / n).toBeGreaterThan(0.45)
    expect(slot0 / n).toBeLessThan(0.55)
  })

  it("each primary takes the wallets whose home it is and leaves the other half alone", async () => {
    // Yesterday each wallet was walked by its own home wave (stamped five minutes in).
    const rows = () => [
      lowpri(1, SLOT0, at("2026-12-23T00:50:00Z")),
      lowpri(2, SLOT1, at("2026-12-23T12:50:00Z")),
    ]

    vi.setSystemTime(at("2026-12-24T00:45:00Z"))
    let spy = install({ seeded_wallets: { data: rows(), error: null } })
    await GET(req())
    await runDeferred()
    expect(dispatchBodies(fetchMock!).map((b) => b.wallet)).toEqual([SLOT0])
    expect(terminalExtra(spy)).toMatchObject({
      low_priority_mode: "home_wave",
      low_priority_due: 1,
      low_priority_caught_up: 0,
      low_priority_skipped: 1,
    })

    // Twelve hours on, the other primary: SLOT0 was walked this morning, SLOT1 is due.
    fetchMock!.calls.length = 0
    vi.setSystemTime(at("2026-12-24T12:45:00Z"))
    spy = install({
      seeded_wallets: {
        data: [lowpri(1, SLOT0, at("2026-12-24T00:50:00Z")), lowpri(2, SLOT1, at("2026-12-23T12:50:00Z"))],
        error: null,
      },
    })
    await GET(req())
    await runDeferred()
    expect(dispatchBodies(fetchMock!).map((b) => b.wallet)).toEqual([SLOT1])
    expect(terminalExtra(spy)).toMatchObject({ low_priority_due: 1, low_priority_caught_up: 0, low_priority_skipped: 1 })
  })

  it("all four cron minutes of a primary (:45, :59, 1:13, 1:27) are inside that primary's home wave", () => {
    for (const [slot, hour] of [[0, 0], [1, 12]] as const) {
      const wallet = slot === 0 ? SLOT0 : SLOT1
      const walked = at(`2026-12-23T${String(hour).padStart(2, "0")}:50:00Z`)
      for (const minutes of [45, 59, 73, 87]) {
        const nowMs = at(`2026-12-24T${String(hour).padStart(2, "0")}:00:00Z`) + minutes * 60 * 1000
        expect(lowPriorityHomeWaveDue({ nowMs, lastWalkMs: walked, address: wallet, forced: false })).toEqual({
          due: true,
          reason: "home_wave",
        })
      }
    }
  })

  it("⛔ THE 12-23 DEFECT: a forced wave does not take a low-priority wallet that is merely next in line", async () => {
    // The captured herd exactly as measured: walked by yesterday's midday backstop,
    // 23 h 50 min old when today's backstop lands. The age gate called that due.
    vi.setSystemTime(at("2026-12-23T20:10:00Z"))
    const spy = install({
      seeded_wallets: {
        data: [
          lowpri(1, SLOT0, at("2026-12-22T20:20:00Z")),
          // High priority and older than one cadence: a primary MISSED it. This is the
          // backstop's real job and it must survive the change.
          seeded({ id: 2, username: "highpri-13h", wallet_address: "0x5555555555555555", priority: 1, last_refreshed_per_collection: { nfl_all_day: iso(at("2026-12-23T07:00:00Z")) } }),
        ],
        error: null,
      },
    })

    await GET(req("?force=1"))
    await runDeferred()

    expect(dispatchBodies(fetchMock!).map((b) => b.wallet)).toEqual(["0x5555555555555555"])
    expect(terminalExtra(spy)).toMatchObject({ forced: true, low_priority_due: 0, low_priority_caught_up: 0, low_priority_skipped: 1 })
  })

  it("a forced wave still takes a low-priority wallet its home wave MISSED, and says so", async () => {
    // SLOT1's home primary (12:45Z) never walked it: its last walk is yesterday's.
    vi.setSystemTime(at("2026-12-24T20:10:00Z"))
    const spy = install({
      seeded_wallets: { data: [lowpri(1, SLOT1, at("2026-12-23T12:50:00Z"))], error: null },
    })

    await GET(req("?force=1"))
    await runDeferred()

    expect(dispatchBodies(fetchMock!).map((b) => b.wallet)).toEqual([SLOT1])
    expect(terminalExtra(spy)).toMatchObject({ low_priority_due: 1, low_priority_caught_up: 1 })
  })

  it("a forced wave that lands while the home primary is still dispatching does not race it", async () => {
    // 00:50Z: cohort 0 fired five minutes ago, cohorts 1-3 have not fired yet.
    vi.setSystemTime(at("2026-12-24T00:50:00Z"))
    const rows = [lowpri(1, SLOT0, at("2026-12-23T00:50:00Z"))]
    install({ seeded_wallets: { data: rows, error: null } })
    await GET(req("?force=1"))
    await runDeferred()
    expect(dispatchBodies(fetchMock!)).toEqual([])

    // ...and the primary itself, at the same instant, takes it.
    install({ seeded_wallets: { data: rows, error: null } })
    await GET(req())
    await runDeferred()
    expect(dispatchBodies(fetchMock!).map((b) => b.wallet)).toEqual([SLOT0])
  })

  it("a wallet its home primary missed is caught by the OTHER primary twelve hours later, not a day later", async () => {
    vi.setSystemTime(at("2026-12-24T12:45:00Z"))
    const spy = install({
      seeded_wallets: { data: [lowpri(1, SLOT0, at("2026-12-23T00:50:00Z"))], error: null },
    })
    await GET(req())
    await runDeferred()
    expect(dispatchBodies(fetchMock!).map((b) => b.wallet)).toEqual([SLOT0])
    expect(terminalExtra(spy)).toMatchObject({ low_priority_due: 1, low_priority_caught_up: 1 })
  })

  it("a catch-up walk does not cost the wallet its next home wave; a walk shortly before the anchor does count", () => {
    const homeWave = at("2026-12-25T00:45:00Z")
    // Caught up by the other primary, stamped as late as 13:55Z: still due at home.
    expect(
      lowPriorityHomeWaveDue({ nowMs: homeWave, lastWalkMs: at("2026-12-24T13:55:00Z"), address: SLOT0, forced: false }).due
    ).toBe(true)
    // Caught up by a late backstop at 21:00Z, three hours before the anchor: covered,
    // so it is not walked twice in four hours...
    expect(
      lowPriorityHomeWaveDue({ nowMs: homeWave, lastWalkMs: at("2026-12-24T21:00:00Z"), address: SLOT0, forced: false })
    ).toEqual({ due: false, reason: "covered_this_cycle" })
    // ...and it is back on its home wave the day after.
    expect(
      lowPriorityHomeWaveDue({ nowMs: homeWave + 24 * H, lastWalkMs: at("2026-12-24T21:00:00Z"), address: SLOT0, forced: false })
    ).toEqual({ due: true, reason: "home_wave" })
  })

  it("never walked, an unreadable stamp and a stamp from the future are all walked, on any wave", () => {
    const nowMs = at("2026-12-24T20:10:00Z")
    for (const forced of [false, true]) {
      expect(lowPriorityHomeWaveDue({ nowMs, lastWalkMs: NaN, address: SLOT0, forced })).toEqual({ due: true, reason: "never_walked" })
      expect(lowPriorityHomeWaveDue({ nowMs, lastWalkMs: nowMs + H, address: SLOT0, forced })).toEqual({ due: true, reason: "walk_stamp_in_future" })
    }
  })

  // The property the change exists for, over a population rather than two wallets:
  // starting from the captured herd (everyone walked by one midday backstop), with a
  // backstop landing EVERY hour (far worse than GitHub's drift), no forced wave takes
  // a low-priority wallet, each primary takes only its own half, and nobody waits
  // longer than the first cycle's 29 hours.
  function simulate(opts: { days: number; dropped?: string }) {
    const wallets = [...addressesFor(0, 60), ...addressesFor(1, 60)]
    const walk = new Map(wallets.map((w) => [w, at("2026-12-23T20:20:00Z")]))
    const start = at("2026-12-24T00:00:00Z")
    const waves: Array<{ nowMs: number; forced: boolean; key: string }> = []
    for (let h = 0; h < opts.days * 24; h++) {
      const hourOfDay = h % 24
      if (hourOfDay === 0 || hourOfDay === 12) waves.push({ nowMs: start + h * H + 45 * 60 * 1000, forced: false, key: `d${Math.floor(h / 24)}h${hourOfDay}` })
      waves.push({ nowMs: start + h * H + 20 * 60 * 1000, forced: true, key: `forced-${h}` })
    }
    waves.sort((a, b) => a.nowMs - b.nowMs)
    let forcedTaken = 0
    let maxGapH = 0
    const perPrimary: Record<string, { taken: number; foreign: number }> = {}
    for (const wave of waves) {
      if (wave.key === opts.dropped) continue
      for (const w of wallets) {
        const last = walk.get(w)!
        // The backstop freshness gate runs first on a forced wave, as in the route.
        if (wave.forced && wave.nowMs - last < 12 * H) continue
        const v = lowPriorityHomeWaveDue({ nowMs: wave.nowMs, lastWalkMs: last, address: w, forced: wave.forced })
        if (!v.due) continue
        maxGapH = Math.max(maxGapH, (wave.nowMs - last) / H)
        walk.set(w, wave.nowMs + 5 * 60 * 1000)
        if (wave.forced) forcedTaken++
        else {
          const p = (perPrimary[wave.key] ??= { taken: 0, foreign: 0 })
          p.taken++
          const hour = new Date(wave.nowMs).getUTCHours()
          if (lowPriorityHomeSlot(w) !== (hour < 12 ? 0 : 1)) p.foreign++
        }
      }
    }
    return { forcedTaken, maxGapH, perPrimary }
  }

  it("over five days with a backstop every hour: forced waves take nobody, each primary takes its own 60, nobody waits past 29 h", () => {
    const r = simulate({ days: 5 })
    expect(r.forcedTaken).toBe(0)
    // Day 0 is the hand-over from the captured herd: the UTC-hour-0 wave finds its
    // half only 4 h old and leaves it, the UTC-hour-12 wave takes its half.
    expect(r.perPrimary.d0h0).toBeUndefined()
    for (const key of ["d0h12", "d1h0", "d1h12", "d2h0", "d2h12", "d3h0", "d3h12", "d4h0", "d4h12"]) {
      expect(r.perPrimary[key], key).toEqual({ taken: 60, foreign: 0 })
    }
    expect(r.maxGapH).toBeGreaterThan(24)
    expect(r.maxGapH).toBeLessThan(29)
  })

  it("a dropped primary is the one case a forced wave takes the herd: all 60, once, and they return to their home wave", () => {
    const r = simulate({ days: 5, dropped: "d2h12" })
    expect(r.forcedTaken).toBe(60)
    expect(r.perPrimary.d2h12).toBeUndefined()
    expect(r.perPrimary.d3h12).toEqual({ taken: 60, foreign: 0 })
    expect(r.perPrimary.d3h0).toEqual({ taken: 60, foreign: 0 })
    expect(r.maxGapH).toBeLessThan(30)
  })

  it("SEED_REFRESH_LOWPRI_INTERVAL_HOURS other than 24 stands the home wave down (the operator asked for the age gate)", async () => {
    vi.useRealTimers()
    vi.resetModules()
    process.env.SEED_REFRESH_LOWPRI_INTERVAL_HOURS = "48"
    try {
      const { GET: GET48 } = await import("@/app/api/seed-wallet-refresh/route")
      const thirtyHoursAgo = Date.now() - 30 * H
      const spy = install({ seeded_wallets: { data: [lowpri(1, SLOT0, thirtyHoursAgo)], error: null } })
      await GET48(req())
      await runDeferred()
      // 30 h old is past any home anchor's window, so the home wave would take it;
      // a 48 h age gate does not.
      expect(dispatchBodies(fetchMock!)).toEqual([])
      expect(terminalExtra(spy)).toMatchObject({ low_priority_mode: "age", low_priority_skipped: 1 })
    } finally {
      delete process.env.SEED_REFRESH_LOWPRI_INTERVAL_HOURS
      vi.resetModules()
    }
  })
})

describe("seed-wallet-refresh — cohorts + guards", () => {
  it("?cohort=K&of=N selects the id-modulo slice only", async () => {
    install({
      seeded_wallets: {
        data: [
          seeded({ id: 10, username: "even", wallet_address: "0x1111111111111111" }),
          seeded({ id: 11, username: "odd", wallet_address: "0x2222222222222222" }),
        ],
        error: null,
      },
    })

    await GET(req("?cohort=0&of=2"))
    await runDeferred()

    expect(dispatchBodies(fetchMock!).map((b) => b.wallet)).toEqual(["0x1111111111111111"])
  })

  it("rejects invalid cohort params with 400 and unauthorized calls with 401", async () => {
    install({})
    expect((await GET(req("?cohort=2&of=2"))).status).toBe(400)
    expect((await GET(req("?cohort=0&of=9"))).status).toBe(400)
    const unauthorized = await GET(
      new NextRequest("https://t/api/seed-wallet-refresh", { method: "GET" }),
    )
    expect(unauthorized.status).toBe(401)
    expect(state.afterCbs).toHaveLength(0)
  })
})
