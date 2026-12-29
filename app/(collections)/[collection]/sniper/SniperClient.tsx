"use client";
import { PINNACLE_VARIANTS } from "@/lib/pinnacle/variants";
import React from "react";

import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useWarmCache } from "@/lib/warmup/WarmupContext";
import { getCollection, COLLECTION_UUID_BY_SLUG, collectionHasLocking, collectionHasPage, marketplaceMomentUrl } from "@/lib/collections";
import { resolveListingUrl } from "@/lib/market-format";
import { PackSubNav, subSectionFromParams } from "@/components/collection/PackSubNav";
import PackSniperClient from "@/app/insights/pack-sniper/PackSniperClient";
import { getOwnerKey } from "@/lib/owner-key";
import { useOwnFlowWallet } from "@/lib/hooks/useOwnFlowWallet";
import { getEntityLabels } from "@/lib/entity-labels";
import { pinnacleRenderHref } from "@/lib/entity-href";
import MomentDetailModal from "@/components/MomentDetailModal";
import BadgeIcon from "@/components/BadgeIcon";
import { AUTOGRAPH_BADGE_SLUG, AUTOGRAPH_BADGE_TITLE } from "@/lib/autographs";
import SerialFmvBadge from "@/components/SerialFmvBadge";
import NetOfFeesNote from "@/components/sniper/NetOfFeesNote";

/** The fee note's resale wording on a Disney Pinnacle price drop (deal.priceAnchor). */
const RECENT_SALES_RESALE = "the median of its recent sales";
import { type LeagueValue } from "@/components/filters/LeagueFilter";
import { track } from "@/lib/telemetry/track";
import { proxyIpfsImageUrl } from "@/lib/ipfs-media";
import { useMobile } from "@/components/collection/use-mobile";
import { SniperThumbnailPreview } from "@/components/sniper/SniperThumbnailPreview";
import { SerialBadge } from "@/components/sniper/SerialBadge";
import SpecialSerialGlyph from "@/components/SpecialSerialGlyph";
import { ActionCell } from "@/components/sniper/ActionCell";
import SniperFilterBar from "@/components/sniper/SniperFilterBar";
import SerialSearchPanel from "@/components/sniper/SerialSearchPanel";
import PlayerResolvedNote from "@/components/filters/PlayerResolvedNote";
import SniperStatsBar from "@/components/sniper/SniperStatsBar";
import { MarketplaceStatusBanner } from "@/components/marketplace-status";
import ChainTag from "@/components/collection/ChainTag";
import UfcAptosBundles from "@/components/ufc/UfcAptosBundles";
import UfcCardFilterChip, { useUfcCardFilter } from "@/components/ufc/UfcCardFilterChip";
import { sniperSubtitle } from "@/lib/sniper/header-copy";
import { trackOutboundClick } from "@/lib/track-click";
import type { SniperDeal, FeedResult, SortOption } from "@/lib/sniper/types";
import {
  sniperFeedDegraded,
  sniperEmptyCopy,
  SNIPER_DEGRADED_EMPTY_COPY,
  SNIPER_DEGRADED_EMPTY_HEADING,
  SNIPER_DEGRADED_PARTIAL_COPY,
} from "@/lib/sniper/source-failures";
import {
  buildListingSuggestions,
  suggestionsState,
  type ListingSuggestion,
  type OwnedMoment,
  type SuggestionsState,
} from "@/lib/sniper/listing-suggestions";
import {
  filterSniperDeals,
  sniperOwnedEditionKeys,
  sniperClientTeamFilter,
  sniperTeamOptions,
  readSniperUrlFilters,
  sniperShareUrl,
  parseSerialNo,
  sniperStudioOptions,
  sniperHasChasers,
  sortByVerifiedFirst,
  sniperRowId,
  sortWindowHoldsNoDeal,
  SNIPER_SORT_WINDOW_NOUN,
  computeSniperStats,
  trackClick,
  resolveViewUrl,
  fmtDiscount,
  resolveDapperUrl,
  timeAgo,
  fmt,
  fmvDisplay,
  safeRatioDiff,
  resolveTierColor,
  variantColor,
  holoClass,
  discountColor,
  countHiddenByVerifiedGate,
  countHiddenByFeeGate,
} from "@/lib/sniper/helpers";
import { sniperTierTabs } from "@/lib/collection-tiers";
import { ownLookup } from "@/lib/safe-lookup";
import { accentText, textSafeChip } from "@/lib/accent-text"
import { useModalA11y } from "@/lib/hooks/useModalA11y"
import SniperAlertNudge from "@/components/sniper/SniperAlertNudge"
import { loadSniperFilters, saveSniperFilters, urlHasSniperFilters, sniperAlertHref } from "@/lib/sniper/saved-filters"

// The Golazos tier-median fallback asks for one page. A full page means more qualify,
// so the stats bar reads "N+" (2026-12-05: "50 tier-median deals" was shown over 200+).
const RELATIVE_DEALS_LIMIT = 50;

// ─── Main page ────────────────────────────────────────────────────────────────

/**
 * The Serial cell. `serial === 0` is not a serial: on Top Shot it is an
 * edition-level FLOOR row; everywhere else it means the serial is not known
 * (a Pinnacle edition type that carries none, or an All Day / Golazos listing
 * whose serial the wallet-cache lookup did not find). The desktop table printed
 * "#0" for all of them (2026-09-27). ⚠ 2026-10-10: "Floor" was also printed for
 * every serial-less All Day LISTING — a claim that a specific listing is the
 * edition floor, which it usually is not. Only Top Shot's edition rows are.
 */
export function serialCellText(serial: number, collectionSlug: string): string {
  if (serial === 0) return collectionSlug === "nba-top-shot" ? "Floor" : "—"
  return `#${serial}`
}

const REFRESH_INTERVAL = 30;
// Tier chips are DRIVEN BY THE COLLECTION'S REAL VOCABULARY (lib/collection-tiers).
// They used to be one hardcoded Top Shot list plus a Golazos special case, which
// meant UFC Strike rendered common/uncommon/fandom/rare/legendary/ultimate — five
// chips that can never match, leaving 515 of its 518 editions unfilterable (UFC is
// CONTENDER 460 / CHALLENGER 55 / FANDOM 2 / CHAMPION 1). Fixed 2026-08-01.
// Disney Pinnacle's are its variants (lib/pinnacle/variants.ts, shared with the Market).
export const PINNACLE_VARIANT_TABS = ["all", ...PINNACLE_VARIANTS] as const;
type TierTab = string;

const SORT_OPTIONS: { value: SortOption; label: string }[] = [
  { value: "listed_desc", label: "Recently Listed" },
  { value: "discount",    label: "Best Discount" },
  { value: "price_asc",   label: "Cheapest First" },
  { value: "price_desc",  label: "Most Expensive" },
  { value: "fmv_desc",    label: "Highest FMV" },
  { value: "serial_asc",  label: "Lowest Serial" },
];

// Rows rendered per page (SHOW MORE adds another page).
const SNIPER_PAGE = 100;
/** A phone lists deals as cards (~170px each): a page of 100 was 18,587px on UFC Strike. */
const SNIPER_PAGE_PHONE = 25;

// Collections whose /api/sniper-feed honours `team` over the full pool.
const SERVER_TEAM_FILTER = new Set(["nba-top-shot", "nfl-all-day"]);

