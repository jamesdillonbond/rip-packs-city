import { test } from "playwright/test"
import { assertHealthyPage, type PageCheck } from "./healthy-page"

// Rendered-DOM smoke over the PUBLIC (soft-launch un-gated) surfaces. Runs
// against SMOKE_BASE_URL (default https://www.rippackscity.com) — the scheduled
// .github/workflows/e2e-smoke.yml job supplies it. This is a MONITOR, not a
// pull_request gate: it exercises the deployed site, catching the
// "200-but-broken-DOM" class the API smoke gate structurally can't see.
//
// Only enumerate pages that are public per proxy.ts (the 5 published Flow
// collections' read tabs, the /insights hub + every un-flagged board,
// and the marketing home). Personalized/gated routes are intentionally omitted.

const PAGES: PageCheck[] = [
  { path: "/", name: "marketing home", expectText: /Rip Packs City|collectibles|Flow/i },

  // Per-collection read tabs. Each collection is enumerated across the tabs its
  // registry entry lists (market is not on UFC; sets is not on Pinnacle), so the
  // monitor exercises each collection's DISTINCT data plumbing — Disney Pinnacle
  // in particular runs on a separate table/data plane (pinnacle_editions /
  // pinnacle_fmv_history) that the shared [collection] route does not touch, so
  // its tabs must be probed on their own.
  { path: "/nba-top-shot/overview", name: "top shot · overview" },
  { path: "/nba-top-shot/collection", name: "top shot · collection" },
  { path: "/nba-top-shot/market", name: "top shot · market" },
  { path: "/nba-top-shot/sniper", name: "top shot · sniper" },
  { path: "/nba-top-shot/sets", name: "top shot · sets" },
  { path: "/nba-top-shot/analytics", name: "top shot · analytics" },

  { path: "/nfl-all-day/overview", name: "all day · overview" },
  { path: "/nfl-all-day/market", name: "all day · market" },
  { path: "/nfl-all-day/sniper", name: "all day · sniper" },
  { path: "/nfl-all-day/analytics", name: "all day · analytics" },

  { path: "/laliga-golazos/overview", name: "golazos · overview" },
  { path: "/laliga-golazos/market", name: "golazos · market" },
  { path: "/laliga-golazos/sniper", name: "golazos · sniper" },
  { path: "/laliga-golazos/analytics", name: "golazos · analytics" },

  { path: "/disney-pinnacle/overview", name: "pinnacle · overview" },
  { path: "/disney-pinnacle/market", name: "pinnacle · market" },
  { path: "/disney-pinnacle/sniper", name: "pinnacle · sniper" },
  { path: "/disney-pinnacle/analytics", name: "pinnacle · analytics" },

  { path: "/ufc/overview", name: "ufc · overview" },
  { path: "/ufc/sniper", name: "ufc · sniper" },
  { path: "/ufc/sets", name: "ufc · sets" },
  { path: "/ufc/analytics", name: "ufc · analytics" },

  // 2026-12-25: the four collections added after this block was written had no tab
  // row at all, and that is where the heading count (12-25) found its first live
  // fault: /candy-mlb/browse shipped 12-24 with two <h1>. Signed-out tabs only.
  { path: "/panini-blockchain/overview", name: "panini · overview" },
  { path: "/panini-blockchain/market", name: "panini · market" },
  { path: "/panini-blockchain/challenges", name: "panini · challenges and crafting", expectText: /Panini Challenges/i },

  { path: "/candy-mlb/overview", name: "candy · overview" },
  { path: "/candy-mlb/market", name: "candy · market" },
  { path: "/candy-mlb/browse", name: "candy · browse", expectText: /Every Candy collection/i },

  { path: "/mfl/overview", name: "mfl · overview" },
  { path: "/mfl/market", name: "mfl · market" },

  { path: "/ballerz/overview", name: "ballerz · overview" },
  { path: "/ballerz/market", name: "ballerz · market" },
  { path: "/ballerz/teams", name: "ballerz · teams" },
  { path: "/ballerz/traits", name: "ballerz · traits" },

  // 2026-12-25: the rest of the registry. A tab count showed 30 signed-out tabs no row
  // opened (Packs on every collection, the Binder everywhere but Top Shot, most of
  // Panini). All 30 were read at 1280 and 390 px before being listed: one <h1> each,
  // no overflow, no failure copy. From here the list is checked against the registry
  // by __tests__/e2e-smoke-covers-every-collection-tab.test.ts, so a tab added to
  // lib/collections.ts without a row here fails CI.
  { path: "/nba-top-shot/packs", name: "top shot · packs" },
  { path: "/nba-top-shot/pack-sniper", name: "top shot · pack sniper" },
  { path: "/nba-top-shot/play", name: "top shot · play" },
  { path: "/nba-top-shot/challenges", name: "top shot · challenges" },
  { path: "/nba-top-shot/hot-floors", name: "top shot · hot floors" },

  { path: "/nfl-all-day/collection", name: "all day · collection" },
  { path: "/nfl-all-day/packs", name: "all day · packs" },
  { path: "/nfl-all-day/pack-sniper", name: "all day · pack sniper" },
  { path: "/nfl-all-day/sets", name: "all day · sets" },
  { path: "/nfl-all-day/hot-floors", name: "all day · hot floors" },

  { path: "/laliga-golazos/collection", name: "golazos · collection" },
  { path: "/laliga-golazos/packs", name: "golazos · packs" },
  { path: "/laliga-golazos/sets", name: "golazos · sets" },

  { path: "/disney-pinnacle/collection", name: "pinnacle · collection" },
  { path: "/disney-pinnacle/packs", name: "pinnacle · packs" },
  { path: "/disney-pinnacle/sets", name: "pinnacle · sets" },
  { path: "/disney-pinnacle/hot-floors", name: "pinnacle · hot floors" },

  { path: "/ufc/collection", name: "ufc · collection" },

  { path: "/panini-blockchain/collection", name: "panini · collection" },
  { path: "/panini-blockchain/packs", name: "panini · packs" },
  { path: "/panini-blockchain/sets", name: "panini · sets" },
  { path: "/panini-blockchain/sniper", name: "panini · sniper" },
  { path: "/panini-blockchain/analytics", name: "panini · analytics" },
  { path: "/panini-blockchain/hot-floors", name: "panini · hot floors" },

  { path: "/candy-mlb/collection", name: "candy · collection" },
  { path: "/candy-mlb/packs", name: "candy · packs" },
  { path: "/candy-mlb/sets", name: "candy · sets" },
  { path: "/candy-mlb/analytics", name: "candy · analytics" },

  // The item Binder before a lookup is one sentence and a wallet form: 105 chars of
  // <main> on MFL and 92 on Ballerz (measured 12-25), under the 120 floor. The page is
  // whole, so the floor is lowered and the sentence itself is required instead.
  { path: "/mfl/collection", name: "mfl · collection", mainMinChars: 60, expectText: /Enter a Flow wallet/i },
  { path: "/ballerz/collection", name: "ballerz · collection", mainMinChars: 60, expectText: /Enter a Flow wallet/i },

  // Public /insights boards — the set is DERIVED, not curated: proxy.ts opens
  // `/insights/*` to anon, minus `panini-*` / `candy-*` while their launch flags
  // are off. ⚠ BOTH FLAGS ARE `true` IN lib/launch-flags.ts (checked 2026-08-17),
  // so those two boards ARE public and are listed here. The previous version of
  // this comment said they were "deliberately omitted... until its flag stays
  // flipped" — that had been stale since the launches, and it is exactly how two
  // live public boards sat outside the only monitor that can see them.
  //
  // ⚠ THIS LIST WAS 5 BOARDS OUT OF 30 UNTIL 2026-08-17, AND THE TWO INCIDENTS
  // THIS MONITOR EXISTS FOR BOTH LANDED ON BOARDS. `/insights/first-mint` threw
  // React #418 on every load for an unknown period, and `/insights/top-sales`
  // threw it intermittently — this file's own console assertion is the ONLY
  // detector for that class (vitest renders both sides in one UTC process, so it
  // is unreachable there by construction), and neither page was in the sweep.
  // The same 25 boards are also where the "a slow prerender fails the whole
  // production build" class lives. Coverage of the class was 1-in-6.
  //
  // ⚠ THE 23 ADDED HERE WERE NOT PROBED FIRST — the sandbox that added them has
  // no egress to production (the agent proxy rejects the connect), so the first
  // scheduled run is their validation. Stated rather than implied, because this
  // file's other big comment is about a cry-wolf entry: if one of these fails,
  // TRIAGE IT, do not delete the line. These are unconditionally public, so a
  // failure here is a true positive — unlike the /analytics case below, which
  // was structurally red forever because those routes 302 to /login.
  //
  // __tests__/e2e-smoke-covers-public-insights-boards.test.ts keeps this list
  // complete by DERIVING the population from app/insights/* + proxy.ts, so the
  // next board cannot ship outside the monitor the way these 23 did.
  { path: "/insights", name: "insights hub" },
  { path: "/insights/top-sales", name: "insights · top sales" },
  { path: "/insights/deals", name: "insights · deals" },
  { path: "/insights/market", name: "insights · market" },
  { path: "/insights/squeeze", name: "insights · squeeze" },
  { path: "/insights/set-completers", name: "insights · set completers" },
  { path: "/insights/market-cap", name: "insights · market cap" },
  { path: "/insights/account-value", name: "insights · account value" },
  { path: "/insights/allday-pack-market", name: "insights · all day pack market" },
  { path: "/insights/allday-pack-reality", name: "insights · all day pack reality" },
  { path: "/insights/allday-scarcity", name: "insights · all day scarcity" },
  { path: "/insights/allday-squeeze", name: "insights · all day squeeze" },
  { path: "/insights/allday-set-squeeze", name: "insights · all day set squeeze" },
  { path: "/insights/allday-market", name: "insights · all day market index" },
  { path: "/insights/allday-serial-premiums", name: "insights · all day serial premiums" },
  { path: "/insights/allday-version-premiums", name: "insights · all day version premiums" },
  { path: "/insights/allday-big-weeks", name: "insights · all day big weeks" },
  { path: "/insights/allday-playoff-race", name: "insights · all day playoff race" },
  { path: "/insights/cross-collection", name: "insights · cross collection" },
  { path: "/insights/first-mint", name: "insights · first mint" },
  { path: "/insights/market-pulse", name: "insights · market pulse" },
  { path: "/insights/drops", name: "insights · pack drops this week" },
  { path: "/insights/new-collectors", name: "insights · new collectors" },
  { path: "/insights/whales", name: "insights · whale watch" },
  { path: "/insights/pulls", name: "insights · pulls" },
  { path: "/sealed", name: "sealed · market vs msrp" },
  { path: "/insights/offer-spread", name: "insights · offer spread" },
  { path: "/insights/pack-drops", name: "insights · pack drops" },
  { path: "/insights/pack-reality", name: "insights · pack reality" },
  { path: "/insights/pack-sniper", name: "insights · pack sniper" },
  { path: "/insights/parallel-premiums", name: "insights · parallel premiums" },
  { path: "/insights/autographs", name: "insights · autographs" },
  { path: "/insights/trade-in", name: "insights · trade-in" },
  { path: "/insights/trade-in-auctions", name: "insights · trade-in auctions" },
  { path: "/insights/topshot-rewards-store", name: "insights · top shot rewards store" },
  { path: "/insights/trade-in-or-sell", name: "insights · trade in or sell" },
  { path: "/insights/big-nights", name: "insights · big nights" },
  // 2026-12-14: on-chain Courtyard pull returns (public since GACHA_ONCHAIN_PUBLIC flipped 12-14). The required
  // not-affiliated line renders on every state, so a blank shell fails here.
  { path: "/insights/gacha", name: "insights · gacha", expectText: /not affiliated with, endorsed by or sponsored by Courtyard/ },
  // 2026-11-16: public at the proxy (exact path); the form renders without a read, so a broken
  // client bundle or layout shows here before any compare is run.
  { path: "/trades/compare", name: "trades · compare collections", expectText: /Compare collections/i },
  { path: "/insights/pinnacle-scarcity", name: "insights · pinnacle scarcity" },
  { path: "/insights/pinnacle-pack-reality", name: "insights · pinnacle pack reality" },
  { path: "/insights/pinnacle-market", name: "insights · pinnacle market index" },
  { path: "/insights/pinnacle-serial-premiums", name: "insights · pinnacle serial premiums" },
  { path: "/insights/pinnacle-squeeze", name: "insights · pinnacle squeeze" },
  { path: "/insights/pinnacle-set-locks", name: "insights · pinnacle set locks", expectText: /Before you lock/i },
  { path: "/insights/pinnacle-burns", name: "insights · pinnacle burns", expectText: /destroyed since December 10/i },
  { path: "/insights/mfl-player-prices", name: "insights · mfl player prices", expectText: /Just pulled against everyone else/i },
  { path: "/insights/candy-serial-premiums", name: "insights · candy serial premiums" },
  { path: "/insights/candy-squeeze", name: "insights · candy squeeze" },
  { path: "/insights/candy-set-completers", name: "insights · candy set completers" },
  { path: "/insights/rookie-board", name: "insights · rookie board" },
  { path: "/insights/rookies", name: "insights · rookies" },
  { path: "/insights/serial-premiums", name: "insights · serial premiums" },
  { path: "/insights/set-squeeze", name: "insights · set squeeze" },
  { path: "/insights/squeeze-check", name: "insights · squeeze check" },
  { path: "/insights/tc-report", name: "insights · tc report" },
  { path: "/insights/topshot-pack-market", name: "insights · top shot pack market" },
  { path: "/insights/trophies", name: "insights · trophies" },
  { path: "/insights/underpriced-serials", name: "insights · underpriced serials" },
  { path: "/insights/panini-squeeze", name: "insights · panini squeeze" },
  { path: "/insights/panini-premiums", name: "insights · panini premiums" },
  { path: "/insights/panini-set-completers", name: "insights · panini set completers" },
  { path: "/insights/panini-new-collectors", name: "insights · panini new collectors" },
  { path: "/insights/panini-top-of-market", name: "insights · panini top of market" },
  { path: "/insights/candy-mlb", name: "insights · candy mlb" },

  // ⚠ DO NOT ADD the top-level /analytics dashboards here (2026-08-02).
  // /analytics, /analytics/sales, /analytics/fmv and /analytics/loans were
  // listed as public and made this monitor RED on every run from the day it was
  // created (4/4 failures, "rendered only 0 chars"). They are NOT public:
  // proxy.ts gates them explicitly — see its own comment, "the in-app feature
  // pages (/collection, /sniper, /sets, /market, /packs, /analytics) stay behind
  // the funnel". What IS un-gated is (a) the /api/analytics API subtree and
  // (b) the PER-COLLECTION tab /{slug}/analytics — both already covered above.
  // Anonymous, those four 302 to /login, which the browser follows to a
  // client-rendered shell with an empty server body, hence 0 chars.
  //
  // This is the documented anon-audit trap: a plain fetch follows the redirect
  // and reports HTTP 200 with the ~21,350-byte /login body, so the route looks
  // fine to any status-only check. Verified live 2026-08-02: /analytics and
  // /analytics/sales both return exactly 21,350 bytes (the /login page), while
  // a genuinely public board (/insights/serial-premiums) returns 215,431.
  //
  // A gate that cries wolf gets ignored — and this is the ONLY gate that catches
  // the 200-but-broken-DOM class. To cover these pages, the spec needs an
  // authenticated browser context, not another entry in this public list.

  // /pricing REMOVED 2026-09-25: it redirects home (no paid tier is mentioned
  // anywhere until 100 WAU), so it has no DOM of its own to smoke.

  // ── Marketing / legal / blog, added 2026-08-20 ─────────────────────────────
  //
  // These were the LAST gap in the monitor, and the derivation that found them
  // is worth keeping: the existing completeness guard walks `app/insights/*`, so
  // everything outside /insights was outside it BY CONSTRUCTION — the repo's own
  // "ask what a passing guard is structurally silent about" rule.
  //
  // ⚠ THE POPULATION IS THE SITEMAP, NOT `isPublicPath`. Sweeping the app tree
  // with isPublicPath surfaces 24 unlisted public paths, 12 of them `/admin/**`
  // — public only in the sense that proxy.ts does not redirect them, because
  // each admin page enforces its own RPC_ADMIN_TOKEN bearer check and shows an
  // anonymous visitor nothing. Demanding those be smoke-tested anonymously would
  // rebuild the /analytics cry-wolf failure documented above, on 12 pages.
  // Sitemap membership is a stronger and correcter claim: it is this repo
  // telling Google the page renders content to an anonymous crawler. Every path
  // below is in lib/sitemap-data.ts's STATIC_SITEMAP_PAGES, and
  // __tests__/e2e-smoke-covers-sitemap-static-pages.test.ts now holds the two
  // lists together so the next sitemap addition cannot ship outside the monitor.
  //
  // ⚠ NOT PROBED FIRST, same as the 23 boards above and for the same reason —
  // the sandbox that added them has no egress to production (the agent proxy
  // answers 403 to CONNECT for www.rippackscity.com; measured, not assumed). The
  // first scheduled run is their validation. If one fails, TRIAGE IT: these are
  // pages already advertised to Googlebot, so a failure here is a true positive.
  { path: "/about", name: "about" },
  { path: "/help", name: "help" },
  { path: "/help/new-to-collecting", name: "beginner's guide" },
  // 2026-10-25: /analytics is anon-public and its hub / API / methodology pages are in
  // the sitemap. Probed from the cloud sandbox before adding (after the deploy).
  { path: "/analytics", name: "analytics hub" },
  { path: "/analytics/api", name: "analytics · public FMV API" },
  { path: "/analytics/methodology", name: "analytics · methodology" },
  { path: "/sniper", name: "sniper hub" },
  { path: "/market", name: "market hub" },
  { path: "/privacy", name: "privacy policy" },
  { path: "/terms", name: "terms of service" },
  { path: "/legal/fmv-methodology", name: "legal · fmv methodology" },
  { path: "/blog", name: "blog index" },
  { path: "/blog/permanent-moments-ipfs", name: "blog · permanent moments" },
  { path: "/blog/pinnacle-star-wars-day-2026", name: "blog · pinnacle star wars day" },
  { path: "/blog/premium-chance-hit-vs-chance-hit", name: "blog · premium chance hit" },
  // /nba/fast-break REMOVED 2026-10-24: parked since launch — its layout.tsx
  // redirect("/")s every visitor, so this entry was smoke-testing the HOME page
  // under the name "fast break optimizer" (and the sitemap dropped it 09-24 for
  // the same reason). Re-add it in the commit that removes that redirect.
  // 2026-09-25: the team-hub directory — in the sitemap from the same commit.
  { path: "/teams", name: "team hubs directory" },
  // 2026-11-26: the coverage map — every league and brand, and where its cards live.
  { path: "/leagues", name: "leagues and brands map" },
  // 2026-11-27: a league page of each publisher. Every Panini league page rendered "Couldn't load this
  // page" for hours behind an HTTP 200 (a read over its deadline, kept by ISR); expectText is the heading
  // only a successful read renders, so that state reds here.
  { path: "/panini-blockchain/property/nba", name: "Panini league page", expectText: /Panini NBA cards/i },
  // 2026-12-24: the products gallery. "Prizm Basketball" is a tile title, so it shows only when the list was read.
  { path: "/panini-blockchain/product", name: "Panini products gallery", expectText: /Prizm Basketball/i },
  // 2026-12-24: one line across leagues. The heading shows only when the catalogue was read.
  { path: "/panini-blockchain/line/prizm", name: "Panini line page", expectText: /Panini Prizm cards/i },
  { path: "/candy-mlb/property/dc", name: "Candy brand page", expectText: /Candy DC cards/i },
  // 2026-10-22: a player hub (not in the sitemap — reached from search and the
  // per-collection player pages). Lillard is the case it was built for: Top
  // Shot + Panini on one page.
  { path: "/players/damian-lillard", name: "player hub" },
]

for (const p of PAGES) {
  test(`smoke: ${p.name} [${p.path}]`, async ({ page }) => {
    await assertHealthyPage(page, p)
  })
}
