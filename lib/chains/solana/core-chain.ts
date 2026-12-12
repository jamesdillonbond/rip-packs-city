// lib/chains/solana/core-chain.ts
//
// Candy cards read STRAIGHT FROM THE CHAIN, with no API key and no metered allowance
// (2026-12-06). A Metaplex Core asset is one account owned by the Core program; a keyless
// `getProgramAccounts` with two memcmp filters returns every asset of a collection (or of a
// wallet) in one call.
//
// Why it exists: on 2026-12-04 11:57 AM PT the DAS provider began answering
// `HTTP 429: max usage reached` to every call, and three Candy lanes went dark for two days
// (candy-collections-census, candy-editions-ingest, candy-wallet-refresh) — holdings aged, a
// collector's wallet search said "Couldn't finish reading this wallet live from Solana". The
// census alone had made ~93,000 DAS pages in four weeks. lib/chains/solana/das.ts now falls
// back to this reader when the provider refuses.
//
// Measured 2026-12-06 from mainnet-beta (dated samples):
//   2022 Leadoff ICONs   387,507 assets, full data, 218 MB, 2.7 s  (= candy_collections.current_size)
//   2026 Base Series      27,876 assets, full data,  15 MB, 1.0 s  (= current_size)
//   The provider's own cursor after its first 1,000-card page is the 1,000th asset id in BYTE
//   order on all three collections checked — so pages cut from the byte-sorted chain list are
//   the provider's pages, and a walk can change source mid-flight on the same cursor.
//   solana-rpc.publicnode.com refuses this call ("Indexed requests require a personal token").
//
// What the chain does NOT carry: traits and image. Those live in the asset's off-chain JSON
// (its `uri`). An asset from here is therefore always "unhydrated" (lib/chains/solana/hydrate.ts)
// and every caller already handles that: reuse the card's known edition, or fetch the JSON.
// A BURNED asset has no account, so it is simply absent (DAS returns it with burnt: true).
//
// Honesty: a census must not be partial. The stream parser counts every `"pubkey":"` it saw
// and the reader throws unless it decoded exactly that many accounts, every one a Core asset
// matching the filter that was asked for.

import type { DasAsset } from "@/lib/chains/solana/das"

export const CORE_PROGRAM_ID = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d"

/** Keyless RPCs that answer a filtered getProgramAccounts on the Core program (probed 2026-12-06). */
export const CORE_CHAIN_RPC_URLS = ["https://api.mainnet-beta.solana.com"]

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
const INDEX = new Map([...ALPHABET].map((c, i) => [c, i]))

export function base58Encode(bytes: Uint8Array): string {
  // base-256 → base-58 by repeated division on a digit array (no BigInt: the build targets < ES2020)
  const digits: number[] = []
  for (const byte of bytes) {
    let carry = byte
    for (let i = 0; i < digits.length; i++) {
      carry += digits[i] << 8
      digits[i] = carry % 58
      carry = (carry / 58) | 0
    }
    while (carry > 0) { digits.push(carry % 58); carry = (carry / 58) | 0 }
  }
  let s = ""
  for (const b of bytes) { if (b === 0) s += "1"; else break }
  for (let i = digits.length - 1; i >= 0; i--) s += ALPHABET[digits[i]]
  return s
}

/** null when the string is not base58. */
export function base58Decode(s: string): Uint8Array | null {
  const bytes: number[] = []
  for (const c of s) {
    const v = INDEX.get(c)
    if (v === undefined) return null
    let carry = v
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58
      bytes[i] = carry & 255
      carry >>= 8
    }
    while (carry > 0) { bytes.push(carry & 255); carry >>= 8 }
  }
  for (const c of s) { if (c === "1") bytes.push(0); else break }
  return Uint8Array.from(bytes.reverse())
}

/** A 32-byte public key, or null. */
export function pubkeyBytes(s: string): Uint8Array | null {
  const b = base58Decode(s)
  return b && b.length === 32 ? b : null
}

export interface CoreChainAsset {
  id: string
  owner: string
  /** The Core collection this asset belongs to; null when its update authority is not a collection. */
  collection: string | null
  name: string
  uri: string
}

