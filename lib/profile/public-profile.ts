// lib/profile/public-profile.ts
//
// Shared data layer for the PUBLIC profile bundle (trophy moments + bio +
// privacy-stripped saved-wallet summaries for a username).
//
// WHY THIS MODULE EXISTS (2026-08-07). Two callers need this exact payload:
//   • app/api/public/profile/[username]/route.ts  — the anon JSON endpoint
//   • app/profile/[username]/page.tsx             — the SSR shell
// The page used to obtain it by making a server-side HTTP round trip back to
// its own API route with `cache: "no-store"`, on a `force-dynamic` page. That
// cost TWO lambda invocations plus uncached DB work for every single request —
// on the heaviest uncached public route (14,652 hits/12h during the 2026-08-06
// crawl, which is also most of the 10,723 hits attributed to the API route
// itself; the page was calling itself). It also created a failure mode where
// the page 500s purely because its own API got rate limited.
//
// The self-fetch existed for a real reason — it guaranteed the page and the
// client saw ONE payload shape, with zero divergence. That guarantee is
// preserved here by extraction, NOT by duplicating the query in two places:
// both callers now invoke this single function. Do not inline it back into
// either caller.
//
// Lookup pattern (unchanged, load-bearing): username (URL path param) ->
// user_id (resolved via the denormalized `profile_bio.username` cache) ->
// profile_bio.user_id (full row) -> trophies / saved_wallets (keyed on
// user_id, the only canonical foreign key into auth.users). Never join
// trophies / saved_wallets to profile_bio.username directly — that column is a
// cache, the source of truth is auth.users.id.

import { stillReadingNames } from "@/lib/wallet-search/account-read"
import { cache } from "react"
import { normalizeAddress } from "@/lib/address";
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { ilikeLiteral } from "@/lib/db/ilike-literal";
import { ownersOfAddress, type SavedWalletClaim } from "@/lib/wallet/wallet-owner";

/**
 * Wall-clock budget for the whole two-step bundle, shared across both steps.
 *
 * ⚠ Shared, not per-step: step 2 only runs if step 1 resolved, so two separate
 * budgets would let a saturated DB spend the budget twice and the bound would
 * double the worst case it exists to cap.
 *
 * ⚠ Bounding is safe here ONLY because both callers already handle `ok: false`
 * — the API route forwards `status`, and `ProfileClient` re-fetches every field
 * on mount, so the SSR payload is a first-paint optimisation rather than the
 * page's only source. Bounding a page with no degraded branch would turn a slow
 * page into a thrown error boundary, which is worse than slow.
 */
const PUBLIC_PROFILE_TIMEOUT_MS = 6_000

/**
 * ⚠ 503, NEVER 404. A read we could not finish is not evidence the profile does
 * not exist, and 404 is the one status that says it does not — on a page
 * collectors SHARE. Same reason the module already distinguishes `idErr` (500)
 * from `!idRow` (404): the two answers look identical downstream and only one
 * of them is true.
 */
const TIMEOUT_STATUS = 503

/**
 * A PostgREST row as this module has always handled it — loosely, because the
 * shape guarantee lives at the exported boundary (`PublicProfileBio` and
 * friends) rather than at each query. Declared once so the budget wrappers below
 * do not each need their own escape hatch.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any

// These mirror the prop types ProfileClient declares (ProfileBio /
// SavedWalletPublic). They are stated explicitly rather than left loose
// because the page now passes this result straight into the client as typed
// props — under the old HTTP self-fetch the payload arrived as `any` from
// JSON, so a shape drift between this query and the client compiled silently.
// Typing it here means a divergence is a BUILD error, not a runtime blank.
export type PublicProfileBio = {
  display_name: string | null
  tagline: string | null
  favorite_team: string | null
  twitter: string | null
  discord: string | null
  avatar_url: string | null
  accent_color?: string | null
  equipped_border?: string | null
  equipped_banner?: string | null
}

export type PublicProfileWallet = {
  username: string | null
  display_name: string | null
  collection_id: string | null
  cached_fmv: number | null
  /**
   * Portion of `cached_fmv` whose latest FMV confidence is STALE, and how many
   * Moments that is. The dashboard holds stale value OUT of its headline
   * (`get_wallet_collection_stats.fmv_stale_total`); until 2026-09-02 this
   * payload could not, so the public profile / OG / tweet published a number
   * 80% above the one the collector's own dashboard showed. Headline =
   * `cached_fmv - cached_fmv_stale`. Null = not yet reconciled (treat as 0).
   */
  cached_fmv_stale: number | null
  cached_stale_count: number | null
  cached_moment_count: number | null
  cached_top_tier: string | null
  cached_badges: string[] | null
  accent_color: string
  cached_rpc_score: number | null
  cached_change_24h: number | null
  /** When the cached figures above were last reconciled (ISO), or null. The
   *  cache is late, not wrong — the card says so with an age caption
   *  (2026-09-25; the dashboard has done this since 09-12). */
  cache_updated_at: string | null
}

