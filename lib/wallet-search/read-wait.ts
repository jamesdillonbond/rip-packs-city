// How long a page waits for a wallet's read, shared by the two notes that wait (WalletReadNote, ShareStillReading).
//
// 2027-01-01: both gave up at 12.5 minutes and said "We couldn't finish reading NBA Top Shot for this wallet" while the
// read went on. A big wallet is read in passes of about 4 minutes, and Vercel refuses the fourth (HTTP 508), which then
// waits for /api/cron/wallet-backfill-resume, every 10 minutes. Measured over 73 h: 11,258 Moments took 10.4 minutes,
// 16,818 took 20.7 (14,340 in when the page gave up), 30,699 took 34.6.

// The read record changes only when a collection is DONE, so a page waiting on it alone said "0 of 292 sets" four minutes
// into an 18,785-Moment read with thousands stored. `catchUp`: re-read the numbers every so many looks as well.
const STAGES = [
  { polls: 30, ms: 5_000, catchUp: 0, says: "" }, // 2.5 min; a whole-account read took a median 41 s
  { polls: 40, ms: 15_000, catchUp: 10, says: "A big collection can take 10 minutes. " }, // to 12.5 min
  { polls: 35, ms: 60_000, catchUp: 5, says: "The biggest collections can take 45 minutes. " }, // to 47.5 min
] as const

export interface ReadWait {
  /** Until the next look. null = stop: the time is up. */
  ms: number | null
  says: string
  /** Re-read the numbers now (every 2.5 minutes, then every 5), though no collection has finished. */
  catchUp: boolean
}

/** After the nth look (1 = the first). */
export function readWait(looks: number): ReadWait {
  let before = 0
  for (const s of STAGES) {
    if (looks < before + s.polls) return { ms: s.ms, says: s.says, catchUp: s.catchUp > 0 && (looks - before) % s.catchUp === 0 }
    before += s.polls
  }
  return { ms: null, says: "", catchUp: false }
}