// AssetV1 (borsh): key u8 (1 = AssetV1) · owner Pubkey · update_authority enum
// (0 None | 1 Address(Pubkey) | 2 Collection(Pubkey)) · name String · uri String · seq Option<u64>.
const KEY_ASSET_V1 = 1
const UA_NONE = 0
const UA_COLLECTION = 2

/** Decode one Core asset account. Returns an error string when the bytes are not an AssetV1. */
export function decodeCoreAsset(id: string, data: Uint8Array): CoreChainAsset | string {
  if (data.length < 34) return "account shorter than an asset header"
  if (data[0] !== KEY_ASSET_V1) return `not an AssetV1 account (key ${data[0]})`
  const owner = base58Encode(data.subarray(1, 33))
  const ua = data[33]
  let o = 34
  let collection: string | null = null
  if (ua !== UA_NONE) {
    if (data.length < o + 32) return "truncated update authority"
    if (ua === UA_COLLECTION) collection = base58Encode(data.subarray(o, o + 32))
    else if (ua !== 1) return `unknown update authority kind ${ua}`
    o += 32
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const readString = (): string | null => {
    if (o + 4 > data.length) return null
    const len = view.getUint32(o, true)
    o += 4
    if (o + len > data.length) return null
    const s = new TextDecoder().decode(data.subarray(o, o + len))
    o += len
    return s
  }
  const name = readString()
  if (name === null) return "truncated name"
  const uri = readString()
  if (uri === null) return "truncated uri"
  return { id, owner, collection, name, uri }
}

/** The DAS shape every Candy lane reads — always unhydrated (no traits, no image). */
export function coreAssetToDas(a: CoreChainAsset): DasAsset {
  return {
    id: a.id,
    interface: "MplCoreAsset",
    grouping: a.collection ? [{ group_key: "collection", group_value: a.collection }] : [],
    content: { json_uri: a.uri, metadata: { name: a.name } },
    ownership: { owner: a.owner },
    burnt: false,
    rpc_source: "chain",
  }
}

const ACCOUNT_RE = /"pubkey":"([1-9A-HJ-NP-Za-km-z]{32,44})","account":\{"lamports":\d+,"data":\["([A-Za-z0-9+/=]*)","base64"\]/g
const PUBKEY_RE = /"pubkey":"/g

function b64ToBytes(s: string): Uint8Array {
  return Uint8Array.from(Buffer.from(s, "base64"))
}

/**
 * Parse a getProgramAccounts response WITHOUT building it as one string or one JSON tree — the
 * largest Candy collection answers 218 MB. Returns the accounts it matched and how many
 * `"pubkey":"` markers it saw; the caller compares the two.
 */
export async function parseProgramAccountsStream(
  chunks: AsyncIterable<Uint8Array>,
): Promise<{ accounts: Array<{ id: string; data: Uint8Array }>; pubkeysSeen: number; bytes: number; head: string; tail: string }> {
  const dec = new TextDecoder()
  const accounts: Array<{ id: string; data: Uint8Array }> = []
  let buf = ""
  let head = ""
  let pubkeysSeen = 0
  let bytes = 0
  const drain = (final: boolean) => {
    ACCOUNT_RE.lastIndex = 0
    let m: RegExpExecArray | null
    let last = 0
    while ((m = ACCOUNT_RE.exec(buf))) {
      accounts.push({ id: m[1], data: b64ToBytes(m[2]) })
      last = ACCOUNT_RE.lastIndex
    }
    // Count markers only in the part being discarded, so one split across chunks is counted once.
    const cut = final ? buf.length : last
    pubkeysSeen += (buf.slice(0, cut).match(PUBKEY_RE) ?? []).length
    buf = buf.slice(cut)
  }
  for await (const c of chunks) {
    bytes += c.length
    const text = dec.decode(c, { stream: true })
    if (head.length < 300) head = (head + text).slice(0, 300)
    buf += text
    drain(false)
  }
  const rest = dec.decode()
  if (head.length < 300) head = (head + rest).slice(0, 300)
  buf += rest
  const tail = buf.slice(-200)
  drain(true)
  return { accounts, pubkeysSeen, bytes, head, tail }
}

export type CoreChainFilter = { collection: string } | { owner: string }

function filtersFor(f: CoreChainFilter): Array<{ memcmp: { offset: number; bytes: string } }> {
  if ("collection" in f) {
    const key = pubkeyBytes(f.collection)
    if (!key) throw new Error(`chain read: "${f.collection}" is not a Solana address`)
    const ua = new Uint8Array(33)
    ua[0] = UA_COLLECTION
    ua.set(key, 1)
    return [
      { memcmp: { offset: 0, bytes: base58Encode(Uint8Array.from([KEY_ASSET_V1])) } },
      { memcmp: { offset: 33, bytes: base58Encode(ua) } },
    ]
  }
  const key = pubkeyBytes(f.owner)
  if (!key) throw new Error(`chain read: "${f.owner}" is not a Solana address`)
  const head = new Uint8Array(33)
  head[0] = KEY_ASSET_V1
  head.set(key, 1)
  return [{ memcmp: { offset: 0, bytes: base58Encode(head) } }]
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < 32; i++) {
    const d = a[i] - b[i]
    if (d !== 0) return d
  }
  return 0
}

/** Ascending by the asset id's BYTES — the order the DAS provider pages in (see header). */
export function sortByIdBytes(assets: CoreChainAsset[]): CoreChainAsset[] {
  const keyed = assets.map((a) => ({ a, k: pubkeyBytes(a.id) }))
  const bad = keyed.find((x) => !x.k)
  if (bad) throw new Error(`chain read: asset id "${bad.a.id}" is not a 32-byte key`)
  keyed.sort((x, y) => compareBytes(x.k!, y.k!))
  return keyed.map((x) => x.a)
}

/** Index of the first asset whose id sorts AFTER `cursor` (a base58 asset id) in a byte-sorted list. */
export function indexAfterCursor(sorted: CoreChainAsset[], cursor: string): number {
  const c = pubkeyBytes(cursor)
  if (!c) throw new Error("chain read: the walk's cursor is not an asset id, so it cannot be resumed from the chain")
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (compareBytes(pubkeyBytes(sorted[mid].id)!, c) <= 0) lo = mid + 1
    else hi = mid
  }
  return lo
}

