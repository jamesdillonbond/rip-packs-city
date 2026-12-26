"use client";

// Presentational filter-controls region for the collection sniper page
// (app/(collections)/[collection]/sniper/page.tsx). Behavior-preserving verbatim
// extraction of the primary-filters row, the tier/variant quick tabs, and the
// advanced-filters row. All state stays in the page; this component reads values
// and reports changes through the callback props below. No data-fetch logic here.
import { useEffect, useRef } from "react";
import Link from "next/link";
import LeagueFilter, { type LeagueValue } from "@/components/filters/LeagueFilter";
import FilterSelect from "@/components/filters/FilterSelect";
import { variantColor } from "@/lib/sniper/helpers";
import { getEntityLabels } from "@/lib/entity-labels";
import type { SortOption } from "@/lib/sniper/types";
import { accentText } from "@/lib/accent-text"

/** On a phone, more tier / variant tabs than this (the "all" tab included) become one select. */
export const TIER_TABS_AS_SELECT_OVER = 8;

export default function SniperFilterBar(props: {
  isMobile: boolean;
  isPinnacle: boolean;
  isAllDay: boolean;
  isGolazos: boolean;
  accent: string;
  collectionSlug: string;
  showFilters: boolean;
  onToggleFilters: () => void;
  playerInput: string;
  onPlayerChange: (value: string) => void;
  /** Team (sports) / Franchise (Disney Pinnacle) dropdown — options from the board. */
  teamOptions?: string[];
  /** The first feed read is still in flight: hold the Team control's place (disabled) instead of popping it in later. */
  teamPending?: boolean;
  teamFilter?: string;
  onTeamChange?: (value: string) => void;
  /** Studio dropdown (Disney Pinnacle) — options from the board; hidden under 2. */
  studioOptions?: string[];
  studioFilter?: string;
  onStudioChange?: (value: string) => void;
  /** Chasers-only toggle — shown only when the board lists a chase edition. */
  showChaserToggle?: boolean;
  chaserOnly?: boolean;
  onChaserOnlyChange?: (value: boolean) => void;
  tierTab: string;
  tabs: readonly string[];
  onTierChange: (t: string) => void;
  minDiscount: number;
  onMinDiscountChange: (n: number) => void;
  maxPrice: number;
  onMaxPriceChange: (n: number) => void;
  search: string;
  onSearchChange: (value: string) => void;
  serialFilter: string;
  onSerialChange: (value: string) => void;
  sortBy: SortOption;
  sortOptions: { value: SortOption; label: string }[];
  onSortChange: (value: SortOption) => void;
  badgeOnly: boolean;
  onBadgeOnlyChange: (b: boolean) => void;
  /** Signed editions only — NBA Top Shot + NFL All Day (editions.autographed_at). */
  autographOnly?: boolean;
  onAutographOnlyChange?: (b: boolean) => void;
  showVerifiedOnly: boolean;
  onVerifiedChange: (b: boolean) => void;
  afterFeesOnly: boolean;
  onAfterFeesChange: (b: boolean) => void;
  ownedFilter: "all" | "owned" | "not-owned";
  onOwnedFilterChange: (value: "all" | "owned" | "not-owned") => void;
  ownedCount: number;
  leagueFilter: LeagueValue;
  onLeagueChange: (value: LeagueValue) => void;
  copyLinkMsg: string | null;
  onCopyLink: () => void;
  /** "Alert me when this board matches" (2026-10-24): /alerts prefilled from these filters. */
  alertHref?: string | null;
}) {
  const {
    isMobile, isPinnacle, isAllDay, accent, collectionSlug,
    showFilters, onToggleFilters,
    playerInput, onPlayerChange,
    teamOptions = [], teamFilter = "all", onTeamChange, teamPending = false,
    studioOptions = [], studioFilter = "all", onStudioChange,
    showChaserToggle = false, chaserOnly = false, onChaserOnlyChange,
    tierTab, tabs, onTierChange,
    minDiscount, onMinDiscountChange,
    maxPrice, onMaxPriceChange,
    search, onSearchChange,
    sortBy, sortOptions, onSortChange,
    badgeOnly, onBadgeOnlyChange,
    autographOnly = false, onAutographOnlyChange,
    showVerifiedOnly, onVerifiedChange,
    afterFeesOnly, onAfterFeesChange,
    ownedFilter, onOwnedFilterChange, ownedCount,
    leagueFilter, onLeagueChange,
    copyLinkMsg, onCopyLink, alertHref,
  } = props;
  const labels = getEntityLabels(collectionSlug);
  // The tier tabs scroll sideways on a phone. A tier picked from a link (?tier=ultimate) can
  // start off the row's right edge; bring the pressed tab into the row. This moves the row
  // only, never the page, and does nothing on a desktop (the wrapper has no box there).
  const tiersRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = tiersRef.current;
    if (!box || box.clientWidth === 0 || box.scrollWidth <= box.clientWidth) return;
    const on = box.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!on) return;
    const b = box.getBoundingClientRect();
    const r = on.getBoundingClientRect();
    if (r.left < b.left) box.scrollLeft -= b.left - r.left + 8;
    else if (r.right > b.right) box.scrollLeft += r.right - b.right + 8;
  }, [tierTab, tabs.length]);

  return (
    <>
      {/* ── Primary Filters (Player input, Min Discount %) — hidden on mobile when filters collapsed ── */}
      {(!isMobile || showFilters) && (
      <div className={isMobile ? "flex flex-col gap-3 mb-4" : "flex flex-wrap items-center gap-3 mb-4"} style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)" }}>
        <label className="flex items-center gap-1.5" style={{ color: "var(--rpc-text-muted)" }}>
          {/* The collection's own vocabulary (Character on Pinnacle) — lib/entity-labels. */}
          <span>{labels.player.toUpperCase()}</span>
          <input
            type="text"
            placeholder={isPinnacle ? "e.g. Grogu" : "e.g. LeBron"}
            value={playerInput}
            onChange={(e) => onPlayerChange(e.target.value)}
            style={{ width: isMobile ? "100%" : 160, background: "var(--rpc-surface-raised)", border: "1px solid var(--rpc-border)", borderRadius: "var(--radius-sm)", padding: "6px 12px", color: "var(--rpc-text-primary)", fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)", outline: "none" }}
          />
        </label>
        {/* 2026-09-27 — the Team / Franchise filter, the same control on every
            collection (Trevor: Pinnacle's Sniper filters by Character and
            Franchise). Hidden when the board offers nothing to choose between. */}
        {/* A <div>, not a <label>: a click inside a label is forwarded to its
            first control, so picking from the searchable list re-opened it.
            Each control carries its own accessible name. */}
        {onTeamChange && teamOptions.length >= 2 && (
          <div className="flex items-center gap-1.5" style={{ color: "var(--rpc-text-muted)" }}>
            <span aria-hidden>{labels.team.toUpperCase()}</span>
            <FilterSelect
              label={labels.team}
              value={teamFilter}
              allLabel={"All " + (labels.team === "Franchise" ? "Franchises" : "Teams")}
              options={teamOptions}
              onChange={onTeamChange}
              maxWidth={isMobile ? "100%" : 200}
            />
          </div>
        )}
        {/* 2026-10-22 — until the first feed read lands there are no options, so the
            control used to appear seconds after the bar did (live on a phone). Hold
            its place, disabled; a failed read is not "pending" and hides it as before. */}
        {onTeamChange && teamPending && teamOptions.length < 2 && (
          <div className="flex items-center gap-1.5" style={{ color: "var(--rpc-text-muted)" }}>
            <span aria-hidden>{labels.team.toUpperCase()}</span>
            <select
              aria-label={labels.team}
              aria-busy="true"
              disabled
              defaultValue=""
              style={{ width: isMobile ? "100%" : 200, background: "var(--rpc-surface-raised)", border: "1px solid var(--rpc-border)", borderRadius: "var(--radius-sm)", padding: "6px 12px", color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)", opacity: 0.7 }}
            >
              <option value="">{"Loading " + (labels.team === "Franchise" ? "franchises" : "teams") + "…"}</option>
            </select>
          </div>
        )}
        {onStudioChange && studioOptions.length >= 2 && (
          <div className="flex items-center gap-1.5" style={{ color: "var(--rpc-text-muted)" }}>
            <span aria-hidden>STUDIO</span>
            <FilterSelect
              label="Studio"
              value={studioFilter}
              allLabel="All Studios"
              options={studioOptions}
              onChange={onStudioChange}
              maxWidth={isMobile ? "100%" : 220}
            />
          </div>
        )}
        {onChaserOnlyChange && showChaserToggle && (
          <label className="flex items-center gap-1.5 cursor-pointer" style={{ color: "var(--rpc-text-muted)" }}>
            <input
              type="checkbox"
              checked={chaserOnly}
              onChange={(e) => onChaserOnlyChange(e.target.checked)}
              style={{ accentColor: accent }}
            />
            <span>CHASERS ONLY</span>
          </label>
        )}
        {/* 2026-10-15: shown on All Day again — hidden 04-17 when All Day had no
            usable FMV; the feed applies minDiscount on every All Day path. */}
        <label className="flex items-center gap-1.5" style={{ color: "var(--rpc-text-muted)" }}>
          <span>MIN DISC.</span>
          <input
            type="number"
            min={0} max={100} step={5}
            value={minDiscount}
            onChange={(e) => onMinDiscountChange(Number(e.target.value))}
            placeholder="0"
            style={{ width: 56, background: "var(--rpc-surface-raised)", border: "1px solid var(--rpc-border)", borderRadius: "var(--radius-sm)", padding: "6px 8px", color: "var(--rpc-text-primary)", fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)", outline: "none" }}
          />
          <span>%</span>
        </label>
        <LeagueFilter value={leagueFilter} onChange={onLeagueChange} visible={collectionSlug === "nba-top-shot"} />
      </div>
      )}

      {/* Tier / Variant quick tabs. On a phone the tabs are one row that scrolls sideways
          (`.rpc-sn-tiers`) with FILTERS fixed at its end, never off the screen: wrapped, six
          Top Shot tiers took two 44px rows and Pinnacle's variants more (2026-12-26). On a
          desktop the wrapper is `display: contents` and the row wraps as before. A long list
          (Pinnacle's 14 variants: 284px of chips, or 1,485px of sideways scroll) is the phone's
          own picker instead, every choice one tap away. */}
      <div className="rpc-sn-tier-row flex items-center gap-1 mb-4 flex-wrap">
        {isMobile && tabs.length > TIER_TABS_AS_SELECT_OVER ? (
          <select
            aria-label={isPinnacle ? "Variant" : "Tier"}
            value={tierTab}
            onChange={(e) => onTierChange(e.target.value)}
            className="rpc-filter-select"
            data-testid="sniper-tier-select"
            style={{ minHeight: 44, flex: "1 1 0", minWidth: 0 }}
          >
            {tabs.map((t) => (
              <option key={t} value={t}>{t === "all" ? (isPinnacle ? "All variants" : "All tiers") : t}</option>
            ))}
          </select>
        ) : (
        <div ref={tiersRef} className="rpc-sn-tiers" role="group" aria-label={isPinnacle ? "Variant" : "Tier"} data-testid="sniper-tier-tabs">
        {tabs.map((t) => (
          <button
            key={t}
            onClick={() => onTierChange(t)}
            aria-pressed={tierTab === t}
            className={`rpc-chip min-h-[44px] ${tierTab === t ? "active" : ""}`}
            style={tierTab === t
              ? { textTransform: "uppercase", background: `${accent}1A`, borderColor: `${accent}66`, color: isPinnacle && t !== "all" ? accentText(variantColor(t)) : accentText(accent) }
              : { textTransform: "uppercase" }}
          >
            {t}
          </button>
        ))}
        </div>
        )}
        {isMobile && (
          <button
            onClick={onToggleFilters}
            aria-expanded={showFilters}
            data-testid="sniper-filters-toggle"
            className="rpc-chip rpc-sn-filters-toggle min-h-[44px]"
            style={showFilters ? { background: `${accent}1A`, borderColor: `${accent}66`, color: accentText(accent) } : undefined}
          >
            {"⚙ FILTERS" + (function() {
              let count = 0;
              if (minDiscount > 0) count++;
              if (maxPrice > 0) count++;
              if (search.length > 0) count++;
              if (badgeOnly) count++;
              if (autographOnly) count++;
              return count > 0 ? " (" + count + ")" : "";
            })()}
          </button>
        )}
      </div>

      {/* Advanced Filters — always visible on desktop, collapsible on mobile */}
      {(!isMobile || showFilters) && (
      <div className={isMobile ? "flex flex-col gap-3 mb-4" : "flex flex-wrap items-center gap-3"} style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)" }}>
        <input aria-label={isPinnacle ? "Search deals by character, set or franchise" : "Search deals by player, set or team"}
          type="text"
          placeholder={isPinnacle ? "Search character, set, franchise…" : "Search player, set, team…"}
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          style={{ background: "var(--rpc-surface-raised)", border: "1px solid var(--rpc-border)", borderRadius: "var(--radius-sm)", padding: "6px 12px", color: "var(--rpc-text-primary)", fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)", width: 200, outline: "none" }}
        />
        <label className="flex items-center gap-1.5 cursor-pointer select-none" style={{ color: "var(--rpc-text-muted)" }}>
          <span>MAX $</span>
          <input
            type="number"
            min={0} step={1}
            value={maxPrice || ""}
            onChange={(e) => onMaxPriceChange(Number(e.target.value))}
            placeholder="any"
            style={{ width: 72, background: "var(--rpc-surface-raised)", border: "1px solid var(--rpc-border)", borderRadius: "var(--radius-sm)", padding: "6px 8px", color: "var(--rpc-text-primary)", fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)", outline: "none" }}
          />
        </label>
        {/* SPECIAL-SERIAL SELECT: removed 2026-08-01, re-derived 2026-12-18, STILL removed —
            for a different reason than the one written here until 12-18.

            The 08-01 note said Top Shot's per-listing source (ts_listings) was "a dead table: 1 row,
            frozen 2026-05-15", so no row could carry a serial. That stopped being true on 2026-09-07:
            ts_listings is rebuilt from the Atlas firehose every few minutes, every row carries a
            serial (44,785 rows on 12-18: 418 #1s, 316 perfect mints), and the Top Shot leg of
            /api/sniper-feed has read it since. `?serial=special|jersey` is honoured server-side.

            Why the control is not back, measured 12-18:
              * The feed's pool is the newest 200 listings (or a team/player/tier/price scope), so the
                filter as wired would search 200 rows and nearly always answer nothing.
              * Scoped at the source it would reach 734 headline serials, of which 8 were priced under
                RPC's serial estimate — all on editions whose estimate is $5 to $29. That is the list
                the Underpriced #1s board (/insights/underpriced-serials) deliberately leaves out with
                its $100 floor, because the estimate is coarsest exactly there.
              * The Sniper would price those rows with its own serial multiplier, the board with
                serial_fmv_estimate: two estimates for one listing on two pages.
              * All Day / Pinnacle / Golazos / UFC: `serialFilter` is still not passed to their
                compute functions, so it would be Top Shot only.
            Headline serials have one surface, the board. A "browse every #1 listed" view is a
            different feature (a list, not a deal) and is not built.

            The serialFilter/onSerialChange props stay so a future control is a UI-only change. */}
        <select
          aria-label="Sort deals"
          value={sortBy}
          onChange={(e) => onSortChange(e.target.value as SortOption)}
          style={{ background: "var(--rpc-surface-raised)", border: "1px solid var(--rpc-border)", borderRadius: "var(--radius-sm)", padding: "6px 8px", color: "var(--rpc-text-secondary)", fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)", outline: "none" }}
        >
          {sortOptions.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
        {/* Pinnacle has no moment badges, so the toggle is hidden there. All Day's
            badges arrive from badge_editions.set_play_tags (2026-10-26). */}
        {!isPinnacle && (
        <label className="flex items-center gap-1.5 cursor-pointer select-none" style={{ color: "var(--rpc-text-muted)" }}>
          <input
            type="checkbox"
            checked={badgeOnly}
            onChange={(e) => onBadgeOnlyChange(e.target.checked)}
          />
          BADGES ONLY
        </label>
        )}
        {onAutographOnlyChange && (collectionSlug === "nba-top-shot" || collectionSlug === "nfl-all-day") && (
        <label className="flex items-center gap-1.5 cursor-pointer select-none" style={{ color: "var(--rpc-text-muted)" }}>
          <input
            type="checkbox"
            checked={autographOnly}
            onChange={(e) => onAutographOnlyChange(e.target.checked)}
          />
          AUTOGRAPHS ONLY
        </label>
        )}
        <label className="flex items-center gap-1.5 cursor-pointer select-none" style={{ color: "var(--rpc-text-muted)" }}>
          <input
            type="checkbox"
            checked={showVerifiedOnly}
            onChange={(e) => onVerifiedChange(e.target.checked)}
          />
          <span className="inline-flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block" />
            SALE-PRICED FMV ONLY
          </span>
        </label>
        <label
          className="flex items-center gap-1.5 cursor-pointer select-none"
          style={{ color: "var(--rpc-text-muted)" }}
          title="Hide listings that would lose money on a resale at FMV once the marketplace fee is paid"
        >
          <input
            type="checkbox"
            checked={afterFeesOnly}
            onChange={(e) => onAfterFeesChange(e.target.checked)}
          />
          DEALS AFTER FEES
        </label>
        {!isAllDay && ownedCount > 0 && (
          <select
            aria-label="Filter by ownership"
            value={ownedFilter}
            onChange={(e) => onOwnedFilterChange(e.target.value as "all" | "owned" | "not-owned")}
            className="rpc-chip"
            title="Filter by whether you own this edition"
            style={{
              background: ownedFilter !== "all" ? "rgba(0,232,130,0.10)" : undefined,
              borderColor: ownedFilter !== "all" ? "rgba(0,232,130,0.40)" : undefined,
              color: ownedFilter !== "all" ? "#00e882" : undefined,
            }}
          >
            <option value="all">ALL</option>
            <option value="not-owned">NOT OWNED</option>
            <option value="owned">OWNED</option>
          </select>
        )}
        {/* 2026-09-29: was "SAVE SEARCH", which could never save (see
            sniperShareUrl in lib/sniper/helpers). A link reopens these filters. */}
        <button
          onClick={onCopyLink}
          className="rpc-chip"
          title="Copy a link that reopens this board with these filters"
          style={{ marginLeft: "auto" }}
        >
          {copyLinkMsg ?? "🔗 COPY LINK"}
        </button>
        {alertHref ? (
          <Link href={alertHref} className="rpc-chip" title="Get an alert when a new listing matches these filters" style={{ textDecoration: "none" }}>
            🔔 ALERT ME
          </Link>
        ) : null}
      </div>
      )}
    </>
  );
}
