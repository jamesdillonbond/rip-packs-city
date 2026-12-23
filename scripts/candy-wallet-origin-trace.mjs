#!/usr/bin/env node
// candy-wallet-origin-trace — READ-ONLY. How did a Candy wallet's cards arrive?
//
// 2026-12-19. The house-wallet detector (`candy_house_wallet_candidates`) flags a
// wallet by VOLUME of new rows; it cannot tell a Candy-paid mint into a customer's
// own wallet (a late legacy migration: a COLLECTOR, the 12-11 review of J3XX…)
// from cards moved in from many other owners (a house / distribution wallet).
// The discriminator is on chain: the Core instruction that put each card there
// (CreateV2 vs TransferV1), who paid the fee, and whether the wallet ever signs.
//
// Usage: node scripts/candy-wallet-origin-trace.mjs <wallet> [<wallet> ...]
// Public RPCs only (the same two lib/candy/chain-sales.ts reads); no key, no writes.
// Prints one JSON line per wallet, then a summary table.

const RPCS = ["https://solana-rpc.publicnode.com", "https://api.mainnet-beta.solana.com"]
const SAMPLE = Number(process.env.SAMPLE ?? 24)
// Pause between transaction reads. An env knob only so the unit test does not wait on real timers.
const PACE_MS = Number(process.env.TRACE_PACE_MS ?? 250)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function rpc(method, params, urls = RPCS) {
  let last = "no rpc"
  for (const url of urls) {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        })
        if (res.status === 429) { await sleep(1500 * (attempt + 1)); last = `${url} 429`; continue }
        const j = await res.json()
        if (j.error) { last = `${url} ${JSON.stringify(j.error).slice(0, 160)}`; break }
        return j.result
      } catch (e) {
        last = `${url} ${e instanceof Error ? e.message : String(e)}`
        await sleep(800)
      }
    }
  }
  throw new Error(`${method}: ${last}`)
}

// 2026-12-22: an EMPTY first page is not "this wallet has no history". A wallet the
// census saw holding cards has at least one signature, so an empty answer is a node
// that would not serve the history (12-22: two traces read 0 for a wallet that read
// 568 on 12-21, and printed listing_complete:true). Ask the next node; if every node
// answers empty, report the listing as UNVERIFIED, never as complete.
async function allSignatures(address) {
  const emptyOn = []
  for (const url of RPCS) {
    const out = []
    let before
    for (let page = 0; page < 20; page++) {
      const opts = { limit: 1000 }
      if (before) opts.before = before
      const res = (await rpc("getSignaturesForAddress", [address, opts], [url])) ?? []
      out.push(...res)
      if (res.length < 1000) break
      before = res[res.length - 1].signature
      if (page === 19) return { sigs: out, complete: false, rpc: url, emptyOn }
    }
    if (out.length > 0) return { sigs: out, complete: true, rpc: url, emptyOn }
    emptyOn.push(url)
  }
  return { sigs: [], complete: false, rpc: null, emptyOn }
}

function classify(tx, wallet) {
  const logs = tx?.meta?.logMessages ?? []
  const keys = tx?.transaction?.message?.accountKeys ?? []
  const feePayer = keys[0]?.pubkey ?? keys[0] ?? null
  const signers = keys.filter((k) => k && k.signer).map((k) => k.pubkey)
  const ix = new Set()
  for (const l of logs) {
    const m = /^Program log: Instruction: (\w+)/.exec(l)
    if (m) ix.add(m[1])
  }
  return {
    feePayer,
    walletSigned: signers.includes(wallet),
    create: ix.has("CreateV2") || ix.has("Create") || ix.has("CreateV1"),
    transfer: ix.has("TransferV1") || ix.has("Transfer") || ix.has("TransferChecked"),
    ix: [...ix].slice(0, 6),
    err: tx?.meta?.err != null,
  }
}

// One sampled transaction: its classification, or { fetchError } when no node would serve it.
async function readTx(signature, wallet) {
  try {
    // A null transaction is a node that would not serve it, not an absent one (the
    // signature came from a listing): ask the next node, and count a miss on every
    // node as a fetch error rather than dropping it from the sample (12-22).
    let tx = null
    for (const url of RPCS) {
      tx = await rpc("getTransaction", [signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }], [url])
      if (tx) break
    }
    return tx ? classify(tx, wallet) : { fetchError: "null transaction on every node" }
  } catch (e) {
    return { fetchError: e instanceof Error ? e.message.slice(0, 120) : String(e) }
  }
}