// The public endpoint limits each IP to ~100 MB of response per 30 s and 40 requests per 10 s
// (Solana docs, "Clusters and public RPC endpoints"). Calls from one process are spaced by the
// size of the previous answer; a 429 or a 5xx is retried twice with a back-off.
const MIN_GAP_MS = 1_200
const BYTES_PER_MS = (100 * 1024 * 1024) / 30_000
const CALL_TIMEOUT_MS = 120_000
const RETRY_BACKOFF_MS = [3_000, 8_000]
let nextCallAt = 0

export interface CoreChainRead {
  assets: CoreChainAsset[]
  bytes: number
  url: string
  ms: number
}

/**
 * Every Core asset of one collection, or held by one wallet, byte-sorted by id.
 * Throws on any failure or on a response it cannot vouch for as complete.
 */
export async function fetchCoreAssets(
  filter: CoreChainFilter,
  opts: { fetchImpl?: FetchFn; urls?: string[]; sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<CoreChainRead> {
  const doFetch: FetchFn = opts.fetchImpl ?? ((u, i) => fetch(u, i))
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = opts.now ?? Date.now
  const urls = opts.urls ?? CORE_CHAIN_RPC_URLS
  const body = JSON.stringify({
    jsonrpc: "2.0", id: 1, method: "getProgramAccounts",
    params: [CORE_PROGRAM_ID, { encoding: "base64", filters: filtersFor(filter) }],
  })
  let last = "no rpc configured"
  for (let attempt = 0; attempt <= RETRY_BACKOFF_MS.length; attempt++) {
    if (attempt > 0) await sleep(RETRY_BACKOFF_MS[attempt - 1])
    for (const url of urls) {
      const wait = nextCallAt - now()
      if (wait > 0) await sleep(wait)
      const t0 = now()
      nextCallAt = t0 + MIN_GAP_MS
      let retryable = false
      try {
        const resp = await doFetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
        })
        if (!resp.ok) {
          retryable = resp.status === 429 || resp.status >= 500
          const text = await resp.text().catch(() => "")
          throw new Error(`chain getProgramAccounts HTTP ${resp.status}: ${text.slice(0, 160)}`)
        }
        if (!resp.body) throw new Error("chain getProgramAccounts: empty response body")
        const parsed = await parseProgramAccountsStream(resp.body as unknown as AsyncIterable<Uint8Array>)
        nextCallAt = Math.max(nextCallAt, now() + Math.ceil(parsed.bytes / BYTES_PER_MS))
        if (/^\s*\{"jsonrpc":"2\.0","error"/.test(parsed.head) || (parsed.accounts.length === 0 && /"error"\s*:/.test(parsed.head))) {
          throw new Error(`chain getProgramAccounts error: ${parsed.head.slice(0, 200)}`)
        }
        if (!/"result"\s*:\s*\[/.test(parsed.head)) throw new Error(`chain getProgramAccounts: unexpected response: ${parsed.head.slice(0, 120)}`)
        if (!/\]\s*,\s*"id"\s*:\s*1\s*\}\s*$/.test(parsed.tail) && !/"id"\s*:\s*1\s*,\s*"result"\s*:\s*\[\s*\]\s*\}\s*$/.test(parsed.tail)) {
          throw new Error("chain getProgramAccounts: response ended early (no closing result)")
        }
        if (parsed.accounts.length !== parsed.pubkeysSeen) {
          throw new Error(`chain getProgramAccounts: decoded ${parsed.accounts.length} of ${parsed.pubkeysSeen} accounts — refusing a partial list`)
        }
        const assets: CoreChainAsset[] = []
        for (const acc of parsed.accounts) {
          const a = decodeCoreAsset(acc.id, acc.data)
          if (typeof a === "string") throw new Error(`chain getProgramAccounts: ${acc.id}: ${a}`)
          if ("collection" in filter ? a.collection !== filter.collection : a.owner !== filter.owner) {
            throw new Error(`chain getProgramAccounts: ${acc.id} does not match the filter asked for`)
          }
          assets.push(a)
        }
        return { assets: sortByIdBytes(assets), bytes: parsed.bytes, url, ms: now() - t0 }
      } catch (e) {
        last = e instanceof Error ? e.message : String(e)
        if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError" || /fetch failed|terminated|socket/i.test(last))) retryable = true
        if (!retryable) throw new Error(last)
      }
    }
  }
  throw new Error(last)
}

