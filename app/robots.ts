// app/robots.ts
//
// Crawl directives. Mirrored to /robots.txt by Next.js. Spec source:
//   • allow root + every public route
//   • disallow API, _next, the auth callback, the profile editor, the
//     session-only login screen, and any URL containing user-scoped
//     query params (?wallet=, ?owner=, ?owner_key=) so Google doesn't
//     index a blizzard of duplicate per-user permutations of the same
//     page.
//
// When the production domain (rippackscity.com) is live, swap BASE_URL
// to point to it so the sitemap reference is correct.

import type { MetadataRoute } from 'next'

const BASE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://www.rippackscity.com'

// What every crawler may fetch inside the otherwise-refused /api/ and /_next/.
const CRAWL_ALLOW: string[] = [
  '/',
  '/_next/static/',
  '/_next/image',
  '/api/og/',
  '/api/public/ipfs-media/',
  '/api/public/ipfs-thumb/',
  '/api/public/arweave-thumb/',
  '/api/public/pinnacle-image/',
  '/api/public/team-logo',
  '/api/public/avatar-media',
]

// The wildcard group's Disallow list. The comments on each entry are the
// record of why it is there; read them before removing one.
const WILDCARD_DISALLOW: string[] = [
  '/api/',
  '/_next/',
  '/admin/',
  '/login',
  '/dashboard',       // authed dashboard — private surface
  // NOTE: no bare '/profile' here — robots Disallow is a prefix match,
  // so '/profile' would block '/profile/<username>' (the public
  // profile pages) too. Only the authed editor sub-routes are blocked.
  // The legacy '/profile' editor path 308s to /dashboard (already
  // disallowed), so it needs no separate rule.
  '/profile/edit',
  '/profile/settings',
  '/auth/',
  '/share/',          // share pages are user-scoped one-off renders
  // 2026-10-25: /analytics/** became anon-public. Its per-wallet loan
  // profiles are user-scoped like /share/ and read all zeros for any
  // wallet with no Flowty loans, so they stay out of the crawl. The
  // hub, its boards and /analytics/sets/* stay crawlable.
  '/analytics/wallets/',
  // user-scoped query-param permutations
  '/*?wallet=',
  '/*?owner=',
  '/*?owner_key=',
  '/*?address=',
  // 2026-12-13: Panini's collection and sets tabs are keyed by `?username=`, the same
  // per-user permutation as `?wallet=`, and were not covered. Public boards (Top Fans,
  // whale watch, collector links) link there and list the BIGGEST collectors, so a
  // crawler that follows them opens exactly the whales: 2:24-4:14 AM PT 12-13 it
  // drove ~20 /api/panini-collection reads past their 25 s budget (one whale is
  // ~28k random heap pages, 13 s on a quiet database), with 1 human Panini page
  // view in that window. Link-preview fetchers stay allowed (list below).
  '/*?username=',
  // 2026-10-21 (Search Console → Settings → Crawl stats, 90 d): of 128K
  // Googlebot requests only 32% were HTML. 45% (57.9K) were Next.js
  // RSC flight payloads — `<page>?_rsc=<hash>`, the client-navigation /
  // prefetch format, not a document — and 14% (18K) were the Vercel
  // Web Analytics beacon (`/15dcfe7049762b91/view`). Neither is
  // indexable, and every fetch spends crawl budget the ~13.8K
  // "Crawled/Discovered – not indexed" pages need.
  // ⭐ SAFE BECAUSE a page needs neither to RENDER — measured, not
  // assumed: 9 page types rendered under a Googlebot UA with every
  // `_rsc` and analytics request aborted are byte-identical in visible
  // text, links and URL to the open render, and that render made ZERO
  // `_rsc` requests (Next serves bots blocking HTML and does not
  // prefetch for them). Positive control: hovering/clicking the same
  // page in a normal browser produced 59. So these block only
  // Googlebot's STANDALONE re-crawls of those URLs. Users unaffected.
  // `_rsc` is appended with `?` or `&` depending on existing params,
  // hence both. The two hashed prefixes are this Vercel project's
  // Analytics (`15dcfe…`) and Speed Insights (`7485f3…`) script/beacon
  // paths, read from the served page; if Vercel rotates them the rule
  // goes inert, which is harmless.
  // Pinned: __tests__/robots-blocks-rsc-flight-and-analytics.test.ts.
  '/*?_rsc=',
  '/*&_rsc=',
  '/15dcfe7049762b91/',
  '/7485f3c010ece1f3/',
  // 2026-10-03 (Search Console): `Disallow: /panini-blockchain/` REMOVED.
  // It was added 2026-04-26 as "unpublished collection" and never
  // revisited when Panini was PUBLISHED on 2026-09-25 (ledger, #64) and
  // its ~16.7K edition/player/set URLs entered the sitemap on 09-27.
  // GSC read 10-03: 1,472 URLs "Blocked by robots.txt" and climbing —
  // every one a sitemap-submitted, `index, follow`, self-canonical 200.
  // A published collection's pages are never listed here; the guard is
  // `__tests__/robots-never-blocks-a-published-collection.test.ts`,
  // which bans ANY published registry slug at zero (so the next
  // collection to flip `published` cannot repeat this).
]