// `sample` is a parameter (2026-12-23) so candy-wallet-auto-review.mjs can read more transactions than a
// hand trace does; the default is unchanged.
export async function trace(wallet, sample = SAMPLE) {
  const { sigs, complete, rpc: rpcUsed, emptyOn } = await allSignatures(wallet)
  const times = sigs.map((s) => s.blockTime).filter(Boolean)
  // Sample evenly across the whole history, oldest included.
  const pick = []
  const n = Math.min(sample, sigs.length)
  for (let i = 0; i < n; i++) pick.push(sigs[Math.floor((i * (sigs.length - 1)) / Math.max(1, n - 1))])
  const rows = []
  for (const s of pick) {
    rows.push(await readTx(s.signature, wallet))
    await sleep(PACE_MS)
  }
  // 2026-12-23: one more try, after a pause, for a transaction no node served. Two control runs that day read 48
  // transactions for each of 19 wallets and 3 wallets came back with exactly one unreadable (47 of 48), which is
  // enough for candy-wallet-auto-review.mjs to leave a plain collector flagged until its next run. A miss on the
  // second try is still counted as a fetch error, never dropped from the sample.
  let retried = 0
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i].fetchError) continue
    await sleep(PACE_MS * 16)
    retried++
    rows[i] = await readTx(pick[i].signature, wallet)
  }
  const ok = rows.filter((r) => !r.fetchError)
  const feePayers = {}
  for (const r of ok) feePayers[r.feePayer] = (feePayers[r.feePayer] ?? 0) + 1
  const ixCounts = {}
  for (const r of ok) for (const i of r.ix) ixCounts[i] = (ixCounts[i] ?? 0) + 1
  return {
    wallet,
    signatures: sigs.length,
    listing_complete: complete,
    listing_rpc: rpcUsed,
    empty_on: emptyOn,
    first_pt: times.length ? new Date(Math.min(...times) * 1000).toLocaleString("en-US", { timeZone: "America/Los_Angeles" }) : null,
    last_pt: times.length ? new Date(Math.max(...times) * 1000).toLocaleString("en-US", { timeZone: "America/Los_Angeles" }) : null,
    span_min: times.length ? Math.round((Math.max(...times) - Math.min(...times)) / 60) : null,
    sampled: ok.length,
    fetch_errors: rows.length - ok.length,
    fetch_retried: retried,
    create_txs: ok.filter((r) => r.create).length,
    transfer_txs: ok.filter((r) => r.transfer && !r.create).length,
    wallet_signed_txs: ok.filter((r) => r.walletSigned).length,
    fee_payers: feePayers,
    instructions: ixCounts,
  }
}

// Run only as a script: candy-wallet-auto-review.mjs imports trace() from this file (2026-12-23).
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  const wallets = process.argv.slice(2)
  if (wallets.length === 0) {
    console.error("usage: candy-wallet-origin-trace.mjs <wallet> [...]")
    process.exit(2)
  }
  const results = []
  for (const w of wallets) {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(w)) { console.error(`not a base58 address: ${w}`); process.exit(2) }
    try {
      const r = await trace(w)
      results.push(r)
      console.log(JSON.stringify(r))
    } catch (e) {
      const r = { wallet: w, error: e instanceof Error ? e.message : String(e) }
      results.push(r)
      console.log(JSON.stringify(r))
    }
  }
  console.log("\nwallet | sigs | first PT | span min | sampled | CreateV2 | Transfer | wallet signed | top fee payer")
  for (const r of results) {
    if (r.error) { console.log(`${r.wallet} | ERROR ${r.error}`); continue }
    const top = Object.entries(r.fee_payers).sort((a, b) => b[1] - a[1])[0]
    console.log(`${r.wallet} | ${r.signatures}${r.listing_complete ? "" : "+"} | ${r.first_pt} | ${r.span_min} | ${r.sampled} | ${r.create_txs} | ${r.transfer_txs} | ${r.wallet_signed_txs} | ${top ? `${top[0]} ×${top[1]}` : "-"}`)
  }
  if (results.some((r) => r.error)) process.exit(1)
}
