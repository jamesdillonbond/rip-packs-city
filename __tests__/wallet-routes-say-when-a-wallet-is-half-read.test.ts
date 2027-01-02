// 2027-01-01. Twice in two days a collector posted a wallet's first seconds on X as RPC's answer: @TopShotHotShot1 (a $0
// binder), then @JCRLA77 (a $25.38 share card on a $4,228 wallet). Each fix covered the page in the screenshot, while the
// same defect stood on the Top Collector Report, squeeze check, Sets, Analytics, team checklists, challenges, trade-in
// boards and the signed-in dashboard.
//
// So this walks every API route that takes a wallet and makes somebody DECIDE: the page mounts WalletReadNote, the
// binder's or share card's own follower covers it, or the answer is not a count of what RPC has stored, and why.
import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, sep } from "node:path"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

const ROOT = join(__dirname, "..")
const read = (p: string) => readFileSync(join(ROOT, p), "utf8")

function routes(dir = "app/api"): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((n) => {
    const p = `${dir}/${n}`
    return statSync(join(ROOT, p)).isDirectory() ? routes(p) : n === "route.ts" ? [p] : []
  })
}
const TAKES_WALLET = /\bget\(\s*["'](?:wallet|address)["']\s*\)/
const found = routes()
  .filter((p) => TAKES_WALLET.test(stripComments(read(p))))
  .map((p) => p.split(sep).join("/").slice("app/api/".length, -"/route.ts".length))
  .sort()

const BINDER = "app/(collections)/[collection]/collection/CollectionTabClient.tsx"
const SETS = "app/(collections)/[collection]/sets/CollectionSetsClient.tsx"
const ANALYTICS = "app/(collections)/[collection]/analytics/CollectionAnalyticsClient.tsx"
const TEAM = "components/entity/TeamChecklist.tsx"

/** route → the files that show its numbers, each of which mounts WalletReadNote. */
const NOTE: Record<string, string[]> = {
  "public/insights/tc-report": ["app/insights/tc-report/page.tsx"],
  "public/insights/squeeze-check": ["app/insights/squeeze-check/page.tsx"],
  "public/insights/trade-in": ["app/insights/trade-in/TradeInBoardClient.tsx"],
  "public/insights/trade-in-or-sell": ["app/insights/trade-in-or-sell/TradeInOrSellClient.tsx"],
  "public/insights/trade-in-auctions": ["app/insights/trade-in-auctions/TradeInAuctionsClient.tsx"],
  "public/insights/allday-big-weeks/roster": ["app/insights/allday-big-weeks/BigWeeksClient.tsx"],
  "public/insights/pinnacle-spares": ["components/pinnacle/PinnacleSpares.tsx"],
  "public/insights/pinnacle-set-locks": ["components/pinnacle/PinnacleSetLocksBoard.tsx"],
  "entity/pinnacle-character-checklist": ["components/pinnacle/PinnacleCharacterChecklist.tsx"],
  "entity/team-checklist": [TEAM],
  "entity/team-checklist-progress": [TEAM],
  "entity/team-checklist-full-editions": [TEAM],
  "topshot/challenges": ["components/challenges/ChallengesBoard.tsx"],
  "topshot/challenge-plan": ["components/challenges/ChallengesBoard.tsx"],
  sets: [SETS],
  "sets-db": [SETS],
  "allday-set-progress": [SETS],
  "ufc-set-progress": [SETS],
  "pinnacle-set-progress": [SETS],
  analytics: [ANALYTICS],
  "marketplace-breakdown": [ANALYTICS],
  "wallet-hold-time": [ANALYTICS],
}
/** route → [its file, what in that file tells a part from the whole]. */
const OWN: Record<string, [string, string]> = {
  "collection-snapshot": ["app/api/collection-snapshot/route.ts", "unfinishedCollections("],
  "public/wallet-intel": ["app/api/public/wallet-intel/route.ts", "readFinishedReads("],
  "public/queue-wallet": ["app/api/public/queue-wallet/route.ts", "readUnfinished("],
  "wallet-summary": ["app/api/wallet-summary/route.ts", "isFirstReadInProgress("],
  "collection-moments": [BINDER, "followFirstRead("],
  // Panels on a team page that hosts the note; they re-read when it says more has landed.
  "entity/team-series-checklists": ["components/entity/TeamSeriesChecklists.tsx", "useWalletReadTick("],
  "entity/team-sets": ["components/entity/TeamSets.tsx", "useWalletReadTick("],
}
const OWNER = "the signed-in owner's own saved wallet; the dashboard's note says when it is part-read"
const CANDY = "Candy (Solana): no Flow read record; the binder reads the wallet live, and no answer is stored past a minute"
const NO_PAGE = "no page calls it"
const JOB = "token-gated job"
/** route → why "some of it is not read yet" cannot make its answer false, or nobody sees it. */
const EXEMPT: Record<string, string> = {
  "acquisition-stats": NO_PAGE, "allday-lock-refresh": NO_PAGE, "allday-sets": NO_PAGE, "wallet-cache": NO_PAGE,
  "wallet-preflight": NO_PAGE, "pinnacle-wallet": NO_PAGE, "topshot/set-plan": NO_PAGE,
  "bulk-classify": JOB, "classify-unknowns": JOB, "cache-refresh": JOB,
  "candy-collections-progress": CANDY, "candy-pack-market": CANDY, "candy-sealed-packs": CANDY, "candy-set-progress": CANDY,
  "cost-basis": OWNER, "pin-list": OWNER, portfolio: OWNER, "portfolio-export": OWNER, "wallet-cost-basis": OWNER,
  "profile/portfolio-history": OWNER, "wallet/arrivals": OWNER, "wallet/pack-history": OWNER, "wallet/pack-lifecycle": OWNER,
  "wallet/pack-summary": OWNER, "wallet/sold-pack-outcomes": OWNER, "wallet/transaction-history": OWNER,
  "admin/storage-fix": "admin tool: account storage, not holdings",
  "profile/followed-wallets": "follow state, not holdings",
  "entity/edition": "`address`-free edition history; the wallet only picks out that wallet's own trades",
  market: "listings; the wallet only marks the ones it owns",
  "owned-flow-ids": "marks owned listings on Sniper; a missing mark claims nothing",
  "wallet/edition-counts": "marks owned editions on Sniper, Market and grids; a missing mark claims nothing",
  "public/wallet-collections": "says 'has items in X', never 'has nothing else'",
  "flow-items/holdings": "MFL and Ballerz: read from the chain on each request",
  "ufc/aptos-holdings": "Aptos: read from its indexer on each request",
  "public/wallet-packs": "sealed packs: their own source, not the Moment cache",
  "wallet-packs": "sealed packs: read live",
  "wallet-offers": "on-chain offers made, not holdings",
  "wallet-sales-history": "sales, not holdings",
}

describe("a route that takes a wallet says what a half-read wallet looks like", () => {
  it("every one has been decided, once, and none of the decisions is for a route that is gone", () => {
    expect(found.length).toBeGreaterThan(50)
    const decided = [...Object.keys(NOTE), ...Object.keys(OWN), ...Object.keys(EXEMPT)].sort()
    expect(new Set(decided).size).toBe(decided.length)
    // A new name here counts a wallet somewhere: mount components/wallet/WalletReadNote.tsx above its numbers, or say why not.
    expect(found.filter((r) => !decided.includes(r))).toEqual([])
    // entity/* and challenges read the param through a helper, so they are listed without matching the pattern.
    const gone = decided.filter((r) => !found.includes(r) && !routes().includes(`app/api/${r}/route.ts`))
    expect(gone).toEqual([])
  })

  it("each page that shows those numbers mounts the note, wired to re-read them", () => {
    for (const [route, hosts] of Object.entries(NOTE)) {
      for (const host of hosts) {
        const src = stripComments(read(host))
        expect(src, `${host} (${route})`).toMatch(/<WalletReadNote[\s\S]{0,400}?onChange=/)
      }
    }
  })

  // 2027-01-01: mounted with the numbers, the note asked only once they were on screen, so they stood alone for a second.
  it("a page that mounts the note WITH its numbers asks as it starts fetching them; the rest mount it before them", () => {
    const ASKS_IN: Record<string, string> = { "app/insights/allday-big-weeks/BigWeeksClient.tsx": "app/insights/allday-big-weeks/useWeekRoster.ts" }
    const MOUNTED_FIRST = ["components/pinnacle/PinnacleSpares.tsx", "components/pinnacle/PinnacleSetLocksBoard.tsx", "components/pinnacle/PinnacleCharacterChecklist.tsx"]
    const hosts = [...new Set([...Object.values(NOTE).flat(), BINDER])]
    for (const host of hosts.filter((h) => !MOUNTED_FIRST.includes(h))) {
      expect(stripComments(read(ASKS_IN[host] ?? host)), host).toMatch(/\baskWalletRead\(/)
    }
    for (const host of MOUNTED_FIRST) expect(stripComments(read(host)), host).toMatch(/\{wallet \? <WalletReadNote/)
  })

  it("the dashboard, which is fed by saved totals rather than a wallet param, mounts it too", () => {
    const src = stripComments(read("app/dashboard/DashboardClient.tsx"))
    expect(src).toMatch(/<WalletReadNote[\s\S]{0,400}?onChange=/)
    expect(src).toMatch(/const statsPending = \(indexing \|\| stillReading\)/)
  })

  it("no page sends a collector elsewhere to get a wallet read, then asks them back: FirstWalletRead starts it there", () => {
    const pages = (dir: string): string[] =>
      readdirSync(join(ROOT, dir)).flatMap((n) => {
        const p = `${dir}/${n}`
        return statSync(join(ROOT, p)).isDirectory() ? pages(p) : n.endsWith(".tsx") ? [p] : []
      })
    const all = [...pages("app"), ...pages("components")]
    expect(all.length).toBeGreaterThan(300)
    // Transaction history reads SAVED wallets: saving one is what it needs, not a read.
    const errand = all.filter((p) => /then come back/.test(stripComments(read(p)))).filter((p) => !p.endsWith("history/TransactionHistoryClient.tsx"))
    expect(errand).toEqual([])
    for (const p of [SETS, "app/insights/allday-big-weeks/BigWeeksClient.tsx", "app/insights/trade-in-or-sell/TradeInOrSellClient.tsx", "components/pinnacle/PinnacleCharacterChecklist.tsx", "app/trades/[code]/TradeRoomClient.tsx"])
      expect(stripComments(read(p)), p).toContain("<FirstWalletRead")
  })

  it("the ones with their own answer still have it", () => {
    for (const [route, [file, token]] of Object.entries(OWN)) expect(stripComments(read(file)), route).toContain(token)
  })

  it("a Candy answer about a wallet is not stored long enough to outlive the Binder's live read of it", () => {
    for (const r of ["candy-collections-progress", "candy-set-progress", "candy-sealed-packs"]) {
      const ages = [...stripComments(read(`app/api/${r}/route.ts`)).matchAll(/(?:s-maxage|stale-while-revalidate)=(\d+)/g)].map((m) => Number(m[1]))
      expect(ages.length, r).toBe(2)
      expect(Math.max(...ages), r).toBeLessThanOrEqual(60)
    }
  })

  it("a set-progress answer counted part-way is never stored at the CDN", () => {
    for (const r of ["sets", "sets-db", "allday-set-progress", "ufc-set-progress", "pinnacle-set-progress"]) {
      const src = stripComments(read(`app/api/${r}/route.ts`))
      expect(src, r).toContain("setProgressCacheControl(")
      expect(src, r).not.toMatch(/"Cache-Control":\s*"public, s-maxage/)
    }
  })
})
