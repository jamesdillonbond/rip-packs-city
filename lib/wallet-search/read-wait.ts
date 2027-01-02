// How long a page waits for a wallet's read, shared by the two notes that wait (WalletReadNote, ShareStillReading).
//
// 2027-01-01: both gave up at 12.5 minutes and said "We couldn't finish reading NBA Top Shot for this wallet" while the
// read went on. A big wallet is read in passes of about 4 minutes, and Vercel refuses the fourth (HTTP 508), which then
// waits for /api/cron/wallet-backfill-resume, every 10 minutes. Measured over 73 h: 11,258 Moments took 10.4 minutes,
// 16,818 took 20.7 (14,340 in when the page gave up), 30,699 took 34.6.

const STAGES = [
  { polls: 30, ms: 5_000, says: "" }, // 2.5 min; a whole-account read took a median 41 s
  { polls: 40, ms: 15_000, says: "A big collection can take 10 minutes. " }, // to 12.5 min
  { polls: 35, ms: 60_000, says: "The biggest collections can take 45 minutes. " }, // to 47.5 min
] as const

export interface ReadWait {
  /** Until the next look. null = stop: the time is up. */
  ms: number | null
  says: string
  /** The last stage has just begun: re-read the numbers once, or they stand at the first minute's for most of an hour. */
  catchUp: boolean
}

/** After the nth look (1 = the first). */
export function readWait(looks: number): ReadWait {
  let before = 0
  for (const [i, s] of STAGES.entries()) {
    if (looks < before + s.polls) return { ms: s.ms, says: s.says, catchUp: i === STAGES.length - 1 && looks === before }
    before += s.polls
  }
  return { ms: null, says: "", catchUp: false }
}