export type PublicProfilePayload = {
  username: string
  bio: PublicProfileBio
  trophies: Record<string, unknown>[]
  wallets: PublicProfileWallet[]
  /**
   * DISTINCT wallet ADDRESSES, which is not `wallets.length`.
   *
   * ⚠ `saved_wallets` is keyed per (wallet_addr, collection_id), so pinning ONE
   * address produces one row per collection it holds moments in — Trevor's
   * single Dapper wallet is four rows, and the profile read "4 WALLETS".
   *
   * It has to be computed HERE and shipped as a scalar: `wallet_addr` is
   * deliberately stripped from `wallets` below (the privacy step), so no
   * consumer of this payload is able to derive it. A count is not an address,
   * so publishing the number leaks nothing the page did not already claim.
   */
  wallet_count: number
  /**
   * 2026-11-15: how many of those wallets this collector has VERIFIED (listing
   * challenge or attestation — `saved_wallets.verified_at` on their own row).
   * A trust signal for trades; a count, so it leaks no address.
   */
  verified_wallet_count: number
  /** Names of collections not read whole yet for one of these wallets: the figures above are then a part (2027-01-01). */
  still_reading: string[]
}

export type PublicProfileResult =
  | { ok: true; data: PublicProfilePayload }
  // ⚠ 503 added 2026-08-22 for a read that OVERRAN its budget. It is a distinct
  // status from 500 on purpose: 500 says the database answered with an error,
  // 503 says it did not answer. Both are honest; neither is 404, which is the
  // one status that would tell a visitor the profile does not exist.
  | { ok: false; status: 400 | 404 | 500 | 503; error: string; username?: string }

/**
 * Request-scoped memo. `/profile/<username>` now has TWO server callers in the
 * same render pass — the page shell and the layout's `generateMetadata` — and
 * without this they would each run the resolve + 3-way fan-out, doubling the
 * cost of the fix that removed the self-fetch in the first place. React's
 * `cache()` is per-request, so this dedupes within one render and shares
 * nothing between users.
 *
 * ⚠ It keys on the ARGUMENTS, so both server callers must pass the same
 * `source`. They both pass "ssr"; a caller that invents its own label silently
 * misses the memo and pays full price while every test still passes.
 */
export const getPublicProfile = cache(getPublicProfileUncached)

