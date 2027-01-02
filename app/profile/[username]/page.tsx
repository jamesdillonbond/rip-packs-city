// Server shell for /profile/<username>.
//
// Fetches the public profile aggregate server-side and seeds initialBio +
// initialWallets into ProfileClient. This makes the Portfolio FMV hero + moment
// count render in the SSR HTML — previously the page was a pure client
// component, so anon visitors, crawlers, and link/pre-hydration previews saw
// "PORTFOLIO FMV —" / "0 moments" until the client fetch completed (the
// 2026-06-12 audit's broken-looking-founder-profile finding). (2026-06-13)
//
// 2026-08-07: this used to reach its data by making a SERVER-SIDE HTTP round
// trip back to /api/public/profile/<username> with `cache: "no-store"`, on a
// `force-dynamic` page — so every request cost TWO lambda invocations plus
// uncached DB work, on the heaviest uncached public route (14,652 hits/12h
// during the 2026-08-06 crawl; most of the traffic on the API route was this
// page calling itself). It also meant the page could 500 purely because its own
// API had been rate limited. It now calls the shared data layer directly.
//
// The self-fetch's REASON was real — one payload shape for page and client,
// zero divergence — and is preserved by lib/profile/public-profile.ts, which
// BOTH this page and the API route call. Do not re-introduce the HTTP hop, and
// do not duplicate the query here.
//
// ISR instead of force-dynamic: the values that move (cached_fmv / moment
// counts) are re-confirmed by the client on mount, so the SSR pass only needs
// to be good enough for crawlers and link unfurls. A 300s window serves those
// identically while collapsing repeat-crawl cost. `dynamicParams` stays on so
// an unknown username still renders on demand.

import { notFound, permanentRedirect } from "next/navigation"
import ProfileClient from "./ProfileClient"
import { physicalScanAllowed } from "@/lib/physical/flags"
import { getPublicProfile, publicProfileOwnerId } from "@/lib/profile/public-profile"
import { normalizeFlowAddressStrict } from "@/lib/address"
import { marketWalletHref } from "@/lib/analytics/wallet-href"

export const revalidate = 300
export const dynamicParams = true

export default async function PublicProfilePage(props: {
  params: Promise<{ username: string }>
}) {
  const { username } = await props.params
  const result = await getPublicProfile(username, "ssr")
  // A 404 is a real answer — there is no such collector — and it is the one
  // status that must NOT fall through to `initialFailed`: until 2026-09-03 an
  // unknown handle rendered a full profile shell for "<HANDLE> · COLLECTOR"
  // with "We couldn't load this portfolio … Refresh to try again" at HTTP 200
  // — a load failure claimed about a collector who does not exist, on an
  // unbounded, indexable URL space (the layout's `noindex` was the only thing
  // standing between that and the crawl). The trophy-case sibling page has
  // done this since it shipped; a 500/503 still seeds `initialFailed` below.
  if (!result.ok && result.status === 404) {
    // 2026-10-28: a Flow ADDRESS under /profile/ is a fossil of two since-fixed
    // link builders (WalletLink before 09-06, the Special Serial Owners board
    // before 10-20 — guard a-wallet-address-is-not-a-profile-handle). Google
    // keeps re-crawling them: 46 /profile/0x… 404s in Search Console on 10-28,
    // up from 37 on 10-20. A wallet HAS a public page — /share/<wallet>, the
    // holdings card market contexts link — so the address 308s there instead of
    // dead-ending. Only after the username lookup said 404, so a real handle that
    // happens to look like an address still resolves to its profile; anything
    // that is not a 0x + 16-hex Flow address stays an honest 404.
    const addr = normalizeFlowAddressStrict(decodeURIComponent(username ?? ""))
    if (addr) permanentRedirect(marketWalletHref(addr))
    notFound()
  }
  const data = result.ok ? result.data : null
  // 2026-12-24: the physical-cards section is a preview. Only a profile whose OWNER is in it asks for one, so every
  // other profile makes no extra request. Whether anything shows is the owner's own setting, read by that request.
  const physicalPreview = data ? physicalScanAllowed(publicProfileOwnerId(data)) : false

  // 🚨 `initialFailed` IS THE PROVENANCE OF THE SEED, AND WITHOUT IT THE SEED
  // LIES. `result.ok` was computed here and then discarded, so a failed read
  // handed ProfileClient `initialWallets={[]}` — byte-identical to a collector
  // who holds nothing. The KPI tiles then render PORTFOLIO FMV "—" and MOMENTS
  // "—", which is exactly the rendering this file's header records as the
  // 2026-06-12 audit finding, re-created for the failure path. On someone's own
  // profile that is the worst sub-class: it invites them to re-add wallets they
  // already added.
  //
  // ⚠ AND ISR MAKES IT STICK: `revalidate = 300`, so one failed read is served
  // to every visitor for five minutes. The client re-fetch usually corrects it,
  // but crawlers, link unfurls and the pre-hydration paint all see the seed.
  //
  // The fix is the pattern already in ProfileClient one fetch below — the trophy
  // case's `slabsError`, which carries "we could not read it" through to the
  // render. A correct sibling is not a guard.
  return (
    <ProfileClient
      initialBio={data?.bio ?? null}
      initialWallets={Array.isArray(data?.wallets) ? data.wallets : []}
      initialWalletCount={typeof data?.wallet_count === "number" ? data.wallet_count : null}
      initialVerifiedWalletCount={typeof data?.verified_wallet_count === "number" ? data.verified_wallet_count : null}
      initialStillReading={Array.isArray(data?.still_reading) ? data.still_reading : []}
      initialFailed={!result.ok}
      physicalPreview={physicalPreview}
    />
  )
}