function SniperMomentsBody() {
  const routeParams = useParams();
  const collectionSlug = routeParams.collection as string;
  const collectionObj = getCollection(collectionSlug);
  const accent = collectionObj?.accent ?? "var(--rpc-red)";
  const isAllDay = collectionSlug === "nfl-all-day";
  const isPinnacle = collectionSlug === "pinnacle" || collectionSlug === "disney-pinnacle";
  const isGolazos = collectionSlug === "laliga-golazos";
  const isUfc = collectionSlug === "ufc";
  // UFC Strike (2026-12-11): "On the <event> card" — only this week's card's fighters (components/ufc/UfcCardFilterChip).
  const ufcCard = useUfcCardFilter(isUfc, useSearchParams()?.get("card") === "1");
  // ⛔ On a closed market this must not say "LIVE DEALS". Derived in
  // lib/sniper/header-copy.ts (which carries the case history) so the property
  // is unit-testable without mounting this component.
  const headerSubtitle = sniperSubtitle(collectionSlug, isPinnacle);

  // Phase 5: every collection now flows through the unified endpoint. The
  // per-collection dispatch lives server-side in /api/sniper-feed and reuses
  // the existing dedicated handlers via shared compute functions.
  const feedEndpoint = "/api/sniper-feed";
  // Pinnacle uses its own slug; the legacy fallback to "nba-top-shot" was a
  // workaround from when /api/pinnacle-sniper ignored the collection param.
  const feedCollection = isPinnacle ? "disney-pinnacle" : collectionSlug;
  // Collection UUID for collection-scoped badge art (BadgeIcon → badge_taxonomy
  // RPC). Badges are hidden for Pinnacle, so keying off the route slug is safe.
  const badgeCollectionId = ownLookup(COLLECTION_UUID_BY_SLUG, collectionSlug) ?? null;

  const isMobile = useMobile();
  const [countdown, setCountdown] = useState(REFRESH_INTERVAL);
  const [paused, setPaused] = useState(false);

  const [ownerKey, setOwnerKey] = useState<string | null>(null);
  const [ownedIds, setOwnedIds] = useState<Set<string>>(new Set());
  // 2026-09-28: the device key is written only by a search on THIS device, so a
  // signed-in reader on a new device saw no owned editions. Their profile's Flow
  // wallet is the fallback (the key read here is the Flow slot too).
  const own = useOwnFlowWallet();
  const ownWallet = own.wallet;

  // Filters a shared link carries (see sniperShareUrl / the COPY LINK button).
  const tierTabs: readonly string[] = isPinnacle ? PINNACLE_VARIANT_TABS : sniperTierTabs(collectionSlug);
  // 2026-10-15 (R127): All Day defaulted to Cheapest First (04-17, before it had
  // real FMV). The feed sorts BEFORE it caps, so that default fetched the ~145
  // cheapest commons and the default-on Verified-FMV filter left 1 below-FMV deal
  // (measured live: Recently Listed / Best Discount leave 15). Same default as Top Shot.
  const defaultSort: SortOption = "listed_desc";
  const urlFilters = readSniperUrlFilters(useSearchParams(), { tiers: tierTabs, sorts: SORT_OPTIONS.map((o) => o.value) });
  const [tierTab, setTierTab] = useState<TierTab>(urlFilters.tier ?? "all");
  const [sortBy, setSortBy] = useState<SortOption>((urlFilters.sort as SortOption | undefined) ?? defaultSort);
  const [minDiscount, setMinDiscount] = useState(urlFilters.minDiscount ?? 0);
  const [maxPrice, setMaxPrice] = useState(urlFilters.maxPrice ?? 0);
  // Serial search (#12359, Top Shot only): `?serialNo=23` switches the board to every
  // listed #23 across all editions (SerialSearchPanel reads /api/topshot-serial-search,
  // not the capped sniper pool). Distinct from `serialFilter` (all / special / jersey).
  const serialSearchEnabled = collectionSlug === "nba-top-shot";
  const [serialNo, setSerialNo] = useState<number>(serialSearchEnabled ? urlFilters.serialNo ?? 0 : 0);
  const [serialDraft, setSerialDraft] = useState<string>(serialNo > 0 ? String(serialNo) : "");
  const serialMode = serialSearchEnabled && serialNo > 0;
  const applySerialNo = (next: number) => {
    setSerialNo(next);
    setSerialDraft(next > 0 ? String(next) : "");
    try {
      const url = new URL(window.location.href);
      if (next > 0) url.searchParams.set("serialNo", String(next));
      else url.searchParams.delete("serialNo");
      window.history.replaceState(window.history.state, "", url.toString());
    } catch { /* ignore */ }
  };
  const [leagueFilter, setLeagueFilter] = useState<LeagueValue>("all");
  const [serialFilter, setSerialFilter] = useState("all");
  const [badgeOnly, setBadgeOnly] = useState(false);
  const [autographOnly, setAutographOnly] = useState(false);
  const [flowWalletOnly, setFlowWalletOnly] = useState(false);
  const [search, setSearch] = useState("");
  // Team (sports) / Franchise (Pinnacle) filter. Reset when the collection
  // changes — the same component instance serves every /<collection>/sniper, and
  // a Lakers filter carried onto Pinnacle would silently empty the board.
  // Keyed by slug (not reset in an effect): a selection made on another
  // collection reads as "all" here.
  // Studio + Chasers-only (Disney Pinnacle's deals carry `studio`/`isChaser`;
  // the controls hide themselves on boards without them) follow the same rule.
  type BoardFilters = { slug: string; team: string; studio: string; chaserOnly: boolean };
  // `?team=` seeds the pick, so a team's board is linkable
  // (/nba-top-shot/sniper?team=Portland%20Trail%20Blazers).
  const initialTeam = urlFilters.team ?? "all";
  const [boardSel, setBoardSel] = useState<BoardFilters>({ slug: collectionSlug, team: initialTeam, studio: "all", chaserOnly: false });
  const board = boardSel.slug === collectionSlug ? boardSel : { slug: collectionSlug, team: "all", studio: "all", chaserOnly: false };
  const teamFilter = board.team;
  const studioFilter = board.studio;
  const chaserOnly = board.chaserOnly;
  const setBoardFilter = (patch: Partial<Omit<BoardFilters, "slug">>) =>
    setBoardSel({ ...board, ...patch, slug: collectionSlug });
  const setTeamFilter = (value: string) => {
    setBoardFilter({ team: value });
    // Keep the pick in the address bar so the board is shareable/bookmarkable.
    try {
      const url = new URL(window.location.href);
      if (value === "all") url.searchParams.delete("team");
      else url.searchParams.set("team", value);
      window.history.replaceState(window.history.state, "", url);
    } catch {
      /* the filter still applies; only the URL is not updated */
    }
  };
  // P2.5 — default ON: the credible verified-FMV view leads. Users can toggle
  // it off to also see thin-data deals (demoted + flagged, never headlined).
  const [showVerifiedOnly, setShowVerifiedOnly] = useState(true);
  // 2026-10-03 (product decision): hide listings that lose money on a resale at
  // FMV once the marketplace fee is paid. Measured on the live Top Shot board:
  // the first screen was $0.24–0.33 commons at "net +$0.00 / −$0.01 after 5%
  // fee" — gross discounts of 2–5% that the fee erases. A sniper whose top rows
  // are not deals after fees is noise. Off switch in the filter bar; the empty
  // state names this gate when it is the reason nothing shows.
  const [afterFeesOnly, setAfterFeesOnly] = useState(true);
  const [ownedFilter, setOwnedFilter] = useState<"all" | "owned" | "not-owned">("all");
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  // Fast Break deep-link state (?moment= / ?momentId=). Distinct from the
  // ?highlight= flowId pattern: Fast Break passes the moment_id from
  // cached_listings, which corresponds to deal.momentId on the feed (NOT
  // deal.flowId). We resolve to flowId in a separate effect once the feed
  // loads, then drive the existing highlight/scroll machinery from there.
  const [deepLinkMomentId, setDeepLinkMomentId] = useState<string | null>(null);
  const [deepLinkDismissed, setDeepLinkDismissed] = useState(false);
  const [deepLinkResolved, setDeepLinkResolved] = useState<"pending" | "found" | "missing">("pending");
  const [editionStats, setEditionStats] = useState<Map<string, { owned: number; locked: number }>>(new Map());
  // ⚠ "Not owned" is a claim about the collector's OWN wallet; it may only be
  // made from a read that SUCCEEDED. Until 2026-09-26 a failed / timed-out /
  // still-loading edition-counts read left the map empty and every row said
  // "Not owned" ("You don't own any copies of this edition").
  const [editionStatsStatus, setEditionStatsStatus] = useState<"loading" | "ok" | "unavailable">("loading");
  const [showFilters, setShowFilters] = useState(false);

  // Telemetry: emit a `sniper-filter-applied` beacon any time the user-facing
  // filter set changes. The track() helper itself debounces, so a flurry of
  // input clicks coalesces into one beacon per ~350ms.
  // ⚠ Skip the MOUNT run (2026-10-31): an effect over the filter state fires once
  // with the defaults on every page load, so crawlers and QA sweeps counted as
  // "applied a filter" — 128 of 148 events on 10-31 were default-state mounts
  // from distinct sessions. A page load is a page-view, which is already tracked.
  const filterBeaconArmed = useRef(false);
  // Real (post-mount) filter changes this tab — feeds the alert nudge (2026-10-31).
  const [filterChanges, setFilterChanges] = useState(0);
  useEffect(() => {
    if (!filterBeaconArmed.current) {
      filterBeaconArmed.current = true;
      return;
    }
    setFilterChanges((n) => n + 1);
    track("sniper-filter-applied", {
      tier: tierTab,
      sort: sortBy,
      min_discount: minDiscount,
      max_price: maxPrice,
      league: leagueFilter,
      serial: serialFilter,
      badge_only: badgeOnly,
      autograph_only: autographOnly,
      verified_only: showVerifiedOnly,
      owned: ownedFilter,
    });
  }, [tierTab, sortBy, minDiscount, maxPrice, leagueFilter, serialFilter, badgeOnly, autographOnly, showVerifiedOnly, ownedFilter]);

  // ── Task 10: Tab visibility pause/resume
  const [tabHidden, setTabHidden] = useState(false);
  const [resumedIndicator, setResumedIndicator] = useState(false);

  // ── Task 7: Listing suggestions panel
  const [showSuggestions, setShowSuggestions] = useState(false);
  // The suggestions drawer is a modal sheet: trap focus, close on Escape, return
  // focus to the opener (UI audit 2026-10-24 — it had none of the three).
  const suggestionsRef = useModalA11y<HTMLDivElement>(showSuggestions, () => setShowSuggestions(false));
  const [suggestions, setSuggestions] = useState<ListingSuggestion[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  /**
   * ⚠ The panel's empty copy is a CONCLUSION — "Your moments are priced at or
   * below current market asks" — so it may only be published when we actually
   * compared. Three failure paths used to land on it: a non-2xx snapshot read,
   * a thrown fetch, and the deals feed not having loaded.
   */
  const [suggestionsState_, setSuggestionsState] = useState<SuggestionsState>("none");

  // ── Task 1: "Just Sold" ghost listings ──────────────────────────────────────
  const prevDealIdsRef = useRef<Set<string>>(new Set());
  const prevFeedKeyRef = useRef<string | null>(null);
  const [soldIds, setSoldIds] = useState<Set<string>>(new Set());
  const [soldDeals, setSoldDeals] = useState<Map<string, SniperDeal>>(new Map());

  // ── Task 2: Edition depth panel ─────────────────────────────────────────────
  const [, setExpandedEditionKey] = useState<string | null>(null);
  const [expandedFlowId, setExpandedFlowId] = useState<string | null>(null);
  const [selectedDeal, setSelectedDeal] = useState<SniperDeal | null>(null);
  const router = useRouter();
  // Full-card click target: navigate to the asset's entity page. Edition page
  // when we have an int edition key, else the serial-specific moment page.
  //
  // ⚠ Disney Pinnacle: `editionKey` is the LEGACY key, and
  // /disney-pinnacle/edition/<key> only permanent-redirects to the legacy-key
  // list page — every row paid a hop and never reached the pin. The pin's own
  // page is keyed on `renderId` (2026-09-27, when Pinnacle moved onto this
  // shared sniper from its bespoke one).
  const dealHref = (d: SniperDeal): string => {
    if (isPinnacle) {
      if (d.renderId) return pinnacleRenderHref(d.renderId);
      if (d.editionKey) return `/pinnacle/moment/${encodeURIComponent(d.editionKey)}`;
    }
    return d.editionKey
      ? `/${collectionSlug}/edition/${encodeURIComponent(d.editionKey)}`
      : `/moment/${d.flowId}`;
  };
  const [depthDeals, setDepthDeals] = useState<SniperDeal[]>([]);
  const [depthLoading, setDepthLoading] = useState(false);
  const [depthFloor, setDepthFloor] = useState<{
    topShotFloor: number | null; topShotListingCount: number;
    flowtyFloor: number | null; flowtyListingCount: number;
    crossMarketFloor: number | null; crossMarketSource: string | null;
    livetokenFmv: number | null;
  } | null>(null);
  const [depthFloorError, setDepthFloorError] = useState<string | null>(null);
  // 2026-10-24: Top Shot's live listing API has been a dead host since 08-28
  // (known-issues #81), so /api/edition-floor 503s on every Top Shot row and the
  // panel only ever said "Could not load floor data". RPC's own book holds a
  // re-confirmed ask (the binder's /api/best-asks rule) — shown, LABELLED as a
  // recent ask, when the live read fails. Its absence claims nothing.
  const [depthRecentAsk, setDepthRecentAsk] = useState<number | null>(null);
  // ⚠ The depth panel has TWO legs and only the floor one reported failure. The
  // listings leg swallowed both its exits, so a failed read rendered "No other
  // listings for this edition." — on the surface a collector uses to decide
  // whether the listing in front of them is the cheapest one. The panel was
  // half-honest: an explicit floor error sat directly above a fabricated
  // statement about supply.
  const [depthListingsError, setDepthListingsError] = useState<string | null>(null);

  // ── Task 5: Save search ─────────────────────────────────────────────────────
  const [copyLinkMsg, setCopyLinkMsg] = useState<string | null>(null);
  // 2026-11-15: the 3 s clear timer outlived an unmounted client (CI shard 3/4 red on an
  // uncaught error after jsdom teardown, run 43794934883). Track it and clear it on unmount.
  const copyLinkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (copyLinkTimerRef.current) clearTimeout(copyLinkTimerRef.current); }, []);

  // ── Relative deals fallback (ASK_ONLY collections) ────────────────────────
  // When the sniper feed is empty on Golazos (ASK_ONLY, with an on-chain book),
  // fall back to /api/relative-deals which ranks listings against tier
  // median instead of the circular "ask vs FMV" discount.
  interface RelativeDeal {
    player_name: string | null
    set_name: string | null
    tier: string | null
    ask_price: number | string | null
    tier_median: number | string | null
    discount_pct: number | string | null
    fmv_usd: number | string | null
    confidence: string | null
    serial_number: number | null
    buy_url: string | null
    // audit_20260930: get_relative_deals now returns the ids a click needs.
    edition_key?: string | null
    nft_id?: string | null
  }
  interface TierBenchmark {
    count: number
    floor: number | string | null
    p25: number | string | null
    median: number | string | null
    avg: number | string | null
    p75: number | string | null
  }
  const [relativeDeals, setRelativeDeals] = useState<RelativeDeal[] | null>(null);
  const [benchmarks, setBenchmarks] = useState<Record<string, TierBenchmark> | null>(null);
  const [relativeLoading, setRelativeLoading] = useState(false);
  const [relativeFailed, setRelativeFailed] = useState(false);
  // 2026-11-03: the benchmarks leg has its OWN failure state. A non-2xx / wrong-shape / thrown read
  // used to land as `{}` and print "No benchmarks available." — a failed read published as a fact.
  const [benchFailed, setBenchFailed] = useState(false);

  // Highlight detection on page load — supports two URL shapes:
  //   ?highlight={flowId}  (legacy share-link copy from this page)
  //   ?moment={momentId} or ?momentId={momentId}  (Fast Break Acquisition Gap)
  // The deal-resolve effect runs later in the component once `data` is in
  // scope and turns the deepLinkMomentId into a flowId highlight + scroll.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("highlight");
    if (id) setHighlightedId(id);
    const moment = params.get("moment") ?? params.get("momentId");
    if (moment) setDeepLinkMomentId(moment);
  }, []);

  function dismissDeepLinkBanner() {
    setDeepLinkDismissed(true);
    setDeepLinkMomentId(null);
    setHighlightedId(null);
    setDeepLinkResolved("pending");
  }

  // Player filter with 300ms debounce
  const [playerInput, setPlayerInput] = useState(urlFilters.player ?? "");
  const [playerFilter, setPlayerFilter] = useState(urlFilters.player ?? "");
  const playerDebounceRef = useRef<NodeJS.Timeout | null>(null);

  // ── Remembered filters (lib/sniper/saved-filters.ts, 2026-10-24) ──────────
  // Restored once per collection when the URL carries none; saved on change
  // after that restore has run, so the defaults never overwrite a saved board.
  const filtersRestoredRef = useRef<string | null>(null);
  useEffect(() => {
    if (filtersRestoredRef.current === collectionSlug) return;
    filtersRestoredRef.current = collectionSlug;
    if (urlHasSniperFilters(urlFilters)) return;
    const saved = loadSniperFilters(collectionSlug);
    if (!saved) return;
    if (saved.tier && (tierTabs as readonly string[]).includes(saved.tier)) setTierTab(saved.tier as TierTab);
    if (saved.sort && SORT_OPTIONS.some((o) => o.value === saved.sort)) setSortBy(saved.sort as SortOption);
    if (typeof saved.minDiscount === "number") setMinDiscount(saved.minDiscount);
    if (typeof saved.maxPrice === "number") setMaxPrice(saved.maxPrice);
    if (saved.team) setBoardSel({ slug: collectionSlug, team: saved.team, studio: "all", chaserOnly: false });
    if (saved.player) { setPlayerInput(saved.player); setPlayerFilter(saved.player); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionSlug]);
  useEffect(() => {
    if (filtersRestoredRef.current !== collectionSlug) return;
    saveSniperFilters(collectionSlug, { tier: tierTab, sort: sortBy, minDiscount, maxPrice, team: teamFilter, player: playerFilter });
  }, [collectionSlug, tierTab, sortBy, minDiscount, maxPrice, teamFilter, playerFilter]);

  const handlePlayerChange = useCallback((value: string) => {
    setPlayerInput(value);
    if (playerDebounceRef.current) clearTimeout(playerDebounceRef.current);
    playerDebounceRef.current = setTimeout(() => {
      setPlayerFilter(value.trim());
    }, 300);
  }, []);
  // A pending debounce must not fire after unmount: it set state on a gone component, and in CI it fired
  // after jsdom was torn down ("window is not defined", shard 3/4 red on 2026-11-10 with every test passing).
  useEffect(() => () => {
    if (playerDebounceRef.current) clearTimeout(playerDebounceRef.current);
  }, []);

  const countdownRef = useRef<NodeJS.Timeout | null>(null);
  const prevDataRef = useRef<FeedResult | null>(null);

  // Auto-load owned editions (setID:playID) from rpc_owner_key in localStorage
  // on mount. No FCL wallet connection required: the collection page resolves
  // username → 0x address and writes it to rpc_owner_key, then this effect
  // hydrates ownedIds (now containing edition keys) from /api/owned-flow-ids.
  //
  // ownedIds is a Set<string> of edition keys ("218:8238"), not flowIds.
  // A deal matches when deal.editionKey is in the set.
  //
  // ⛔ 2026-11-10 — TOP SHOT ONLY. /api/owned-flow-ids answers an absent collection
  // with the wallet's TOP SHOT edition keys, and this effect ran on every collection's
  // sniper: the Golazos board read "6744 owned editions tracked" (Top Shot's count, on
  // a wallet holding 45 Golazos moments) and its OWNED / NOT OWNED filter compared
  // Golazos deals against Top Shot keys. Other collections take ownership from the
  // collection-scoped /api/wallet/edition-counts read below (`ownedForBoard`).
  useEffect(() => {
    const TEN_MINUTES_MS = 10 * 60 * 1000;
    (async () => {
      try {
        const key = getOwnerKey() || ownWallet || "";
        if (!key) {
          setOwnedIds(new Set());
          return;
        }
        setOwnerKey(key);
        if (collectionSlug !== "nba-top-shot") {
          setOwnedIds(new Set());
          return;
        }

        // Username can't be used directly — depend on collection page /
        // WalletPreloader to resolve and rewrite rpc_owner_key as 0x.
        if (!key.startsWith("0x")) {
          setOwnedIds(new Set());
          return;
        }

        // 1. localStorage cache check (fresh < 10 min, must contain editions)
        const cachedRaw = localStorage.getItem(`rpc_owned_${key}`);
        if (cachedRaw) {
          try {
            const parsed = JSON.parse(cachedRaw) as {
              ids?: string[];
              editions?: string[];
              cachedAt?: number;
            };
            if (
              parsed &&
              Array.isArray(parsed.editions) &&
              typeof parsed.cachedAt === "number" &&
              Date.now() - parsed.cachedAt < TEN_MINUTES_MS
            ) {
              setOwnedIds(new Set(parsed.editions.map(String)));
              return;
            }
            // Anything missing `editions` (e.g. old shape with only `ids`)
            // is considered stale — fall through to refetch.
          } catch {
            // bad cache — ignore and refetch
          }
        }

        // 2. Fetch fresh from endpoint
        const res = await fetch(`/api/owned-flow-ids?wallet=${encodeURIComponent(key)}`, {
          signal: AbortSignal.timeout(30000),
        });
        if (!res.ok) return;
        const json = await res.json();
        const ids: string[] = Array.isArray(json?.ids) ? json.ids.map((x: unknown) => String(x)) : [];
        const editions: string[] = Array.isArray(json?.editions)
          ? json.editions.map((x: unknown) => String(x))
          : [];

        // 2026-09-24: `editions_complete: false` means neither the chain nor
        // the snapshot could answer — an empty list there is NOT "owns
        // nothing" and must not be cached as it for 10 minutes.
        if (json?.editions_complete === false) return;

        localStorage.setItem(
          `rpc_owned_${key}`,
          JSON.stringify({ ids, editions, cachedAt: Date.now() })
        );
        setOwnedIds(new Set(editions));
      } catch {
        // Silent — empty ownedIds is the safe fallback
      }
    })();
  }, [ownWallet, collectionSlug]);

  // Edition-level owned/locked counts for the "Edition Owned/Locked" column.
  // Reads wallet_moments_cache (the same source the Collection page uses)
  // grouped by edition_key. Populates `editionStats`, which the Own/Lock cell
  // renders as "owned / locked" (e.g. "3 / 2"). Skips Pinnacle (different
  // edition-key shape) and short-circuits when ownerKey is missing.
  useEffect(() => {
    if (isPinnacle) return;
    let cancelled = false;
    (async () => {
      try {
        setEditionStatsStatus("loading");
        const key = getOwnerKey() || ownWallet || "";
        if (!key || !key.startsWith("0x")) {
          setEditionStats(new Map());
          setEditionStatsStatus("unavailable");
          return;
        }
        const res = await fetch(
          `/api/wallet/edition-counts?wallet=${encodeURIComponent(key)}&collection=${encodeURIComponent(collectionSlug)}`,
          { cache: "no-store", signal: AbortSignal.timeout(15000) }
        );
        if (cancelled) return;
        if (!res.ok) {
          setEditionStatsStatus("unavailable");
          return;
        }
        const json = (await res.json()) as { editions?: Record<string, { owned: number; locked: number }> };
        if (cancelled) return;
        if (!json || typeof json.editions !== "object" || json.editions === null) {
          setEditionStatsStatus("unavailable");
          return;
        }
        const next = new Map<string, { owned: number; locked: number }>();
        for (const [k, v] of Object.entries(json.editions ?? {})) {
          next.set(k, { owned: Number(v.owned) || 0, locked: Number(v.locked) || 0 });
        }
        setEditionStats(next);
        setEditionStatsStatus("ok");
      } catch {
        // A failed read is UNKNOWN ownership, never "Not owned".
        if (!cancelled) setEditionStatsStatus("unavailable");
      }
    })();
    return () => { cancelled = true };
  }, [collectionSlug, isPinnacle, ownWallet]);

  // The owned-edition set this board filters and counts with: Top Shot's on-chain walk,
  // or — for every other collection — the editions its own edition-counts read holds.
  const ownedForBoard = useMemo(
    () => sniperOwnedEditionKeys(collectionSlug, ownedIds, editionStats),
    [collectionSlug, ownedIds, editionStats],
  );

  const buildFeedUrl = useCallback(() => {
    const params = new URLSearchParams();
    params.set("collection", feedCollection);
    if (tierTab !== "all") params.set("tier", tierTab);
    if (minDiscount > 0) params.set("minDiscount", String(minDiscount));
    if (maxPrice > 0) params.set("maxPrice", String(maxPrice));
    if (playerFilter) params.set("player", playerFilter);
    if (serialFilter !== "all") params.set("serial", serialFilter);
    if (badgeOnly) params.set("badgeOnly", "true");
    if (autographOnly && (collectionSlug === "nba-top-shot" || collectionSlug === "nfl-all-day")) params.set("autographOnly", "true");
    if (flowWalletOnly) params.set("flowWalletOnly", "true");
    if (collectionSlug === "nba-top-shot" && leagueFilter !== "all") params.set("league", leagueFilter);
    // Top Shot and All Day filter by team SERVER-side, over the whole listing
    // pool. Client-side alone, a team pick only searched the ~200 listings
    // already loaded, so most teams' listings were unreachable.
    if (SERVER_TEAM_FILTER.has(collectionSlug) && teamFilter !== "all") params.set("team", teamFilter);
    params.set("sortBy", sortBy);
    return `${feedEndpoint}?${params}`;
  }, [tierTab, minDiscount, maxPrice, playerFilter, serialFilter, badgeOnly, autographOnly, flowWalletOnly, sortBy, feedEndpoint, feedCollection, collectionSlug, leagueFilter, teamFilter]);

  const feedKey = buildFeedUrl();

  const feedFetcher = useCallback(async () => {
    const res = await fetch(feedKey, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as FeedResult;
  }, [feedKey]);

  const { data, dataKey, loading, error: warmError, refresh } = useWarmCache<FeedResult>(
    feedKey,
    feedFetcher,
    { ttlMs: 30_000 },
  );
  const error = warmError ? String(warmError) : null;
  // ⚠ A 200 with `deals: []` is NOT evidence the floor is quiet. Each of the
  // feed's deal-bearing reads (ts_listings, the All Day marketplace GQL, the
  // two deal RPCs, the All Day FMV map) used to collapse to an empty list on
  // failure, and the empty state then told the reader to widen filters that
  // were never the reason. `sourcesFailed` names the reads that failed; empty
  // means we actually looked. (see lib/sniper/source-failures.ts)
  const sourcesFailed = data?.sourcesFailed;
  const feedDegraded = sniperFeedDegraded(sourcesFailed);

  // ── Task 1: detect sold/delisted deals as data changes ────────────────────
  useEffect(() => {
    if (!data) return;
    // Only a row that IS one moment can be reported sold. An edition-floor row has
    // no moment id (`flowId: ""`); its leaving the feed is the floor moving, and
    // every such row shared the one id "", so the first of them was the row a
    // SOLD pill would have named.
    const newIds = new Set(data.deals.map((d) => d.flowId).filter((id) => id !== ""));
    // 2026-11-14: only a NEW ANSWER TO THE SAME QUERY can show a sale. When the
    // filters change, the rows the new query leaves out were filtered, not sold —
    // diffing across keys printed a red SOLD pill on every one of them.
    const sameQuery = prevFeedKeyRef.current !== null && prevFeedKeyRef.current === dataKey;
    prevFeedKeyRef.current = dataKey;
    if (sameQuery && prevDealIdsRef.current.size > 0) {
      const justSold: string[] = [];
      prevDealIdsRef.current.forEach((id) => {
        if (!newIds.has(id)) justSold.push(id);
      });
      if (justSold.length > 0) {
        const prevDeals = prevDataRef.current?.deals ?? [];
        setSoldDeals((prev) => {
          const next = new Map(prev);
          for (const id of justSold) {
            const deal = prevDeals.find((d) => d.flowId === id);
            if (deal) next.set(id, deal);
          }
          return next;
        });
        setSoldIds((prev) => {
          const next = new Set(prev);
          justSold.forEach((id) => next.add(id));
          return next;
        });
        setTimeout(() => {
          setSoldIds((prev) => {
            const next = new Set(prev);
            justSold.forEach((id) => next.delete(id));
            return next;
          });
          setSoldDeals((prev) => {
            const next = new Map(prev);
            justSold.forEach((id) => next.delete(id));
            return next;
          });
        }, 8000);
      }
    }
    prevDealIdsRef.current = newIds;
    prevDataRef.current = data;
  }, [data, dataKey]);

  // ── ASK_ONLY fallback: when the feed comes back empty for Golazos
  // (whose FMV is just ask = circular), load tier-median-based deals + a
  // benchmark reference so the page isn't blank.
  useEffect(() => {
    if (!data) return;
    // Golazos only. UFC Strike was here too until 2026-12-04, but its Flow venue is closed and
    // cached_listings_v2 holds no UFC row, so the tier-median ranking has nothing to read: an empty
    // Aptos feed got "No relative deals right now. Benchmark data may be too thin."
    if (!isGolazos || data.deals.length !== 0) {
      setRelativeDeals(null);
      setBenchmarks(null);
      return;
    }
    let cancelled = false;
    setRelativeLoading(true);
    setRelativeFailed(false);
    setBenchFailed(false);
    (async () => {
      try {
        const [rel, bench] = await Promise.all([
          fetch(`/api/relative-deals?collection=${encodeURIComponent(collectionSlug)}&minDiscount=10&limit=${RELATIVE_DEALS_LIMIT}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
          fetch(`/api/tier-pricing-benchmarks?collection=${encodeURIComponent(collectionSlug)}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
        ]);
        if (cancelled) return;
        // ⚠ A non-2xx and a thrown fetch both arrive with no deals. Rendering
        // that as the empty state prints "Benchmark data may be too thin." — a
        // DIAGNOSIS of a cause that is not the cause, which is worse than a bare
        // empty state because it sends the reader to fix the wrong thing (same
        // shape as the "try a longer time range" copy fixed 2026-08-12).
        if (!Array.isArray(rel?.deals)) { setRelativeFailed(true); setRelativeDeals([]); }
        else setRelativeDeals(rel.deals);
        const benchOk = !!bench?.benchmarks && typeof bench.benchmarks === "object";
        setBenchFailed(!benchOk);
        setBenchmarks(benchOk ? bench.benchmarks : {});
      } catch {
        if (cancelled) return;
        setRelativeFailed(true);
        setRelativeDeals([]);
        setBenchFailed(true);
        setBenchmarks({});
      } finally {
        if (!cancelled) setRelativeLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [data, isGolazos, collectionSlug]);

  // Reset countdown whenever the feed key (filters) changes.
  useEffect(() => {
    setCountdown(REFRESH_INTERVAL);
  }, [feedKey]);

  // Resolve ?moment={momentId} → deal.flowId once the feed loads. Sets the
  // highlight + scrolls the row into view if the deal is still listed.
  // If the listing was removed between Fast Break click and arrival here,
  // the banner falls back to "removed" copy without applying any filter
  // (minimum-viable per Prompt 4.5 — a player-filter fallback would need a
  // name lookup endpoint that doesn't exist yet).
  useEffect(() => {
    if (!deepLinkMomentId || deepLinkDismissed) return;
    if (!data?.deals) return;
    const found = data.deals.find((d) => d.momentId === deepLinkMomentId);
    if (found) {
      setHighlightedId(sniperRowId(found));
      setDeepLinkResolved("found");
      requestAnimationFrame(() => {
        const el = document.getElementById(`sniper-row-${sniperRowId(found)}`);
        if (el) el.scrollIntoView({ block: "center", behavior: "smooth" });
      });
    } else {
      setDeepLinkResolved("missing");
    }
  }, [deepLinkMomentId, deepLinkDismissed, data]);

  useEffect(() => {
    if (paused || tabHidden) return;
    countdownRef.current = setInterval(() => {
      setCountdown((c) => {
        if (c <= 1) { refresh(); return REFRESH_INTERVAL; }
        return c - 1;
      });
    }, 1000);
    return () => clearInterval(countdownRef.current!);
  }, [paused, tabHidden, refresh]);

  // ── Task 10: Page Visibility API — pause polling when tab hidden
  useEffect(() => {
    function handleVisibility() {
      if (document.hidden) {
        setTabHidden(true);
      } else {
        setTabHidden(false);
        setResumedIndicator(true);
        refresh();
        setCountdown(REFRESH_INTERVAL);
        setTimeout(() => setResumedIndicator(false), 2000);
      }
    }
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [refresh]);

  // ── Task 2: Edition depth panel — Escape key handler ─────────────────────
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setExpandedEditionKey(null);
        setExpandedFlowId(null);
        setShowSuggestions(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const depthSeqRef = useRef(0);
  function depthWriters(seq: number) {
    const on = () => depthSeqRef.current === seq;
    return {
      setDepthFloor: (v: Parameters<typeof setDepthFloor>[0]) => { if (on()) setDepthFloor(v); },
      setDepthFloorError: (v: string | null) => { if (on()) setDepthFloorError(v); },
      setDepthRecentAsk: (v: number | null) => { if (on()) setDepthRecentAsk(v); },
      setDepthDeals: (v: SniperDeal[]) => { if (on()) setDepthDeals(v); },
      setDepthListingsError: (v: string | null) => { if (on()) setDepthListingsError(v); },
      setDepthLoading: (v: boolean) => { if (on()) setDepthLoading(v); },
    };
  }

  async function toggleEditionDepth(deal: SniperDeal) {
    // 2026-11-14 (Sniper review): each open is a REQUEST; only the latest may write
    // the panel. Opening row B before row A's reads answered filled B's panel with
    // A's floor and A's "other listings", and A's finish cleared B's spinner.
    const seq = ++depthSeqRef.current;
    if (expandedFlowId === sniperRowId(deal)) {
      depthSeqRef.current++;
      setExpandedEditionKey(null);
      setExpandedFlowId(null);
      return;
    }
    setExpandedFlowId(sniperRowId(deal));
    setExpandedEditionKey(deal.editionKey);
    setDepthLoading(true);
    setDepthDeals([]);
    setDepthFloor(null);
    setDepthFloorError(null);
    setDepthRecentAsk(null);
    setDepthListingsError(null);

    const live = depthWriters(seq);
    // Fetch edition floor data and other listings in parallel
    // /api/edition-floor reads Top Shot + Flowty only; an All Day key there is the wrong collection's
    // question (2026-10-26). All Day reads the collection-scoped live ask instead.
    const floorPromise = deal.editionKey && isAllDay
      ? (async () => {
          try {
            const collUuid = ownLookup(COLLECTION_UUID_BY_SLUG, collectionSlug) ?? null;
            if (!collUuid) { live.setDepthFloorError("Could not load floor data"); return; }
            const r = await fetch("/api/best-asks", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ collectionId: collUuid, editionKeys: [deal.editionKey] }),
            });
            if (!r.ok) { live.setDepthFloorError("Could not load floor data"); return; }
            const j = await r.json();
            const hit = Array.isArray(j?.results) ? j.results.find((x: { editionKey?: string }) => x.editionKey === deal.editionKey) : null;
            if (hit && typeof hit.ask === "number" && hit.ask > 0) live.setDepthRecentAsk(hit.ask);
          } catch { live.setDepthFloorError("Could not load floor data"); }
        })()
      : deal.editionKey
      ? fetch(`/api/edition-floor?editionKey=${encodeURIComponent(deal.editionKey)}`, { cache: "no-store" })
          .then(async (res) => {
            if (!res.ok) throw new Error("Floor fetch failed");
            return res.json();
          })
          .then((json) => live.setDepthFloor(json))
          .catch(async () => {
            live.setDepthFloorError("Could not load floor data");
            const collUuid = ownLookup(COLLECTION_UUID_BY_SLUG, collectionSlug) ?? null;
            if (!collUuid || !deal.editionKey) return;
            try {
              const r = await fetch("/api/best-asks", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ collectionId: collUuid, editionKeys: [deal.editionKey] }),
              });
              if (!r.ok) return;
              const j = await r.json();
              const hit = Array.isArray(j?.results) ? j.results.find((x: { editionKey?: string }) => x.editionKey === deal.editionKey) : null;
              if (hit && typeof hit.ask === "number" && hit.ask > 0) live.setDepthRecentAsk(hit.ask);
            } catch { /* the error line stands */ }
          })
      : Promise.resolve(live.setDepthFloorError("No edition data available"));

    const listingsPromise = fetch(`${feedEndpoint}?collection=${feedCollection}&editionKey=${encodeURIComponent(deal.editionKey)}&limit=20`, { cache: "no-store" })
      .then(async (res) => {
        // ⚠ This was a bare `return`, which is the likelier failure of the two
        // (a 5xx response, not a thrown fetch) and left depthDeals at [] — read
        // by the panel below as "none exist".
        if (!res.ok) { live.setDepthListingsError("Could not load other listings"); return; }
        const json = await res.json();
        const groupKey = `${deal.playerName}|${deal.setName}|${deal.seriesName}|${deal.parallelId}`;
        live.setDepthDeals(
          (json.deals ?? []).filter(
            (d: SniperDeal) =>
              sniperRowId(d) !== sniperRowId(deal) &&
              `${d.playerName}|${d.setName}|${d.seriesName}|${d.parallelId}` === groupKey
          )
        );
      })
      .catch(() => live.setDepthListingsError("Could not load other listings"));

    try { await Promise.all([floorPromise, listingsPromise]); } catch {}
    live.setDepthLoading(false);
  }

  // ── Task 5: Save search handler ────────────────────────────────────────────
  async function handleCopyLink() {
    const url = sniperShareUrl(window.location.href, {
      team: teamFilter, player: playerInput, tier: tierTab, maxPrice, minDiscount, sort: sortBy, defaultSort,
      serialNo: serialMode ? serialNo : undefined,
    });
    // The address bar holds the link either way, so a failed copy still leaves it one step away.
    try { window.history.replaceState(window.history.state, "", url); } catch { /* ignore */ }
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        copied = true;
      }
    } catch {
      copied = false;
    }
    setCopyLinkMsg(copied ? "Link copied" : "Copy blocked: the link is in the address bar");
    if (copyLinkTimerRef.current) clearTimeout(copyLinkTimerRef.current);
    copyLinkTimerRef.current = setTimeout(() => setCopyLinkMsg(null), 3000);
  }

  // P2.5 — filter (discount>=0 + search + Verified-only + owned gate) then demote
  // thin/low-confidence deals below verified ones so real deals lead when the
  // Verified-only toggle is off (stable sort preserves the API order within each
  // group). Headline "hot"/avg-discount reflect the VERIFIED subset only so the
  // top-of-page numbers can't be inflated by thin-FMV fake bargains. Extracted to
  // lib/sniper/helpers (filterSniperDeals / sortByVerifiedFirst / computeSniperStats).
  const teamOptions = sniperTeamOptions(data?.deals ?? [], teamFilter, data?.teamOptions);
  const studioOptions = sniperStudioOptions(data?.deals ?? [], studioFilter);
  const hasChasers = sniperHasChasers(data?.deals ?? []) || chaserOnly;
  const boardFilterOpts = { team: sniperClientTeamFilter(teamFilter, data?.teamApplied), studio: studioFilter, chaserOnly, fighterKeys: ufcCard.fighterKeys };
  const visibleDeals = sortByVerifiedFirst(
    filterSniperDeals(data?.deals ?? [], { search, showVerifiedOnly, afterFeesOnly, ownedFilter, ownedIds: ownedForBoard, ...boardFilterOpts }),
  );
  const stats = computeSniperStats(visibleDeals);

  // Rows render in pages of SNIPER_PAGE: a team pick reads every priced edition
  // of the team (up to ~470), and every row was rendered at once. The page count
  // resets whenever the board or a filter changes (keyed, not reset in an
  // effect), and always reaches a deep-linked (highlighted) deal.
  const pageKey = `${feedKey}|${search}|${showVerifiedOnly}|${afterFeesOnly}|${ownedFilter}|${boardFilterOpts.team}|${studioFilter}|${chaserOnly}|${ufcCard.active}`;
  // `n: null` = no "show more" yet, so the first page follows the layout: 25 cards on a
  // phone, 100 rows on a desktop. (`isMobile` is false on the server render and settles
  // after hydration; a stored 100 would have kept a phone at 100.)
  const pageStep = isMobile ? SNIPER_PAGE_PHONE : SNIPER_PAGE;
  const [pageSel, setPageSel] = useState<{ key: string; n: number | null }>({ key: pageKey, n: null });
  const highlightedIndex = highlightedId ? visibleDeals.findIndex((d) => sniperRowId(d) === highlightedId) : -1;
  const shownCount = Math.max(pageSel.key === pageKey && pageSel.n != null ? pageSel.n : pageStep, highlightedIndex + 1);
  const shownDeals = visibleDeals.slice(0, shownCount);

  // How many listings pass every OTHER filter and are hidden solely by the
  // default-on Verified-FMV gate (deep-audit D4). On Top Shot this is routinely
  // the whole board: the feed is dominated by ask-derived rows where FMV *is*
  // the ask, so the spread is 0% and isVerifiedDeal correctly rejects them.
  //
  // The gate is right and stays on — headlining a 0%-spread ask-priced row as a
  // "deal" is the fabricated-signal class. What was wrong is that the empty
  // state blamed "your filters" for a filter the user never set, next to a KPI
  // row reading "0 deals", so a live board with 200 listings looked like a dead
  // market. Naming the real cause lets the user make an informed choice instead
  // of concluding the feature is broken.
  const hiddenByVerifiedGate = countHiddenByVerifiedGate(data?.deals ?? [], {
    search,
    showVerifiedOnly,
    afterFeesOnly,
    ownedFilter,
    ownedIds: ownedForBoard,
    ...boardFilterOpts,
  });
  // What the deals-after-fees gate alone is hiding (0 when it is off).
  const hiddenByFeeGate = countHiddenByFeeGate(data?.deals ?? [], {
    search,
    showVerifiedOnly,
    afterFeesOnly,
    ownedFilter,
    ownedIds: ownedForBoard,
    ...boardFilterOpts,
  });
  // 2026-12-04: since 12-02 (`_askcap`, migration 20261203013410) a Pinnacle HIGH / MEDIUM / LOW price is
  // held to the pin's lowest live ask the moment that ask changes, and no ASK_ONLY price is above its ask
  // (0 of 2,734 priced pins with a floor had the floor below the price at 4 AM PT 12-04). So
  // "ask below FMV" is reachable only through a #1 / perfect serial premium: the feed answered 0 deals over
  // 8,053 live listings and this page said THE FLOOR IS QUIET / "Try widening your search". Say why instead.
  // Keyed on what the SERVER sent (zero deals, no failed source), never on the client filters.
  const pinnacleNoneBelowPrice = isPinnacle && !feedDegraded && data != null && data.deals.length === 0;
  // 2026-12-24: the feed sorts before it caps, so a price / FMV / recency sort reads a WINDOW of the
  // book. All Day's Most Expensive returned its 199 most expensive listings, none below FMV, and this
  // page said THE FLOOR IS QUIET while Best Discount listed four deals. Say what was read instead
  // (lib/sniper/helpers sortWindowHoldsNoDeal). Not Pinnacle: its board compares asks with recent sales.
  const sortWindowNoDeal = !isPinnacle && !feedDegraded && data != null && sortWindowHoldsNoDeal(data.deals, sortBy);
  // 2026-12-24: Golazos has no FMV-based feed (nothing is plumbed; the route answers an empty board
  // by design) and its board is the tier-median one below. Read live: that board listed "50+
  // tier-median deals" and the generic empty state under it said THE FLOOR IS QUIET / "No deals
  // match your filters. Try widening your search." about a feed that reads no listings and a
  // filter that reaches nothing. The tier-median board has its own loading, failed and empty copy,
  // so it owns this state whenever its own trigger (an empty Golazos feed) holds.
  const golazosFallbackOwnsEmpty = isGolazos && data != null && data.deals.length === 0;

  // ── Empty-sniper diagnostic beacon (beta_feedback_inbox #402) ────────────
  // Fires once per browser session when the empty-state renders, so we can
  // distinguish: server returned zero deals, server returned deals but the
  // visibleDeals filter zeroed them, or fetch failed (auth/cookie/ITP). The
  // beacon hits /api/public/log/empty-sniper which is outside proxy.ts auth,
  // so iPhone Safari with broken session cookies still gets through.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (loading) return;

    const isFetchFailed = !data && !!error;
    const isEmptyAfterFilter = !!data && visibleDeals.length === 0;
    if (!isFetchFailed && !isEmptyAfterFilter) return;

    const sessionKey = `rpc_empty_sniper_beacon:${collectionSlug}`;
    try {
      if (sessionStorage.getItem(sessionKey)) return;
      sessionStorage.setItem(sessionKey, String(Date.now()));
    } catch {
      // sessionStorage blocked (iOS private mode etc.) — fire anyway, single visit.
    }

    const payload = {
      ua: navigator.userAgent,
      viewport: { w: window.innerWidth, h: window.innerHeight },
      screen: { w: window.screen.width, h: window.screen.height },
      pixelRatio: window.devicePixelRatio,
      collection: collectionSlug,
      feedKey,
      fetchStatus: isFetchFailed ? "failed" : "ok",
      fetchError: isFetchFailed ? String(error) : null,
      // A 200 whose deal-bearing reads failed reads as "ok" above. Without
      // these two the beacon cannot tell a degraded build from a quiet floor.
      degraded: feedDegraded,
      sourcesFailed: sourcesFailed ?? null,
      serverDealsCount: data?.deals?.length ?? null,
      visibleDealsCount: visibleDeals.length,
      tsCount: data?.tsCount ?? null,
      flowtyCount: data?.flowtyCount ?? null,
      hasOwnerKey: !!ownerKey,
      filters: {
        tierTab, sortBy, minDiscount, maxPrice, serialFilter,
        badgeOnly, flowWalletOnly, search, showVerifiedOnly, ownedFilter,
        playerFilter,
      },
      pageUrl: window.location.href,
      clientTs: new Date().toISOString(),
    };

    try {
      fetch("/api/public/log/empty-sniper", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch(() => {});
    } catch {
      /* noop */
    }
  }, [loading, data, error, feedDegraded, sourcesFailed, visibleDeals.length, collectionSlug, feedKey, ownerKey, tierTab, sortBy, minDiscount, maxPrice, serialFilter, badgeOnly, flowWalletOnly, search, showVerifiedOnly, ownedFilter, playerFilter]);

  const sniperAlert = sniperAlertHref({
    collectionUuid: ownLookup(COLLECTION_UUID_BY_SLUG, collectionSlug) ?? null,
    tier: tierTab, tierIsVariant: isPinnacle, player: playerFilter, team: teamFilter, maxPrice, minDiscount,
  });

  return (
    <div className="rpc-binder-bg" style={{ minHeight: "100vh", background: "var(--rpc-black)", color: "var(--rpc-text-primary)", overflowX: "hidden" }}>
      {/* ── Header ── */}
      <div style={{ borderBottom: "1px solid var(--rpc-border)", background: "var(--rpc-black)", padding: "16px", width: "100%", boxSizing: "border-box", overflowX: "hidden" }}>
        <div style={{ maxWidth: "var(--max-width)", margin: "0 auto" }}>
          {/* Both rows WRAP: unwrapped, the four actions squeezed the subtitle into
              a ~90px column at 390px and the header's overflowX:hidden clipped
              REFRESH off-screen — unreachable on a phone (sweep 2026-10-15). */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h1 className="rpc-heading flex items-center gap-2" style={{ fontSize: "var(--text-xl)" }}>
                <span style={{ fontSize: "var(--text-2xl)" }}>⚡</span> SNIPER
              </h1>
              {/* ⛔ "LIVE DEALS" is a claim about the MARKET — see
                  lib/sniper/header-copy.ts. The MarketplaceStatusBanner further
                  down does NOT cover this: it resolves client-side, so the
                  server shell would carry the false line alone. */}
              <p className="rpc-label" style={{ marginTop: 2 }}>
                {headerSubtitle}
              </p>
            </div>
            <div className="rpc-sn-actions flex flex-wrap items-center gap-3">
              {/* Front door to the omni-channel alerts hub — turn a deal you're
                  eyeing into a standing alert. Auth-gated; anon bounces to login. */}
              <Link
                href="/alerts"
                className="rpc-chip"
                style={{ textDecoration: "none", color: "var(--rpc-red-text)", borderColor: "var(--rpc-red)" }}
                title="Get notified when deals like these appear"
              >
                🔔 ALERT ME
              </Link>
              {/* Task 10: Resumed indicator */}
              {resumedIndicator && (
                <span className="rpc-chip" style={{ background: "rgba(52,211,153,0.10)", borderColor: "rgba(52,211,153,0.3)", color: "var(--rpc-success-text)", animation: "fadeOut 2s forwards" }}>
                  Resumed
                </span>
              )}
              {tabHidden && (
                <span className="rpc-chip" style={{ background: "rgba(234,179,8,0.10)", borderColor: "rgba(234,179,8,0.3)", color: accentText("#fbbf24") }}>
                  Paused — tab hidden
                </span>
              )}
              <button
                onClick={() => setPaused((p) => !p)}
                className="rpc-chip"
              >
                {paused ? "▶ RESUME" : `⏸ ${countdown}s`}
              </button>
              {/* Task 7: Listing Suggestions button */}
              <button
                onClick={() => {
                  setShowSuggestions((v) => !v);
                  if (!showSuggestions && ownerKey) {
                    setSuggestionsLoading(true);
                    fetch(`/api/collection-snapshot?wallet=${encodeURIComponent(ownerKey)}`)
                      // ⚠ null means WE COULD NOT READ, and it must stay
                      // distinguishable from a collection that holds nothing.
                      .then((r) => r.ok ? r.json() : null)
                      .then((snapshot) => {
                        const owned: OwnedMoment[] | null = snapshot?.topMoments
                          ? (snapshot.topMoments as OwnedMoment[])
                          : null;
                        const results = owned && data?.deals
                          ? buildListingSuggestions(owned, data.deals)
                          : [];
                        setSuggestions(results);
                        setSuggestionsState(
                          suggestionsState({ ownedMoments: owned, deals: data?.deals, resultCount: results.length }),
                        );
                        setSuggestionsLoading(false);
                      })
                      .catch(() => {
                        // `fetch` THROWS on a network failure rather than
                        // resolving non-ok — the same false conclusion by a
                        // second route.
                        setSuggestions([]);
                        setSuggestionsState("read-failed");
                        setSuggestionsLoading(false);
                      });
                  }
                }}
                className="rpc-chip"
              >
                {/* 2026-12-26: at phone width the four actions took two lines (73px). "Listing" and
                    "REFRESH" are kept for screen readers and not drawn there (.rpc-sr-on-phone),
                    so the row is one line; the buttons keep their names. */}
                <span className="rpc-sr-on-phone">Listing</span>{" "}Suggestions
              </button>
              <button
                onClick={() => { refresh(); setCountdown(REFRESH_INTERVAL); }}
                disabled={loading}
                className="rpc-btn-ghost"
                style={{ opacity: loading ? 0.5 : 1, borderColor: `${accent}40`, color: accentText(accent) }}
              >
                {loading ? "↻" : <>↻{" "}<span className="rpc-sr-on-phone">REFRESH</span></>}
              </button>
            </div>
          </div>

          {/* Honest marketplace-status notice — renders only for non-healthy
              collections (e.g. UFC Strike: no active Flow market, migrated to
              Aptos, deals below are historical). Null for healthy collections. */}
          <div style={{ marginBottom: 12 }}>
            <MarketplaceStatusBanner collectionSlug={collectionSlug} />
          </div>

          {isUfc && <UfcAptosBundles accent={accent} />}
          {isUfc && <UfcCardFilterChip f={ufcCard} accent={accent} />}

          <SniperAlertNudge alertHref={sniperAlert} changes={filterChanges} />

          <SniperFilterBar
            alertHref={sniperAlert}
            isMobile={isMobile}
            isPinnacle={isPinnacle}
            isAllDay={isAllDay}
            isGolazos={isGolazos}
            accent={accent}
            collectionSlug={collectionSlug}
            showFilters={showFilters}
            onToggleFilters={() => setShowFilters((v) => !v)}
            playerInput={playerInput}
            onPlayerChange={handlePlayerChange}
            teamOptions={teamOptions}
            teamPending={!data && loading && !isUfc}
            teamFilter={teamFilter}
            onTeamChange={setTeamFilter}
            studioOptions={studioOptions}
            studioFilter={studioFilter}
            onStudioChange={(value) => setBoardFilter({ studio: value })}
            showChaserToggle={hasChasers}
            chaserOnly={chaserOnly}
            onChaserOnlyChange={(value) => setBoardFilter({ chaserOnly: value })}
            tierTab={tierTab}
            tabs={tierTabs}
            onTierChange={(t) => setTierTab(t as TierTab)}
            minDiscount={minDiscount}
            onMinDiscountChange={setMinDiscount}
            maxPrice={maxPrice}
            onMaxPriceChange={setMaxPrice}
            search={search}
            onSearchChange={setSearch}
            serialFilter={serialFilter}
            onSerialChange={setSerialFilter}
            sortBy={sortBy}
            sortOptions={SORT_OPTIONS}
            onSortChange={setSortBy}
            badgeOnly={badgeOnly}
            onBadgeOnlyChange={setBadgeOnly}
            autographOnly={autographOnly}
            onAutographOnlyChange={setAutographOnly}
            showVerifiedOnly={showVerifiedOnly}
            onVerifiedChange={setShowVerifiedOnly}
            afterFeesOnly={afterFeesOnly}
            onAfterFeesChange={setAfterFeesOnly}
            ownedFilter={ownedFilter}
            onOwnedFilterChange={setOwnedFilter}
            ownedCount={ownedForBoard.size}
            leagueFilter={leagueFilter}
            onLeagueChange={setLeagueFilter}
            copyLinkMsg={copyLinkMsg}
            onCopyLink={handleCopyLink}
          />
          {serialSearchEnabled && (
            <form
              data-testid="serial-search-form"
              onSubmit={(e) => {
                e.preventDefault();
                const n = parseSerialNo(serialDraft);
                applySerialNo(n ?? 0);
              }}
              style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 10, fontFamily: "var(--font-mono)", fontSize: 11, textTransform: "uppercase", letterSpacing: "0.08em" }}
            >
              <label htmlFor="sniper-serial-no" style={{ color: "var(--rpc-text-muted)" }}>Serial #</label>
              <input
                id="sniper-serial-no"
                inputMode="numeric"
                placeholder="e.g. 23"
                value={serialDraft}
                onChange={(e) => setSerialDraft(e.target.value.replace(/[^\d#]/g, "").slice(0, 6))}
                style={{ width: 90, padding: "4px 8px", background: "var(--rpc-surface)", color: "var(--rpc-text-primary)", border: "1px solid var(--rpc-border)", borderRadius: 4, fontFamily: "var(--font-mono)" }}
              />
              <button type="submit" style={{ padding: "4px 10px", background: "none", border: "1px solid var(--rpc-border)", borderRadius: 4, color: "var(--rpc-text-secondary)", cursor: "pointer", fontFamily: "var(--font-mono)", fontSize: 11 }}>
                Find every #
              </button>
              {serialMode && (
                <button type="button" onClick={() => applySerialNo(0)} style={{ padding: "4px 10px", background: "none", border: "none", color: "var(--rpc-text-muted)", cursor: "pointer", fontFamily: "var(--font-mono)", fontSize: 11 }}>
                  Clear
                </button>
              )}
              {/* Not drawn on a phone (the label and the button say it); read by screen readers. */}
              <span className="rpc-sr-on-phone" style={{ color: "var(--rpc-text-muted)", textTransform: "none", letterSpacing: 0 }}>
                Every listed Moment with that serial, across all editions.
              </span>
            </form>
          )}
        </div>
      </div>

      {serialMode ? (
        <SerialSearchPanel serial={serialNo} maxPrice={maxPrice} tier={tierTab} onClear={() => applySerialNo(0)} />
      ) : (<>
      {/* Stats bar */}
      <SniperStatsBar
        stats={stats}
        isPinnacle={isPinnacle}
        isAllDay={isAllDay}
        ownedCount={ownedForBoard.size}
        lastRefreshed={data?.lastRefreshed}
        feedState={data ? (feedDegraded ? "partial" : "ok") : error ? "failed" : "loading"}
        relative={isGolazos && relativeDeals !== null
          ? { state: relativeLoading ? "loading" : relativeFailed ? "failed" : "ok", count: relativeDeals.length, capped: relativeDeals.length >= RELATIVE_DEALS_LIMIT }
          : null}
      />

      {/* Table */}
      <div style={{ maxWidth: "100vw", margin: "0 auto", padding: "16px" }}>
        {error && (
          <div className="rpc-hud" style={{ marginBottom: 16, borderColor: "var(--rpc-danger)", color: "var(--rpc-danger-text)", fontSize: "var(--text-sm)", fontFamily: "var(--font-mono)" }}>
            FEED ERROR: {error}
          </div>
        )}
        {/* 2026-11-14: a degraded feed that still returned rows used to read as the
            whole market — the notice lived only in the EMPTY branch. */}
        {feedDegraded && visibleDeals.length > 0 && (
          <div role="status" className="rpc-hud" style={{ marginBottom: 16, borderColor: "var(--rpc-danger)", color: "var(--rpc-danger-text)", fontSize: "var(--text-sm)", fontFamily: "var(--font-mono)" }}>
            {SNIPER_DEGRADED_PARTIAL_COPY}
          </div>
        )}
        {data?.playerResolved && (
          <PlayerResolvedNote resolved={data.playerResolved} onUse={handlePlayerChange} />
        )}

        {deepLinkMomentId && !deepLinkDismissed && deepLinkResolved !== "pending" && (
          <div
            className="rpc-hud"
            role="status"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              marginBottom: 16,
              borderColor: deepLinkResolved === "found" ? `${accent}66` : "var(--rpc-warning)",
              color: deepLinkResolved === "found" ? accentText(accent) : "var(--rpc-warning-text)",
              fontFamily: "var(--font-mono)",
              fontSize: "var(--text-sm)",
            }}
          >
            <span style={{ flex: 1 }}>
              {deepLinkResolved === "found"
                ? "Showing the listing you came from Fast Break."
                : "That listing was just removed — here are tonight's deals."}
            </span>
            <button
              type="button"
              onClick={dismissDeepLinkBanner}
              aria-label="Dismiss Fast Break deep link"
              style={{
                background: "transparent",
                border: "1px solid currentColor",
                borderRadius: 4,
                color: "inherit",
                padding: "2px 8px",
                fontFamily: "var(--font-mono)",
                fontSize: 11,
                cursor: "pointer",
              }}
            >
              ✕
            </button>
          </div>
        )}

        {loading && !data && (
          <div style={{ padding: "80px 0", display: "flex", flexDirection: "column", alignItems: "center", gap: 16 }}>
            {[100, 85, 70, 55, 40].map((w, i) => (
              <div key={i} className="rpc-skeleton" style={{ width: `${w}%`, height: 14, opacity: 1 - i * 0.15 }} />
            ))}
            <p className="rpc-label" style={{ marginTop: 12 }}>SCANNING THE MARKETPLACE…</p>
          </div>
        )}

        {/* ── Relative-deals fallback for ASK_ONLY collections ─────────────── */}
        {isGolazos && !loading && (relativeDeals !== null || golazosFallbackOwnsEmpty) && (
          <div style={{ marginBottom: 24 }} data-testid="sniper-relative-board">
            <div className="rpc-hud" style={{ marginBottom: 12, borderColor: `${accent}66`, color: accentText(accent), fontSize: "var(--text-sm)", fontFamily: "var(--font-mono)" }}>
              {/* 2026-12-28: this said DEALS over 200 asks, none of them below its FMV and 146 above twice it.
                  Golazos sells for a fraction of what is asked, so "under the tier's median ask" is not a discount. */}
              LOWEST ASK PER EDITION, RANKED AGAINST THE MEDIAN ASK OF ITS TIER. THIS IS NOT A DISCOUNT TO FMV.
              {!relativeFailed && !!relativeDeals?.length && relativeDeals.every((d) => Number(d.fmv_usd) > 0 && Number(d.ask_price) >= Number(d.fmv_usd)) && (
                <div data-testid="relative-none-below-fmv" style={{ marginTop: 4 }}>None of the asks listed here is below its FMV right now.</div>
              )}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 260px", gap: 16 }}>
              <div className="rpc-card" style={{ padding: 12, overflow: "auto" }}>
                <div className="rpc-label" style={{ marginBottom: 8 }}>LOWEST ASKS BY TIER</div>
                {relativeLoading || relativeDeals === null ? (
                  <div className="rpc-skeleton" style={{ width: "100%", height: 80 }} />
                ) : relativeFailed ? (
                  <p className="rpc-mono" style={{ color: "var(--rpc-text-muted)", fontSize: "var(--text-sm)" }}>
                    Couldn&apos;t load relative deals. This says nothing about the benchmark data —
                    only that the read failed.
                  </p>
                ) : relativeDeals.length === 0 ? (
                  <p className="rpc-mono" style={{ color: "var(--rpc-text-muted)", fontSize: "var(--text-sm)" }}>
                    No relative deals right now. Benchmark data may be too thin.
                  </p>
                ) : (
                  <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)" }}>
                    <thead>
                      <tr style={{ color: "var(--rpc-text-muted)", textAlign: "left" }}>
                        <th scope="col" style={{ padding: "6px 8px" }}>{getEntityLabels(collectionSlug).player.toUpperCase()}</th>
                        <th scope="col" style={{ padding: "6px 8px" }}>SET</th>
                        <th scope="col" style={{ padding: "6px 8px" }}>TIER</th>
                        <th scope="col" style={{ padding: "6px 8px", textAlign: "right" }}>ASK</th>
                        <th scope="col" style={{ padding: "6px 8px", textAlign: "right" }}>FMV</th>
                        <th scope="col" style={{ padding: "6px 8px", textAlign: "right" }}>TIER MEDIAN ASK</th>
                        <th scope="col" style={{ padding: "6px 8px", textAlign: "right" }}>UNDER MEDIAN</th>
                        <th scope="col" style={{ padding: "6px 8px" }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {relativeDeals.map((d, idx) => {
                        const ask = Number(d.ask_price ?? 0);
                        const med = Number(d.tier_median ?? 0);
                        const fmv = Number(d.fmv_usd ?? 0);
                        const disc = Number(d.discount_pct ?? 0);
                        return (
                          <tr key={idx} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                            <td style={{ padding: "6px 8px", color: "var(--rpc-text-primary)" }}>
                              {d.player_name ?? "—"}
                              {d.serial_number ? <span style={{ color: "var(--rpc-text-muted)" }}> #{d.serial_number}</span> : null}
                            </td>
                            <td style={{ padding: "6px 8px", color: "var(--rpc-text-muted)" }}>{d.set_name ?? "—"}</td>
                            <td style={{ padding: "6px 8px", color: accentText(accent), textTransform: "uppercase" }}>{d.tier ?? "—"}</td>
                            <td style={{ padding: "6px 8px", textAlign: "right" }}>${ask.toFixed(2)}</td>
                            <td style={{ padding: "6px 8px", textAlign: "right" }}>{fmv > 0 ? `$${fmv.toFixed(2)}` : "—"}</td>
                            <td style={{ padding: "6px 8px", textAlign: "right", color: "var(--rpc-text-muted)" }}>${med.toFixed(2)}</td>
                            <td style={{ padding: "6px 8px", textAlign: "right", color: "var(--rpc-text-muted)" }}>{disc}%</td>
                            <td style={{ padding: "6px 8px" }}>
                              {(() => {
                                // The SAME dead-link filter every other listing link uses
                                // (Flowty shut 2026-05; this cache still carries flowty.io
                                // URLs), falling back to the native moment page when the
                                // row has its on-chain id. No live link → no button.
                                const href = resolveListingUrl(
                                  { buyUrl: d.buy_url, flowId: d.nft_id ?? null },
                                  (id) => marketplaceMomentUrl(collectionSlug, id),
                                );
                                return href ? (
                                <a
                                  href={href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() => trackOutboundClick({
                                    surface: "sniper_relative",
                                    collection: collectionSlug,
                                    linkKind: "listing",
                                    destination: "native_listing",
                                    editionKey: d.edition_key ?? null,
                                    momentId: d.nft_id ?? null,
                                    playerName: d.player_name,
                                    setName: d.set_name,
                                    tier: d.tier,
                                    serial: d.serial_number,
                                    askPrice: Number.isFinite(ask) && ask > 0 ? ask : null,
                                    buyUrl: href,
                                  })}
                                  className="rpc-chip" style={{ borderColor: `${accent}66`, color: accentText(accent), padding: "2px 8px", fontSize: "var(--text-xs)" }}>
                                  View →
                                </a>
                                ) : null;
                              })()}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="rpc-card" style={{ padding: 12 }}>
                <div className="rpc-label" style={{ marginBottom: 8 }}>TIER BENCHMARKS</div>
                {benchFailed ? (
                  <p className="rpc-mono" style={{ color: "var(--rpc-text-muted)", fontSize: "var(--text-xs)" }}>Couldn&apos;t load tier benchmarks right now.</p>
                ) : benchmarks === null ? (
                  // Still being read (the board now shows while its two reads are in flight): a
                  // read in flight is not "No benchmarks available."
                  <div className="rpc-skeleton" style={{ width: "100%", height: 60 }} />
                ) : Object.keys(benchmarks).length > 0 ? (
                  <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)" }}>
                    <thead>
                      <tr style={{ color: "var(--rpc-text-muted)" }}>
                        <th scope="col" style={{ padding: "4px 6px", textAlign: "left" }}>TIER</th>
                        <th scope="col" style={{ padding: "4px 6px", textAlign: "right" }}>N</th>
                        <th scope="col" style={{ padding: "4px 6px", textAlign: "right" }}>FLOOR</th>
                        <th scope="col" style={{ padding: "4px 6px", textAlign: "right" }}>MEDIAN</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(benchmarks).map(([tier, s]) => (
                        <tr key={tier} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                          <td style={{ padding: "4px 6px", color: accentText(accent), textTransform: "uppercase" }}>{tier}</td>
                          <td style={{ padding: "4px 6px", textAlign: "right" }}>{s.count}</td>
                          <td style={{ padding: "4px 6px", textAlign: "right" }}>{benchUsd(s.floor)}</td>
                          <td style={{ padding: "4px 6px", textAlign: "right" }}>{benchUsd(s.median)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="rpc-mono" style={{ color: "var(--rpc-text-muted)", fontSize: "var(--text-xs)" }}>No benchmarks available.</p>
                )}
              </div>
            </div>
          </div>
        )}

        {!loading && visibleDeals.length === 0 && data && !golazosFallbackOwnsEmpty && (
          <div style={{ padding: "80px 0", display: "flex", flexDirection: "column", alignItems: "center", gap: 12, textAlign: "center" }}>
            <svg width="40" height="40" viewBox="0 0 100 100" style={{ opacity: 0.3 }}>
              <circle cx="50" cy="50" r="46" fill="none" stroke={accent} strokeWidth="4" />
              <path d="M50 50 L50 8 A18 18 0 0 1 72 32 Z" fill={accent} transform="rotate(0 50 50)" />
              <path d="M50 50 L50 8 A18 18 0 0 1 72 32 Z" fill={accent} transform="rotate(72 50 50)" />
              <path d="M50 50 L50 8 A18 18 0 0 1 72 32 Z" fill={accent} transform="rotate(144 50 50)" />
              <path d="M50 50 L50 8 A18 18 0 0 1 72 32 Z" fill={accent} transform="rotate(216 50 50)" />
              <path d="M50 50 L50 8 A18 18 0 0 1 72 32 Z" fill={accent} transform="rotate(288 50 50)" />
              {/* brand-exception: SVG fill attr can't resolve a CSS var; pinwheel hub */}
              <circle cx="50" cy="50" r="7" fill="#080808" />
            </svg>
            <p className="rpc-heading" style={{ fontSize: "var(--text-lg)" }}>
              {feedDegraded
                ? SNIPER_DEGRADED_EMPTY_HEADING
                : hiddenByVerifiedGate > 0 ? "NO SALE-PRICED DEALS RIGHT NOW"
                : hiddenByFeeGate > 0 ? "NOTHING BEATS THE FEE RIGHT NOW"
                : sortWindowNoDeal ? "NO DEALS AMONG THESE LISTINGS"
                : pinnacleNoneBelowPrice ? "NO PRICE DROPS RIGHT NOW" : "THE FLOOR IS QUIET"}
            </p>
            {feedDegraded && hiddenByVerifiedGate > 0 && (
              <p className="rpc-mono" style={{ color: "var(--rpc-text-muted)", maxWidth: 460, lineHeight: 1.5 }}>
                {SNIPER_DEGRADED_EMPTY_COPY}
              </p>
            )}
            {hiddenByVerifiedGate > 0 ? (
              <p className="rpc-mono" style={{ color: "var(--rpc-text-muted)", maxWidth: 460, lineHeight: 1.5 }}>
                {hiddenByVerifiedGate} listing{hiddenByVerifiedGate === 1 ? " is" : "s are"} hidden by
                the <strong>Sale-priced FMV only</strong> filter, which is on by default. Those editions
                have no recent sales to price against, so their FMV is derived from the ask itself —
                the &ldquo;discount&rdquo; is 0% by construction, not a deal. You can still browse them.
              </p>
            ) : hiddenByFeeGate > 0 ? (
              <p className="rpc-mono" style={{ color: "var(--rpc-text-muted)", maxWidth: 460, lineHeight: 1.5 }}>
                {hiddenByFeeGate} listing{hiddenByFeeGate === 1 ? " is" : "s are"} hidden by
                the <strong>Deals after fees</strong> filter, which is on by default. Those listings sit
                below FMV, but once the marketplace fee comes out of a resale at FMV there is nothing
                left — the discount does not survive the fee. You can still browse them.
              </p>
            ) : sortWindowNoDeal ? (
              <p className="rpc-mono" data-testid="sniper-sort-window-no-deal" style={{ color: "var(--rpc-text-muted)", maxWidth: 460, lineHeight: 1.5 }}>
                The {data.deals.length.toLocaleString("en-US")} {SNIPER_SORT_WINDOW_NOUN[sortBy]} listing{data.deals.length === 1 ? " was" : "s were"} read
                and none is listed below FMV. This sort reads the top of the book in that order, not every
                listing. <strong>Best Discount</strong> reads the listings furthest below FMV.
              </p>
            ) : pinnacleNoneBelowPrice ? (
              <p className="rpc-mono" data-testid="sniper-pinnacle-none-below-price" style={{ color: "var(--rpc-text-muted)", maxWidth: 460, lineHeight: 1.5 }}>
                No pin is listed 10% or more below the median of its recent sales with these filters. This board
                compares each ask with what the pin has sold for in the last 30 days, for pins with at least 3
                sales. A #1 or perfect serial priced under its premium also shows here.
              </p>
            ) : (
              <p className="rpc-mono" style={{ color: "var(--rpc-text-muted)", maxWidth: 460, lineHeight: 1.5 }}>
                {sniperEmptyCopy(sourcesFailed, "No deals match your filters. Try widening your search.")}
              </p>
            )}
            {hiddenByVerifiedGate > 0 && (
              <button
                onClick={() => setShowVerifiedOnly(false)}
                className="rpc-btn-ghost" style={{ marginTop: 8, borderColor: `${accent}66`, color: accentText(accent) }}
              >
                SHOW ASK-PRICED LISTINGS
              </button>
            )}
            {hiddenByVerifiedGate === 0 && hiddenByFeeGate === 0 && sortWindowNoDeal && (
              <button
                onClick={() => setSortBy("discount")}
                data-testid="sniper-sort-by-discount"
                className="rpc-btn-ghost" style={{ marginTop: 8, borderColor: `${accent}66`, color: accentText(accent) }}
              >
                SORT BY BEST DISCOUNT
              </button>
            )}
            {hiddenByVerifiedGate === 0 && hiddenByFeeGate > 0 && (
              <button
                onClick={() => setAfterFeesOnly(false)}
                className="rpc-btn-ghost" style={{ marginTop: 8, borderColor: `${accent}66`, color: accentText(accent) }}
              >
                SHOW LISTINGS THE FEE ERASES
              </button>
            )}
            {feedDegraded ? (
              // Clearing filters cannot recover a read that failed; offering it
              // is the same false diagnosis in button form.
              <button
                onClick={() => refresh()}
                className="rpc-btn-ghost" style={{ marginTop: 8, borderColor: `${accent}66`, color: accentText(accent) }}
              >
                RETRY
              </button>
            ) : (
              <button
                onClick={() => {
                  setTierTab("all"); setMinDiscount(0); setMaxPrice(0);
                  setSerialFilter("all"); setBadgeOnly(false); setAutographOnly(false);
                  setFlowWalletOnly(false); setShowVerifiedOnly(false); setSearch("");
                  setBoardFilter({ team: "all", studio: "all", chaserOnly: false });
                }}
                className="rpc-btn-ghost" style={{ marginTop: 8, borderColor: `${accent}66`, color: accentText(accent) }}
              >
                CLEAR FILTERS
              </button>
            )}
          </div>
        )}

        {visibleDeals.length > 0 && isMobile && (
          <div className="flex flex-col gap-2" data-testid="sniper-cards">
            {shownDeals.map((deal) => {
              return (
                <div key={`m-${deal.source}-${sniperRowId(deal)}-${deal.listingResourceID}`} role="presentation" onClick={(e) => { const t = e.target as HTMLElement; if (t.closest("a,button")) return; router.push(dealHref(deal)); }} className="rpc-card p-3 flex flex-col gap-1.5 cursor-pointer">
                  {/* Row 1: Thumbnail + Player + Tier + Source */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Link
                        href={dealHref(deal)}
                        prefetch={false}
                        aria-label={deal.playerName}
                        onClick={(e) => e.stopPropagation()}
                        className="rounded shrink-0 relative overflow-hidden"
                        style={{
                          width: 36,
                          height: 36,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontFamily: "var(--font-display)",
                          fontWeight: 800,
                          fontSize: 15,
                          color: "var(--rpc-text-primary)",
                          background: `linear-gradient(135deg, ${resolveTierColor(deal.tier, isAllDay)}55, ${resolveTierColor(deal.tier, isAllDay)}22)`,
                        }}
                      >
                        {(deal.playerName || "?").trim().charAt(0).toUpperCase() || "?"}
                        {deal.thumbnailUrl ? (
                          <img
                            src={proxyIpfsImageUrl(deal.thumbnailUrl, 640) ?? undefined}
                            alt={deal.playerName}
                            width={36}
                            height={36}
                            loading="lazy"
                            className="object-cover"
                            style={{ position: "absolute", inset: 0, width: 36, height: 36 }}
                            onError={(e) => { (e.target as HTMLImageElement).style.display = "none" }}
                          />
                        ) : null}
                      </Link>
                      {deal.editionKey ? (
                        <Link
                          href={dealHref(deal)}
                          prefetch={false}
                          style={{ fontFamily: "var(--font-display)", fontWeight: 700, color: "var(--rpc-text-primary)", textDecoration: "none" }}
                          className="truncate"
                        >
                          {deal.playerName}
                        </Link>
                      ) : (
                        <span style={{ fontFamily: "var(--font-display)", fontWeight: 700, color: "var(--rpc-text-primary)" }} className="truncate">{deal.playerName}</span>
                      )}
                      {isPinnacle ? (
                        <span style={{ color: accentText(variantColor(deal.tier)), fontWeight: 600, fontSize: "var(--text-xs)", border: `1px solid ${variantColor(deal.tier)}40`, background: `${variantColor(deal.tier)}15`, borderRadius: 3, padding: "0 4px" }}>
                          {deal.tier}
                        </span>
                      ) : (
                        <span style={{ color: accentText(resolveTierColor(deal.tier, isAllDay)), fontWeight: 600, fontSize: "var(--text-xs)" }}>
                          {deal.tier.charAt(0) + deal.tier.slice(1).toLowerCase()}
                        </span>
                      )}
                      <ChainTag chain={deal.chain} kind="listing" detail={deal.venue} />
                    </div>
                  </div>
                  {/* Row 2: Set name + franchise */}
                  <div className="text-xs" style={{ color: "var(--rpc-text-muted)" }}>{deal.setName}{deal.seriesName ? ` · ${deal.seriesName}` : ""}{isPinnacle && deal.teamName ? ` · ${deal.teamName}` : ""}</div>
                  {/* Row 3: Serial + Ask + Discount */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <span style={{ fontFamily: "var(--font-mono)", color: "var(--rpc-text-secondary)", fontSize: "var(--text-sm)" }}>{serialCellText(deal.serial, collectionSlug)}</span>
                      <SerialBadge deal={deal} collection={collectionSlug} />
                      {deal.isJersey && (
                        <span className="rpc-chip" style={{ background: "rgba(20,184,166,0.15)", borderColor: "rgba(20,184,166,0.3)", color: accentText("#5eead4"), fontSize: 9, padding: "1px 5px", display: "inline-flex", alignItems: "center", gap: 3 }}><SpecialSerialGlyph tag="jersey" size={11} collection={collectionSlug} />Jersey</span>
                      )}
                    </div>
                    <span style={{ fontFamily: "var(--font-mono)", color: "var(--rpc-text-primary)", fontSize: "var(--text-sm)", fontWeight: 600 }}>${fmt(deal.askPrice)}</span>
                    {/* 2026-10-18 (Trevor): no user-facing pricing confidence — a
                        thin-data deal's discount is shown plain, no "thin data" label. */}
                    <span className="inline-block px-2 py-0.5 rounded-full text-xs font-bold" style={{ fontFamily: "var(--font-mono)", ...textSafeChip(discountColor(deal.discount)) }}>
                      {fmtDiscount(deal.discount)}
                    </span>
                  </div>
                  {/* Row 4: Adj. FMV + Listed + Own/Lock + Action */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="flex items-center gap-2 flex-wrap">
                      <span style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)", color: "var(--rpc-text-muted)" }}>{deal.priceAnchor === "recent_sales" ? "Recent sales" : "Adj. FMV"} {fmvDisplay(deal.adjustedFmv)}</span>
                      <NetOfFeesNote net={deal.netOfFees} resaleAt={deal.priceAnchor === "recent_sales" ? RECENT_SALES_RESALE : undefined} />
                      {deal.serialFmvEstimate ? <SerialFmvBadge data={deal.serialFmvEstimate} /> : null}
                    </span>
                    <span style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)", color: "var(--rpc-text-muted)" }}>{isPinnacle ? "Seen" : "Listed"} {timeAgo(deal.updatedAt)}</span>
                    {(() => {
                      // AllDay + Pinnacle keys don't match wallet_moments_cache.edition_key
                      // shape today (AllDay sniper feed emits "set:play"; wmc stores plain
                      // "play". Pinnacle skips the editionStats fetch entirely). Until
                      // those mappings are unified, hide the chip rather than mislead.
                      // All Day joined 2026-10-26 (wallet edition counts are keyed by its edition id).
                      if (isPinnacle) return null;
                      if (!ownerKey) {
                        return (
                          <Link
                            href={`/${collectionSlug}/collection`}
                            prefetch={false}
                            style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)", color: "var(--rpc-text-muted)", textDecoration: "underline" }}
                          >
                            Sign in to see ownership
                          </Link>
                        );
                      }
                      // A deal with no edition key cannot be matched: unknown, never "Not owned".
                      if (!deal.editionKey && !deal.intEditionKey) {
                        return (
                          <span data-testid="ownership-unknown" style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)", color: "var(--rpc-text-muted)" }} title="This listing could not be matched to an edition">
                            Own —
                          </span>
                        );
                      }
                      const eStats =
                        (deal.editionKey && editionStats.get(deal.editionKey)) ||
                        (deal.intEditionKey && editionStats.get(deal.intEditionKey)) ||
                        null;
                      if (eStats && eStats.owned > 0) {
                        return (
                          <span style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)", color: "var(--rpc-success-text)" }} title={`${eStats.owned} owned · ${eStats.locked} locked`}>
                            Own {eStats.owned} / Lock {eStats.locked}
                          </span>
                        );
                      }
                      if (editionStatsStatus !== "ok") {
                        return (
                          <span data-testid="ownership-unknown" style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)", color: "var(--rpc-text-muted)" }} title={editionStatsStatus === "loading" ? "Checking your ownership…" : "Ownership unavailable right now"}>
                            Own —
                          </span>
                        );
                      }
                      return (
                        <span style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)", color: "var(--rpc-text-muted)" }} title="You don't own any copies of this edition">
                          Not owned
                        </span>
                      );
                    })()}
                    {!isPinnacle && deal.hasBadge && deal.badgeSlugs.length > 0 && (
                      <div className="flex gap-1 flex-wrap items-center">
                        {Array.from(new Set(deal.badgeSlugs)).slice(0, 3).map((slug) => (
                          <BadgeIcon key={slug} title={slug === AUTOGRAPH_BADGE_SLUG ? AUTOGRAPH_BADGE_TITLE : slug} collectionId={badgeCollectionId} />
                        ))}
                      </div>
                    )}
                    {(() => {
                      const viewUrl = resolveViewUrl(deal, feedCollection);
                      const dapperUrl = resolveDapperUrl(deal, feedCollection);
                      if (!viewUrl && !dapperUrl) return null;
                      return (
                        <div className="flex gap-1.5 flex-wrap">
                          {viewUrl && (
                            <a
                              href={viewUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => { e.stopPropagation(); trackClick(deal, null, { collection: feedCollection, href: viewUrl, linkKind: "listing" }); }}
                              className="rpc-btn-ghost"
                              style={{ padding: "4px 10px", textDecoration: "none", borderColor: `${accent}40`, color: accentText(accent), fontSize: "var(--text-xs)" }}
                            >
                              View Listing →
                            </a>
                          )}
                          {dapperUrl && (
                            <a
                              href={dapperUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => { e.stopPropagation(); trackClick(deal, null, { collection: feedCollection, href: dapperUrl, linkKind: "dapper" }); }}
                              className="rpc-btn-ghost"
                              style={{ padding: "4px 10px", textDecoration: "none", borderColor: `${accent}40`, color: accentText(accent), fontSize: "var(--text-xs)" }}
                            >
                              Dapper ↗
                            </a>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {visibleDeals.length > 0 && !isMobile && (
          <div className="rpc-card" style={{ overflow: "auto", WebkitOverflowScrolling: "touch", borderRadius: "var(--radius-md)", maxWidth: "100%" }}>
            <table style={{ width: "100%", minWidth: 980, fontSize: "var(--text-sm)", fontFamily: "var(--font-mono)", borderCollapse: "collapse" }}>
              <thead>
                <tr className="rpc-thead-scanline" style={{ borderBottom: "1px solid var(--rpc-border)", background: "var(--rpc-surface)" }}>
                  <th scope="col" className="rpc-label" style={{ textAlign: "left", padding: "10px 12px 10px 10px" }}>{isPinnacle ? "Pin" : "Moment"}</th>
                  <th scope="col" className="rpc-label" style={{ textAlign: "right", padding: "10px 12px 10px 4px" }}>Serial</th>
                  {/* Pinnacle's time is when the listing sweep last SAW it live (the source
                      carries no listing time), not when it was listed. */}
                  <th scope="col" className="rpc-label" style={{ textAlign: "right", padding: "10px 12px" }} title={isPinnacle ? "When our listing sweep last saw this listing live on Disney Pinnacle" : undefined}>{isPinnacle ? "Seen" : "Listed"}</th>
                  <th scope="col" className="rpc-label" style={{ textAlign: "right", padding: "10px 12px" }}>{collectionHasLocking(collectionSlug) ? "Own / Lock" : "Own"}</th>
                  <th scope="col" className="rpc-label" style={{ textAlign: "right", padding: "10px 12px" }}>Ask</th>
                  <th scope="col" className="rpc-label" style={{ textAlign: "right", padding: "10px 12px" }} title={isPinnacle ? "The pin's price, or for a price drop the median of its sales in the last 30 days" : undefined}>{isPinnacle ? "Compared with" : "Adj. FMV"}</th>
                  <th scope="col" className="rpc-label" style={{ textAlign: "right", padding: "10px 12px" }}>Discount</th>
                  <th scope="col" className="rpc-label" style={{ textAlign: "right", padding: "10px 12px" }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {/* Task 1: Render sold ghost deals */}
                {Array.from(soldIds).map((soldId) => {
                  const deal = soldDeals.get(soldId);
                  if (!deal) return null;
                  return (
                    <tr
                      key={`sold-${soldId}`}
                      style={{ borderBottom: "1px solid var(--rpc-border)", opacity: 0.4, textDecoration: "line-through", pointerEvents: "none" }}
                    >
                      <td style={{ padding: "8px 4px 8px 10px", maxWidth: 360 }}>
                        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                          <div style={{ width: 56, height: 56, borderRadius: 6, background: "var(--rpc-surface-raised)", flexShrink: 0 }} />
                          <div>
                            <div style={{ fontFamily: "var(--font-display)", fontWeight: 700 }}>{deal.playerName}</div>
                            <div style={{ fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)" }}>{deal.setName}</div>
                          </div>
                        </div>
                      </td>
                      <td style={{ padding: "8px 12px 8px 4px", textAlign: "right", fontFamily: "var(--font-mono)" }} title={isPinnacle && deal.serial === 0 ? "This Pinnacle edition type is not serialised" : undefined}>{serialCellText(deal.serial, collectionSlug)}</td>
                      <td style={{ padding: "8px 12px", textAlign: "right", fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)" }}>{timeAgo(deal.updatedAt)}</td>
                      <td style={{ padding: "8px 12px", textAlign: "right" }}>—</td>
                      <td style={{ padding: "8px 12px", textAlign: "right", fontFamily: "var(--font-mono)" }}>${fmt(deal.askPrice)}</td>
                      <td style={{ padding: "8px 12px", textAlign: "right", fontFamily: "var(--font-mono)" }}>{fmvDisplay(deal.adjustedFmv)}</td>
                      <td style={{ padding: "8px 12px", textAlign: "right" }}>
                        <span className="inline-block px-2 py-0.5 rounded-full text-xs font-bold bg-red-500/30 text-red-300 border border-red-500/50" style={{ fontFamily: "var(--font-mono)" }}>SOLD</span>
                      </td>
                      <td />
                    </tr>
                  );
                })}
                {shownDeals.map((deal) => (
                  <React.Fragment key={`${deal.source}-${sniperRowId(deal)}-${deal.listingResourceID}`}>
                  <tr
                    id={`sniper-row-${sniperRowId(deal)}`}
                    className={`${holoClass(deal.tier)}${sniperRowId(deal) === highlightedId ? " ring-2" : ""}${deal.discount >= 40 ? " rpc-hot-deal" : ""}`}
                    style={{ borderBottom: expandedFlowId === sniperRowId(deal) ? "none" : "1px solid var(--rpc-border)", transition: "background var(--transition-fast)", cursor: "pointer", ...(sniperRowId(deal) === highlightedId ? { boxShadow: `0 0 0 2px ${accent}80`, background: `${accent}12` } : {}) }}
                    // Row click is the mouse convenience. The keyboard path is the
                    // "Depth" disclosure button in the Action cell (#196): aria-expanded
                    // is not valid on a table row, and a focusable row nests links.
                    onClick={() => toggleEditionDepth(deal)}
                    onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.background = "var(--rpc-surface-hover)"; }}
                    // Restore the row's own tint — resetting to transparent wiped the highlighted row's.
                    onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.background = sniperRowId(deal) === highlightedId ? `${accent}12` : deal.discount >= 40 ? "rgba(224,58,47,0.08)" : "transparent"; }}
                  >
                    {/* Moment info */}
                    <td style={{ padding: "8px 4px 8px 10px", maxWidth: 360 }}>
                      <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                        {deal.thumbnailUrl ? (
                          <SniperThumbnailPreview thumbUrl={deal.thumbnailUrl} playerName={deal.playerName} tierColor={resolveTierColor(deal.tier, isAllDay)} backgroundColor={isAllDay ? "var(--rpc-surface-raised)" : undefined}>
                            <Link href={dealHref(deal)} prefetch={false} aria-label={deal.playerName} onClick={(e) => e.stopPropagation()} style={{ display: "inline-block", lineHeight: 0, flexShrink: 0 }}>
                            <img
                              src={proxyIpfsImageUrl(isAllDay ? deal.thumbnailUrl.replace("width=256", "width=512") : deal.thumbnailUrl, 640) ?? undefined}
                              alt={deal.playerName}
                              width={56}
                              height={56}
                              style={{ width: 56, height: 56, objectFit: "cover", borderRadius: 6, flexShrink: 0, background: "var(--rpc-surface-raised)", cursor: "pointer", boxShadow: `0 0 0 1px ${resolveTierColor(deal.tier, isAllDay)}40`, transition: "box-shadow var(--transition-fast)" }}
                              loading="lazy"
                              decoding="async"
                              onMouseEnter={(e) => { (e.currentTarget as HTMLImageElement).style.boxShadow = `0 0 0 2px ${resolveTierColor(deal.tier, isAllDay)}` }}
                              onMouseLeave={(e) => { (e.currentTarget as HTMLImageElement).style.boxShadow = `0 0 0 1px ${resolveTierColor(deal.tier, isAllDay)}40` }}
                              onError={(e) => {
                                const img = e.currentTarget as HTMLImageElement;
                                img.onerror = null;
                                img.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
                              }}
                            />
                            </Link>
                          </SniperThumbnailPreview>
                        ) : (
                          <div
                            aria-label={deal.playerName}
                            style={{
                              width: 56,
                              height: 56,
                              borderRadius: 6,
                              flexShrink: 0,
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontFamily: "var(--font-display)",
                              fontWeight: 800,
                              fontSize: 22,
                              color: "var(--rpc-text-primary)",
                              background: `linear-gradient(135deg, ${resolveTierColor(deal.tier, isAllDay)}55, ${resolveTierColor(deal.tier, isAllDay)}22)`,
                              boxShadow: `0 0 0 1px ${resolveTierColor(deal.tier, isAllDay)}40`,
                            }}
                          >
                            {(deal.playerName || "?").trim().charAt(0).toUpperCase() || "?"}
                          </div>
                        )}
                        <div style={{ minWidth: 0 }}>
                      <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, color: "var(--rpc-text-primary)", lineHeight: 1.2 }}>
                        {deal.editionKey ? (
                          <Link
                            href={dealHref(deal)}
                            prefetch={false}
                            onClick={(e) => e.stopPropagation()}
                            style={{ color: "inherit", textDecoration: "none" }}
                          >
                            {deal.playerName}
                          </Link>
                        ) : (
                          deal.playerName
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 flex-wrap" style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)" }}>
                        <ChainTag chain={deal.chain} kind="listing" detail={deal.venue} />
                        {isPinnacle ? (
                          <span
                            style={{
                              // Text on its own 8 % tint: the theme-safe shade (silver
                              // read 1.45:1 in light theme, axe 2026-10-24).
                              color: accentText(variantColor(deal.tier)),
                              fontWeight: 600,
                              border: `1px solid ${variantColor(deal.tier)}40`,
                              background: `${variantColor(deal.tier)}15`,
                              borderRadius: 3,
                              padding: "0 4px",
                            }}
                          >
                            {deal.tier}
                          </span>
                        ) : (
                          <span className={deal.tier.toUpperCase() === "LEGENDARY" ? "rpc-tier-glow-legendary" : deal.tier.toUpperCase() === "ULTIMATE" ? "rpc-tier-glow-ultimate" : deal.tier.toUpperCase() === "RARE" ? "rpc-tier-glow-rare" : ""} style={{ color: accentText(resolveTierColor(deal.tier, isAllDay)), fontWeight: 600 }}>
                            {deal.tier.charAt(0) + deal.tier.slice(1).toLowerCase()}
                          </span>
                        )}
                        <span style={{ color: "var(--rpc-text-muted)" }}>·</span>
                        <span style={{ color: "var(--rpc-text-muted)" }}>{deal.setName}</span>
                        {!isPinnacle && deal.parallel && deal.parallel !== "Base" && (
                          <span
                            style={{
                              color: accentText("#c084fc"),
                              fontWeight: 600,
                              border: "1px solid rgba(192,132,252,0.4)",
                              background: "rgba(192,132,252,0.10)",
                              borderRadius: 3,
                              padding: "0 4px",
                            }}
                          >
                            {deal.parallel}
                          </span>
                        )}
                        {deal.seriesName && (
                          <>
                            <span style={{ color: "var(--rpc-text-muted)" }}>·</span>
                            <span style={{ color: "var(--rpc-text-muted)" }}>{deal.seriesName}</span>
                          </>
                        )}
                        {deal.teamName && (
                          <>
                            <span style={{ color: "var(--rpc-text-muted)" }}>·</span>
                            <span style={{ color: "var(--rpc-text-muted)" }}>{deal.teamName}</span>
                          </>
                        )}
                      </div>
                      {!isPinnacle && deal.hasBadge && deal.badgeSlugs.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1 mt-1">
                          {Array.from(new Set(deal.badgeSlugs)).slice(0, 4).map((slug) => (
                            <BadgeIcon key={slug} title={slug === AUTOGRAPH_BADGE_SLUG ? AUTOGRAPH_BADGE_TITLE : slug} size={24} collectionId={badgeCollectionId} />
                          ))}
                        </div>
                      )}
                      {/* Task 4: Pack-linked listing tag */}
                      {!isPinnacle && deal.packName && (
                        <div className="flex gap-1 mt-1">
                          <span
                            className="px-1 py-0.5 rounded text-xs border bg-amber-500/10 text-amber-300 border-amber-500/25"
                            title={`${deal.packName}${deal.packEvRatio != null ? ` · EV ratio: ${deal.packEvRatio.toFixed(2)}x` : ""}`}
                          >
                            📦 Pack
                          </span>
                        </div>
                      )}
                      {deal.offerAmount != null && deal.offerAmount > 0 && (
                        <div className="flex gap-1 mt-1 flex-wrap">
                          {deal.offerFmvPct != null && deal.offerFmvPct >= 100 ? (
                            <span className="px-1 py-0.5 rounded text-xs bg-red-500/20 text-red-300 border border-red-500/40 font-bold">
                              🔥 Offer above ask
                            </span>
                          ) : (
                            <span className="px-1 py-0.5 rounded text-xs bg-emerald-500/15 text-emerald-400 border border-emerald-500/25">
                              💰 Offer: ${deal.offerAmount.toFixed(2)}
                            </span>
                          )}
                        </div>
                      )}
                        </div>
                      </div>
                    </td>

                    {/* Serial — Task 3: serial intelligence chips */}
                    <td style={{ padding: "8px 12px 8px 4px", textAlign: "right" }}>
                      <div style={{ fontFamily: "var(--font-mono)", color: "var(--rpc-text-secondary)" }}>{serialCellText(deal.serial, collectionSlug)}</div>
                      {deal.circulationCount > 0 && (
                        <div style={{ fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)" }}>/ {deal.circulationCount.toLocaleString("en-US")}</div>
                      )}
                      <div className="flex gap-1 mt-0.5 flex-wrap justify-end">
                        {/* isLowestAsk is computed over the feed's listing window (the newest ~200),
                            not every open listing — so this chip may not sit on the edition's real
                            floor, and must not say "Floor" (2026-09-26; the real floor is in the
                            row's depth panel, read from /api/edition-floor). */}
                        {deal.isLowestAsk && (
                          <span className="rpc-chip" data-testid="feed-low-chip" title="Lowest ask for this edition among the listings in this feed — the edition's floor may be lower (expand the row)" style={{ background: "rgba(16,185,129,0.15)", borderColor: "rgba(16,185,129,0.3)", /* 9 px text on its own green tint, over a row that may carry the hot-deal / highlight tint too: the plain success twin read below 4.5:1 in light theme (axe, prod 10-18). Pulling it toward the primary text colour darkens it in light and lightens it in dark. */ color: "color-mix(in srgb, var(--rpc-success-text) 75%, var(--rpc-text-primary))", fontSize: 9, padding: "1px 5px" }}>
                            Feed low
                          </span>
                        )}
                        {deal.isJersey && (
                          <span className="rpc-chip" title="Jersey match" style={{ background: "rgba(20,184,166,0.15)", borderColor: "rgba(20,184,166,0.3)", color: accentText("#5eead4"), fontSize: 9, padding: "1px 5px", display: "inline-flex", alignItems: "center", gap: 3 }}>
                            <SpecialSerialGlyph tag="jersey" size={11} collection={collectionSlug} /> Jersey
                          </span>
                        )}
                        {deal.serial > 10 && String(deal.serial).endsWith("00") && (
                          <span className="rpc-chip" style={{ background: "rgba(168,85,247,0.12)", borderColor: "rgba(168,85,247,0.25)", color: accentText("#c084fc"), fontSize: 9, padding: "1px 5px" }}>
                            ROUND
                          </span>
                        )}
                        {deal.serialSignal && !deal.isJersey && deal.serial > 10 && (
                          <span className="rpc-chip" style={{ background: "rgba(168,85,247,0.12)", borderColor: "rgba(168,85,247,0.25)", color: accentText("#c084fc"), fontSize: 9, padding: "1px 5px", display: "inline-flex", alignItems: "center", gap: 3 }}>
                            <SpecialSerialGlyph tag={deal.serial === 1 ? "#1" : "last_mint"} size={11} collection={collectionSlug} />{deal.serialSignal}
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Listed */}
                    <td style={{ padding: "8px 12px", textAlign: "right", fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)" }}>
                      {timeAgo(deal.updatedAt)}
                    </td>

                    {/* Own / Lock — three explicit states: ownership match
                        (success "X / Y"), signed-in but no copies ("Not
                        owned"), or signed-out (link to /collection so the
                        page can write rpc_owner_key from username lookup). */}
                    <td style={{ padding: "8px 12px", textAlign: "right", fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)" }}>
                      {(() => {
                        if (isPinnacle) return "—";
                        if (!ownerKey) {
                          return (
                            <Link
                              href={`/${collectionSlug}/collection`}
                              prefetch={false}
                              style={{ color: "var(--rpc-text-muted)", textDecoration: "underline" }}
                            >
                              Sign in
                            </Link>
                          );
                        }
                        if (!deal.editionKey && !deal.intEditionKey) {
                          return (
                            <span data-testid="ownership-unknown" style={{ color: "var(--rpc-text-muted)" }} title="This listing could not be matched to an edition">
                              —
                            </span>
                          );
                        }
                        const eStats =
                          (deal.editionKey && editionStats.get(deal.editionKey)) ||
                          (deal.intEditionKey && editionStats.get(deal.intEditionKey)) ||
                          null;
                        if (eStats && eStats.owned > 0) {
                          return (
                            <span style={{ color: "var(--rpc-success-text)" }} title={`${eStats.owned} owned · ${eStats.locked} locked`}>
                              {eStats.owned} / {eStats.locked}
                            </span>
                          );
                        }
                        if (editionStatsStatus !== "ok") {
                          return (
                            <span data-testid="ownership-unknown" style={{ color: "var(--rpc-text-muted)" }} title={editionStatsStatus === "loading" ? "Checking your ownership…" : "Ownership unavailable right now"}>
                              —
                            </span>
                          );
                        }
                        return (
                          <span style={{ color: "var(--rpc-text-muted)" }} title="You don't own any copies of this edition">
                            Not owned
                          </span>
                        );
                      })()}
                    </td>

                    {/* Ask */}
                    <td style={{ padding: "8px 12px", textAlign: "right", fontFamily: "var(--font-mono)", color: "var(--rpc-text-primary)" }}>
                      ${fmt(deal.askPrice)}
                    </td>

                    {/* Adjusted FMV */}
                    <td style={{ padding: "8px 12px", textAlign: "right" }}>
                      <div style={{ fontFamily: "var(--font-mono)", color: "var(--rpc-text-secondary)", display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 4 }}>
                        {fmvDisplay(deal.adjustedFmv)}
                        {/* Trend arrow needs a real, non-zero baseFmv as the
                            denominator. Feeds can legitimately report FMV 0/null
                            for an edition with no snapshot; dividing by that
                            yielded Infinity and always painted an ↑. */}
                        {deal.aspUsd !== null && deal.aspUsd > 0 && (() => {
                          const diff = safeRatioDiff(deal.aspUsd, deal.baseFmv);
                          if (diff === null) return null;
                          if (Math.abs(diff) < 0.1) return null;
                          return diff > 0
                            ? <span style={{ fontSize: "var(--text-xs)", color: "var(--rpc-success-text)" }} title={`Avg sales price $${fmt(deal.aspUsd)} — trending up`}>↑</span>
                            : <span style={{ fontSize: "var(--text-xs)", color: "var(--rpc-danger-text)" }} title={`Avg sales price $${fmt(deal.aspUsd)} — trending down`}>↓</span>;
                        })()}
                      </div>
                      {deal.priceAnchor === "recent_sales" && (
                        <div data-testid="sniper-recent-sales-anchor" style={{ fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)" }} title="The median of this pin's sales in the last 30 days">
                          recent sales median
                        </div>
                      )}
                      {deal.serialMult > 1 && (
                        <div style={{ fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)" }}>
                          base {fmvDisplay(deal.baseFmv)} × {deal.serialMult.toFixed(2)}
                        </div>
                      )}
                      {deal.serialFmvEstimate ? (
                        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 2 }}>
                          <SerialFmvBadge data={deal.serialFmvEstimate} />
                        </div>
                      ) : null}
                    </td>

                    {/* Discount */}
                    <td style={{ padding: "8px 12px", textAlign: "right" }}>
                      <span className="inline-block px-2 py-0.5 rounded-full text-xs font-bold" style={{ fontFamily: "var(--font-mono)", ...textSafeChip(discountColor(deal.discount)) }}>
                        {fmtDiscount(deal.discount)}
                      </span>
                      {deal.netOfFees ? (
                        <div style={{ marginTop: 2 }}>
                          <NetOfFeesNote net={deal.netOfFees} resaleAt={deal.priceAnchor === "recent_sales" ? RECENT_SALES_RESALE : undefined} />
                        </div>
                      ) : null}
                    </td>

                    {/* Action */}
                    <td style={{ padding: "8px 12px" }} onClick={(e) => e.stopPropagation()}>
                      <ActionCell deal={deal} accent={accent} collectionSlug={feedCollection} />
                      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
                        <button
                          type="button"
                          data-testid="sniper-depth-toggle"
                          onClick={() => toggleEditionDepth(deal)}
                          aria-expanded={expandedFlowId === sniperRowId(deal)}
                          aria-label={`${deal.playerName} — show edition depth`}
                          style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)", textDecoration: "underline" }}
                        >
                          Depth {expandedFlowId === sniperRowId(deal) ? "▾" : "›"}
                        </button>
                      </div>
                    </td>
                  </tr>
                  {/* Task 2: Edition depth panel */}
                  {expandedFlowId === sniperRowId(deal) && (
                    <tr style={{ borderBottom: "1px solid var(--rpc-border)", background: "var(--rpc-surface)" }}>
                      <td colSpan={8} style={{ padding: "8px 16px" }}>
                        {depthLoading ? (
                          <div className="rpc-mono" style={{ fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)", padding: "8px 0" }}>Loading other listings…</div>
                        ) : (
                          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                            {/* Cross-market floor data */}
                            {depthFloorError ? (
                              depthRecentAsk != null ? (
                                <div className="flex flex-wrap items-center gap-3" style={{ padding: "6px 0" }}>
                                  <div className="rpc-chip" title="The lowest ask RPC has re-confirmed for this edition in the last 7 days. The marketplace's live floor could not be read, so check the listing before buying." style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                    <span style={{ fontSize: 9, color: "var(--rpc-text-muted)", letterSpacing: "0.08em" }}>RECENT ASK</span>
                                    <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--rpc-text-primary)", fontWeight: 600 }}>${fmt(depthRecentAsk)}</span>
                                    <span style={{ fontSize: 9, color: "var(--rpc-text-muted)" }}>seen within 7 days · live floor unavailable</span>
                                  </div>
                                </div>
                              ) : (
                              <div className="rpc-mono" style={{ fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)", padding: "4px 0" }}>{depthFloorError}</div>
                              )
                            ) : depthFloor ? (
                              <div className="flex flex-wrap items-center gap-3" style={{ padding: "6px 0" }}>
                                <div className="rpc-chip" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                  <span style={{ fontSize: 9, color: "var(--rpc-text-muted)", letterSpacing: "0.08em" }}>TOP SHOT</span>
                                  <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--rpc-text-primary)", fontWeight: 600 }}>
                                    {depthFloor.topShotFloor != null ? `$${fmt(depthFloor.topShotFloor)}` : "—"}
                                  </span>
                                  <span style={{ fontSize: 9, color: "var(--rpc-text-muted)" }}>({depthFloor.topShotListingCount} listed)</span>
                                </div>
                                {/* ⚠ Conditional, like BEST FLOOR and LT FMV below — NOT unconditional.
                                    /api/edition-floor no longer reports a Flowty floor: that leg took a
                                    setID/playID and used neither, returning the cheapest TopShot listing
                                    on Flowty ANYWHERE as this edition's floor, so it was removed rather
                                    than repaired. Rendered unconditionally this chip now reads
                                    "FLOWTY — (0 listed)" on every expansion, which claims we checked
                                    Flowty for this edition and found nothing — we do not check it at all.
                                    Absent is honest; "0 listed" is a measurement we never took. */}
                                {(depthFloor.flowtyFloor != null || depthFloor.flowtyListingCount > 0) && (
                                  <div className="rpc-chip" style={{ display: "flex", alignItems: "center", gap: 6, borderColor: "rgba(59,130,246,0.3)" }}>
                                    <span style={{ fontSize: 9, color: "var(--rpc-info-text)", letterSpacing: "0.08em" }}>FLOWTY</span>
                                    <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--rpc-text-primary)", fontWeight: 600 }}>
                                      {depthFloor.flowtyFloor != null ? `$${fmt(depthFloor.flowtyFloor)}` : "—"}
                                    </span>
                                    <span style={{ fontSize: 9, color: "var(--rpc-text-muted)" }}>({depthFloor.flowtyListingCount} listed)</span>
                                  </div>
                                )}
                                {depthFloor.crossMarketFloor != null && (
                                  <div className="rpc-chip" style={{ display: "flex", alignItems: "center", gap: 6, background: "rgba(74,222,128,0.08)", borderColor: "rgba(74,222,128,0.3)" }}>
                                    <span style={{ fontSize: 9, color: "var(--rpc-success-text)", letterSpacing: "0.08em" }}>BEST FLOOR</span>
                                    <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--rpc-success-text)", fontWeight: 700 }}>
                                      ${fmt(depthFloor.crossMarketFloor)}
                                    </span>
                                    <span style={{ fontSize: 9, color: "var(--rpc-text-muted)" }}>on {depthFloor.crossMarketSource === "flowty" ? "Flowty" : "TopShot"}</span>
                                  </div>
                                )}
                                {depthFloor.livetokenFmv != null && (
                                  <span className="rpc-mono" style={{ fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)" }}>
                                    LT FMV: ${fmt(depthFloor.livetokenFmv)}
                                  </span>
                                )}
                              </div>
                            ) : isAllDay && depthRecentAsk != null ? (
                              // All Day (2026-10-26): the edition's verified floor from /api/best-asks
                              // (allday_edition_floor_ask — ghost listings excluded), never Top Shot's route.
                              <div className="flex flex-wrap items-center gap-3" style={{ padding: "6px 0" }} data-testid="allday-depth-floor">
                                <div className="rpc-chip" title="The edition's lowest open ask, last verified on chain. Check the listing before buying." style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                  <span style={{ fontSize: 9, color: "var(--rpc-text-muted)", letterSpacing: "0.08em" }}>EDITION FLOOR</span>
                                  <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-xs)", color: "var(--rpc-text-primary)", fontWeight: 600 }}>${fmt(depthRecentAsk)}</span>
                                </div>
                              </div>
                            ) : null}

                            {/* Other listings */}
                            {depthListingsError ? (
                              // Must precede the length check: a failed read
                              // leaves the list empty, so testing emptiness
                              // first swallows the failure silently.
                              <div className="rpc-mono" style={{ fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)", padding: "4px 0" }}>{depthListingsError}</div>
                            ) : depthDeals.length === 0 ? (
                              <div className="rpc-mono" style={{ fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)", padding: "4px 0" }}>No other listings for this edition in the live feed.</div>
                            ) : (
                              <>
                                <div className="rpc-mono" style={{ fontSize: 9, color: "var(--rpc-text-muted)", letterSpacing: "0.1em" }}>
                                  {/* The panel searches the Sniper's live feed pool, not every listing of the
                                    edition (known-issues #146), so the count names its scope. */}
                                  {depthDeals.length} OTHER LISTING{depthDeals.length !== 1 ? "S" : ""} IN THE LIVE FEED FOR {deal.playerName} — {deal.setName}
                                </div>
                                {[...depthDeals].sort((a, b) => a.askPrice - b.askPrice).map((dd, ddIndex) => (
                                  <div key={`${sniperRowId(dd, ddIndex)}-${dd.listingResourceID}`} className="flex items-center gap-4" style={{ fontSize: "var(--text-xs)", fontFamily: "var(--font-mono)", padding: "4px 0" }}>
                                    <span style={{ color: "var(--rpc-text-secondary)", minWidth: 60 }}>#{dd.serial}</span>
                                    <span style={{ color: "var(--rpc-text-primary)", fontWeight: 600, minWidth: 70 }}>${fmt(dd.askPrice)}</span>
                                    <span style={{ color: dd.discount >= 15 ? "var(--rpc-success-text)" : "var(--rpc-text-muted)", minWidth: 60 }}>
                                      {fmtDiscount(dd.discount)}
                                    </span>
                                    <span style={{ color: "var(--rpc-text-muted)", minWidth: 50 }}>{dd.source === "flowty" ? "Flowty" : "TS"}</span>
                                    <span style={{ color: "var(--rpc-text-muted)", minWidth: 60 }}>{timeAgo(dd.updatedAt)}</span>
                                    {(() => {
                                      const ddUrl = resolveViewUrl(dd, feedCollection);
                                      const ddDapper = resolveDapperUrl(dd, feedCollection);
                                      return (
                                        <span className="flex items-center gap-3">
                                          {ddUrl && <a href={ddUrl} target="_blank" rel="noopener noreferrer" onClick={() => trackClick(dd, null, { collection: feedCollection, href: ddUrl, linkKind: "listing", surface: "sniper_depth" })} style={{ color: accentText(accent), textDecoration: "none" }}>View →</a>}
                                          {ddDapper && <a href={ddDapper} target="_blank" rel="noopener noreferrer" onClick={() => trackClick(dd, null, { collection: feedCollection, href: ddDapper, linkKind: "dapper", surface: "sniper_depth" })} style={{ color: accentText(accent), textDecoration: "none" }}>Dapper ↗</a>}
                                        </span>
                                      );
                                    })()}
                                  </div>
                                ))}
                              </>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {visibleDeals.length > shownDeals.length && (
          <div className="flex items-center justify-center gap-3 flex-wrap" style={{ marginTop: 12, fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)", color: "var(--rpc-text-muted)" }}>
            <span>SHOWING {shownDeals.length} OF {visibleDeals.length}</span>
            <button
              className="rpc-chip min-h-[44px]"
              data-testid="sniper-show-more"
              onClick={() => setPageSel({ key: pageKey, n: shownDeals.length + pageStep })}
            >
              SHOW {Math.min(pageStep, visibleDeals.length - shownDeals.length)} MORE
            </button>
          </div>
        )}

        {/* Legend */}
        {/* 2026-10-25: a three-dot Verified / Estimated / Speculative key stood here — an FMV
            confidence legend (banned on public pages, 10-18) naming a third-party source, for
            dots no deal row draws any more. */}
        <div className="rpc-mono flex items-center gap-4 flex-wrap" style={{ marginTop: 16, color: "var(--rpc-text-muted)" }}>
          <span style={{ color: "var(--rpc-success-text)" }}>↑</span>
          <span>Avg sales price trending up &nbsp;</span>
          <span style={{ color: "var(--rpc-danger-text)" }}>↓</span>
          <span>Avg sales price trending down</span>
          <span className="ml-auto">{isPinnacle ? "Recent sales median = the middle price of the pin's sales in the last 30 days (3 or more)" : "Adj. FMV = base FMV × serial multiplier"}</span>
        </div>
      </div>
      </>)}

      {/* Task 7: Listing Suggestions slide-in panel */}
      {showSuggestions && (
        <div ref={suggestionsRef} role="dialog" aria-modal="true" aria-label="Listing suggestions" style={{
          position: "fixed", top: 0, right: 0, bottom: 0, width: "min(340px, 100vw)",
          background: "var(--rpc-bg, #080808)", borderLeft: "1px solid var(--rpc-border)",
          zIndex: 200, overflowY: "auto", padding: 20,
          boxShadow: "-4px 0 20px rgba(0,0,0,0.5)",
        }}>
          <div className="flex items-center justify-between mb-4">
            <span className="rpc-heading" style={{ fontSize: "var(--text-lg)" }}>Listing Suggestions</span>
            <button type="button" aria-label="Close listing suggestions" onClick={() => setShowSuggestions(false)} className="rpc-chip" style={{ padding: "4px 10px" }}>✕</button>
          </div>
          {!ownerKey ? (
            <div className="rpc-mono" style={{ color: "var(--rpc-text-muted)", fontSize: "var(--text-sm)" }}>
              Load your wallet to see listing suggestions
            </div>
          ) : suggestionsLoading ? (
            <div className="rpc-mono" style={{ color: "var(--rpc-text-muted)", fontSize: "var(--text-sm)" }}>
              Analyzing your portfolio...
            </div>
          ) : suggestionsState_ === "read-failed" ? (
            /* ⚠ BEFORE the conclusion below. "Your moments are priced at or
               below current market asks" is a specific analytical claim about
               the reader's own portfolio, and it is actionable in the direction
               of INACTION — it tells them not to re-list. */
            <div role="status" className="rpc-mono" style={{ color: "var(--rpc-text-muted)", fontSize: "var(--text-sm)" }}>
              Couldn&rsquo;t read your collection, so there&rsquo;s nothing to compare against yet. This says
              nothing about how your {isPinnacle ? "pins" : "Moments"} are priced.
            </div>
          ) : suggestionsState_ === "no-market" ? (
            <div role="status" className="rpc-mono" style={{ color: "var(--rpc-text-muted)", fontSize: "var(--text-sm)" }}>
              Waiting on the live listings feed — suggestions compare your {isPinnacle ? "pins" : "Moments"} against it.
            </div>
          ) : suggestions.length === 0 ? (
            <div className="rpc-mono" style={{ color: "var(--rpc-text-muted)", fontSize: "var(--text-sm)" }}>
              No listing suggestions found. Your {isPinnacle ? "pins" : "moments"} are priced at or below current market asks.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {suggestions.map((s, i) => (
                <div key={i} style={{
                  background: "var(--rpc-surface, rgba(255,255,255,0.03))",
                  border: "1px solid var(--rpc-border)",
                  borderRadius: 8, padding: 12,
                }}>
                  <div className="rpc-mono" style={{ fontSize: "var(--text-sm)", color: "var(--rpc-text-primary)" }}>
                    Consider listing: {s.player ? <strong>{s.player}</strong> : "this Moment"}{s.serial != null ? ` serial #${s.serial}` : ""}
                  </div>
                  <div className="rpc-mono" style={{ fontSize: "var(--text-xs)", color: "var(--rpc-success-text)", marginTop: 4 }}>
                    Current asks are {s.pctAbove}% above your FMV
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      <MomentDetailModal
        moment={selectedDeal ? {
          flowId: selectedDeal.flowId,
          playerName: selectedDeal.playerName,
          setName: selectedDeal.setName,
          tier: selectedDeal.tier,
          serialNumber: selectedDeal.serial,
          mintSize: selectedDeal.circulationCount,
          fmv: selectedDeal.adjustedFmv,
          dealRating: selectedDeal.dealRating ?? (selectedDeal.discount > 0 ? Math.min(1, selectedDeal.discount / 50) : null),
          listingPrice: selectedDeal.askPrice,
          marketConfidence: selectedDeal.confidence ?? null,
          fmvCapped: selectedDeal.fmvCapped ?? null,
          badgeTitles: selectedDeal.badgeLabels ?? [],
          officialBadges: [],
          imageUrlPrefix: null,
          buyUrl: resolveViewUrl(selectedDeal, feedCollection) ?? selectedDeal.buyUrl,
          editionKey: selectedDeal.editionKey ?? null,
        } : null}
        collectionUrlSlug={collectionSlug}
        marketplaceSource={selectedDeal?.source === "flowty" ? "flowty" : "topshot"}
        dapperUrl={selectedDeal ? resolveDapperUrl(selectedDeal, feedCollection) : null}
        onClose={() => setSelectedDeal(null)}
      />
    </div>
  );
}

// ── Sniper section (Moments | Packs sub-toggle) ─────────────────────────
// After the 2026-07-18 IA reorg the Sniper tab carries a Moments|Packs
// sub-toggle for Top Shot + NFL All Day (the two collections with sealed-pack
// deal data). Moments is the existing deal feed (<SniperMomentsBody/>); Packs
// mounts <PackSniperClient/> locked to this collection (it self-fetches its own
// deals on mount, so no server pre-fetch is needed here). Other collections
// render Moments-only with no sub-nav.
/** A tier benchmark dollar figure, or an em dash when the benchmark has none — never "$0.00". */
function benchUsd(v: number | string | null | undefined): string {
  if (v === null || v === undefined || v === "") return "—";
  const n = Number(v);
  return Number.isFinite(n) ? `$${n.toFixed(2)}` : "—";
}

export default function SniperClient() {
  const routeParams = useParams();
  const collectionSlug = routeParams.collection as string;
  const collectionObj = getCollection(collectionSlug);
  const accent = collectionObj?.accent ?? "var(--rpc-red)";
  const searchParams = useSearchParams();
  const section = subSectionFromParams(searchParams);
  // The Packs sub-toggle shows where the collection exposes a Pack Sniper page —
  // the registry decides (2026-10-19), not a literal pair beside it.
  const hasPacks = collectionHasPage(collectionSlug, "pack-sniper");
  const packsActive = hasPacks && section === "packs";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {hasPacks && (
        <div style={{ display: "flex" }}>
          <PackSubNav accent={accent} active={packsActive ? "packs" : "moments"} momentsLabel={getEntityLabels(collectionSlug).units} />
        </div>
      )}
      {packsActive ? (
        <PackSniperClient
          lockedCollection={collectionSlug as "nba-top-shot" | "nfl-all-day"}
          initialDeals={[]}
          initialFetchedAt={null}
        />
      ) : (
        <SniperMomentsBody />
      )}
    </div>
  );
}
