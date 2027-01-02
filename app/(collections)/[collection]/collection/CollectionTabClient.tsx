"use client"

import WalletReadNote from "@/components/wallet/WalletReadNote"
import { askWalletRead } from "@/lib/wallet-search/ask-wallet-read"
import { forgetFirstRead, recallFirstRead, rememberFirstRead } from "@/lib/wallet-search/first-read-memory"
import { labelOn, accentFill } from "@/lib/accent-text"
import { useNarrowViewport } from "@/lib/hooks/use-narrow-viewport"
import { useMemo, useState, useReducer, useEffect, useCallback, useRef, Suspense } from "react"
import { seriesPageLabel } from "@/lib/series-label"
import { packNftTypeName } from "@/lib/packs/live-pack-listings"
import { useRouter, useParams, useSearchParams } from "next/navigation"
import AnonSaveCollectionCta from "@/components/auth/AnonSaveCollectionCta"
import { PackSubNav, subSectionFromParams } from "@/components/collection/PackSubNav"
import WalletSoldMomentsView from "@/components/collection/WalletSoldMomentsView"
import WalletPacksView from "@/components/packs/WalletPacksView"
import { buildEditionScopeKey } from "@/lib/wallet-normalize"
import { buildEditionSeedCandidate } from "@/lib/edition-market-seed"
import { getOwnerKeyForChain, setOwnerKeyForChain, onOwnerKeyChangeForChain, ownerKeyMatchesChain } from "@/lib/owner-key"
import { detectAddressChain, isSupportedAddress, isValidAddressForChain, truncateAddressForDisplay } from "@/lib/address"
import { deviceOwnerKeyAfterSearch } from "@/lib/owner-key"
import { parseSnsName } from "@/lib/chains/solana/sns"
import { getCollection, COLLECTION_UUID_BY_SLUG, collectionHasLocking, collectionHasWalletPackHistory } from "@/lib/collections"
import { useWarmCache, usePrefetch, useWarmup } from "@/lib/warmup/WarmupContext"
import { BADGE_TYPE_TO_TITLE } from "@/lib/topshot-badges"
import MomentDetailModal from "@/components/MomentDetailModal"
import CollectionFilterBar from "@/components/collection/CollectionFilterBar"
import CollectionSortBar from "@/components/collection/CollectionSortBar"
import CollectionMomentTable from "@/components/collection/CollectionMomentTable"
import HeldElsewhereNote from "@/components/collection/HeldElsewhereNote"
import NewArrivals from "@/components/collection/NewArrivals"
import { formatCurrency } from "@/lib/format"
import { acquisitionMethodLabel } from "@/lib/analytics/shape"
import { track } from "@/lib/telemetry/track"
import { pickLoading } from "@/lib/schonely"
import { MarketplaceStatusBanner } from "@/components/marketplace-status"
import { isUfcAptosBinder, isAptosAccountAddress, aptosHoldingToRow, mergeUfcAptosAnswers, withAptosCostBasis, type UfcAptosState, type UfcAptosHoldingsAnswer } from "@/lib/ufc-aptos"
import AutoSearchReader, { type AutoSearchSource } from "@/components/collection/AutoSearchReader"
import { useSessionOwner } from "@/lib/hooks/useSessionOwner"
import { fetchSavedWalletForCollection, fetchSavedUfcAptosAccount } from "@/lib/profile/saved-wallet-for-collection"
import PortfolioSummary from "@/components/collection/PortfolioSummary"
import SaveWalletToProfileButton from "@/components/collection/SaveWalletToProfileButton"
import WalletFollowButton from "@/components/profile/WalletFollowButton"
import CollectionRecentSales from "@/components/collection/CollectionRecentSales"
import { collectionViewStorageKey, legacySharedFilterKey, SCOPED_VIEW_FIELDS, type ViewField } from "@/lib/collection-view-storage"
import DealWatchCapture from "@/components/DealWatchCapture"
import CandySealedPacks from "@/components/candy/CandySealedPacks"
import { LeagueSplitStrip } from "@/components/dashboard/LeagueSplitLine"
import { useMobile } from "@/components/collection/use-mobile"
import {
  type MomentRow,
  type WalletSearchResponse,
  type CollectionSeriesEntry,
  type SortKey,
} from "@/lib/collection/types"
import {
  collectionViewReducer,
  initialCollectionView,
} from "@/lib/collection/view-reducer"
import { buildCollectionCsv } from "@/lib/collection/export-csv"
import { serverMomentToRow, type ServerMoment } from "@/lib/collection/server-moment"
import { buildEditionBadgeMap, badgeInfoForRow } from "@/lib/collection/badge-match"
import { computeCollectionTotals } from "@/lib/collection/totals"
import { appendUniqueRows } from "@/lib/collection/append-rows"
import { computeFilteredSortedRows, SERVER_SORTABLE_KEYS } from "@/lib/collection/filter-sort"
import { resolveSeriesParam } from "@/lib/collection/series-param"
import { ASK_STALE_HOURS, fmtAskAge } from "@/lib/market/ask-freshness"
import { shareWalletCard } from "@/lib/share-link"
import { loadPinnacleCalloutSets } from "@/lib/collection/pinnacle-sets-callout"
import { loadUfcCalloutSets } from "@/lib/collection/ufc-sets-callout"
import {
  buildPlayerOptions,
  buildSetOptions,
  buildRarityOptions,
  buildSeriesOptions,
  buildBatchEditionStats,
  buildPackLookup,
  getPackCount as computePackCount,
  nearCompleteSets as computeNearCompleteSets,
} from "@/lib/collection/filter-options"
import {
  ROOKIE_BADGES_HIDDEN_WHEN_THREE_STAR,
  seriesIntToSeason,
  getParallel,
  getSerial,
  getMint,
  getBestAsk,
  debugReasonLabel,
  sortKeyToServerSort,
  computeDuplicateEditionKeys,
} from "@/lib/collection/helpers"
import { ownLookup } from "@/lib/safe-lookup"
import { signedInOnce } from "@/lib/auth/signed-in-client"
import { getEntityLabels } from "@/lib/entity-labels"

// A Flow address (UFC Strike: the Aptos holdings lookup keys on it).
const FLOW_ADDRESS_RE = /^0x[0-9a-fA-F]{16}$/

// ── Main component ────────────────────────────────────────────────────────────

// ⚠ `|| startsWith("0x")` IS LOAD-BEARING, NOT REDUNDANT. `isSupportedAddress`
// demands a canonical shape (16 hex for Cadence, 40 for EVM, base58 for Solana),
// so using it ALONE would reclassify a non-canonical `0x…` input that the old
// `startsWith("0x")` test accepted — narrowing behaviour on the Flow path while
// fixing the Solana one. This only ever ADDS base58.
function looksLikeAddress(value: string): boolean {
  return isSupportedAddress(value) || value.startsWith("0x")
}