/**
 * The small reads (getAccountInfo, getMultipleAccounts), paced and retried like fetchCoreAssets.
 * 2026-12-12: these had neither. Under the DAS refusal hold every Candy escrow-listed getAsset becomes a
 * getAccountInfo here, fired by several workers at once at an endpoint that allows 40 requests per 10 s,
 * and one 429 failed the whole wallet refresh (12-12 7:41 AM and 11:42 AM PT: "chain getAccountInfo HTTP
 * 429"). Now calls from one process are at least SMALL_CALL_GAP_MS apart (a slot is reserved before the
 * await, so concurrent callers queue instead of bursting), and a 429, a 5xx, a timeout or a dropped
 * connection is retried twice, with a SHORTER back-off than the collection read: the Collection tab's
 * wallet refresh (app/api/candy/wallet-refresh, 30 s walk budget, the client aborts at 45 s) reaches
 * getAccountInfo through das.getAsset, so a retry here must cost seconds, not the 11 s of RETRY_BACKOFF_MS.
 * An answer that arrived and says something (no account, not a Core asset, a JSON-RPC error) is never retried.
 */
const SMALL_CALL_GAP_MS = 300
const SMALL_RETRY_BACKOFF_MS = [1_500, 4_000]
let smallNextAt = 0

async function smallRpc<T>(
  method: string,
  params: unknown[],
  timeoutMs: number,
  read: (json: unknown) => T,
  opts: { fetchImpl?: FetchFn; urls?: string[]; sleep?: (ms: number) => Promise<void>; now?: () => number },
): Promise<T> {
  const doFetch: FetchFn = opts.fetchImpl ?? ((u, i) => fetch(u, i))
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = opts.now ?? Date.now
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
  let last = "no rpc configured"
  for (let attempt = 0; attempt <= SMALL_RETRY_BACKOFF_MS.length; attempt++) {
    if (attempt > 0) await sleep(SMALL_RETRY_BACKOFF_MS[attempt - 1])
    let retryable = false
    for (const url of opts.urls ?? CORE_CHAIN_RPC_URLS) {
      const slot = Math.max(now(), smallNextAt)
      smallNextAt = slot + SMALL_CALL_GAP_MS
      const wait = slot - now()
      if (wait > 0) await sleep(wait)
      retryable = false
      let json: unknown
      try {
        const resp = await doFetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (!resp.ok) {
          retryable = resp.status === 429 || resp.status >= 500
          throw new Error(`chain ${method} HTTP ${resp.status}`)
        }
        json = await resp.json()
      } catch (e) {
        last = e instanceof Error ? e.message : String(e)
        if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError" || /fetch failed|terminated|socket/i.test(last))) retryable = true
        continue
      }
      try {
        return read(json)
      } catch (e) {
        last = e instanceof Error ? e.message : String(e)
      }
    }
    if (!retryable) break
  }
  throw new Error(last)
}

