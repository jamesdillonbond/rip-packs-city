import * as fcl from '@onflow/fcl'

const APP_IDENTIFIER = 'rip-packs-city'

const IS_MAINNET = process.env.NEXT_PUBLIC_FLOW_NETWORK !== 'testnet'

// CORE (chain) config only — deliberately NO `discovery.*` keys.
//
// `discovery.wallet` is a GLOBAL FCL singleton. This module auto-initialises on
// import (see the bottom of the file), and that side effect is load-bearing: ~14
// server-side API routes do `import fcl from "@/lib/chains/flow/flow"` and call
// `fcl.query()` without ever calling initFcl(), so they rely on the import to set
// `accessNode.api` + the `0x…` contract placeholders.
//
// NEVER add a `discovery.*` key here. RPC has NO wallet-connect surface at all
// as of 2026-08-08 — Dapper Wallet sign-in requires Dapper developer approval we
// do not have, so every connect path was removed and RPC asks only for a public
// identifier (address or username) it reads view-only. `discovery.wallet` now has
// no owner anywhere in the tree, and `__tests__/no-client-wallet-connect.test.ts`
// pins that. (Historically this was owned by lib/chains/flow/fcl-config.ts; the
// 2026-07-29 defect was this file racing it with a second discovery config.)
const MAINNET_CONFIG = {
  'flow.network': 'mainnet',
  'accessNode.api': 'https://rest-mainnet.onflow.org',
  'app.detail.title': 'Rip Packs City',
  'app.detail.icon': 'https://www.rippackscity.com/rip-packs-city-logo.png',
  'app.detail.id': APP_IDENTIFIER,
  '0xFungibleToken': '0xf233dcee88fe0abe',
  '0xNonFungibleToken': '0x1d7e57aa55817448',
  '0xMetadataViews': '0x1d7e57aa55817448',
  '0xNFTStorefrontV2': '0x3cdbb3d569211ff3',
  '0xTopShot': '0x0b2a3299cc857e29',
  '0xDapperUtilityCoin': '0xead892083b3e2c6c',
  '0xDapperMerchant': '0xc1e4f4f4c4257510',
}

const TESTNET_CONFIG = {
  'flow.network': 'testnet',
  'accessNode.api': 'https://rest-testnet.onflow.org',
  'app.detail.title': 'Rip Packs City (Testnet)',
  'app.detail.icon': 'https://www.rippackscity.com/rip-packs-city-logo.png',
}

let initialized = false

/**
 * Configure FCL's CHAIN config (network, access node, contract placeholders).
 *
 * Sets no wallet discovery, deliberately and permanently — RPC never connects a
 * wallet. Every remaining FCL use in the tree is a server-side READ
 * (`fcl.query` / `fcl.send`).
 */
export function initFcl() {
  if (initialized) return
  initialized = true
  fcl.config(IS_MAINNET ? MAINNET_CONFIG : TESTNET_CONFIG)
}

// AUTO-INIT: ensure the CHAIN config exists on first import. Load-bearing for the
// server-side routes that import the default export and call fcl.query() directly
// (prevents INVARIANT errors on cold starts). Safe as an import side effect only
// because it no longer touches wallet discovery — see the note above MAINNET_CONFIG.
initFcl()

// ⭐ 2026-11-30 — server-side reads run at the latest SEALED block, not FCL's default `final`.
//
// fcl.query defaults to isSealed=false → POST /v1/scripts?block_height=final, and the public
// access node (rest-mainnet.onflow.org) stalls ~3 s on a large share of `final` script
// executions. Measured 11-30 ~1:00 PM PT with curl, KnotBean's Top Shot getIDs script, same
// connection and payload: `final` 7 of 24 calls at 3.6–4.4 s (median ~1.1 s); `sealed` 0 of
// 24 (0.37–0.80 s, median ~0.56 s). In production that was /api/wallet-search's bimodal
// fetch_owned_ids (1.1 s / 4.1 s) and enrich_moments (0.9 s / 3.9 s).
//
// Sealed trails final by a few seconds — irrelevant for ownership / metadata / catalogue reads,
// which is everything that imports this default export. Code that must read its own just-sent
// transaction (trade room, breaks, giveaways) imports @onflow/fcl directly and is unaffected; a
// caller here that needs `final` can still pass isSealed: false explicitly.
// Pinned by __tests__/flow-reads-run-at-sealed.test.ts.
type QueryOpts = NonNullable<Parameters<typeof fcl.query>[0]>
export function querySealed(opts: QueryOpts = {} as QueryOpts) {
  return fcl.query({ isSealed: true, ...opts })
}

// Default export for compatibility with any existing imports of this module — FCL with
// query() defaulting to sealed.
const serverFcl = { ...fcl, query: querySealed } as typeof fcl

export default serverFcl