async function getPublicProfileUncached(
  rawUsername: string,
  source = "api"
): Promise<PublicProfileResult> {
  const startedAt = Date.now()
  const handle = (rawUsername || "").trim().toLowerCase()
  console.log(`[public/profile:${source}] start username=${handle}`)

  if (!handle) return { ok: false, status: 400, error: "username required" }

  // ⚠ BOUNDED. A read that is merely SLOW errors nowhere — supabase-js resolves
  // `{ data, error }` only when the query finishes — so under DB saturation this
  // await never returns and `/profile/[username]` + `/profile/[username]/trophy-case`
  // hang on a streaming shell that Vercel logs as a 200. Fourth occurrence of the
  // unbounded-server-read class; see scripts/check-unbounded-server-reads.mjs.
  const deadline = Date.now() + PUBLIC_PROFILE_TIMEOUT_MS
  const remaining = () => Math.max(1, deadline - Date.now())

  // Step 1: username -> user_id.
  const resolveT0 = Date.now()
  let idRow: Row
  let idErr: { message: string } | null = null
  try {
    ;({ data: idRow, error: idErr } = await withBoardBudget<{
      data: Row
      error: { message: string } | null
    }>(
      Promise.resolve(
        supabase.from("profile_bio").select("user_id").ilike("username", ilikeLiteral(handle)).maybeSingle(),
      ),
      "public-profile-resolve",
      remaining(),
      "profile/",
    ))
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error("[public/profile resolve] bound:", msg)
    return { ok: false, status: TIMEOUT_STATUS, error: msg }
  }
  console.log(
    `[public/profile:${source}] resolve username->user_id elapsedMs=${Date.now() - resolveT0} found=${!!idRow}`
  )

  if (idErr) {
    console.error("[public/profile resolve]", idErr)
    return { ok: false, status: 500, error: idErr.message }
  }
  if (!idRow) {
    console.log(`[public/profile:${source}] not_found elapsedMs=${Date.now() - startedAt}`)
    return { ok: false, status: 404, error: "Not found", username: handle }
  }

  const userId = (idRow as any).user_id as string

  // Step 2: full bio + trophies + wallets in parallel, all keyed on user_id.
  // Trophies resolve through get_trophy_slab_data_by_username — the SAME live
  // RPC the owner dashboard + public page use — so anon visitors / OG unfurls
  // see LIVE tier + fmv, not the pin-time values frozen in trophy_moments
  // (which carry null tiers + stale prices). We map back to this endpoint's
  // existing field set and intentionally DROP the RPC's acquired_price /
  // acquisition_method so the public payload never leaks owner cost basis /
  // P&L. (fix 2026-06-15)
  const fanT0 = Date.now()
  let bio: Row
  let bioErr: { message: string } | null = null
  let trophyData: Row
  let trophyErr: { message: string } | null = null
  let wallets: Row
  let walletsErr: { message: string } | null = null
  try {
    // ⚠ EVERY read's `error` is destructured. Until 2026-09-03 only the bio's
    // was; the trophies RPC and the saved_wallets read dropped theirs, and
    // supabase-js RETURNS errors — so a failed trophies read resolved
    // `{ data: null, error }`, became `trophies = []`, and the profile page,
    // the trophy-case page AND both OG cards published "No trophies pinned
    // yet" out of a database error (the empty state that CONCLUDES, about a
    // collector's own case). Same shape on wallets → "0 moments / $0".
    ;[
      { data: bio, error: bioErr },
      { data: trophyData, error: trophyErr },
      { data: wallets, error: walletsErr },
    ] = await withBoardBudget<
      [
        { data: Row; error: { message: string } | null },
        { data: Row; error: { message: string } | null },
        { data: Row; error: { message: string } | null },
      ]
    >(
      Promise.all([
    supabase
      .from("profile_bio")
      .select(
        "username, display_name, tagline, favorite_team, twitter, discord, avatar_url, accent_color, equipped_border, equipped_banner"
      )
      .eq("user_id", userId)
      .maybeSingle(),
    supabase.rpc("get_trophy_slab_data_by_username", { p_username: handle }),
    supabase
      .from("saved_wallets")
      .select(
        // wallet_addr is selected but NEVER published — it exists only to count
        // distinct addresses below, and is dropped in the mapping step.
        "wallet_addr, username, display_name, collection_id, cached_fmv_usd, cached_fmv_stale_usd, cached_stale_count, cached_moment_count, cached_top_tier, cached_badges, accent_color, cached_rpc_score, cached_change_24h, cache_updated_at"
      )
      .eq("user_id", userId),
      ]) as Promise<
        [
          { data: Row; error: { message: string } | null },
          { data: Row; error: { message: string } | null },
          { data: Row; error: { message: string } | null },
        ]
      >,
      "public-profile-bundle",
      remaining(),
      "profile/",
    )
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error("[public/profile bundle] bound:", msg)
    return { ok: false, status: TIMEOUT_STATUS, error: msg }
  }

  // jsonb array out of the RPC → original public-trophy shape, live values,
  // numerics coerced back from jsonb strings. No cost-basis fields.
  const trophies = (Array.isArray(trophyData) ? trophyData : []).map((t: any) => ({
    slot: t.slot != null ? Number(t.slot) : null,
    moment_id: t.moment_id ?? null,
    collection_id: t.collection_id ?? null,
    edition_id: t.edition_id ?? null,
    player_name: t.player_name ?? null,
    set_name: t.set_name ?? null,
    serial_number: t.serial_number != null ? Number(t.serial_number) : null,
    circulation_count: t.circulation_count != null ? Number(t.circulation_count) : null,
    tier: t.tier ?? null,
    thumbnail_url: t.thumbnail_url ?? null,
    video_url: t.video_url ?? null,
    fmv: t.fmv != null ? Number(t.fmv) : null,
    fmv_confidence: t.fmv_confidence ?? null,
    badges: t.badges ?? null,
    note: t.note ?? null,
    pinned_at: t.pinned_at ?? null,
    // Still in the collector's indexed holdings? Carried for the share page's
    // "Not in saved wallets" marker (2026-09-28). Not cost basis; safe to publish.
    held_state: t.held_state ?? null,
    held_checked_at: t.held_checked_at ?? null,
    // Edition jersey number (NULL unless > 0, get_trophy_slab_data 2026-09-29):
    // the slab's jersey-match mark. Public roster fact, not cost basis.
    jersey_number: t.jersey_number != null ? Number(t.jersey_number) : null,
  }))

  if (bioErr) {
    console.error("[public/profile bio]", bioErr)
    return { ok: false, status: 500, error: bioErr.message }
  }
  // A partial bundle is a failed bundle. `complete:false` is not available to
  // this payload's consumers (they discriminate on `ok`), so the canon's other
  // option applies: fail the read. Every caller already renders `ok:false` as
  // "couldn't load" — never as an empty case or a $0 portfolio.
  if (trophyErr) {
    console.error("[public/profile trophies]", trophyErr)
    return { ok: false, status: 500, error: trophyErr.message }
  }
  if (walletsErr) {
    console.error("[public/profile wallets]", walletsErr)
    return { ok: false, status: 500, error: walletsErr.message }
  }
  if (!bio) {
    console.log(`[public/profile:${source}] bio_missing_for_user_id elapsedMs=${Date.now() - startedAt}`)
    return { ok: false, status: 404, error: "Not found", username: handle }
  }
  console.log(
    `[public/profile:${source}] trophies+wallets parallel elapsedMs=${Date.now() - fanT0} trophies=${trophies?.length ?? 0} wallets=${wallets?.length ?? 0}`
  )

  // ⛔ A wallet someone else OWNS is never published as yours (2026-11-14).
  // Anyone can save any address, so summing every saved row let a collector
  // put a stranger's (or a whale's) holdings into their own public Portfolio
  // FMV, collector label and share card. Each address counts only when this
  // user owns it under the estate's single ownership rule
  // (lib/wallet/wallet-owner.ts: a verifier, else the first saver) — the
  // same rule that gates private reads keyed by that address. A failed claim
  // read fails the bundle: publishing an unfiltered sum is the defect itself.
  const ownAddrs = [
    ...new Set(
      ((wallets ?? []) as any[])
        .map((w) => (typeof w.wallet_addr === "string" ? w.wallet_addr : ""))
        .filter((a: string) => a !== "")
    ),
  ]
  let ownedRows: any[] = []
  const verifiedAddrs = new Set<string>()
  if (ownAddrs.length > 0) {
    let claims: Row
    let claimsErr: { message: string } | null = null
    try {
      ;({ data: claims, error: claimsErr } = await withBoardBudget<{
        data: Row
        error: { message: string } | null
      }>(
        Promise.resolve(
          supabase
            .from("saved_wallets")
            .select("id, user_id, wallet_addr, verified_at")
            .in("wallet_addr", ownAddrs)
            .not("user_id", "is", null)
            .order("id", { ascending: true })
            .limit(1000),
        ),
        "public-profile-wallet-owners",
        remaining(),
        "profile/",
      ))
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      console.error("[public/profile wallet owners] bound:", msg)
      return { ok: false, status: TIMEOUT_STATUS, error: msg }
    }
    if (claimsErr) {
      console.error("[public/profile wallet owners]", claimsErr)
      return { ok: false, status: 500, error: claimsErr.message }
    }
    const claimRows = (Array.isArray(claims) ? claims : []) as Array<SavedWalletClaim & { wallet_addr?: unknown }>
    // 1000 rows is the PostgREST ceiling: at it, the claim set may be partial,
    // and a partial set can drop the true verifier. Fail rather than guess.
    if (claimRows.length >= 1000) {
      return { ok: false, status: 503, error: "wallet ownership read hit its ceiling" }
    }
    const byAddr = new Map<string, SavedWalletClaim[]>()
    for (const r of claimRows) {
      if (typeof r.wallet_addr !== "string") continue
      const list = byAddr.get(r.wallet_addr) ?? []
      list.push(r)
      byAddr.set(r.wallet_addr, list)
    }
    ownedRows = ((wallets ?? []) as any[]).filter(
      (w) => typeof w.wallet_addr === "string" && ownersOfAddress(byAddr.get(w.wallet_addr) ?? []).includes(userId)
    )
    for (const r of claimRows) {
      if (r.user_id === userId && r.verified_at != null && typeof r.wallet_addr === "string") {
        verifiedAddrs.add(normalizeAddress(r.wallet_addr))
      }
    }
  }
  wallets = ownedRows

  // Count DISTINCT addresses before the strip below, which is the only point
  // in the pipeline where they still exist. Rows with a null/blank address are
  // not counted — a row we cannot attribute to an address is not evidence of
  // another wallet.
  const walletCount = new Set(
    (wallets ?? [])
      // ⚠ Chain-scoped: folding base58 would collapse two distinct Candy
      // wallets into one and UNDERCOUNT a collector's wallets. Hex unchanged.
      .map((w: any) => (typeof w.wallet_addr === "string" ? normalizeAddress(w.wallet_addr) : ""))
      .filter((a: string) => a !== "")
  ).size

  // Asked here for the same reason as the count: the payload carries no address to ask about.
  const stillReading = await stillReadingNames(
    supabase,
    (wallets ?? []).map((w: any) => (typeof w.wallet_addr === "string" ? w.wallet_addr : "")).filter((a: string) => a !== ""),
  ).catch(() => [] as string[])

  // Strip wallet ADDRESSES from the public payload — load-bearing privacy step.
  const walletSummaries: PublicProfileWallet[] = (wallets ?? []).map((w: any) => ({
    username: w.username ?? null,
    display_name: w.display_name ?? null,
    collection_id: w.collection_id,
    cached_fmv: w.cached_fmv_usd ?? null,
    cached_fmv_stale: w.cached_fmv_stale_usd ?? null,
    cached_stale_count: w.cached_stale_count ?? null,
    cached_moment_count: w.cached_moment_count ?? null,
    cached_top_tier: w.cached_top_tier ?? null,
    cached_badges: w.cached_badges ?? null,
    accent_color: w.accent_color ?? "#E03A2F",
    cached_rpc_score: w.cached_rpc_score ?? null,
    cached_change_24h: w.cached_change_24h ?? null,
    cache_updated_at: typeof w.cache_updated_at === "string" ? w.cache_updated_at : null,
  }))

  console.log(`[public/profile:${source}] done elapsedMs=${Date.now() - startedAt}`)
  const payload: PublicProfilePayload = {
      username: bio.username as string,
      bio: {
        display_name: bio.display_name,
        tagline: bio.tagline,
        favorite_team: bio.favorite_team,
        twitter: bio.twitter,
        discord: bio.discord,
        avatar_url: bio.avatar_url,
        accent_color: bio.accent_color,
        equipped_border: (bio as { equipped_border?: string | null }).equipped_border ?? null,
        equipped_banner: (bio as { equipped_banner?: string | null }).equipped_banner ?? null,
      },
      trophies: trophies ?? [],
      wallets: walletSummaries,
      wallet_count: walletCount,
      verified_wallet_count: verifiedAddrs.size,
      still_reading: stillReading,
  }
  // The OWNED addresses, kept off the payload (privacy) and reachable only from
  // server code through publicProfileOwnedAddresses() — the sealed-pack total
  // (2026-11-21) must sum exactly the wallets this profile's FMV sums.
  // 2026-11-25: the owner's user id, same side channel — the linked Panini value (Portfolio FMV).
  OWNER_USER_ID.set(payload, userId)
  OWNED_ADDRESSES.set(payload, Array.from(new Set(
    (ownedRows as Array<{ wallet_addr?: unknown }>)
      .map((w) => (typeof w.wallet_addr === "string" ? normalizeAddress(w.wallet_addr) : ""))
      .filter((a: string) => a !== ""),
  )))
  return { ok: true, data: payload }
}

// ⚠ SERVER-ONLY side channel. A WeakMap, not a payload field, so the addresses
// can never be serialized into a response by a caller that returns `data`.
const OWNED_ADDRESSES = new WeakMap<PublicProfilePayload, string[]>()
const OWNER_USER_ID = new WeakMap<PublicProfilePayload, string>()

/** The profile owner's auth user id. SERVER-ONLY — never publish it. */
export function publicProfileOwnerId(payload: PublicProfilePayload): string | null {
  return OWNER_USER_ID.get(payload) ?? null
}

/** Distinct wallet addresses this profile OWNS (the ones its Portfolio FMV sums). Never publish these. */
export function publicProfileOwnedAddresses(payload: PublicProfilePayload): string[] {
  return OWNED_ADDRESSES.get(payload) ?? []
}