function WalletMomentsBody() {
  const router = useRouter()
  const routeParams = useParams()
  const collectionSlug = (routeParams?.collection as string) ?? "nba-top-shot"
  const collectionObj = getCollection(collectionSlug)
  // A row's league comes from the collection's one sport — except where a collection spans leagues and
  // brands (Candy, Panini: propertyPages). There the registry word is not any card's league, so the row
  // carries none (a held Batman card read "League: MLB" until 2026-12-06).
  const rowLeague = collectionObj?.propertyPages ? null : collectionObj?.sport
  const accent = collectionObj?.accent ?? "var(--rpc-red)"
  // Collection UUID for collection-aware badge art — NFL All Day badges resolve
  // their own SVGs instead of inheriting the Top Shot title-collision. (2026-06-29)
  // Typed as the table's string prop, as the bracket read was; a miss is null
  // at runtime exactly as before (the segment layout 404s an unknown slug).
  const badgeCollectionId = (ownLookup(COLLECTION_UUID_BY_SLUG, collectionSlug) ?? null) as string
  const lastSearchedRef = useRef("")
  const ownedFlowIdsRef: React.MutableRefObject<Set<string>> = useRef(new Set<string>())
  const [rows, setRows] = useState<MomentRow[]>([])
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState("")
  // Candy MLB: set when the live Solana read of the searched wallet did not finish, so the
  // binder is the last daily read — said, never implied (2026-11-08).
  const [candyLiveNote, setCandyLiveNote] = useState("")
  // 2026-11-26: the Candy Binder's league / brand filter. The ref is what the fetchers read (a pick refetches
  // in the same tick, before the state has rendered); the state is what the chips show.
  const [candyBrand, setCandyBrand] = useState("")
  const candyBrandRef = useRef("")
  // Candy MLB: the searched wallet's OTHER Candy collectibles (2021–2025 ICONs, pins…),
  // which RPC does not catalogue — named so an empty binder never reads as "holds nothing".
  const [candyOtherNote, setCandyOtherNote] = useState("")
  // 2026-11-30: the binder reads RPC's cache; a wallet RPC has never walked reads EMPTY on its
  // first look even when the chain shows moments (the 11-30 review: 8 of 8 signed-out All Day
  // look-ups read 0; a 302-moment wallet read 0). When /api/wallet-search's chain count says the
  // wallet holds moments the cache does not have yet, say so and re-read while the walk fills it —
  // an empty table there is "not read yet", never "holds nothing".
  const [chainReadNote, setChainReadNote] = useState("")
  const chainPollRef = useRef<ReturnType<typeof setTimeout>[]>([])
  // 2026-12-31: the note above said "reading" while the value card under it printed "$0 · 0 Moments".
  // Set while this wallet's first read is open (total: the chain's count, null until known); the card
  // then shows "—" and progress, never a zero or a part-read sum.
  const [firstRead, setFirstRead] = useState<{ total: number | null; unread?: boolean } | null>(null)
  const unitWord = getEntityLabels(collectionSlug).units.toLowerCase() // "pins" on Pinnacle, never "moments"
  const [summary, setSummary] = useState<WalletSearchResponse["summary"]>()
  // VIEW state (filter/sort/expand/modal controls) lives in one reducer so the
  // filter bar + moment table can extract with a single {view, dispatchView}
  // prop pair. DATA/fetch state stays as useState below.
  const [view, dispatchView] = useReducer(collectionViewReducer, initialCollectionView)
  const [showDebug, setShowDebug] = useState(false)
  const [debugMode, setDebugMode] = useState(false)
  useEffect(function() {
    if (typeof window !== "undefined") {
      setDebugMode(new URLSearchParams(window.location.search).get("debug") === "1")
    }
  }, [])
  const [hasSearched, setHasSearched] = useState(false)
  const [ownerKey, setOwnerKey] = useState("")
  // 2026-11-07: a signed-in collector whose SAVED wallet auto-loaded (AutoSearchReader
  // source "saved") does not see the address box or the per-device wallet chip — the page
  // IS their binder. Anyone else (signed out, no saved wallet, or a ?wallet= they typed)
  // keeps the search row. Display state only; the server stays the trust boundary.
  const sessionOwner = useSessionOwner()
  // Read inside the async search (whose closure predates the session answer).
  const sessionOwnerRef = useRef(sessionOwner)
  sessionOwnerRef.current = sessionOwner
  // A search's wallet parked while the session is still unknown (see the device-key
  // write in the search). Also: a signed-in collector's device key is set back to
  // their own wallet whenever this page knows it (repairs an earlier friend search).
  const pendingDeviceKeyRef = useRef<string | null>(null)
  useEffect(function() {
    if (sessionOwner.loading) return
    const chain = collectionObj?.dbChain
    const pending = pendingDeviceKeyRef.current
    pendingDeviceKeyRef.current = null
    try {
      const current = getOwnerKeyForChain(chain)
      const next = deviceOwnerKeyAfterSearch(pending ?? current, sessionOwner, chain)
      if (next && next !== current) setOwnerKeyForChain(chain, next)
    } catch {}
  }, [sessionOwner, collectionObj])
  const [savedWalletLoaded, setSavedWalletLoaded] = useState<string | null>(null)
  // 2026-11-07: did AutoSearchReader find NO saved wallet? Until it answers, the
  // device-key seed below must not fire for a signed-in reader — on Trevor's laptop it
  // searched an old 0x3795… key in parallel with his saved wallet (last response wins).
  const [noSavedWallet, setNoSavedWallet] = useState(false)

  // ⛔ THE SEARCH PLACEHOLDER SAID "Enter Top Shot username or wallet address"
  // ON EVERY COLLECTION'S TAB — All Day, Golazos, UFC, and from 2026-09-19 Candy
  // MLB. For Candy it is wrong twice over: the username path on this tab is
  // resolved by Top Shot's GraphQL (see the UFC skip below, which says so), and
  // RPC's identity rule for Candy is an ADDRESS — there is no Candy username to
  // type. So the copy invited an input the tab cannot resolve, on a tab that had
  // just been turned on. Naming the collection is not enough; the username half
  // has to disappear where no username exists.
  const supportsUsernameSearch = collectionObj?.dbChain === "flow"
  const collectionLabel = collectionObj?.label ?? "wallet"
  // UFC Strike spans Flow and Aptos (2026-11-26): an Aptos account is searchable directly.
  const searchPlaceholder = isUfcAptosBinder(collectionSlug)
    ? (ownerKey
        ? "Enter a UFC Strike username, Flow wallet or Aptos wallet (or press Enter to load your wallet)"
        : "Enter a UFC Strike username, Flow wallet or Aptos wallet")
    : supportsUsernameSearch
    ? (ownerKey
        ? `Enter ${collectionLabel} username or wallet address (or press Enter to load your wallet)`
        : `Enter ${collectionLabel} username or wallet address`)
    : collectionObj?.dbChain === "solana"
      // An SNS name resolves to its wallet (/api/candy/resolve-name, 2026-09-25).
      ? (ownerKey
          ? "Enter a Solana wallet or SNS name like alice.sns (or press Enter to load your wallet)"
          : "Enter a Solana wallet address or SNS name like alice.sns")
      : (ownerKey
          ? "Enter a wallet address (or press Enter to load your wallet)"
          : "Enter a wallet address")
  // 2026-12-06 (phone sweep at 390 + 320): every long form above clipped mid-word
  // on a phone — the shortest, All Day's, needed 380 px against 308 at 390. A
  // phone gets the compact form; the label above the box already names the chain.
  const narrowViewport = useNarrowViewport()
  const compactSearchPlaceholder = supportsUsernameSearch || isUfcAptosBinder(collectionSlug)
    ? "Username or wallet"
    : collectionObj?.dbChain === "solana"
      ? "Wallet or SNS name"
      : "Wallet address"
  const shownSearchPlaceholder = narrowViewport ? compactSearchPlaceholder : searchPlaceholder
  const [packsByTitle, setPacksByTitle] = useState<Record<string, number>>({})
  // ⚠ THE THIRD STATE FOR THE PACKS COLUMN (2026-08-29). `packsByTitle = {}` is
  // produced by BOTH "this wallet holds no sealed packs" and "the sealed-pack
  // read failed", and the column rendered an em-dash for both. /api/wallet-packs
  // deliberately degrades to a 200 carrying `{ packsByTitle: {}, error }` when
  // Top Shot GraphQL is down (its own comment says so) — so the honest signal
  // was already on the wire and this client was the layer dropping it. Measured
  // during the 2026-08-28/29 Top Shot outage: `public-api.nbatopshot.com`
  // returned Cloudflare 530/503 for 21 h, which is exactly when that branch runs.
  const [packsFailed, setPacksFailed] = useState(false)
  // 2026-11-24: signed out, the pack read is SKIPPED (the route needs a session), so every row
  // read "?" — a whole column of question marks for every anonymous visitor. Not a failure to
  // disclose per row: the column is simply not available signed out, so it is not drawn.
  const [packsSignedOut, setPacksSignedOut] = useState(false)
  const sealedPackSource = packNftTypeName(collectionSlug) != null
  // A failed /api/badges chunk leaves up to 100 rows with no pills, and a
  // badge filter then drops them — read as "no badges" unless it is SAID.
  const [badgesPartial, setBadgesPartial] = useState(false)
  // Bumped once per runSearch; CollectionRecentSales owns the fetch + its own state.
  const [salesSearchNonce, setSalesSearchNonce] = useState(0)
  const [copied, setCopied] = useState(false);
  // The "copied" flash resets after 2 s. The timer is held and cleared on
  // unmount (2026-11-07): an uncleared one fired after a test environment tore
  // down and failed CI with "window is not defined" — the same leak would set
  // state on an unmounted binder in the browser.
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (copiedTimer.current) clearTimeout(copiedTimer.current) }, [])
  function flashCopied() {
    setCopied(true)
    if (copiedTimer.current) clearTimeout(copiedTimer.current)
    copiedTimer.current = setTimeout(function() { copiedTimer.current = null; setCopied(false) }, 2000)
  }
  const [connectedWallet, setConnectedWallet] = useState<string | null>(null);
  const [isSeededPreloaded, setIsSeededPreloaded] = useState(false);

  // Server-paginated moments API state
  const [paginatedPage, setPaginatedPage] = useState(1)
  const [paginatedTotal, setPaginatedTotal] = useState(0)
  const [paginatedTotalPages, setPaginatedTotalPages] = useState(0)
  // Bumped each time page 1 REPLACES the list (search, sort, brand, background reload): the auto-paginate loop of the
  // old list stops and a new one starts from the new page 1.
  const [listGeneration, setListGeneration] = useState(0)
  const [walletTotalFmv, setWalletTotalFmv] = useState<number | null>(null)
  const [walletSummary, setWalletSummary] = useState<{
    total_moments?: number
    wallet_fmv: number
    unlocked_fmv: number
    unlocked_count: number
    locked_fmv: number
    locked_count: number
    cost_basis: number
    current_fmv: number
    pnl: number
    // 2026-11-10: how many moments the cost basis above is summed over. The 11-09 fix
    // taught computeCostBasisSummary to read it, but this mapping dropped the field, so
    // the line rendered with no number. Absent → undefined, never 0.
    moments_with_cost?: number
    // 2026-11-17: moments with a cost the P&L leaves out because their price is STALE.
    stale_with_cost_count?: number
    lock_unknown_fmv?: number
    lock_unknown_count?: number
    // 2026-09-06: the stale split get_wallet_summary now carries, so the headline
    // tile can read total − stale like the dashboard and the share card.
    stale_fmv?: number
    stale_count?: number
    // 2026-11-14: the stale share split by lock state — present, the Locked / Unlocked tiles are
    // netted of it and sum to the headline. Absent (older function) → undefined, never 0.
    stale_locked_fmv?: number
    stale_unlocked_fmv?: number
    // 2026-11-14: wallet-wide bids (one per held edition) — absent when the route could not see them.
    best_offer_total?: number
    best_offer_editions?: number
    best_offer_paired_fmv?: number
    best_offer_paired_offer?: number
  } | null>(null)
  const [walletSummaryLoading, setWalletSummaryLoading] = useState(false)
  const [acquisitionStats, setAcquisitionStats] = useState<{
    pack_pull_count: number
    marketplace_count: number
    challenge_reward_count: number
    gift_count: number
    trade_count?: number
    total_count: number
    locked_count: number
    total_spent: number
  } | null>(null)
  const [activeWallet, setActiveWallet] = useState("")
  // The address a USERNAME search resolved to (the moments route's `wallet`). The
  // cost-basis read needs an address: given the raw username it prepended "0x" and
  // matched nothing, so a collector who searched their own username never saw cost
  // basis or the PACK PULL / MINTED chips (2026-11-14 review). Empty until resolved.
  const [resolvedAddress, setResolvedAddress] = useState("")
  const [costBasis, setCostBasis] = useState<Map<string, { buyPrice: number; acquiredDate: string; fmvAtAcquisition: number | null; acquisitionMethod: string | null; costBasisLabel: string | null }>>(new Map())
  const [serverSortBy, setServerSortBy] = useState("fmv_desc")


  const [setsData, setSetsData] = useState<{ sets: any[] } | null>(null)
  const isMobile = useMobile()

  // ── Collection series (fetched from collection_series table) ──────────────
  const [collectionSeriesMap, setCollectionSeriesMap] = useState<Map<number, CollectionSeriesEntry>>(new Map())
  const [collectionSeriesOptions, setCollectionSeriesOptions] = useState<{ label: string; seriesNumber: number }[]>([])

  // Hydrate the saved view from localStorage on mount. Filters are stored PER COLLECTION
  // (lib/collection-view-storage.ts): a player or set filter names rows of one collection.
  useEffect(function() {
    try {
      const stored = function(field: ViewField) { return localStorage.getItem(collectionViewStorageKey(collectionSlug, field)) }
      const sk = stored("sortKey")
      if (sk) dispatchView({ type: "SET", field: "sortKey", value: JSON.parse(sk) as SortKey })
      const sd = stored("sortDirection")
      if (sd) dispatchView({ type: "SET", field: "sortDirection", value: JSON.parse(sd) as "asc" | "desc" })
      const pf = stored("playerFilter")
      if (pf) dispatchView({ type: "SET", field: "playerFilter", value: JSON.parse(pf) })
      const sf = stored("setFilter")
      if (sf) dispatchView({ type: "SET", field: "setFilter", value: JSON.parse(sf) })
      const serf = stored("seriesFilter")
      if (serf) dispatchView({ type: "SET", field: "seriesFilter", value: JSON.parse(serf) })
      const rf = stored("rarityFilter")
      if (rf) dispatchView({ type: "SET", field: "rarityFilter", value: JSON.parse(rf) })
      const lf = stored("lockedFilter")
      if (lf) dispatchView({ type: "SET", field: "lockedFilter", value: JSON.parse(lf) })
      const bf = stored("badgeFilter")
      if (bf) dispatchView({ type: "SET", field: "badgeFilter", value: JSON.parse(bf) === true })
    } catch {}
    try {
      for (const f of SCOPED_VIEW_FIELDS) localStorage.removeItem(legacySharedFilterKey(f))
    } catch {}
  }, [collectionSlug])

  // Persist the view to localStorage on every change
  useEffect(function() {
    try {
      const save = function(field: ViewField, value: unknown) { localStorage.setItem(collectionViewStorageKey(collectionSlug, field), JSON.stringify(value)) }
      save("sortKey", view.sortKey)
      save("sortDirection", view.sortDirection)
      save("playerFilter", view.playerFilter)
      save("setFilter", view.setFilter)
      save("seriesFilter", view.seriesFilter)
      save("rarityFilter", view.rarityFilter)
      save("lockedFilter", view.lockedFilter)
      save("badgeFilter", view.badgeFilter)
    } catch {}
  }, [collectionSlug, view.sortKey, view.sortDirection, view.playerFilter, view.setFilter, view.seriesFilter, view.rarityFilter, view.lockedFilter, view.badgeFilter])

  // Fetch collection_series for the current collection
  useEffect(function() {
    fetch("/api/collection-series?collection=" + encodeURIComponent(collectionSlug))
      .then(function(r) { return r.ok ? r.json() : null })
      .then(function(data) {
        if (!data || !Array.isArray(data.series)) return
        const map = new Map<number, CollectionSeriesEntry>()
        const opts: { label: string; seriesNumber: number }[] = []
        for (const s of data.series) {
          // 2026-09-24: the filter shows the SITE-WIDE series name (the one the
          // rows, edition and set pages use — "Series 2025-26"), not the retired
          // ordinal still stored in collection_series ("Series 7").
          const label = seriesPageLabel(s.series_number, s.display_label, collectionSlug)
          map.set(s.series_number, { series_number: s.series_number, display_label: label, season: s.season ?? null })
          opts.push({ label, seriesNumber: s.series_number })
        }
        setCollectionSeriesMap(map)
        setCollectionSeriesOptions(opts)
      })
      .catch(function() {})
  }, [collectionSlug])

  // ⚠ CHAIN-SCOPED, 2026-09-19. This used to read the single global
  // `rpc_owner_key`, which on `/candy-mlb/collection` meant a Top Shot user's
  // FLOW address was shown as "Signed in as" and auto-searched against Candy —
  // returning nothing, which reads as "you hold nothing here" rather than as the
  // wrong key. Flow collections resolve to the identical storage slot, so this
  // is a no-op for every collection that shipped before Candy.
  const ownerKeyChain = collectionObj?.dbChain
  useEffect(function() {
    setOwnerKey(getOwnerKeyForChain(ownerKeyChain))
    return onOwnerKeyChangeForChain(ownerKeyChain, function(key) { setOwnerKey(key) })
  }, [ownerKeyChain])

  // ── Warm cache: saved wallets + per-wallet wallet-search prefetch ─────────
  // Reads the user's saved wallets (5-min TTL) and fires background fetches
  // for every saved wallet that isn't the currently-viewed address, so that
  // clicking "Load" in the saved-wallets sidebar feels instant.
  const savedWalletsKey = ownerKey ? "saved-wallets:" + ownerKey : "saved-wallets:none"
  const savedWalletsFetcher = useCallback(async function() {
    if (!ownerKey) return { wallets: [] as any[] }
    // Session-gated route. A signed-OUT visitor who has looked a wallet up
    // carries an owner key on the device, so this fired a request that could
    // only 401 on every binder view (2026-12-06 four-way sweep) — the third
    // caller the 10-18 gate missed. Skip ONLY on a definite signed-out; an
    // unknown must not hide a signed-in collector's saved wallets.
    if ((await signedInOnce()) === false) return { wallets: [] as any[] }
    const res = await fetch("/api/profile/saved-wallets?ownerKey=" + encodeURIComponent(ownerKey))
    if (!res.ok) return { wallets: [] as any[] }
    return await res.json()
  }, [ownerKey])
  const { data: savedWalletsData } = useWarmCache<{ wallets?: any[] }>(
    savedWalletsKey,
    savedWalletsFetcher,
    { ttlMs: 5 * 60_000, enabled: !!ownerKey },
  )
  const prefetch = usePrefetch()
  const warm = useWarmup()
  const prefetchFiredRef = useRef(false)
  useEffect(function() {
    if (prefetchFiredRef.current) return
    if (!ownerKey) return
    if (!savedWalletsData) return
    const wallets = (savedWalletsData.wallets ?? []) as any[]
    if (!wallets.length) return
    prefetchFiredRef.current = true
    const current = (activeWallet || "").trim().toLowerCase()
    for (const w of wallets) {
      const addr = (w.wallet_addr ?? "").trim()
      const username = (w.username ?? "").trim()
      const input = username || addr
      if (!input) continue
      if (current && (addr.toLowerCase() === current || username.toLowerCase() === current)) continue
      const body = JSON.stringify({ input, offset: 0, limit: 50 })
      prefetch(
        "wallet-search:" + input,
        async function() {
          const res = await fetch("/api/wallet-search", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
          })
          if (!res.ok) throw new Error("wallet-search " + res.status)
          return await res.json()
        },
        90_000,
      )
    }
  }, [ownerKey, savedWalletsData, activeWallet, prefetch])

  // ── Fetch cost basis when wallet changes ──────────────────────────────────
  //
  // ⚠ THE MAP IS CLEARED ON EVERY WALLET CHANGE, not only when the wallet is
  // emptied. It used to clear only in the `!activeWallet` case, and BOTH
  // failure paths below leave state untouched — a non-ok response resolves to
  // `null` and the `.catch` is bare — so switching wallet A -> wallet B while
  // `/api/cost-basis` was down kept A's acquisitions in state and rendered them
  // against B's rows: a cost basis and a P&L attributed to Moments the reader
  // does not own. That is the canon's worst sub-class, a false claim about the
  // reader's own account, and it is ACTIONABLE — a wrong P&L is something they
  // would act on.
  //
  // Clearing is the HONEST direction and not merely the safe one: an empty map
  // makes `PortfolioSummary` suppress its cost/P&L panel outright and makes the
  // table's Cost column render an em dash, so a failed read understates instead
  // of asserting. (The row-level `costBasis` on the moments payload is a
  // separate source and is unaffected — this clears only what THIS read owns.)
  useEffect(function() {
    setCostBasis(new Map())
    // An address searches as itself; a username waits for the address it resolved to.
    const costWallet = looksLikeAddress(activeWallet) ? activeWallet : resolvedAddress
    if (!costWallet) return
    let cancelled = false
    // Session-gated (proxy 401s a signed-out fetch): skip only on a DEFINITE
    // signed-out, so the empty map is the same "nothing to show" a 401 gave.
    signedInOnce()
      .then(function(si) {
        if (si === false) return null
        return fetch("/api/cost-basis?wallet=" + encodeURIComponent(costWallet) + "&collection=" + encodeURIComponent(collectionSlug))
          .then(function(r) { return r.ok ? r.json() : null })
      })
      .then(function(data) {
        if (cancelled || !data) return
        const map = new Map<string, { buyPrice: number; acquiredDate: string; fmvAtAcquisition: number | null; acquisitionMethod: string | null; costBasisLabel: string | null }>()
        for (const item of (data.acquisitions ?? [])) {
          const method = item.acquisition_method ?? null
          map.set(item.nft_id, {
            buyPrice: Number(item.buy_price),
            acquiredDate: item.acquired_date,
            fmvAtAcquisition: item.fmv_at_acquisition != null ? Number(item.fmv_at_acquisition) : null,
            acquisitionMethod: method,
            costBasisLabel: acquisitionMethodLabel(method),
          })
        }
        setCostBasis(map)
      })
      .catch(function() {})
    return function() { cancelled = true }
  }, [activeWallet, resolvedAddress, collectionSlug])

  // ── Background cache refresh: detect new on-chain moments ─────────────────
  useEffect(function() {
    if (!activeWallet) return
    let cancelled = false
    signedInOnce()
      .then(function(si) {
        if (si === false) return null
        return fetch("/api/cache-refresh?wallet=" + encodeURIComponent(activeWallet) + "&collection=" + encodeURIComponent(collectionSlug))
          .then(function(r) { return r.ok ? r.json() : null })
      })
      .then(function(data) {
        if (cancelled || !data) return
        if (data.new_stubs_inserted > 0) {
          console.log("[collection] cache-refresh found " + data.new_stubs_inserted + " new moments, reloading page 1")
          // RETURNED so the `.catch` below owns its failure. It was a floating
          // promise: a failed reload escaped as an unhandled rejection (the
          // beacon's "SyntaxError: failed to parse", 2026-09-26). Page 1 is
          // already on screen, so a failed background reload leaves it there.
          return fetchPaginatedMoments(activeWallet, 1, serverSortBy, false, true)
        }
      })
      .catch(function() {})
    return function() { cancelled = true }
  }, [activeWallet, collectionSlug])

  // ── FCL wallet connection (for own-collection detection) ───────────────────
  useEffect(function() {
    let cancelled = false
    import("@onflow/fcl")
      .then(function(fcl) {
        fcl.currentUser.subscribe(function(user: { addr?: string | null }) {
          if (!cancelled) setConnectedWallet(user?.addr ?? null)
        })
      })
      .catch(function() {})
    return function() { cancelled = true }
  }, [])

  // ── Badge enrichment ────────────────────────────────────────────────────────

  async function enrichWithBadges(rowsIn: MomentRow[]): Promise<MomentRow[]> {
    if (!rowsIn.length) return rowsIn
    try {
      // ⛔ ASK FOR THE ROWS' OWN EDITIONS (2026-10-17), not every edition of
      // their players. The map below is keyed by edition and read only by
      // `row.editionKey`, so any other edition fetched was never used — and the
      // player-name lookup was both the cost and a defect:
      //   · cost: up to 10 SERIAL pages of 500 per 50 players, each an OR of 50
      //     `ilike`s. Measured on prod, a 15K-Moment wallet's first page waited
      //     3 pages × ~1.4 s — rows arrived at 1.2 s and rendered at ~5.3 s.
      //   · defect: a row was badged only if badge_editions.player_name ALSO
      //     ilike-matched its own name. 175 of one wallet's 15,392 rows (1.1 %)
      //     lost their badges to diacritics and renames (Alperen Şengün vs
      //     Sengun, Skylar Diggins-Smith, Jimmy Butler III). A NAME is not a
      //     PERSON; the edition key is the identity.
      // One edition key = at most one badge_editions row (unique on
      // external_id + collection_id), so a chunk of EDITION_CHUNK keys is one
      // request with no paging.
      const editionKeys = Array.from(new Set(
        rowsIn.map((r: MomentRow) => r.editionKey?.trim()).filter(Boolean)
      )) as string[]
      if (!editionKeys.length) return rowsIn
      const EDITION_CHUNK = 100
      const allEditions: any[] = []
      // Never Top Shot's badges under another collection's name: an unmapped
      // slug reads no badges and says so (unreachable today — the map is complete).
      const collectionIdParam = ownLookup(COLLECTION_UUID_BY_SLUG, collectionSlug)
      if (!collectionIdParam) { setBadgesPartial(true); return rowsIn }
      for (let i = 0; i < editionKeys.length; i += EDITION_CHUNK) {
        const chunk = editionKeys.slice(i, i + EDITION_CHUNK)
        const params = new URLSearchParams({
          mode: "all", limit: String(EDITION_CHUNK), editions: chunk.join(","),
          collection_id: collectionIdParam,
        })
        const res = await fetch("/api/badges?" + params.toString())
        if (!res.ok) { setBadgesPartial(true); continue }
        const json = await res.json()
        // The autograph half of the read failed: the badges are served, but a
        // missing "Autographed" pill is not evidence the edition is unsigned.
        if (json?.meta?.autographsRead === false) setBadgesPartial(true)
        allEditions.push(...(json.editions ?? []))
      }
      // ⛔ Keyed by EDITION (badge_editions.external_id = row.editionKey), never
      // player + series — see lib/collection/badge-match.ts for the defect that
      // keying caused (a 1/1 Ultimate wearing its player's Rookie Debut badges).
      const badgeMap = buildEditionBadgeMap(allEditions)
      return rowsIn.map((row: MomentRow) => {
        return { ...row, badgeInfo: badgeInfoForRow(row, badgeMap) }
      })
    } catch {
      setBadgesPartial(true)
      return rowsIn
    }
  }

  // ── FMV enrichment via batch /api/fmv endpoint ─────────────────────────────
  async function enrichFmv(rowsIn: MomentRow[]): Promise<MomentRow[]> {
    if (!rowsIn.length) return rowsIn
    try {
      const uniqueKeys = Array.from(new Set(
        rowsIn.map(function(r) { return r.editionKey }).filter(function(k): k is string { return !!k })
      ))
      if (!uniqueKeys.length) return rowsIn

      const fmvMap = new Map<string, { fmv: number; confidence: string; updatedAt: string | null }>()
      const BATCH = 100
      for (let i = 0; i < uniqueKeys.length; i += BATCH) {
        const batch = uniqueKeys.slice(i, i + BATCH)
        try {
          const res = await fetch("/api/fmv", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ editions: batch }),
          })
          if (!res.ok) continue
          const json = await res.json()
          if (Array.isArray(json.results)) {
            for (const r of json.results) {
              if (r.fmv && r.fmv > 0) {
                fmvMap.set(r.edition, { fmv: r.fmv, confidence: r.confidence, updatedAt: r.updatedAt })
              }
            }
          }
        } catch { /* batch failed, continue with next */ }
      }

      console.log("[FMV-ENRICH] " + fmvMap.size + " / " + uniqueKeys.length + " editions enriched with FMV")

      if (!fmvMap.size) return rowsIn
      return rowsIn.map(function(row) {
        if (!row.editionKey) return row
        const fmvData = fmvMap.get(row.editionKey)
        if (!fmvData) return row
        // Only overwrite if row has no FMV or zero FMV
        if (row.fmv && row.fmv > 0) return row
        // fmvCapped described the replaced price (if any) — this one is unchecked.
        return { ...row, fmv: fmvData.fmv, fmvComputedAt: fmvData.updatedAt, marketConfidence: fmvData.confidence as MomentRow["marketConfidence"], fmvCapped: null }
      })
    } catch {
      return rowsIn
    }
  }

  // Debounced offer enrichment — accumulates rows across page loads,
  // fires once after 2s idle, chunks into batches of 200 momentIds
  const pendingOfferRowsRef = useRef<MomentRow[]>([])
  const offerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  function flushOfferEnrichment() {
    const allRows = pendingOfferRowsRef.current
    pendingOfferRowsRef.current = []
    if (!allRows.length) return

    const CHUNK_SIZE = 200
    for (let i = 0; i < allRows.length; i += CHUNK_SIZE) {
      const chunk = allRows.slice(i, i + CHUNK_SIZE)
      const momentIds = chunk.map(function(r) { return r.momentId })
      const editionKeys = chunk.map(function(r) { return r.editionKey ?? "" })
      // Item 1: per-moment serial, aligned by index, so the route can fold in a
      // serial-grain offer that targets exactly this serial (can exceed the
      // edition offer).
      const serials = chunk.map(function(r) { return r.serial ?? null })
      const collectionId = ownLookup(COLLECTION_UUID_BY_SLUG, collectionSlug) ?? ""
      // #182 (2026-10-10): the EDITION's live low ask, from the same source chain
      // the team checklist uses (/api/best-asks). It fills editionLowAsk, which the
      // table already renders as "$x floor"; lowAsk stays "THIS moment is listed",
      // so the LISTED filter and the listing price are not touched. A failed read
      // leaves the field empty, which claims nothing.
      const askKeys = Array.from(new Set(editionKeys.filter(function(k) { return k.length > 0 })))
      if (collectionId && askKeys.length > 0) {
        fetch("/api/best-asks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ collectionId, editionKeys: askKeys }),
        })
          // A failed read throws to the catch and sets nothing; it is never
          // collapsed into an empty result.
          .then(function(r) { if (!r.ok) throw new Error("best-asks " + r.status); return r.json() })
          .then(function(d) {
            if (!d || !Array.isArray(d.results) || d.results.length === 0) return
            const askByKey = new Map<string, number>()
            for (const res of d.results) {
              if (typeof res.editionKey === "string" && typeof res.ask === "number" && res.ask > 0) askByKey.set(res.editionKey, res.ask)
            }
            if (!askByKey.size) return
            setRows(function(prev) {
              return prev.map(function(row) {
                const a = row.editionKey ? askByKey.get(row.editionKey) : undefined
                if (a == null || row.editionLowAsk != null) return row
                return { ...row, editionLowAsk: a }
              })
            })
          })
          .catch(function() {})
      }
      fetch("/api/best-offers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ momentIds, editionKeys, serials, collectionId }),
      })
        .then(function(r) { return r.ok ? r.json() : null })
        .then(function(d) {
          if (!d || !Array.isArray(d.results)) return
          const offerMap = new Map<string, { bestOffer: number; bestOfferType: "edition" | "serial" | null; editionOffer: number | null; bestOfferAgeHours: number | null }>()
          for (const result of d.results) {
            if (typeof result.bestOffer === "number" && result.bestOffer > 0) {
              // Determine edition-level offer from bestOfferType
              const editionOffer = result.bestOfferType === "edition" ? result.bestOffer : null
              offerMap.set(String(result.momentId), {
                bestOffer: result.bestOffer,
                bestOfferType: result.bestOfferType ?? null,
                editionOffer,
                // The API dates the WINNING leg only, and sends null for the two legs
                // that carry no confirmation time. Passed straight through.
                bestOfferAgeHours:
                  typeof result.bestOfferAgeHours === "number" ? result.bestOfferAgeHours : null,
              })
            }
          }
          if (!offerMap.size) return
          setRows(function(prev) {
            return prev.map(function(row) {
              const fresh = offerMap.get(row.momentId)
              if (!fresh) return row
              if (row.bestOffer && row.bestOffer >= fresh.bestOffer) return row
              return {
                ...row,
                bestOffer: fresh.bestOffer,
                bestOfferType: fresh.bestOfferType,
                editionOffer: fresh.editionOffer,
                bestOfferAgeHours: fresh.bestOfferAgeHours,
              }
            })
          })
        })
        .catch(function() {})
    }
  }

  function enrichOffers(momentRows: MomentRow[]) {
    if (!momentRows.length) return
    // Accumulate rows for batch processing
    pendingOfferRowsRef.current = pendingOfferRowsRef.current.concat(momentRows)
    // Reset the 2-second idle timer
    if (offerTimerRef.current) clearTimeout(offerTimerRef.current)
    offerTimerRef.current = setTimeout(flushOfferEnrichment, 2000)
  }

  // ── Server-paginated moments fetch ──────────────────────────────────────
  // ServerMoment type and the row mapping live in
  // @/lib/collection/server-moment (extracted for unit testing). The mapper
  // takes collectionObj?.sport as a param since it was the only closed-over value.

  // The filters the server applies to the list (the rest are applied to the loaded rows).
  const listScopeRef = useRef<Record<string, string>>({})
  function viewScope(): Record<string, string> {
    const scope: Record<string, string> = {}
    if (view.playerFilter !== "all") scope.player = view.playerFilter
    if (view.seriesFilter !== "all") {
      // Convert display label back to series number (dynamic collection_series
      // data first, Top Shot hardcoded-label fallback second).
      const sn = resolveSeriesParam(view.seriesFilter, collectionSeriesOptions)
      if (sn) scope.series = sn
    }
    if (view.rarityFilter !== "all") scope.tier = view.rarityFilter
    if (collectionSlug === "candy-mlb" && candyBrandRef.current) scope.property = candyBrandRef.current
    return scope
  }

  // Wallet-wide totals. Its own function since 2026-12-28: a binder that just grew (NewArrivals) re-reads them too.
  // `changed`: the binder was re-read a moment ago, so the edge copy (5 min fresh, 6 h stale) is the total from before it.
  // The edge ignores a no-cache request, so only a different address gets past it.
  // Resolves to where the wallet's read stands and the count behind the card (no view filter): "reading" = its first read is
  // running, "unread" = none is and none ever finished, "done" = the figures are the wallet's. null = this answered nothing.
  // maybePart: far less is stored than our last full read found, so the chain's count decides before a figure shows.
  function loadWalletSummary(trimmed: string, changed = false): Promise<{ state: "reading" | "unread" | "done"; total: number | null; maybePart: boolean } | null> {
    setWalletSummaryLoading(true)
    const summaryCollectionId = ownLookup(COLLECTION_UUID_BY_SLUG, collectionSlug) ?? ""
    // hydration-safe: runs after a search or a live check, only makes a request address, never rendered
    return fetch("/api/wallet-summary?wallet=" + encodeURIComponent(trimmed) + "&collection=" + encodeURIComponent(collectionSlug) + (summaryCollectionId ? "&collection_id=" + encodeURIComponent(summaryCollectionId) : "") + (changed ? "&changed=" + Date.now() : ""))
      .then(function(r) { return r.ok ? r.json() : null })
      .then(function(json) {
        // 2026-11-14: the only search fetch without this guard. A whale's summary (up to
        // ~25 s cold) answering after a smaller wallet was searched overwrote the newer
        // wallet's FMV / locked / cost-basis tiles with the whale's numbers.
        if (!json || json.error || lastSearchedRef.current !== trimmed) return null
        setWalletSummary({
          // 2026-11-07: the wallet card's count (see computeWalletStatRow); absent → undefined, never 0
          total_moments: typeof json.total_moments === "number" ? json.total_moments : undefined,
          wallet_fmv: Number(json.wallet_fmv) || 0,
          stale_fmv: Number(json.stale_fmv) || 0,
          stale_count: Number(json.stale_count) || 0,
          unlocked_fmv: Number(json.unlocked_fmv) || 0,
          unlocked_count: Number(json.unlocked_count) || 0,
          locked_fmv: Number(json.locked_fmv) || 0,
          locked_count: Number(json.locked_count) || 0,
          cost_basis: Number(json.cost_basis) || 0,
          current_fmv: Number(json.current_fmv) || 0,
          pnl: Number(json.pnl) || 0,
          moments_with_cost: typeof json.moments_with_cost === "number" ? json.moments_with_cost : undefined,
          stale_with_cost_count: typeof json.stale_with_cost_count === "number" ? json.stale_with_cost_count : undefined,
          // Same class: the "N not checked" lock line never rendered here because these two
          // were dropped. null from the route (older function) stays undefined, never 0.
          lock_unknown_fmv: typeof json.lock_unknown_fmv === "number" ? json.lock_unknown_fmv : undefined,
          lock_unknown_count: typeof json.lock_unknown_count === "number" ? json.lock_unknown_count : undefined,
          stale_locked_fmv: typeof json.stale_locked_fmv === "number" ? json.stale_locked_fmv : undefined,
          stale_unlocked_fmv: typeof json.stale_unlocked_fmv === "number" ? json.stale_unlocked_fmv : undefined,
          best_offer_total: typeof json.best_offer_total === "number" ? json.best_offer_total : undefined,
          best_offer_editions: typeof json.best_offer_editions === "number" ? json.best_offer_editions : undefined,
          best_offer_paired_fmv: typeof json.best_offer_paired_fmv === "number" ? json.best_offer_paired_fmv : undefined,
          best_offer_paired_offer: typeof json.best_offer_paired_offer === "number" ? json.best_offer_paired_offer : undefined,
        })
        if (typeof json.wallet_fmv === "number" && json.wallet_fmv > 0) {
          setWalletTotalFmv(json.wallet_fmv)
        }
        // Fire-and-forget on-demand lock refresh (Top Shot only — it's the display
        // whose staleness overstates locks). The old `lockedCount < 500` guard was
        // exactly backwards: it SKIPPED the wallets already showing many (stale) locks,
        // so an overstated whale never self-corrected. The server now refreshes the
        // STALEST held moments first + stamps lock_checked_at, and early-outs at ~one
        // indexed query when the wallet is already fresh, so firing on every TS view is
        // both safe and what makes the viewed wallet's lock count trustworthy.
        if (collectionSlug === "nba-top-shot") {
          signedInOnce()
            .then(function(si) { if (si !== false) return fetch("/api/cache-refresh?wallet=" + encodeURIComponent(trimmed) + "&refreshLocked=1") })
            .catch(function() {})
        }
        return {
          state: json.first_read === true ? "reading" as const : json.unread === true ? "unread" as const : "done" as const,
          total: typeof json.total_moments === "number" ? json.total_moments : null,
          maybePart: json.maybe_part === true,
        }
      })
      .catch(function() { return null })
      .finally(function() { if (lastSearchedRef.current === trimmed) setWalletSummaryLoading(false) })
  }

  // 2026-12-31 — follow a wallet's first read until the WALK says it is finished (wallet-summary's
  // `first_read`), not until the first rows land: a 10,603-Moment wallet was called loaded at 5,800.
  // `expected`: the chain's count; null when not known. 0 = quiet: the wallet may well be empty (All Day custody;
  // Golazos, whose look-up gives no count), so the card waits at "—" and claims nothing until the walk ends.
  // `part`: rows were already shown when the chain's larger count arrived (2027-01-01).
  function followFirstRead(trimmed: string, sort: string, expected: number | null, part = false) {
    const quiet = expected === 0
    chainPollRef.current.forEach(function(t) { clearTimeout(t) })
    // To 11 minutes, just past the longest a read can run: a 25,000-pin wallet was still loading when this stopped at 5.
    const delays = (quiet ? [4000, 9000, 20000, 45000, 90000] : [8000, 20000, 40000, 75000, 120000]).concat([150, 200, 250, 300, 360, 420, 480, 540, 600, 660].map(function(s) { return s * 1000 }))
    let busy = false
    let sawWalk = false
    let idleLooks = 0
    let unreadLooks = 0
    let stillLooks = 0
    let lastTotal = -1
    function stop() {
      chainPollRef.current.forEach(function(t) { clearTimeout(t) })
      chainPollRef.current = []
    }
    async function look(delay: number, last: boolean) {
      if (busy || lastSearchedRef.current !== trimmed) return
      busy = true
      try {
        const r = await fetchPaginatedMoments(trimmed, 1, sort, false, true)
        if (lastSearchedRef.current !== trimmed) return
        const read = r.totalCount > 0 || quiet || part ? await loadWalletSummary(trimmed, true) : null
        if (lastSearchedRef.current !== trimmed) return
        const reading = read?.state === "reading"
        // The card's own count when it is known: the list's may be cut down by a filter.
        const held = Math.max(r.totalCount, read?.total ?? 0)
        if (reading) rememberFirstRead(collectionSlug, trimmed, expected || null)
        // No read is open and none has ever finished. One just queued shows within a look or two; after three the page
        // says so, and keeps the figures off: a 0 nobody measured, or a part (2027-01-01).
        if (read?.state === "unread") {
          unreadLooks += 1
          if (unreadLooks >= 3) {
            stop()
            setFirstRead({ total: null, unread: true })
            forgetFirstRead(collectionSlug, trimmed)
            setChainReadNote("We haven't finished reading this wallet yet, so its total isn't shown. Search it again in about 15 minutes.")
            track("binder-first-read-unread", { collection: collectionSlug, held })
          }
          return
        }
        unreadLooks = 0
        // Nothing held and no walk open: a real zero. Two looks in a row, since a walk takes a moment to log its start.
        if (quiet && held === 0) {
          idleLooks = read?.state === "done" ? idleLooks + 1 : 0
          if (idleLooks >= 2 || (last && !reading)) {
            stop()
            setFirstRead(null)
            forgetFirstRead(collectionSlug, trimmed)
            return
          }
        }
        // Far short of the chain's count and no walk seen yet: it has not started, so that is not "finished". Once one
        // was seen open and has closed, what it loaded is the answer, short or not.
        if (reading) sawWalk = true
        const short = !sawWalk && expected !== null && held < expected * 0.9
        if (held > 0 && read?.state === "done" && !short) {
          stop()
          // The walk may have finished between the two reads: page 1 once more, so the list is whole too.
          const whole = await fetchPaginatedMoments(trimmed, 1, sort, false, true).catch(function() { return r })
          if (lastSearchedRef.current !== trimmed) return
          setChainReadNote("")
          setFirstRead(null)
          forgetFirstRead(collectionSlug, trimmed)
          track("binder-first-read-filled", { collection: collectionSlug, total: whole.totalCount, after_ms: delay, ...(quiet ? { quiet: true } : {}), ...(part ? { part: true } : {}) })
          return
        }
        if (part && expected !== null) {
          // Nothing added in three looks: the rest is not coming now. The figures go back up, called what they are.
          stillLooks = held > lastTotal ? 0 : stillLooks + 1
          lastTotal = Math.max(lastTotal, held)
          if (stillLooks >= 3 || last) {
            stop()
            setFirstRead(null)
            forgetFirstRead(collectionSlug, trimmed)
            setChainReadNote("Showing " + held.toLocaleString("en-US") + " of the " + expected.toLocaleString("en-US") + " " + unitWord + " this wallet holds. We haven't read the rest yet, so its total is higher than this.")
            return
          }
          setChainReadNote("Reading the rest of this wallet — " + held.toLocaleString("en-US") + " of " + expected.toLocaleString("en-US") + " " + unitWord + " in so far. Its value appears when the read finishes; no need to search again.")
          return
        }
        if (held > 0) {
          setChainReadNote("Still reading this wallet for the first time — " + held.toLocaleString("en-US") + " " + unitWord + " in so far. Its value appears when the read finishes; no need to search again.")
        }
        if (last) setChainReadNote("We're still reading this wallet from the blockchain. Check back in a few minutes — the " + unitWord + " it holds are not lost, just not loaded yet.")
      } catch {
        if (last && quiet && lastSearchedRef.current === trimmed) setFirstRead(null)
      } finally {
        busy = false
      }
    }
    chainPollRef.current = delays.map(function(delay, i) {
      return setTimeout(function() { void look(delay, i === delays.length - 1) }, delay)
    })
  }

  // The binder has just been re-read from the chain: page 1 and the totals follow. Page 1 is already on screen, so a
  // failed reload leaves it there (handled, never an unhandled rejection).
  function reloadAfterArrivals() {
    if (!activeWallet) return
    fetchPaginatedMoments(activeWallet, 1, serverSortBy, false, true).catch(function() {})
    void loadWalletSummary(activeWallet, true)
  }

  // `fresh`: the caller KNOWS the list changed (new Moments were just found), so neither the 30 s warm copy nor the
  // browser's 30 s copy may answer; either one is the list from before the change.
  async function fetchPaginatedMoments(wallet: string, page: number, sort: string, append: boolean, fresh = false, totals = !append) {
    const params = new URLSearchParams({
      wallet,
      page: String(page),
      limit: "50",
      sortBy: sort,
      collection: collectionSlug,
    })
    // A page-1 read sets the list's scope; every later page of that list must use the same one, or its offsets count
    // a different list.
    if (!append) listScopeRef.current = viewScope()
    for (const [k, v] of Object.entries(listScopeRef.current)) params.set(k, v)
    // The wallet's total and acquisition stats come with a search's page 1; a later page or a re-sort would only
    // recompute the same numbers, and an answer without them leaves the ones on screen alone.
    if (!totals) params.set("totals", "0")

    const url = "/api/collection-moments?" + params.toString()
    // Zero-wait when a WarmupContext prewarm is fresh; otherwise fetchOrJoin so an
    // in-flight prewarm is SHARED (one query — no whale-wallet double-load).
    const cachedEntry = warm.read(url)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const json: any = (!fresh && cachedEntry && Date.now() - cachedEntry.fetchedAt < cachedEntry.ttlMs)
      ? cachedEntry.data
      : await warm.fetchOrJoin(url, async function() {
          const res = await (fresh ? fetch(url, { cache: "reload" }) : fetch(url))
          if (!res.ok) {
            const j = await res.json().catch(function() { return {} })
            // `message` is the sentence a reader can act on ("Candy MLB lives on
            // Solana; …"); `error` is the code ("chain_mismatch").
            throw new Error(j.message || j.error || "Failed to load moments")
          }
          return res.json()
        }, 30_000)
    const moments: ServerMoment[] = json.moments ?? []
    const momentRows = moments.map((m) => serverMomentToRow(m, rowLeague))

    // Sync the owner key to the resolved address so the sniper page can find
    // this wallet's owned IDs automatically (especially for username searches),
    // and so the Market tab's Owned/Locked column has a wallet to count.
    //
    // ⛔ 2026-09-19 — THIS WAS `resolvedWallet.startsWith("0x")` WRITING A SINGLE
    // GLOBAL KEY, and both halves were wrong once a second chain shipped. The
    // gate meant a Candy base58 address was NEVER written, so
    // `/candy-mlb/market`'s Owned column had no wallet to count — the
    // `/api/wallet/edition-counts` fix that landed earlier today (0 → 5 for a
    // real Candy wallet) was inert because its CALLER had nothing to pass it.
    // ⚠ And simply dropping the gate would have been worse: one global slot
    // means a Flow user searching a Candy wallet loses their Flow key and every
    // `0x`-gated Flow surface goes blank. The write is therefore chain-scoped
    // AND chain-checked — `isValidAddressForChain` means a Cadence address can
    // never land in the Solana slot or vice versa, whatever the route returns.
    const resolvedWallet: string | undefined = json.wallet
    // Only for the search still on screen, and only an address.
    if (resolvedWallet && wallet === lastSearchedRef.current && looksLikeAddress(resolvedWallet)) {
      setResolvedAddress(resolvedWallet)
    }
    try {
      if (resolvedWallet && ownerKeyMatchesChain(resolvedWallet, ownerKeyChain)) {
        // 2026-11-16 (save vs follow): for a SIGNED-IN collector the device key is
        // their OWN wallet, never the wallet on screen. Looking at a friend used to
        // make the friend "this device's profile": Sets read it before the saved
        // wallet (friend's set progress as yours), edition grids counted the
        // friend's moments as owned, the warm-up preloaded the friend. Write the
        // account's Flow wallet instead — which also repairs a device a past
        // search already pointed at someone else. Signed out, unknown (degraded)
        // or no account wallet: unchanged.
        // Candy (Solana slot): the account wallet is Flow, so it cannot fill that
        // slot and the searched wallet is kept, as before.
        // ⚠ The search can land BEFORE the session answers: then the wallet is
        // parked, and the effect below writes it (signed out) or the account
        // wallet (signed in) once the session is known — never the friend first.
        if (sessionOwnerRef.current.loading) {
          pendingDeviceKeyRef.current = resolvedWallet
        } else {
          const next = deviceOwnerKeyAfterSearch(resolvedWallet, sessionOwnerRef.current, ownerKeyChain)
          if (getOwnerKeyForChain(ownerKeyChain) !== next) {
            setOwnerKeyForChain(ownerKeyChain, next)
          }
        }
      }
    } catch {}

    // Accumulate owned flow IDs from this page into the ref, then persist
    // the full set to localStorage so the sniper page can read it.
    // moment_id from collection-moments is the same on-chain NFT ID as
    // sniper-feed's flowId, so they match for ownership lookups.
    try {
      for (const m of moments) {
        const id = m && m.moment_id ? String(m.moment_id) : ""
        if (id) ownedFlowIdsRef.current.add(id)
      }
      if (resolvedWallet) {
        localStorage.setItem(
          "rpc_owned_" + resolvedWallet,
          JSON.stringify(Array.from(ownedFlowIdsRef.current))
        )
      }
    } catch {}

    // Enrich with badges, then FMV via batch API
    const withBadges = await enrichWithBadges(momentRows)
    const withFmv = await enrichFmv(withBadges)

    // Append new pages at end — API returns pre-sorted results, so concat
    // preserves sort order without client-side re-sort (see filteredRows memo).
    if (append) {
      setRows(function(prev) { return appendUniqueRows(prev, withFmv) })
    } else {
      setRows(withFmv)
      setListGeneration(function(g) { return g + 1 })
    }
    setPaginatedPage(json.page ?? page)
    setPaginatedTotal(json.total_count ?? 0)
    setPaginatedTotalPages(json.total_pages ?? 0)
    if (typeof json.total_fmv === "number") setWalletTotalFmv(json.total_fmv)
    if (json.acquisitionStats) setAcquisitionStats(json.acquisitionStats)

    // Fire-and-forget: enrich best offers
    enrichOffers(withFmv)

    return { momentRows: withFmv, totalCount: json.total_count ?? 0 }
  }

  // `trigger` says what started the search (2026-12-06): "typed" is a person
  // pressing Search; "url" a wallet carried in the address; "saved" the
  // signed-in reader's own wallet; "device" this browser's last search. All but
  // "typed" fire on page load, so a crawler opening a binder link logged a
  // "wallet paste" (78 of them on 12-04, Meta's agent) — scripts/demand-read.sql
  // counts only typed searches as an action.
  const runSearch = useCallback(async function(query: string, trigger: "typed" | "url" | "saved" | "device" = "typed") {
    if (!query.trim()) return
    let trimmed = query.trim()
    // What the reader typed (a username, an SNS name or an address), kept as typed: it is
    // what this device replays on the next visit, and only a search that LOADED is kept.
    const typedRaw = trimmed
    const rememberTyped = function() {
      if (trigger !== "typed") return
      try { localStorage.setItem("rpc_last_wallet", typedRaw) } catch {}
    }
    // ── Solana: an SNS name (alice.sns / alice.sol) resolves to its wallet ──
    // (2026-09-25). There is no Candy username to type — Candy publishes no
    // profiles — and RPC's own usernames deliberately never expose addresses,
    // so an SNS name is the one name → wallet source. Three outcomes, three
    // sentences: a name that does not resolve is about the NAME; a failed
    // lookup is about US and must never read as "no such name".
    if (ownerKeyChain === "solana" && !isValidAddressForChain(trimmed, "solana") && parseSnsName(trimmed)) {
      setLoading(true)
      setError("")
      let status = 0
      let resolved: string | undefined
      try {
        const res = await fetch("/api/candy/resolve-name?q=" + encodeURIComponent(trimmed))
        status = res.status
        if (res.ok) {
          const j = (await res.json()) as { wallet?: unknown }
          if (typeof j?.wallet === "string") resolved = j.wallet
        }
      } catch {
        status = 0
      }
      setLoading(false)
      if (!resolved || !isValidAddressForChain(resolved, "solana")) {
        setError(
          status === 404
            ? `${trimmed} doesn't point at a Solana wallet. Paste the wallet address from your Candy account instead.`
            : "Couldn't look up that name right now. Try again, or paste the wallet address.",
        )
        return
      }
      trimmed = resolved
    }
    track("search-executed", {
      collection: collectionSlug,
      // ⛔ Was `startsWith("0x")`, so every Candy base58 address was reported to
      // telemetry as a USERNAME. `search-executed` is the only instrument that
      // says whether Candy search is used at all, and it was lying about 100% of
      // Candy searches. (Trevor's canon: distrust the instrument first.)
      input_kind: looksLikeAddress(trimmed) ? "address" : "username",
      trigger,
    })
    setInput(trimmed)
    setActiveWallet(trimmed)
    setResolvedAddress("")
    lastSearchedRef.current = trimmed
    // A new search starts unfiltered: a brand picked on the last wallet must not narrow this one.
    candyBrandRef.current = ""
    setCandyBrand("")
    // Reset accumulated owned flow IDs at the start of each new wallet search
    ownedFlowIdsRef.current = new Set<string>()
    // Task 15: Persist wallet address in URL for bookmarking and sharing
    try { router.replace("?wallet=" + encodeURIComponent(trimmed), { scroll: false }) } catch {}
    setLoading(true)
    setError("")
    setRows([])
    setBadgesPartial(false)
    setSummary(undefined)
    dispatchView({ type: "COLLAPSE_ALL" })
    setHasSearched(false)
    setWalletTotalFmv(null)
    setWalletSummary(null)
    setAcquisitionStats(null)
    setFirstRead(recallFirstRead(collectionSlug, trimmed))
    setPacksByTitle({})
    setPaginatedPage(1)
    setPaginatedTotal(0)
    setPaginatedTotalPages(0)
    // Clear any pending offer enrichment from previous search
    pendingOfferRowsRef.current = []
    if (offerTimerRef.current) { clearTimeout(offerTimerRef.current); offerTimerRef.current = null }
    setSalesSearchNonce(function(n) { return n + 1 });
    // UFC Strike on an APTOS account (2026-11-26): nothing to read on Flow — the Aptos half is read live
    // (/api/ufc/aptos-holdings?aptos=) by the effect below and fills the one table and the value tile.
    if (isUfcAptosBinder(collectionSlug) && isAptosAccountAddress(trimmed)) {
      // The outcome is recorded by that effect when the holdings answer: 0 here called every one of these empty.
      rememberTyped()
      setWalletSummaryLoading(false)
      setHasSearched(true)
      setLoading(false)
      setSetsData(null)
      void loadUfcCalloutSets(trimmed).then(function(d) { if (lastSearchedRef.current === trimmed) setSetsData(d) })
      return
    }
    try {
      const sort = sortKeyToServerSort(view.sortKey, view.sortDirection)
      setServerSortBy(sort)

      // UFC: scan + first enrich chunk on the Flow blockchain before reading
      // from the wallet_moments_cache. Background chunks continue server-side.
      let ufcEnrichPending = false
      // Session-gated like cost-basis / cache-refresh / wallet-packs (2026-11-16): the proxy sends a
      // signed-out POST to /login, so it was a wasted ~1 s round trip under a "Scanning…" banner that
      // could never scan. Skip only on a DEFINITE signed-out; the cached holdings still load below.
      if (collectionSlug === "ufc" && trimmed.startsWith("0x") && (await signedInOnce()) !== false) {
        try {
          setError("Scanning Flow blockchain for UFC moments...")
          const scanRes = await fetch("/api/ufc-wallet-scan", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ wallet: trimmed }),
          })
          if (scanRes.ok) {
            const scanJson = await scanRes.json()
            ufcEnrichPending = scanJson?.done === false
          }
          setError("")
        } catch {
          setError("")
        }
      }

      // Candy MLB (2026-11-08): read the pasted wallet LIVE from Solana first. The cache
      // below is otherwise only as fresh as the daily census, so a card bought or pulled
      // today was missing, a card sold today still showed, and a wallet created since the
      // last census showed nothing. A refresh that fails or does not finish still shows
      // the cached holdings — with a note that says they are the last daily read.
      setCandyLiveNote("")
      setCandyOtherNote("")
      setChainReadNote("")
      chainPollRef.current.forEach(function(t) { clearTimeout(t) })
      chainPollRef.current = []
      if (collectionSlug === "candy-mlb" && isValidAddressForChain(trimmed, "solana")) {
        setError("Reading this wallet on Solana…")
        let live: { ok?: boolean; complete?: boolean; skipped?: string; continuing?: boolean; other_candy?: { items?: number; collections?: Array<{ name?: string | null }> } | null } | null = null
        try {
          const ctl = new AbortController()
          const timer = setTimeout(function() { ctl.abort() }, 45000)
          const res = await fetch("/api/candy/wallet-refresh", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ wallet: trimmed }),
            signal: ctl.signal,
          })
          clearTimeout(timer)
          live = res.ok ? await res.json() : null
        } catch {
          live = null
        }
        setError("")
        const otherItems = Number(live?.other_candy?.items ?? 0)
        if (otherItems > 0) {
          const names = (live?.other_candy?.collections ?? []).map(function(c) { return c?.name }).filter(function(n): n is string { return !!n }).slice(0, 3)
          setCandyOtherNote(
            "This wallet also holds " + otherItems.toLocaleString("en-US") + " Candy collectible" + (otherItems === 1 ? "" : "s") +
            (names.length ? " (" + names.join(", ") + (live?.other_candy?.collections && live.other_candy.collections.length > names.length ? ", …" : "") + ")" : "") +
            " that RPC doesn't catalogue, so they aren't shown here."
          )
        }
        // 2026-12-04: the note named a clock time ("our last daily read (5:10 PM PT)"). That read goes through the
        // same provider as this one, so on a day the provider refuses both, the time named a read that did not happen.
        // 2026-12-09: a wallet too big for one request keeps being read in the background (continuing).
        if (live?.continuing === true && live.complete !== true) {
          setCandyLiveNote("This wallet is large, so we're finishing the live Solana read in the background — showing its holdings from our last completed read for now. Search again in a few minutes for the full read.")
        } else if (!live || (live.skipped !== "fresh" && live.complete !== true)) {
          setCandyLiveNote("Couldn't finish reading this wallet live from Solana — showing its holdings from our last completed read. Search again in a minute to retry.")
        }
      }

      if (collectionSlug === "ufc") askWalletRead(trimmed) // the one binder that mounts WalletReadNote
      // Primary: fetch paginated moments from Supabase cache (fast ~200ms)
      const searchStarted = performance.now()
      const { totalCount } = await fetchPaginatedMoments(trimmed, 1, sort, false)
      // 2026-11-16: search-executed said a search RAN, never whether it loaded — an empty
      // wallet and a failed read were invisible. `total` is the server's count (0 = loaded, empty).
      track("search-result", { collection: collectionSlug, ok: true, total: totalCount, ms: Math.round(performance.now() - searchStarted) })
      rememberTyped()

      // UFC background enrichment is still running — re-fetch in 30s to pick up newly enriched moments.
      if (ufcEnrichPending) {
        setTimeout(function() {
          fetchPaginatedMoments(trimmed, 1, sort, false, true).catch(function() {})
        }, 30000)
      }
      setHasSearched(true)
      console.log("[collection] paginated API returned page 1, total_count=" + totalCount)

      const asksChain = !!trimmed && collectionSlug !== "ufc" && collectionObj?.dbChain !== "solana"
      // Nothing cached and the chain not heard from yet: that is not a zero (2026-12-31).
      if (totalCount === 0 && asksChain) setFirstRead({ total: null })

      // Fetch accurate wallet-wide totals (FMV, locked/unlocked, cost basis, pnl)
      // via get_wallet_summary RPC — covers ALL moments, not just the loaded page.
      const summaryRead = loadWalletSummary(trimmed)
      void summaryRead.then(function(read) {
        // A reload part-way through a first read: the cache holds some of the wallet, so say so and follow it.
        if (totalCount === 0 || lastSearchedRef.current !== trimmed) return
        // "unread": a first read died part-way. The look-up below queues another.
        if (read?.state !== "reading" && read?.state !== "unread") {
          // The look-up below settles it, one way or the other.
          if (read?.maybePart && asksChain) {
            setFirstRead(function(prev) { return prev ?? { total: null } })
            return
          }
          // Finished since this tab last looked (or this read failed): the card may show what it has.
          setFirstRead(null)
          forgetFirstRead(collectionSlug, trimmed)
          return
        }
        setFirstRead(function(prev) { return prev ?? { total: null } })
        setChainReadNote("Still reading this wallet for the first time — " + totalCount.toLocaleString("en-US") + " " + unitWord + " in so far. Its value appears when the read finishes; no need to search again.")
        followFirstRead(trimmed, sort, null)
      })

      // Secondary: call wallet-search for summary stats only (total FMV, locked/unlocked counts)
      // This runs in parallel as a background fetch — does NOT block the moment display.
      // Skipped for UFC: wallet-search is driven by Top Shot GQL and has no UFC path.
      // Skipped for a Solana collection (Candy, 2026-12-06): the route answers a base58 address 400, so
      // every Candy binder load made one failing request. Its totals come from /api/wallet-summary.
      if (asksChain) {
        // The chain's count did not come, so a suspected part is shown as what it is: what is stored.
        const settleUnchecked = function() {
          void summaryRead.then(function(read) {
            if (totalCount === 0 || !read?.maybePart || lastSearchedRef.current !== trimmed) return
            setFirstRead(null)
            setChainReadNote("Showing what we have stored for this wallet. We couldn't check it against the blockchain just now, so it may hold more.")
          })
        }
        const walletSearchBody: Record<string, unknown> = { input: trimmed, offset: 0, limit: 50, collection: collectionSlug }
        if (collectionSlug === "nba-top-shot" && view.leagueFilter !== "all") walletSearchBody.league = view.leagueFilter
        fetch("/api/wallet-search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(walletSearchBody),
        })
          .then(function(r) { return r.ok ? r.json() : null })
          .then(function(json: WalletSearchResponse | null) {
            // A slower response for a wallet the user has since replaced must not land on the new one.
            // (A failed chain read leaves the card at "—": nothing cached and nothing heard is not a zero.)
            if (!json) { settleUnchecked(); return }
            if (lastSearchedRef.current !== trimmed) return
            setSummary(json.summary)
            // First look at an unwalked wallet: the chain holds moments the cache has none of yet.
            // The server queued the walk (wallet-search after()); followFirstRead re-reads on a backoff.
            const chainTotal = Number(json.summary?.totalMoments ?? 0)
            if (totalCount === 0 && chainTotal === 0) {
              // Golazos (2026-12-31): the look-up reads only the cache and queues the walk, so this 0 is "not read yet".
              // All Day: a wallet whose moments are all in Dapper custody reads 0 on chain too,
              // yet the queued walk's studio-index union fills it (live 11-30: 0 on chain → 6,415 in
              // ~90 s). Re-read quietly — no "still reading" claim about a wallet that may be empty.
              // Pinnacle: the same, and its read stores every pin named and priced.
              if (collectionSlug === "nfl-all-day" || collectionSlug === "laliga-golazos" || collectionSlug === "disney-pinnacle") followFirstRead(trimmed, sort, 0)
              else setFirstRead(null)
            }
            // 2027-01-01: some of the wallet is stored and the chain holds far more (one read 153 Moments, $61, of
            // 5,471). The look-up queued the rest. Against the card's own count, never the list's (it may be filtered).
            if (totalCount > 0 && chainTotal === 0) settleUnchecked()
            if (totalCount > 0 && chainTotal > 0) {
              void summaryRead.then(function(read) {
                if (lastSearchedRef.current !== trimmed || read?.state !== "done" || read.total === null) return
                if (read.total >= chainTotal * 0.9) {
                  // Whole after all: the collector sold since our last full read.
                  if (read.maybePart) { setFirstRead(null); forgetFirstRead(collectionSlug, trimmed) }
                  return
                }
                setFirstRead({ total: chainTotal })
                rememberFirstRead(collectionSlug, trimmed, chainTotal)
                setChainReadNote("Reading the rest of this wallet — " + read.total.toLocaleString("en-US") + " of " + chainTotal.toLocaleString("en-US") + " " + unitWord + " in so far. Its value appears when the read finishes; no need to search again.")
                track("binder-part-read", { collection: collectionSlug, held: read.total, chain_total: chainTotal })
                followFirstRead(trimmed, sort, chainTotal, true)
              })
            }
            if (totalCount === 0 && chainTotal > 0) {
              setFirstRead({ total: chainTotal })
              rememberFirstRead(collectionSlug, trimmed, chainTotal)
              setChainReadNote(
                "Reading this wallet from the blockchain for the first time — it holds " +
                chainTotal.toLocaleString("en-US") + " moment" + (chainTotal === 1 ? "" : "s") +
                ". They will appear here in a minute or two; no need to search again."
              )
              track("binder-first-read-pending", { collection: collectionSlug, chain_total: chainTotal })
              followFirstRead(trimmed, sort, chainTotal)
            }
            // (The client no longer echoes these rows to /api/wallet-cache:
            // /api/wallet-search persists them server-side, and the echo let a
            // client write arbitrary holdings into any wallet's cache.)
            // Note: cached_fmv_usd / cached_moment_count on saved_wallets are
            // deprecated — /profile reads live per-collection numbers from
            // get_wallet_collection_stats instead, so no patch is needed here.
          })
          .catch(settleUnchecked)
      }

      // Fire-and-forget: fetch sets data for "close to completing" callout.
      // ⛔ 2026-09-25 — TOP SHOT ONLY: /api/sets is the Top Shot tracker and
      // ran for every collection tab, so a Flow wallet on /laliga-golazos/
      // collection got a "CLOSE TO COMPLETING · Base Set" callout about its
      // TOP SHOT sets, linking to /nba-top-shot/sets — substitution, the face
      // where nothing fails.
      // 2026-10-26 (All Day parity): All Day reads its OWN tracker. Its totalMissingCost is a sum of FMV,
      // not asks, so PortfolioSummary shows All Day's callout without a dollar figure.
      const setsUrl = collectionSlug === "nba-top-shot"
        ? "/api/sets?wallet=" + encodeURIComponent(trimmed) + "&skipAsks=1"
        : collectionSlug === "nfl-all-day"
          ? "/api/allday-set-progress?wallet=" + encodeURIComponent(trimmed)
          : null
      if (setsUrl) {
        fetch(setsUrl)
          .then(function(r) { return r.ok ? r.json() : null })
          .then(function(d) { if (d && lastSearchedRef.current === trimmed) setSetsData(d) })
          .catch(function() {})
      } else if (collectionSlug === "disney-pinnacle") {
        // 2026-10-26 (Top Shot parity): Pinnacle's own Set Tracker backend (one slot per character).
        // A missing slot with no live ask is UNPRICED, so the callout's cost is a lower bound there.
        setSetsData(null)
        // Guarded like the fetch above: a previous wallet's slower answer must not overwrite this one's (2026-10-27).
        void loadPinnacleCalloutSets(trimmed).then(function(d) { if (lastSearchedRef.current === trimmed) setSetsData(d) })
      } else if (collectionSlug === "ufc") {
        // 2026-12-24 (Top Shot parity): UFC Strike's own tracker, priced from live Aptos asks; Moments held on
        // the linked Aptos accounts count.
        setSetsData(null)
        void loadUfcCalloutSets(trimmed).then(function(d) { if (lastSearchedRef.current === trimmed) setSetsData(d) })
      } else {
        setSetsData(null)
      }
      // Fire-and-forget: load sealed pack titles for this wallet. (The response's
      // totalSealedPacks was previously stored in a `sealedPackCount` state that
      // nothing ever read — dropped 2026-07-28; re-add a reader before the state.)
      setPacksFailed(false)
      setPacksSignedOut(false)
      setPacksByTitle({})
      // ⛔ Scoped to THIS collection (2026-10-19): the route read Top Shot's
      // PackNFT type for every collection, so an All Day set name was matched
      // against the wallet's Top Shot pack titles. A collection with no sealed-
      // pack source does not fetch at all; its table has no Packs column.
      if (!sealedPackSource) return
      // Signed out, the proxy 401s this, so it is not fetched. Since 2026-11-24 that is its own state
      // (packsSignedOut → no Packs column) rather than packsFailed ("?" on every row).
      signedInOnce()
        .then(function(si) {
          if (si === false) return "signed-out" as const
          return fetch("/api/wallet-packs?wallet=" + encodeURIComponent(trimmed) + "&collection=" + encodeURIComponent(collectionSlug))
            .then(function(r) { return r.ok ? r.json() : null })
        })
        .then(function(d) {
          // Three outcomes, three branches — not two. A non-OK response (d null)
          // and a 200 carrying `error` are BOTH failures; only the third case is
          // an answer, and only it may set the map.
          // A late answer for a wallet the user has since searched away from must not land.
          if (lastSearchedRef.current !== trimmed) return
          if (d === "signed-out") { setPacksSignedOut(true); return }
          if (!d || d.error) { setPacksFailed(true); return }
          if (d.packsByTitle) setPacksByTitle(d.packsByTitle)
        })
        .catch(function() { if (lastSearchedRef.current === trimmed) setPacksFailed(true) })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong")
      track("search-result", { collection: collectionSlug, ok: false })
    } finally {
      setLoading(false)
    }
  }, [router, collectionSlug, sealedPackSource, ownerKeyChain, view.sortKey, view.sortDirection, view.playerFilter, view.seriesFilter, view.rarityFilter, view.leagueFilter])

  // Auto-search on mount: prefer the raw input the user last typed
  // (rpc_last_wallet — username or address) over the resolved ownerKey.
  //
  // ⛔ `rpc_last_wallet` IS STILL ONE GLOBAL SLOT, unlike the owner key, because
  // it holds the RAW input — which may be a username, and a username has no
  // chain. So the guard lives at the point of USE instead: a seed that is
  // recognisably an address of ANOTHER chain is not searched here. Without it,
  // opening /candy-mlb/collection after searching a Flow wallet auto-ran that
  // Flow address against Candy, got zero rows, and rendered an EMPTY WALLET —
  // a fabricated absence about a wallet Candy was never asked about.
  //
  // ⚠ A non-address seed is a username, and only a chain that can RESOLVE one
  // should try: Candy's identity is an address (there is no Candy username to
  // type), so a leftover Top Shot handle must not be run against it either.
  // Nothing here narrows Flow — a non-canonical `0x…` reads as "unknown" and
  // falls through to the username arm exactly as it did before.
  useEffect(function() {
    // ⛔ 2026-09-25 — A URL WALLET OWNS THE PAGE. AutoSearchReader (the ?wallet=
    // / ?address= / ?q= reader) sits behind a Suspense boundary and mounts
    // AFTER this effect, so on `/candy-mlb/collection?wallet=0xbd94…` this seed
    // fired FIRST with the device's saved Candy wallet, the URL search then
    // failed its chain check, and the page rendered the refusal ABOVE the
    // saved wallet's $4,285 — a different wallet's holdings under a URL naming
    // the one that was asked about. When the URL names a wallet, nothing else
    // may be searched here, whatever that search's outcome.
    let urlNamesWallet = false
    try {
      const sp = new URLSearchParams(window.location.search)
      urlNamesWallet = !!((sp.get("wallet") || sp.get("address") || sp.get("q") || "").trim())
    } catch {}
    if (urlNamesWallet) return
    // 2026-11-07 — A SIGNED-IN READER'S SAVED WALLET OWNS THE PAGE TOO. The seed is a
    // device memory; the account is the better witness. Wait for the session, and for
    // a signed-in reader wait for AutoSearchReader's saved-wallet answer: only a
    // reader with NO saved wallet here falls back to this device's last search. A
    // failed identity read (degraded) is unknown, not signed in — the seed runs.
    if (sessionOwner.loading) return
    if (sessionOwner.userId && !sessionOwner.degraded && !noSavedWallet) return
    if (rows.length === 0 && !loading && !lastSearchedRef.current) {
      let saved = ""
      try { saved = localStorage.getItem("rpc_last_wallet") || "" } catch {}
      // ⛔ NO profile-wallet seed here (added 2026-09-28, REMOVED 2026-09-29).
      // A signed-in reader is already covered by AutoSearchReader's saved-wallet
      // fallback: measured over every Flow collection, a profile-wallet seed
      // served 0 accounts it did not, and for 1 account (saved wallet ≠ profile
      // wallet) it fired a SECOND search for a different wallet — last response
      // wins. One account-level source per page.
      const candidate = saved || ownerKey
      const seedChain = candidate ? detectAddressChain(candidate) : "unknown"
      const seedUsableHere = !candidate
        ? false
        : seedChain !== "unknown"
          ? ownerKeyMatchesChain(candidate, ownerKeyChain)
          : supportsUsernameSearch
      const seed = seedUsableHere ? candidate : ""
      if (seed) {
        setInput(seed)
        runSearch(seed, "device")
        // Check if this query matches a seeded (pre-cached) wallet.
        // ⚠ `/api/seeded-wallets` takes a USERNAME. Gating on `!startsWith("0x")`
        // sent every Candy base58 ADDRESS down the username path — a wasted
        // round trip on every mount that could never match.
        if (!looksLikeAddress(seed)) {
          fetch("/api/seeded-wallets?username=" + encodeURIComponent(seed))
            .then(function(r) { return r.ok ? r.json() : null })
            .then(function(json) {
              const hit = json && Array.isArray(json.wallets) && json.wallets[0]
              if (!hit || !hit.last_refreshed_at) return
              const ageMs = Date.now() - new Date(hit.last_refreshed_at).getTime()
              if (ageMs < 2 * 60 * 60 * 1000) setIsSeededPreloaded(true)
            })
            .catch(function() {})
        }
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerKey, sessionOwner.loading, sessionOwner.userId, sessionOwner.degraded, noSavedWallet])

  // Auto-paginate: after initial search, fetch remaining pages automatically
  useEffect(function() {
    if (!hasSearched || !activeWallet || paginatedPage >= paginatedTotalPages || loading) return
    let cancelled = false
    // `paginatedPage` counts 50-row pages (fetchPaginatedMoments, Load More); this loop reads four of them at a time.
    // 2026-12-22: at 50 a 16,264-Moment wallet took ~326 requests, each re-sorting the whole wallet server-side AND
    // recomputing its total and stats (~130,000 blocks a request, still running minutes later). The API pages by offset
    // ((page-1)*limit), so chunks are counted from the top: the first may repeat rows already on screen, and
    // appendUniqueRows drops them. Phones load everything too, because the filters read only loaded rows.
    const PAGES_PER_CHUNK = 4

    const scope = listScopeRef.current

    async function autoPaginate() {
      setLoadingMore(true)
      let currentPage = paginatedPage
      while (currentPage < paginatedTotalPages && !cancelled) {
        try {
          await new Promise(function(resolve) { setTimeout(resolve, 300) })
          if (cancelled) break
          const chunk = Math.floor(currentPage / PAGES_PER_CHUNK) + 1
          const params = new URLSearchParams({
            wallet: activeWallet,
            page: String(chunk),
            limit: String(50 * PAGES_PER_CHUNK),
            sortBy: serverSortBy,
            collection: collectionSlug,
            totals: "0",
          })
          for (const [k, v] of Object.entries(scope)) params.set(k, v)
          const res = await fetch("/api/collection-moments?" + params.toString())
          if (!res.ok) break
          const json = await res.json()
          const moments: ServerMoment[] = json.moments ?? []
          if (moments.length === 0) break
          const momentRows = moments.map((m) => serverMomentToRow(m, rowLeague))
          const withBadges = await enrichWithBadges(momentRows)
          const withFmv = await enrichFmv(withBadges)
          if (cancelled) break
          setRows(function(prev) { return appendUniqueRows(prev, withFmv) })
          currentPage = Math.min(chunk * PAGES_PER_CHUNK, paginatedTotalPages)
          setPaginatedPage(currentPage)
          enrichOffers(withFmv)
        } catch {
          break
        }
      }
      // ⚠ GUARDED, and this is the ONE state update in the loop that was not.
      // Every other write checks `cancelled`; this trailing one ran unconditionally,
      // and the loop can only reach it up to ~300 ms AFTER the effect was torn down
      // (the first thing each iteration does is await a 300 ms timer, and the
      // cancellation is only observed when that timer resolves).
      //
      // Two consequences, one per environment. In a browser: the effect re-runs on
      // wallet/total-pages change, so the OLD run's `setLoadingMore(false)` lands
      // after the NEW run's `setLoadingMore(true)` and clears the spinner while the
      // new wallet is still paginating. Under vitest+jsdom: the file's environment
      // is gone by then, so React's dispatchSetState throws
      // `ReferenceError: window is not defined` as an UNHANDLED REJECTION — which
      // fails the component job with every test passing (CI run 32536511776) and
      // reads like an unrelated flake, because the throw is attributed to whichever
      // file happened to be running.
      if (!cancelled) setLoadingMore(false)
    }

    autoPaginate()
    return function() { cancelled = true }
    // `loading` is a dependency on purpose: a new sort or brand sets it, which stops the old list's loop (it used to run
    // on and append the OLD order, then report "All N loaded" with rows missing), and clearing it starts the new one.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSearched, activeWallet, paginatedTotalPages, loading, listGeneration])

  // 2026-12-22: filters are saved per collection and sent with the first read, so a list opened under a saved "LeBron
  // James" held only his rows, and clearing the filter still showed only those. When a filter the LIST was read with
  // changes, read the list again. A list read without one already holds everything and is filtered on screen.
  useEffect(function() {
    if (!hasSearched || !activeWallet || loading || isAptosAccountAddress(activeWallet)) return
    const want = viewScope()
    if (["player", "series", "tier"].every(function(k) { return !(k in listScopeRef.current) || listScopeRef.current[k] === want[k] })) return
    setRows([])
    setPaginatedPage(0)
    setBadgesPartial(false)
    setLoading(true)
    fetchPaginatedMoments(activeWallet, 1, serverSortBy, false, false, false)
      .catch(function(err) { setError(err instanceof Error ? err.message : "Filter failed") })
      .finally(function() { setLoading(false) })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.playerFilter, view.seriesFilter, view.rarityFilter, hasSearched, activeWallet, loading])

  // 2026-12-23: this used to write `rpc_last_wallet` here, BEFORE the search ran. A typo
  // ("0xZZZZ-not-a-wallet") was remembered, and the next visit to the bare Binder URL
  // replayed it and opened on "We couldn't find that wallet" before the reader typed
  // anything. runSearch now remembers a typed search only once it has loaded.
  async function handleSearch() {
    await runSearch(input)
  }

  async function handleLoadMore() {
    if (!activeWallet) return
    setLoadingMore(true)
    setError("")
    try {
      await fetchPaginatedMoments(activeWallet, paginatedPage + 1, serverSortBy, true)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong")
    } finally {
      setLoadingMore(false)
    }
  }

  // Pro-allowlist CSV export of the CURRENT filtered view (moved out of the
  // sort-bar JSX in the Step 3b extraction; body verbatim).
  function handleExportCsv() {
    const wallet = connectedWallet || ownerKey || input.trim()
    const csvString = buildCollectionCsv(filteredRows, collectionSeriesMap)
    const dateStr = new Date().toISOString().slice(0, 10)
    const filename = "rpc-collection-" + (wallet || "unknown") + "-" + dateStr + ".csv"
    const blob = new Blob([csvString], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }

  // A brand pick is a new list: back to page 1 through the brand's own read (like a server sort change).
  function pickCandyBrand(slug: string) {
    if (slug === candyBrandRef.current) return
    candyBrandRef.current = slug
    setCandyBrand(slug)
    if (!activeWallet) return
    setRows([])
    setPaginatedPage(0)
    setBadgesPartial(false)
    setLoading(true)
    fetchPaginatedMoments(activeWallet, 1, serverSortBy, false)
      .catch(function(err) { setError(err instanceof Error ? err.message : "Filter failed") })
      .finally(function() { setLoading(false) })
  }

  function toggleSort(next: SortKey) {
    let newDir: "asc" | "desc"
    if (view.sortKey === next) {
      newDir = view.sortDirection === "asc" ? "desc" : "asc"
    } else {
      newDir = "desc"
    }
    dispatchView({ type: "SET_SORT", key: next, direction: newDir })
    // For server-sortable columns, re-fetch from page 1 with new sort
    // ⚠ The SAME list filter-sort.ts skips its client re-sort for. A private copy
    // here lacked "paid", so clicking Paid neither re-fetched nor re-sorted.
    // An Aptos account (UFC Strike) has no list on the API to re-read: every row is loaded and sorted on screen.
    // Asking anyway answered "Top Shot's username lookup is unavailable" over the reader's binder (2026-12-24).
    if (SERVER_SORTABLE_KEYS.includes(next) && activeWallet && !isAptosAccountAddress(activeWallet)) {
      const newServerSort = sortKeyToServerSort(next, newDir)
      setServerSortBy(newServerSort)
      setRows([])
      setPaginatedPage(0)
      setBadgesPartial(false)
      setLoading(true)
      fetchPaginatedMoments(activeWallet, 1, newServerSort, false, false, false)
        .catch(function(err) { setError(err instanceof Error ? err.message : "Sort failed") })
        .finally(function() { setLoading(false) })
    }
  }

  function toggleExpanded(momentId: string) {
    dispatchView({ type: "TOGGLE_EXPANDED", id: momentId })
  }

  async function copySeedCandidates() {
    const unique = new Map<string, ReturnType<typeof buildEditionSeedCandidate>>()
    for (const row of filteredRows) {
      const candidate = buildEditionSeedCandidate({
        editionKey: row.editionKey ?? null,
        setName: row.setName ?? null,
        playerName: row.playerName ?? null,
        parallel: row.parallel ?? row.subedition ?? null,
        subedition: row.subedition ?? row.parallel ?? null,
      })
      const key = (candidate.editionKey ?? "none") + "::" + (candidate.parallel ?? "Base")
      if (!unique.has(key)) unique.set(key, candidate)
    }
    await navigator.clipboard.writeText(JSON.stringify(Array.from(unique.values()), null, 2))
  }

  // ── Derived state ─────────────────────────────────────────────────────────

  // Build a lookup: normalized set name → pack count
  // Distribution titles look like "Base Set (Series 4)" or "Holo Icon"
  // We match by checking if a distribution title contains the set name
  const packLookup = useMemo(() => buildPackLookup(packsByTitle), [packsByTitle])

  // null = UNKNOWN (the read failed), 0 = a measured "no packs of this set".
  // The table renders those differently; collapsing them here is the defect.
  function getPackCount(setName: string): number | null {
    if (packsFailed) return null
    return computePackCount(packLookup, setName)
  }

  // ── UFC Strike across chains (2026-11-26, Trevor: "view this from a chain-agnostic view and can just
  // aggregate across the multiple chains/wallets"). Flow holdings come from the wallet cache (paged
  // above); Aptos holdings from /api/ufc/aptos-holdings, found from this Flow address through the
  // linked Aptos accounts. Both land in ONE table, each row tagged Flow or Aptos. The fetch result is
  // tagged with the wallet it answers, so a late answer for an older wallet is never shown.
  const [ufcAptos, setUfcAptos] = useState<{ wallet: string; state: UfcAptosState; rows: MomentRow[] } | null>(null)
  // An Aptos account searched directly is read live (?aptos=); a Flow address reads its linked accounts.
  const ufcAptosDirect = isUfcAptosBinder(collectionSlug) && isAptosAccountAddress(activeWallet)
  const ufcAptosWallet = isUfcAptosBinder(collectionSlug) && hasSearched
    ? (ufcAptosDirect ? activeWallet.toLowerCase() : FLOW_ADDRESS_RE.test(resolvedAddress) ? resolvedAddress : FLOW_ADDRESS_RE.test(activeWallet) ? activeWallet : "")
    : ""
  // 2026-11-27: a collector who saved BOTH a Dapper wallet and a UFC Strike Aptos account (dashboard) gets the
  // saved account's holdings in their OWN Flow binder too — a saved Aptos account is not linked to the Flow wallet
  // by migration, so the linked read alone never showed it. Only on the signed-in collector's own saved Flow
  // wallet; a looked-up wallet never borrows the viewer's Aptos account.
  const ownFlowBinder = isUfcAptosBinder(collectionSlug) && !ufcAptosDirect && !!sessionOwner.userId && !sessionOwner.degraded &&
    !!savedWalletLoaded && !!activeWallet && activeWallet.toLowerCase() === savedWalletLoaded.toLowerCase()
  const [savedUfcAptos, setSavedUfcAptos] = useState<string | null>(null)
  useEffect(() => {
    if (!ownFlowBinder) { setSavedUfcAptos(null); return }
    let live = true
    fetchSavedUfcAptosAccount().then(function(a) { if (live) setSavedUfcAptos(a) })
    return function() { live = false }
  }, [ownFlowBinder])
  const ufcAptosExtra = ownFlowBinder && savedUfcAptos ? savedUfcAptos : ""
  const ufcAptosKey = ufcAptosWallet ? ufcAptosWallet + (ufcAptosExtra ? "|" + ufcAptosExtra : "") : ""
  useEffect(() => {
    if (!ufcAptosWallet) return
    let live = true
    const key = ufcAptosKey
    const direct = isAptosAccountAddress(ufcAptosWallet)
    const readStarted = performance.now()
    const read = function(q: string): Promise<UfcAptosHoldingsAnswer> {
      return fetch("/api/ufc/aptos-holdings?" + q).then(async function(r) {
        if (!r.ok) throw new Error("aptos holdings " + r.status)
        return await r.json() as UfcAptosHoldingsAnswer
      })
    }
    const reads = [read((direct ? "aptos=" : "wallet=") + encodeURIComponent(ufcAptosWallet))]
    if (ufcAptosExtra && ufcAptosExtra !== ufcAptosWallet.toLowerCase()) reads.push(read("aptos=" + encodeURIComponent(ufcAptosExtra)))
    Promise.all(reads)
      .then(function(answers) {
        const { state, moments } = mergeUfcAptosAnswers(answers, direct)
        if (!live) return
        setUfcAptos({ wallet: key, state, rows: moments.map(aptosHoldingToRow) })
        // An Aptos account has no Flow read, so this answer is the search's outcome.
        if (direct) track("search-result", { collection: collectionSlug, ok: true, total: moments.length, ms: Math.round(performance.now() - readStarted) })
      })
      // Either read failing makes the Aptos half unknown — shown as not included, never as a partial total.
      .catch(function() {
        if (!live) return
        setUfcAptos({ wallet: key, state: { status: "failed" }, rows: [] })
        if (direct) track("search-result", { collection: collectionSlug, ok: false })
      })
    return function() { live = false }
  }, [ufcAptosWallet, ufcAptosExtra, ufcAptosKey, collectionSlug])
  const ufcAptosCurrent = ufcAptos && ufcAptos.wallet === ufcAptosKey ? ufcAptos : null
  const ufcAptosState: UfcAptosState | null = ufcAptosWallet ? (ufcAptosCurrent?.state ?? { status: "loading" }) : null
  const allRows = useMemo(function() {
    if (!isUfcAptosBinder(collectionSlug)) return rows
    const flow = rows.map(function(r) { return r.chain ? r : { ...r, chain: "flow" as const } })
    // 2026-12-24: an Aptos row shows what its owner paid (/api/cost-basis answers the wallet's owner only).
    return ufcAptosCurrent ? flow.concat(withAptosCostBasis(ufcAptosCurrent.rows, costBasis)) : flow
  }, [rows, collectionSlug, ufcAptosCurrent, costBasis])

  const batchEditionStats = useMemo(() => buildBatchEditionStats(allRows), [allRows])

  const availablePlayers = useMemo(() => buildPlayerOptions(allRows), [allRows])

  const availableSets = useMemo(() => buildSetOptions(allRows), [allRows])

  const availableRarities = useMemo(() => buildRarityOptions(allRows), [allRows])

  const availableSeries = useMemo(
    () => buildSeriesOptions(allRows, collectionSeriesMap),
    [allRows, collectionSeriesMap],
  )

  // ── Task 14: Detect duplicate editions ──────────────────────────────────
  const duplicateEditions = useMemo(function() {
    return computeDuplicateEditionKeys(allRows)
  }, [allRows])

  const filteredRows = useMemo(
    // ⚠ `lockedFilter` is persisted in localStorage ACROSS collections, so a
    // "Locked" picked on Top Shot would silently filter a Pinnacle wallet — a
    // collection with no locking and no lock filter on screen to undo it.
    () => computeFilteredSortedRows(allRows, collectionHasLocking(collectionSlug) ? view : { ...view, lockedFilter: "all" }, { collectionSeriesMap, duplicateEditions, batchEditionStats }),
    [allRows, collectionSlug, view.searchWithin, view.playerFilter, view.setFilter, view.seriesFilter, view.rarityFilter, view.lockedFilter, view.badgeFilter, view.filterBadges, view.filterHasOffer, view.filterListed, view.filterLoanDefaultsOnly, view.filterDupsOnly, duplicateEditions, view.sortKey, view.sortDirection, batchEditionStats, collectionSeriesMap]
  )

  const totals = useMemo(() => computeCollectionTotals(filteredRows), [filteredRows])
  // The value tile's fallback totals stay Flow-only for UFC: the Aptos half is added once, as its own
  // figure (WalletStatRow), so summing Aptos rows here too would count it twice.
  const summaryTotals = useMemo(
    () => (isUfcAptosBinder(collectionSlug) ? computeCollectionTotals(filteredRows.filter(function(r) { return r.chain !== "aptos" })) : totals),
    [collectionSlug, filteredRows, totals],
  )



  const nearCompleteSets = useMemo(
    () => computeNearCompleteSets(setsData?.sets),
    [setsData],
  )

  // Restore dismissed state from sessionStorage
  useEffect(function() {
    try {
      if (sessionStorage.getItem("rpc_dup_dismissed") === "true") dispatchView({ type: "SET", field: "dupDismissed", value: true })
    } catch {}
  }, [])


  // Signed in AND the wallet on screen is the saved one AutoSearchReader loaded.
  // A failed identity read (degraded) is UNKNOWN, not signed-in: keep the row.
  const signedInOwnBinder =
    !!sessionOwner.userId && !sessionOwner.degraded && !!savedWalletLoaded &&
    !!activeWallet && activeWallet.toLowerCase() === savedWalletLoaded.toLowerCase()

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="min-h-screen bg-[var(--rpc-black)] text-[color:var(--rpc-text-primary)] overflow-x-hidden">
      <Suspense fallback={null}>
        <AutoSearchReader
          onSearch={function(q: string, source: AutoSearchSource) {
            setSavedWalletLoaded(source === "saved" ? q : null)
            runSearch(q, source)
          }}
          onOwnWallet={function(q: string) { setSavedWalletLoaded(q) }}
          onNoSavedWallet={function() { setNoSavedWallet(true) }}
          collectionSlug={collectionSlug}
        />
      </Suspense>

      <div className="mx-auto max-w-[1600px] px-3 py-4 md:px-6">

        {/* Marketplace status banner — shown only when not healthy. Surfaces
            UFC/Golazos sunset language so collectors viewing their wallet
            understand why buy-flow CTAs elsewhere on RPC are disabled. */}
        <div style={{ marginBottom: 16 }}>
          <MarketplaceStatusBanner collectionSlug={collectionSlug} />
        </div>

        {/* Profile key indicator — hidden for a signed-in collector: their saved
            wallet (not a device key) is what this page shows. */}
        {/* 2026-11-16: hidden for ANY signed-in viewer (Trevor 11-07: the chip "brings
            no value for a signed-in user"); it showed while looking at someone else. */}
        {ownerKey && !signedInOwnBinder && !(sessionOwner.userId && !sessionOwner.degraded) && (
          <div
            className="mb-4 flex items-center gap-2 px-3 py-2"
            style={{
              border: "1px solid var(--rpc-border)",
              background: "var(--rpc-surface)",
              borderRadius: "var(--radius-md)",
              fontSize: "var(--text-xs)",
              color: "var(--rpc-text-muted)",
            }}
          >
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" />
            {/* 2026-09-25: this is the per-device profile key (the wallet this
                device treats as "you"), not a sign-in — RPC asks for identifiers
                only. An anonymous visitor who typed someone's username read
                "Signed in as 0xbd94…" here. */}
            This device&rsquo;s wallet <span style={{ fontWeight: 600, color: "var(--rpc-text-primary)" }}>{/* A base58 Solana address is 32–44 chars; the old Flow-only regex rendered it in full and blew out this chip. */}
            {ownerKey.length > 12 ? ownerKey.slice(0, 6) + "\u2026" + ownerKey.slice(-4) : ownerKey}</span>
            <span style={{ marginLeft: 4, color: "var(--rpc-text-muted)" }}>· the wallet you load here becomes this device&rsquo;s profile</span>
          </div>
        )}

        {/* Search bar — for a signed-in collector viewing their own saved wallet the
            row collapses to Share: the address box, Search and "Saved to profile" added
            nothing there (2026-11-07). */}
        {signedInOwnBinder ? (
          rows.length > 0 && input.trim() ? (
            <div className="mb-5 flex justify-end">
              <button
                onClick={async function() {
                  const r = await shareWalletCard(input.trim())
                  if (r !== "copied" && r !== "shared") return
                  flashCopied()
                }}
                title="Copy shareable collection card link"
                style={{
                  background: "transparent",
                  border: "1px solid var(--rpc-border)",
                  borderRadius: "var(--radius-md)",
                  padding: "8px 12px",
                  fontSize: "var(--text-sm)",
                  color: "var(--rpc-text-secondary)",
                  cursor: "pointer",
                }}
              >
                {copied ? "Link copied!" : "Share my collection"}
              </button>
            </div>
          ) : null
        ) : (
        <div className="mb-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <input aria-label="Wallet address or username"
            // Mobile Safari auto-capitalises and autocorrects the first word,
            // which corrupts a case-sensitive base58 Candy address or a mixed-case
            // Panini username (the dashboard's input had this since 10-18; the
            // public binder — the phone's second tab — did not, 2026-11-07).
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            enterKeyHint="search"
            value={input}
            onChange={function(e) { setInput(e.target.value) }}
            onKeyDown={function(e) { if (e.key === "Enter" && !loading && input.trim()) handleSearch() }}
            placeholder={shownSearchPlaceholder}
            className="w-full sm:max-w-lg"
            style={{
              background: "var(--rpc-surface-raised)",
              border: "1px solid var(--rpc-border)",
              borderRadius: "var(--radius-md)",
              padding: "8px 12px",
              color: "var(--rpc-text-primary)",
              outline: "none",
              // 2026-11-06: inputs do not inherit the page font, so this one
              // rendered in the browser's system sans beside every other lookup
              // box on the site (WalletSearch, the global search, rpc-filter-input),
              // which are all the brand mono.
              fontFamily: "var(--font-mono)",
              fontSize: 14,
            }}
            onFocus={function(e) { e.currentTarget.style.borderColor = "var(--rpc-red)" }}
            onBlur={function(e) { e.currentTarget.style.borderColor = "var(--rpc-border)" }}
          />
          {isSeededPreloaded && (
            <span
              title="This wallet is refreshed every 2 hours so it loads instantly"
              className="inline-flex items-center gap-1 self-start rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-amber-300"
            >
              <span aria-hidden>⚡</span> Pre-loaded
            </span>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              onClick={handleSearch}
              disabled={loading || !input.trim()}
              className="rpc-btn-primary"
              style={{
                opacity: loading || !input.trim() ? 0.5 : 1,
                cursor: loading || !input.trim() ? "not-allowed" : "pointer",
              }}
            >
              {loading ? pickLoading() : "Search"}
            </button>
            {rows.length > 0 && input.trim() && (
              <button
                onClick={async function() {
                  // Tagged share link + native sheet on touch (lib/share-link.ts);
                  // "copied" only when the copy or share actually happened.
                  const r = await shareWalletCard(input.trim())
                  if (r !== "copied" && r !== "shared") return
                  flashCopied()
                }}
                title="Copy shareable collection card link"
                style={{
                  background: "transparent",
                  border: "1px solid var(--rpc-border)",
                  borderRadius: "var(--radius-md)",
                  padding: "8px 12px",
                  fontSize: "var(--text-sm)",
                  color: "var(--rpc-text-secondary)",
                  cursor: "pointer",
                  transition: "background var(--transition-fast)",
                }}
                onMouseEnter={function(e) { e.currentTarget.style.background = "var(--rpc-surface-hover)" }}
                onMouseLeave={function(e) { e.currentTarget.style.background = "transparent" }}
              >
                {copied ? "Link copied!" : "Share"}
              </button>
            )}
            {/* Candy (Solana): a per-collection save. Flow wallets (below) go
                through the dashboard's resolve-and-associate, which fans one Dapper
                wallet out across all five Flow collections. */}
            {/* 2026-11-16: the wallet on screen is often a FRIEND's. Saving ("This
                is my collection") asks "Is <handle> your wallet?" first; Follow is
                the friend path and never touches saved_wallets. A username search
                carries its resolved address, so both work for it too. */}
            {collectionObj?.dbChain === "solana" && collectionObj.supabaseCollectionId && activeWallet && rows.length > 0 && (
              <SaveWalletToProfileButton
                key={activeWallet}
                wallet={activeWallet}
                label={searchedWalletLabel(activeWallet, resolvedAddress)}
                collectionUuid={collectionObj.supabaseCollectionId}
                dbChain={collectionObj.dbChain}
              />
            )}
              {/* 2026-10-24: Flow collections too — signed-in collectors searched their
                  own username here with no way to keep it. Saved the dashboard's way
                  (all Flow collections at once); hidden when signed out. */}
              {collectionObj?.dbChain === "flow" && collectionObj.supabaseCollectionId && activeWallet && rows.length > 0 && (
                <SaveWalletToProfileButton key={`flow-${resolvedAddress || activeWallet}`} wallet={resolvedAddress || activeWallet}
                  label={searchedWalletLabel(activeWallet, resolvedAddress)}
                  collectionUuid={collectionObj.supabaseCollectionId} dbChain={collectionObj.dbChain} via="flow-associate" />
              )}
              {(collectionObj?.dbChain === "flow" || collectionObj?.dbChain === "solana") && activeWallet && rows.length > 0 && (
                <WalletFollowButton key={`follow-${resolvedAddress || activeWallet}`} wallet={resolvedAddress || activeWallet}
                  label={searchedWalletLabel(activeWallet, resolvedAddress)} surface="binder" />
              )}
          </div>
        </div>
        )}

        {/* 2026-12-28: what just arrived and what it is worth, above the totals: it is what somebody opens the page for a minute after a pack. Takes the resolved ADDRESS: a username search has none
            until page 1 answers, and the live check refuses anything else. */}
        {hasSearched && !loading && (
          <NewArrivals wallet={resolvedAddress || activeWallet} collectionSlug={collectionSlug} onUpdated={reloadAfterArrivals} />
        )}

        {/* UFC Strike only: every other Flow binder follows its own first read above (followFirstRead). Signed out, this tab
            asked nobody and said "No UFC Strike moments found" of a wallet RPC had never read (2027-01-01). */}
        {collectionSlug === "ufc" && hasSearched ? (
          <WalletReadNote wallet={resolvedAddress || activeWallet} collections={["ufc_strike"]} onChange={reloadAfterArrivals} />
        ) : null}
        <PortfolioSummary
          hasSearched={hasSearched}
          walletSummary={walletSummary}
          walletTotalFmv={walletTotalFmv}
          totals={summaryTotals}
          paginatedTotal={paginatedTotal}
          walletSummaryLoading={walletSummaryLoading}
          acquisitionStats={acquisitionStats}
          rows={rows}
          costBasis={costBasis}
          nearCompleteSets={nearCompleteSets}
          collectionSlug={collectionSlug}
          connectedWallet={connectedWallet}
          ownerKey={ownerKey}
          input={input}
          ufcAptos={ufcAptosState}
          firstRead={firstRead}
        />

        {/* 2026-11-17: the account ask at the moment a SIGNED-OUT visitor has just seen their
            collection (62 look-ups in 30 days, 5 sign-in clicks after). Affirmatively signed out
            only — a loading or failed session read shows nothing. */}
        <AnonSaveCollectionCta
          show={hasSearched && !loading && !error && allRows.length > 0 && !!activeWallet &&
            !sessionOwner.loading && !sessionOwner.degraded && !sessionOwner.userId}
          wallet={activeWallet}
          collection={collectionSlug}
        />

        {/* UFC Strike on Aptos: since 2026-11-26 its Aptos Moments are rows in the one table below
            (tagged Aptos), and its value is in the tile above — no separate panel. */}

        {/* Filters + sort — only once there is something to filter. Before a
            wallet is loaded the first thing a phone visitor saw on MY BINDER
            (second tab since 2026-11-07) was five selects, a text filter, league
            toggles and sort chips that filtered NOTHING, with the wallet box
            and the honest "enter a username or wallet" line a screen below.
            `rows.length > 0` covers any load path that fills rows without
            flipping hasSearched. */}
        {hasSearched || rows.length > 0 ? (<>
        <CollectionFilterBar
          view={view}
          dispatchView={dispatchView}
          availablePlayers={availablePlayers}
          availableSets={availableSets}
          availableSeries={availableSeries}
          availableRarities={availableRarities}
          collectionSlug={collectionSlug}
        />

        {/* Sort buttons + quick toggles (Step 3b extraction — layout lives in
            CollectionSortBar; the CSV builder + Pro gate + debug handlers stay
            here so the component is purely presentational). */}
        <CollectionSortBar
          view={view}
          dispatchView={dispatchView}
          toggleSort={toggleSort}
          showLoanDefaultsToggle={view.filterLoanDefaultsOnly || rows.some(function(r) { return r.acquisitionMethod === "loan_default" })}
          showAutographsToggle={collectionSlug === "nba-top-shot" || collectionSlug === "nfl-all-day"}
          showCsvButtons={filteredRows.length > 0 && ["0xbd94cade097e50ac"].includes((connectedWallet || ownerKey || input.trim()).toLowerCase())}
          onExportCsv={handleExportCsv}
          fullCsvHref={"/api/portfolio-export?wallet=" + encodeURIComponent(connectedWallet || ownerKey || input.trim()) + "&collection=" + encodeURIComponent(collectionSlug)}
          debugMode={debugMode}
          showDebug={showDebug}
          onToggleShowDebug={function() { setShowDebug(function(prev) { return !prev }) }}
          onCopySeeds={copySeedCandidates}
        />
        </>) : null}

        {/* role=status: a failed lookup (or the UFC scan progress this box also
            carries) is announced, not only painted (2026-11-07). */}
        {error ? <div role="status" aria-live="polite" className="mb-4 rounded-lg border border-red-800 bg-red-950 p-3 text-red-300 text-sm">{error}</div> : null}
        {/* 2026-11-26: Candy is nine brands — what this wallet holds of each; a chip filters the Binder to it. */}
        {collectionSlug === "candy-mlb" && !error && isValidAddressForChain(activeWallet, "solana") ? <LeagueSplitStrip publisher="candy" owner={activeWallet} collection={collectionSlug} selected={candyBrand} onSelect={pickCandyBrand} /> : null}
        {/* 2026-12-24: sealed packs are not cards, so the Binder never showed them. Read after the live wallet read, which files them. */}
        {collectionSlug === "candy-mlb" && hasSearched && !loading && !error && isValidAddressForChain(activeWallet, "solana") ? <CandySealedPacks wallet={activeWallet} quiet /> : null}
        {candyLiveNote && !error ? <div role="status" aria-live="polite" className="mb-4 rounded-lg border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-3 text-sm text-[color:var(--rpc-text-secondary)]" data-testid="candy-live-note">{candyLiveNote}</div> : null}
        {candyOtherNote && !error ? <div role="status" aria-live="polite" className="mb-4 rounded-lg border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-3 text-sm text-[color:var(--rpc-text-secondary)]" data-testid="candy-other-note">{candyOtherNote}</div> : null}
        {chainReadNote && !error ? <div role="status" aria-live="polite" className="mb-4 rounded-lg border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)] p-3 text-sm text-[color:var(--rpc-text-secondary)]" data-testid="binder-chain-read-note">{chainReadNote}</div> : null}
        {/* 2026-12-28: an empty binder was a dead end; point at the collections this wallet does have. */}
        {hasSearched && !loading && !error && allRows.length === 0 && isValidAddressForChain(resolvedAddress || activeWallet, "flow")
          ? <HeldElsewhereNote wallet={resolvedAddress || activeWallet} collectionSlug={collectionSlug} /> : null}
        {/* The RESULT is announced too (2026-11-07): after Enter, focus stays in
            the wallet box and nothing told a screen reader the binder had
            loaded. sr-only, polite, and silent on a failed read — the error box
            above speaks then, and a failed read is never "0 moments". */}
        {hasSearched && !loading && !error ? (
          <div role="status" aria-live="polite" className="sr-only" data-testid="binder-result-status">
            {/* allRows: a UFC wallet whose Moments are all on Aptos is not "no moments" (2026-11-26). */}
            {allRows.length > 0
              ? `Loaded ${allRows.length.toLocaleString("en-US")}${paginatedTotal > rows.length ? ` of ${(paginatedTotal + allRows.length - rows.length).toLocaleString("en-US")}` : ""} moment${(paginatedTotal > rows.length ? paginatedTotal : allRows.length) === 1 ? "" : "s"}`
              : firstRead ? (firstRead.unread ? "This wallet has not been read yet" : "Still reading this wallet") : "Search finished — no moments to show for this wallet"}
          </div>
        ) : null}

        {/* Debug table */}
        {showDebug ? (
          <div className="mb-4 overflow-x-auto rounded-xl border border-[color:var(--rpc-border)] bg-[var(--rpc-surface)]">
            <table className="w-full min-w-[2000px] border-collapse text-xs">
              <thead className="bg-[var(--rpc-surface)]">
                <tr className="border-b border-[color:var(--rpc-border)] text-left">
                  {["Player","Series (raw)","Season","Acquired","Edition Key","Parallel","Scope Key","Held","Locked","Badge Score","Badges","TS Ask","Best Market","Row Low Ask","Row Offer","Edition Low Ask","Edition Offer","Last Sale","FMV","FMV Method","Reason"].map(function(h) { return <th scope="col" key={h} className="p-2 whitespace-nowrap">{h}</th> })}
                </tr>
              </thead>
              <tbody>
                {filteredRows.slice(0, 50).map(function(row) {
                  const scopeKey = buildEditionScopeKey({ editionKey: row.editionKey, setName: row.setName, playerName: row.playerName, parallel: row.parallel, subedition: row.subedition })
                  const counts = { owned: row.editionsOwned ?? batchEditionStats.get(scopeKey)?.owned ?? 0, locked: row.editionsLocked ?? batchEditionStats.get(scopeKey)?.locked ?? 0 }
                  return (
                    <tr key={"debug-" + row.momentId} className="border-b border-[color:var(--rpc-border)]">
                      <td className="p-2">{row.playerName}</td>
                      <td className="p-2">{row.series ?? "-"}</td>
                      <td className="p-2">{seriesIntToSeason(row.series, collectionSeriesMap)}</td>
                      <td className="p-2">{row.acquiredAt ? new Date(row.acquiredAt).toLocaleDateString() : "-"}</td>
                      <td className="p-2">{row.editionKey ?? "-"}</td>
                      <td className="p-2">{getParallel(row)}</td>
                      <td className="p-2">{scopeKey}</td>
                      <td className="p-2">{counts.owned}</td>
                      <td className="p-2">{counts.locked}</td>
                      <td className="p-2">{row.badgeInfo?.badge_score ?? "-"}</td>
                      <td className="p-2">{(row.badgeInfo?.badge_titles ?? []).filter(function(t) { return !row.badgeInfo?.is_three_star_rookie || !ROOKIE_BADGES_HIDDEN_WHEN_THREE_STAR.has(t) }).join(", ") || "-"}</td>
                      <td className="p-2">{formatCurrency(row.topshotAsk)}</td>
                      <td className="p-2">{row.bestMarket ?? "-"}</td>
                      <td className="p-2">{formatCurrency(row.rowLowAsk ?? getBestAsk(row))}</td>
                      <td className="p-2">
                        {formatCurrency(row.rowBestOffer ?? row.bestOffer)}
                        {/* ⚠ The bid side has the SAME single writer as the ask —
                            `offers-sweep` — and on 2026-08-29 it had not confirmed one
                            in 33 h (7,372 Top Shot editions). The age is computed by
                            the API, so no clock is read during render and this cannot
                            hydrate differently; it is absent until the post-mount fetch
                            resolves, which is the honest state before we know.
                            ⚠ `row.rowBestOffer` is a different, per-row value the age
                            does not describe — mark only when the API's own answer is
                            what is on screen. */}
                        {row.rowBestOffer == null &&
                          row.bestOffer != null &&
                          row.bestOfferAgeHours != null &&
                          row.bestOfferAgeHours >= ASK_STALE_HOURS && (
                            <span
                              className="rpc-mono"
                              style={{ display: "block", fontSize: 10, color: "var(--rpc-warning-text)", fontWeight: 600 }}
                              title={`We last confirmed this bid ${fmtAskAge(row.bestOfferAgeHours)} ago. It may already be withdrawn or beaten — open the marketplace before acting.`}
                            >
                              ⚠ bid unconfirmed {fmtAskAge(row.bestOfferAgeHours)}
                            </span>
                          )}
                      </td>
                      <td className="p-2">{formatCurrency(row.editionLowAsk)}</td>
                      <td className="p-2">{formatCurrency(row.editionBestOffer)}</td>
                      <td className="p-2">{formatCurrency(row.editionLastSale)}</td>
                      <td className="p-2">{formatCurrency(row.fmv)}</td>
                      <td className="p-2">{row.fmvMethod ?? "-"}</td>
                      <td className="p-2">{debugReasonLabel(row.marketDebugReason)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        {/* Main table / mobile cards (Step 3c extraction — mobile cards +
            desktop table + expanded panels live in CollectionMomentTable;
            the FMV-alert form state moved into it too). */}
        {badgesPartial && rows.length > 0 ? (
          <div role="status" data-testid="badges-partial-note" className="mb-2 text-xs" style={{ color: "var(--rpc-text-muted)" }}>
            Badges could not be loaded for some moments — badge pills and badge filters may be incomplete.
          </div>
        ) : null}
        <CollectionMomentTable
          isMobile={isMobile}
          filteredRows={filteredRows}
          rowsCount={allRows.length}
          summary={summary}
          stillReading={firstRead === null ? null : firstRead.unread ? "unread" : firstRead.total ? "reading" : "checking"}
          view={view}
          toggleExpanded={toggleExpanded}
          batchEditionStats={batchEditionStats}
          costBasis={costBasis}
          collectionSeriesMap={collectionSeriesMap}
          collectionSlug={collectionSlug}
          badgeCollectionId={badgeCollectionId}
          connectedWallet={connectedWallet}
          ownerKey={ownerKey}
          input={input}
          hasSearched={hasSearched}
          loading={loading}
          showDebug={showDebug}
          getPackCount={sealedPackSource && !packsSignedOut ? getPackCount : null}
          accent={accent}
          ufcAptosStatus={ufcAptosState?.status}
          ufcAptosDirect={ufcAptosDirect}
        />

        {paginatedPage < paginatedTotalPages ? (
          <div className="mt-6 flex flex-col items-center gap-2">
            <button onClick={handleLoadMore} disabled={loadingMore} className="rpc-table-load-more">
              {loadingMore ? pickLoading() : "Load More (" + (paginatedTotal - rows.length) + " remaining)"}
            </button>
            <span className="text-xs text-[color:var(--rpc-text-muted)]">
              Showing {rows.length} of {paginatedTotal} {collectionSlug === "disney-pinnacle" ? "pins" : "moments"}
            </span>
          </div>
        ) : hasSearched && paginatedTotal > 0 ? (
          <div className="mt-4 text-center text-xs text-[color:var(--rpc-text-muted)]">
            All {paginatedTotal} {collectionSlug === "disney-pinnacle" ? "pins" : "moments"} loaded
          </div>
        ) : null}

        {/* Value-moment email capture (2026-11-02) — the #1 outbound-click surface (172 of
            222 buy-link clicks in 30 days, per the 11-01 monthly review) carried no capture. Shown once a
            searched wallet's moments have rendered; same waitlist copy as /share (#214). */}
        {hasSearched && activeWallet && rows.length > 0 ? (
          <DealWatchCapture wallet={activeWallet} surface="collection" />
        ) : null}

        {/* Recent Sales */}
        <CollectionRecentSales searchNonce={salesSearchNonce} visible={hasSearched} collectionSlug={collectionSlug} collectionLabel={collectionObj?.label ?? null} />
      </div>
      <MomentDetailModal
        moment={view.selectedMoment ? {
          flowId: view.selectedMoment.flowId ?? view.selectedMoment.momentId,
          playerName: view.selectedMoment.playerName,
          setName: view.selectedMoment.setName,
          tier: view.selectedMoment.tier ?? null,
          serialNumber: getSerial(view.selectedMoment) ?? null,
          mintSize: getMint(view.selectedMoment) ?? null,
          fmv: view.selectedMoment.fmv ?? null,
          listingPrice: view.selectedMoment.lowAsk ?? null,
          bestOffer: view.selectedMoment.bestOffer ?? view.selectedMoment.editionBestOffer ?? null,
          marketConfidence: view.selectedMoment.marketConfidence ?? null,
          fmvCapped: view.selectedMoment.fmvCapped ?? null,
          badgeTitles: view.selectedMoment.badgeInfo?.badge_titles ?? [],
          officialBadges: (view.selectedMoment.officialBadges ?? []).map(function(b) { return BADGE_TYPE_TO_TITLE[b] ?? b }),
          imageUrlPrefix: null,
          buyUrl: null,
          acquisitionMethod: view.selectedMoment.acquisitionMethod ?? null,
          sourceAddress: view.selectedMoment.sourceAddress ?? null,
          loanPrincipal: view.selectedMoment.loanPrincipal ?? null,
          editionKey: view.selectedMoment.editionKey ?? null,
        } : null}
        collectionUrlSlug={collectionSlug}
        onClose={function() { dispatchView({ type: "SELECT_MOMENT", moment: null }) }}
      />
    </div>
  )
}

// ── Collection section (Moments | Packs sub-toggle) ─────────────────────
// After the 2026-07-18 IA reorg the Collection tab carries a Moments|Packs
// sub-toggle for Top Shot + NFL All Day (the collections with pack-ownership
// data). Moments is the existing wallet view (<WalletMomentsBody/>); Packs is
// the wallet's sealed-pack activity scoped to this collection
// (<WalletPacksView/>). Other collections render Moments-only with no sub-nav.
function CollectionSection() {
  const routeParams = useParams()
  const collectionSlug = (routeParams?.collection as string) ?? "nba-top-shot"
  const accent = getCollection(collectionSlug)?.accent ?? "var(--rpc-red)"
  const searchParams = useSearchParams()
  const router = useRouter()
  const section = subSectionFromParams(searchParams)
  const hasPacks = collectionHasWalletPackHistory(collectionSlug)
  const packsActive = hasPacks && section === "packs"

  // Moments sub-state: Owned | Sold (Trevor 2026-07-18). URL-param driven
  // (`?moments=sold`) so it stays deep-linkable, matching the `?section=packs`
  // convention PackSubNav established. Only meaningful on the Moments side.
  const momentsView = searchParams.get("moments") === "sold" ? "sold" : "owned"

  // 2026-11-07: Packs and Sold are OWN-WALLET views (their routes 403 any wallet not
  // saved on the account). They used to resolve their wallet from ?wallet= or the
  // per-device key, which on Trevor's laptop is an old 0x3795… key — so his Packs tab
  // asked for the wrong wallet and, 403'd, told a signed-in collector to "Sign in".
  // Order now: an explicit ?wallet=/?address= > the signed-in account's saved wallet
  // for this collection > the device key (signed out). `undefined` = still looking.
  const urlWallet = searchParams.get("wallet") || searchParams.get("address")
  const [savedWallet, setSavedWallet] = useState<string | null | undefined>(undefined)
  useEffect(function() {
    let cancelled = false
    fetchSavedWalletForCollection(collectionSlug)
      .then(function(addr) { if (!cancelled) setSavedWallet(addr ?? null) })
      .catch(function() { if (!cancelled) setSavedWallet(null) })
    return function() { cancelled = true }
  }, [collectionSlug])
  const ownWallet = urlWallet || savedWallet || null
  const ownWalletPending = !urlWallet && savedWallet === undefined

  const setMomentsView = (next: "owned" | "sold") => {
    const sp = new URLSearchParams(searchParams.toString())
    if (next === "sold") sp.set("moments", "sold")
    else sp.delete("moments")
    const qs = sp.toString()
    router.replace(qs ? `?${qs}` : "?", { scroll: false })
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {hasPacks && (
        <div style={{ display: "flex" }}>
          <PackSubNav accent={accent} active={packsActive ? "packs" : "moments"} momentsLabel={getEntityLabels(collectionSlug).units} />
        </div>
      )}

      {!packsActive && (
        <div style={{ display: "flex", gap: 6 }}>
          {(["owned", "sold"] as const).map((v) => {
            const on = momentsView === v
            return (
              <button
                key={v}
                type="button"
                onClick={() => setMomentsView(v)}
                aria-pressed={on}
                style={{
                  fontFamily: "var(--font-display)",
                  fontWeight: 700,
                  fontSize: 11,
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  padding: "6px 14px",
                  minHeight: 32,
                  borderRadius: 4,
                  cursor: "pointer",
                  background: on ? accentFill(accent) : "transparent",
                  // brand-exception: active state paints white text on the
                  // colored `accent` fill — theme-independent (text on a colored
                  // surface), so #fff is correct in both light and dark.
                  color: on ? labelOn(accent) : "var(--rpc-text-muted)",
                  border: `1px solid ${on ? accent : "var(--rpc-border)"}`,
                }}
              >
                {v === "owned" ? "Owned" : "Sold"}
              </button>
            )
          })}
        </div>
      )}

      {packsActive ? (
        <WalletPacksView collection={collectionSlug} wallet={ownWallet} walletPending={ownWalletPending} />
      ) : momentsView === "sold" ? (
        <WalletSoldMomentsView collection={collectionSlug} wallet={ownWallet} walletPending={ownWalletPending} />
      ) : (
        <WalletMomentsBody />
      )}
    </div>
  )
}

export default function CollectionTabClient() {
  return (
    <Suspense
      fallback={
        <div className="rpc-mono" style={{ padding: 24, color: "var(--rpc-text-muted)" }}>
          Loading…
        </div>
      }
    >
      <CollectionSection />
    </Suspense>
  )
}

/** "@handle" for a username search, else the shortened address — for the save confirm. */
function searchedWalletLabel(searched: string, resolved: string): string {
  const raw = searched.trim()
  if (raw && !isSupportedAddress(raw)) return "@" + raw.replace(/^@/, "")
  return truncateAddressForDisplay(resolved || raw)
}
