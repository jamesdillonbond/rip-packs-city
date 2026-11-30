// lib/wallet-search/topshot-gql-breaker.ts
//
// Dead-host breaker for /api/wallet-search's per-moment Top Shot GraphQL leg (2026-11-15).
//
// `public-api.nbatopshot.com` answers 530 / Cloudflare 1033 (re-verified from the database's
// egress 2026-11-15 ~4:20 PM PT, and again from a cloud sandbox 2026-11-30 12:25 PM PT;
// decommissioned since ~08-30 — see fillFromWalletCache in the route). Every uncached Top Shot
// search still sent one request per moment (8 in flight), got a 429, slept 2 s in the route's
// withRetry, then a 530 — ~4 s of a 7–10 s search in the 11-15 production logs — and then built
// the very row its failure path builds anyway (chain metadata + the wallet cache).
//
// v1 (11-15) skipped the leg for GQL_BREAKER_MS after a 5xx/429. Its state is per serverless
// instance and in memory, and a fresh instance started CLOSED — so every new instance made one
// user wait ~3 s to rediscover the dead host. Measured 2026-11-30: 375 "failed with 530" lines in
// 6 h, all /api/wallet-search; enrich_moments split 0.9 s / 3.9 s by exactly that wait (KnotBean's
// 12:13 PM PT search: 8.9 s, enrich 3.9 s, every GQL call 530).
//
// v2 (11-30): A USER REQUEST NEVER WAITS ON A HOST WHOSE STATE IS UNKNOWN OR DEAD.
//   * alive (a real call or a probe succeeded): calls go through; a host-down error marks it dead.
//   * dead, inside GQL_BREAKER_MS: skipped (unchanged).
//   * unknown (cold instance) or dead and stale: ONE background probe (deduplicated, bounded by
//     PROBE_TIMEOUT_MS) is started and this call is skipped at once. If the probe answers, the
//     next search uses the host. A revived host is still picked up without a deploy.
// The skipped call takes the route's existing failure path — the same row a dead host produced.

// ⛔ This module imports no Top Shot client (__tests__/dead-topshot-host-consumers-only-decrease):
// the caller passes the probe, so the dead host keeps exactly the consumers it had.

export const GQL_BREAKER_MS = 10 * 60_000
export const PROBE_TIMEOUT_MS = 5_000
export const GQL_BREAKER_REASON = "Top Shot GraphQL breaker open (host answering 5xx/429)"
export const GQL_UNVERIFIED_REASON = "Top Shot GraphQL host not yet verified (probing in the background)"

type HostState = { kind: "unknown" } | { kind: "alive" } | { kind: "dead"; until: number }

let hostState: HostState = { kind: "unknown" }
let probing: Promise<void> | null = null
let probeOverride: (() => Promise<void>) | null = null

/**
 * Test hook: reset to a host known to be ALIVE (the v1 "closed" state), so a case
 * models one fresh request against a working host unless it says otherwise.
 */
export function resetTopshotGqlBreaker(): void {
  hostState = { kind: "alive" }
  probing = null
  probeOverride = null
}

/** Test hook: start from a cold instance (state unknown), optionally with a stub probe. */
export function coldStartTopshotGqlBreaker(probe?: () => Promise<void>): void {
  hostState = { kind: "unknown" }
  probing = null
  probeOverride = probe ?? null
}

/** Test hook: the in-flight background probe, if any. */
export function pendingTopshotGqlProbe(): Promise<void> | null {
  return probing
}

export function topshotGqlBreakerOpen(now: number = Date.now()): boolean {
  return hostState.kind === "dead" && now < hostState.until
}

/** The upstream errors that mean "the host is not serving": an HTTP 5xx or a 429. */
export function tripsTopshotGqlBreaker(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /Top Shot GraphQL failed with (5\d\d|429)\b/.test(msg)
}

function startProbe(probe: (() => Promise<void>) | undefined): void {
  if (probing) return
  const probeFn = probeOverride ?? probe ?? (async () => { throw new Error("no probe supplied") })
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("probe timed out")), PROBE_TIMEOUT_MS)
  })
  probing = Promise.race([probeFn(), timeout])
    .then(
      () => { hostState = { kind: "alive" } },
      () => { hostState = { kind: "dead", until: Date.now() + GQL_BREAKER_MS } },
    )
    .finally(() => {
      if (timer) clearTimeout(timer)
      probing = null
    })
}

/**
 * Run `call` only against a host known to be alive; never make a request wait to find out.
 * `probe` is one cheap request to the same host, run in the background when its state is unknown.
 */
export async function guardTopshotGql<T>(call: () => Promise<T>, probe?: () => Promise<void>): Promise<T> {
  if (hostState.kind === "dead" && Date.now() < hostState.until) throw new Error(GQL_BREAKER_REASON)
  if (hostState.kind !== "alive") {
    startProbe(probe)
    throw new Error(GQL_UNVERIFIED_REASON)
  }
  try {
    return await call()
  } catch (err) {
    if (tripsTopshotGqlBreaker(err)) hostState = { kind: "dead", until: Date.now() + GQL_BREAKER_MS }
    throw err
  }
}
