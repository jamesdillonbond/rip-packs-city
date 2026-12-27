// lib/media/ipfs-gateway-memory.ts
//
// Which gateway last served each IPFS CID, remembered per function instance (2026-12-26).
//
// WHY. /api/public/ipfs-media asked all four gateways for every image and stopped the three that lost.
// Measured over 12 hours of production lines (read about 4:50 PM PT 12-26): 3,164 of 3,190 served images
// came from ipfs.filebase.io, and a handful of FOLDER CIDs (BALLERZ art: one CID, thousands of files,
// each requested with `?f=`) carried nearly all of it. For such a folder the other three gateways cannot answer at all (403, 429 or a bot
// challenge, per the route's 11-29 note), so three of every four outbound requests were waste, and each
// stop of a request still in flight is what the runtime occasionally prints as the Error line
// "ipfs-media: another gateway answered first" (38 in those 12 hours; the route's own record names the
// stop as the emitter and has no reproduction of it).
//
// WHAT. The route remembers the winning gateway by CID. A later request for the same CID asks that gateway
// alone, and starts the others only when it says no or after HEDGE_DELAY_MS without an answer. A bare CID
// this instance has not seen is raced on all gateways exactly as before, so a first request is never
// slower. (A file inside a folder CID has a starting rule of its own in the route, FOLDER_FILE_GATEWAY;
// what is remembered here wins over it.)
//
// WHAT IT IS NOT. It does not fix the emitter. It removes the stops on the requests that ask one gateway;
// a first request for a bare CID still races. The `ok` line carries `asked=` so the share is countable.
//
// The memory is per instance and unshared by design: it is a hint, losing it costs one raced request.

/** How many CIDs one instance remembers. Folder CIDs in traffic number about ten; single-file CIDs are
 *  cached at the edge after one request and rarely return, so they only pass through. */
export const WINNER_MEMORY_MAX = 256

/**
 * How long the remembered gateway may stay silent before the others are started.
 *
 * Filebase answered the headers in 60 to 1,427 ms in the 12-26 samples (the slow end from regions far from
 * it: gru1, bom1, cpt1). A shorter wait would start, and then stop, the other three on most far-region
 * requests, which is the thing being removed. A gateway that says no does not wait at all.
 * The route's own 8 s headers deadline is unchanged and still covers the whole request.
 */
export const HEDGE_DELAY_MS = 1_500

const lastWinner = new Map<string, number>()

/** The index of the gateway that last served this CID, if this instance has one and it is still valid. */
export function preferredGatewayIndex(cid: string, gatewayCount: number): number | undefined {
  const i = lastWinner.get(cid)
  if (i === undefined) return undefined
  return Number.isInteger(i) && i >= 0 && i < gatewayCount ? i : undefined
}

/** Record the gateway that served this CID. The newest entry is kept; past the bound the oldest goes. */
export function rememberWinner(cid: string, index: number): void {
  lastWinner.delete(cid)
  lastWinner.set(cid, index)
  if (lastWinner.size > WINNER_MEMORY_MAX) {
    const oldest = lastWinner.keys().next().value
    if (oldest !== undefined) lastWinner.delete(oldest)
  }
}

/** Drop what is remembered for this CID (every gateway failed, so the hint is worth nothing). */
export function forgetWinner(cid: string): void {
  lastWinner.delete(cid)
}

/** Tests only: start from an instance that has seen nothing. */
export function resetWinnerMemory(): void {
  lastWinner.clear()
}

/** How many CIDs are remembered (tests, and the bound's own check). */
export function winnerMemorySize(): number {
  return lastWinner.size
}