// The entries of WILDCARD_DISALLOW that link-preview fetchers are let through
// (see the second rule group in robots()). Two kinds:
//   - user-scoped URLs, refused above only to keep per-user permutations out of
//     a search index;
//   - `/login` and `/dashboard`, which are where a shared link to a signed-in
//     page ends up. proxy.ts answers a signed-out request for a trade room
//     (`/trades/<code>`, the "Copy invite link" target) with a redirect to
//     `/login?next=...`, and sends a preview fetcher asking for
//     `/dashboard?...&challenge=<slug>` to the public challenge board
//     (lib/routing/link-preview-bot.ts, 11-07). A fetcher that obeys robots.txt
//     never got as far as either redirect.
// robots.txt is not access control: a fetcher let through here receives exactly
// what any signed-out visitor receives.
// Every entry must also be in WILDCARD_DISALLOW; the test pins that, so a typo
// here cannot silently change nothing.
export const PREVIEW_FETCHERS_MAY_READ: string[] = [
  '/share/',
  '/analytics/wallets/',
  '/*?wallet=',
  '/*?owner=',
  '/*?owner_key=',
  '/*?address=',
  '/*?username=',
  '/login',
  '/dashboard',
]

// The fetchers that build the card shown when a link is pasted. Names are the
// product tokens each platform documents for its robots.txt group.
export const LINK_PREVIEW_AGENTS: string[] = [
  'Twitterbot',
  'facebookexternalhit',
  'Facebot',
  'LinkedInBot',
  'Slackbot',
  'Slackbot-LinkExpanding',
  'Discordbot',
  'TelegramBot',
  'WhatsApp',
  'redditbot',
  'Pinterestbot',
  'Iframely',
  'Embedly',
]

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        // 2026-09-06 (Search Console): `/_next/` was blocked wholesale, which
        // put every JS/CSS chunk in GSC's "Blocked by robots.txt" bucket
        // (1,449 URLs) and — the part that matters — kept Googlebot from
        // RENDERING the client-hydrated parts of every page. Google's own
        // guidance is never to block the resources a page needs to render.
        // `/_next/static/` (immutable, hashed chunks) and `/_next/image` (the
        // optimized-image endpoint) are allowed; `/_next/data/` and the rest
        // stay blocked. A more specific Allow beats a shorter Disallow in
        // Google's robots.txt precedence (longest match wins).
        // 2026-09-12: `Disallow: /api/` was blocking EVERY social card on the
        // site. Every og:image we emit is served from `/api/og/*`, and
        // Twitterbot/facebookexternalhit obey robots.txt — so a shared link
        // unfurled with the title and description present (the /profile/ HTML
        // is crawlable) and a broken-image placeholder where the card belongs.
        // That split is the discriminating evidence: a dead or slow endpoint
        // would have failed both halves, not just the picture.
        //
        // Same carve-out shape as `/_next/static/` above, for the same reason:
        // never block the resources a page needs to render. `Allow: /api/og/`
        // (9 chars) beats `Disallow: /api/` (6) under longest-match-wins, which
        // every major crawler implements. The rest of /api/ stays blocked,
        // which is what the 08-06 crawler-load work wanted.
        // 2026-10-03 (Search Console): the same split again, one layer in. GSC's
        // "Blocked by robots.txt" examples led with `/api/public/ipfs-media/<cid>`
        // — the IMAGE proxies the pages render through (`proxyIpfsImageUrl` on
        // UFC/pack-lifecycle art, `/api/public/pinnacle-image/<render_id>` on
        // Pinnacle moment pages, `/api/public/team-logo`, the avatar proxy).
        // `Disallow: /api/` kept Googlebot from fetching the pictures on those
        // pages exactly as it had kept it from the og:image. The four media
        // routes are read-only, CID/key-addressed and edge-cached (immutable or
        // s-maxage), so crawl load is a cache hit; the rest of /api/ stays
        // blocked. Pinned by `__tests__/seo-search-console-2026-09-06-pins.test.ts`
        // (og) and `robots-never-blocks-a-published-collection.test.ts` (media).
        allow: CRAWL_ALLOW,
        disallow: WILDCARD_DISALLOW,
      },
      // 2026-12-10: LINK-PREVIEW FETCHERS get their own group. Under the wildcard
      // group above, the links people are given to share could not unfurl on the
      // platforms whose fetcher obeys robots.txt (X, Facebook, LinkedIn):
      //   - `/share/<wallet>` is the collection card. It has its own card image
      //     and two Share buttons hand out its URL; `Disallow: /share/` refused
      //     the page itself.
      //   - its card image is `/api/og/share?wallet=...`. `Allow: /api/og/` is 8
      //     characters and `Disallow: /*?wallet=` is 10, so under
      //     longest-match-wins the image was refused too.
      //   - `/insights/tc-report?wallet=...` and `/analytics/wallets/<address>`
      //     are linked to from the app and were refused the same way.
      //   - the challenge deep link `/dashboard?...&challenge=<slug>` and a trade
      //     room invite `/trades/<code>` (which redirects to `/login?next=...`)
      //     were refused at `/dashboard` and `/login`.
      // Same lesson as the 09-12 `/api/og/` carve-out, one layer out: a rule
      // written for a search index also decides what a pasted link looks like.
      //
      // A crawler follows ONLY the most specific group that names it, so this
      // group restates everything it still needs: the same Allow list, and the
      // wildcard Disallow list minus PREVIEW_FETCHERS_MAY_READ. These agents
      // fetch one URL because a person pasted it, and index nothing. Googlebot,
      // Bingbot and the answer engines are not named here, so nothing changes
      // for them. /api/, /admin/, /auth/ and /_next/ stay refused for everyone.
      // Pinned: __tests__/robots-lets-link-preview-fetchers-read-shared-pages.test.ts.
      {
        userAgent: LINK_PREVIEW_AGENTS,
        allow: CRAWL_ALLOW,
        disallow: WILDCARD_DISALLOW.filter((d) => !PREVIEW_FETCHERS_MAY_READ.includes(d)),
      },
      // AI-crawler blocks REMOVED 2026-08-01 (Trevor). GPTBot / ClaudeBot /
      // CCBot / anthropic-ai / Google-Extended each carried a bare
      // `Disallow: '/'` here, which shut RPC out of every AI answer engine.
      // For a niche tool whose users ask questions in natural language ("what
      // is this moment worth", "which packs are +EV"), answer engines are a
      // PRIMARY discovery channel, not a leak — blocking them was
      // self-sabotage at WAU 0. Those agents now fall under the wildcard '*'
      // rule above, so every path-level Disallow (/api/, /admin/, /dashboard,
      // /share/, the user-scoped query-param permutations)
      // still applies to them exactly as it does to Googlebot. Re-adding a
      // blanket block is a traffic decision, not a hygiene one — do not
      // reintroduce it without one.
    ],
    sitemap: `${BASE_URL}/sitemap.xml`,
    // 2026-10-21: `host: BASE_URL` REMOVED. It emitted `Host:`, a Yandex-only
    // directive (Yandex itself retired it in 2018) that Google ignores — GSC's
    // robots.txt report flagged it on all four host variants as "Rule ignored
    // by Googlebot", the file's only warning. The canonical host is carried by
    // the apex → www redirect and every page's <link rel="canonical">.
  }
}