/** One Core asset by id (getAccountInfo). Throws when the account does not exist or is not an asset. */
export async function fetchCoreAsset(
  id: string,
  opts: { fetchImpl?: FetchFn; urls?: string[]; sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<CoreChainAsset> {
  if (!pubkeyBytes(id)) throw new Error(`chain read: "${id}" is not a Solana address`)
  return smallRpc("getAccountInfo", [id, { encoding: "base64" }], 15_000, (raw) => {
    const json = raw as { result?: { value?: { owner?: string; data?: string[] } | null }; error?: { message?: string } }
    if (json.error) throw new Error(`chain getAccountInfo error: ${json.error.message ?? "unknown"}`)
    const v = json.result?.value
    if (!v) throw new Error(`chain getAccountInfo: ${id} has no account (burned, or never an asset)`)
    if (v.owner !== CORE_PROGRAM_ID || typeof v.data?.[0] !== "string") throw new Error(`chain getAccountInfo: ${id} is not a Core asset`)
    const a = decodeCoreAsset(id, b64ToBytes(v.data[0]))
    if (typeof a === "string") throw new Error(`chain getAccountInfo: ${id}: ${a}`)
    return a
  }, opts)
}

/** Test seam: forget the pacing clock. */
export function resetCoreChainPacing(): void {
  nextCallAt = 0
  smallNextAt = 0
}

/**
 * Several assets by id in ONE call (getMultipleAccounts, at most 100 ids). The map holds every id asked:
 * the decoded asset, or null when the id has no account (burned) or is not a decodable Core asset. A call
 * that fails throws — an id is never reported null because the read failed.
 */
export async function fetchCoreAssetsById(
  ids: string[],
  opts: { fetchImpl?: FetchFn; urls?: string[]; sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<Map<string, CoreChainAsset | null>> {
  const out = new Map<string, CoreChainAsset | null>()
  if (ids.length === 0) return out
  if (ids.length > 100) throw new Error(`chain read: getMultipleAccounts takes at most 100 ids, got ${ids.length}`)
  for (const id of ids) if (!pubkeyBytes(id)) throw new Error(`chain read: "${id}" is not a Solana address`)
  return smallRpc("getMultipleAccounts", [ids, { encoding: "base64" }], 20_000, (raw) => {
    const json = raw as { result?: { value?: Array<{ owner?: string; data?: string[] } | null> }; error?: { message?: string } }
    if (json.error) throw new Error(`chain getMultipleAccounts error: ${json.error.message ?? "unknown"}`)
    const values = json.result?.value
    if (!Array.isArray(values) || values.length !== ids.length) throw new Error(`chain getMultipleAccounts answered ${Array.isArray(values) ? values.length : "no"} accounts for ${ids.length} ids`)
    const m = new Map<string, CoreChainAsset | null>()
    ids.forEach((id, i) => {
      const v = values[i]
      if (!v || v.owner !== CORE_PROGRAM_ID || typeof v.data?.[0] !== "string") { m.set(id, null); return }
      const a = decodeCoreAsset(id, b64ToBytes(v.data[0]))
      m.set(id, typeof a === "string" ? null : a)
    })
    return m
  }, opts)
}
