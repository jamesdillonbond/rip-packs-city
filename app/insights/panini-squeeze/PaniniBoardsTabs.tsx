"use client";

// PaniniBoardsTabs — the four Panini WC Prizm boards that were built but never
// surfaced (deals, pack EV, special serials, players), as tabs under the squeeze
// board, plus Holders (2026-10-21): per-edition holder concentration across every
// walked product, counts only — no collector is named. Server-seeded from the hourly `panini-boards` snapshot
// (lib/insights/panini-more-boards.ts); nothing here fetches.
//
// Honesty rules this component keeps:
//   · The coverage disclosure sits above EVERY tab: Panini publishes no
//     checklist, so these are boards over what has been LISTED, not a census.
//   · Each tab has three states — failed ("couldn't load"), empty, rows.
//   · Deals lead with the ones a recent SALE corroborates; FMV-only deals follow,
//     labelled (243 of 263 on 2026-09-25 had no recent sale behind them).
//   · Player totals include ask-derived FMV on cards that never traded, so the
//     tab sorts by edition count and says so, rather than ranking by a sum an
//     ask can inflate.

import ShowMoreRows from "@/components/ui/ShowMoreRows"
import Link from "next/link";
import { useMemo, useState, useSyncExternalStore } from "react";
import DegradedDataNotice from "@/components/insights/DegradedDataNotice";
import type { DegradedSummary } from "@/lib/insights/board-status";
import { scrollRegion } from "@/lib/a11y/scroll-region"
import { onTablistKeyDown } from "@/lib/a11y/tablist-keys"
import { slugifyPlayerName } from "@/lib/entity-labels";
import { paniniSportLabel } from "@/lib/panini/sport-label";
import { storedPctOffForAsk } from "@/lib/market-format";

type Num = number | null;

export interface DealRow {
  sku: string;
  player_name: string | null;
  parallel: string | null;
  tier: string | null;
  serial_number: Num;
  mint_cap: Num;
  ask_usd: Num;
  best_offer_usd: Num;
  last_sale_usd: Num;
  fmv_usd: Num;
  discount_pct: Num;
  est_profit_usd: Num;
  special_flag: string | null;
  ask_confirmed_at: string | null;
  recent_sales_median_usd: Num;
  recent_sales_n: Num;
  deal_basis: string | null;
}
export interface PackRow {
  pack_type: string;
  pack_cost_usd: Num;
  floor_usd: Num;
  avg_sale_usd: Num;
  recent_sale_usd: Num;
  cards_per_pack: Num;
  packs_total: Num;
  packs_remaining: Num;
  packs_ripped_pct: Num;
  actual_ev_usd: Num;
  typical_ev_usd: Num;
  net_rip_edge_usd: Num;
  model_note: string | null;
  updated_at: string | null;
}
export interface SpecialRow {
  sku: string;
  player_name: string | null;
  parallel: string | null;
  serial_number: Num;
  mint_cap: Num;
  headline_flag: string | null;
  all_flags: string | null;
  serial_ask_usd: Num;
  serial_fmv_usd: Num;
  edition_fmv_usd: Num;
  last_sale_usd: Num;
  last_sale_at: string | null;
  ask_confirmed_at: string | null;
}
export interface PlayerRow {
  player_name: string | null;
  editions: Num;
  chases: Num;
  rookie_editions: Num;
  sealed_in_packs: Num;
  top_fmv_usd: Num;
  catalog_fmv_usd: Num;
  sealed_fmv_exposure_usd: Num;
  avg_rip_pct: Num;
}
export interface HolderRow {
  external_id: string;
  product_set_id: Num;
  player_name: string | null;
  set_name: string | null;
  parallel: string | null;
  tier: string | null;
  mint_cap: Num;
  owned_copies: Num;
  unopened_copies: Num;
  burnt_copies: Num;
  holders: Num;
  top1_copies: Num;
  top3_copies: Num;
  top1_share: Num;
  top3_share: Num;
  computed_at: string | null;
}
export interface SpreadRow {
  external_id: string;
  player_name: string | null;
  set_name: string | null;
  parallel: string | null;
  mint_cap: Num;
  product_name: string | null;
  sport: string | null;
  floor_serial: Num;
  ask_usd: Num;
  best_offer_usd: Num;
  offers_on_copy: Num;
  offer_pct_of_ask: Num;
  spread_usd: Num;
  seen_at: string | null;
  fmv_usd: Num;
  computed_at: string | null;
}
export interface MoverRow {
  external_id: string;
  player_name: string | null;
  set_name: string | null;
  parallel: string | null;
  mint_cap: Num;
  product_name: string | null;
  sport: string | null;
  ask_then_usd: Num;
  ask_now_usd: Num;
  listed_now: Num;
  change_usd: Num;
  change_pct: Num;
  direction: string | null;
  day_then: string | null;
  day_now: string | null;
  window_complete: boolean | null;
  computed_at: string | null;
}
/** One player's rookie cards (mv_panini_rookie_board, 2026-11-23). */
export interface RookieRow {
  player_name: string;
  sport: string | null;
  rc_editions: Num;
  rc_products: Num;
  priced_editions: Num;
  fmv_total_usd: Num;
  cheapest_ask_usd: Num;
  cheapest_ask_external_id: string | null;
  sales_30d: Num;
  volume_30d_usd: Num;
  newest_sale_at: string | null;
  top_external_id: string | null;
  top_set_name: string | null;
  top_fmv_usd: Num;
  computed_at: string | null;
}
/** A printing listed below a more common printing's 90-day median sale (mv_panini_scarcer_for_less, 2026-11-23). */
export interface ScarcerRow {
  external_id: string;
  player_name: string | null;
  set_name: string | null;
  mint_cap: Num;
  product_name: string | null;
  sport: string | null;
  low_ask_usd: Num;
  own_sales_90d: Num;
  own_median_90d_usd: Num;
  common_external_id: string | null;
  common_set_name: string | null;
  common_mint_cap: Num;
  common_sales_90d: Num;
  common_median_90d_usd: Num;
  gap_usd: Num;
  gap_pct: Num;
  computed_at: string | null;
}
export interface PaniniBoardsPayload {
  deals?: DealRow[] | null;
  deals_error?: boolean;
  deals_capped?: boolean;
  packs?: PackRow[] | null;
  packs_error?: boolean;
  specials?: SpecialRow[] | null;
  specials_error?: boolean;
  specials_total?: Num;
  specials_listed?: Num;
  players?: PlayerRow[] | null;
  players_error?: boolean;
  players_capped?: boolean;
  holders?: HolderRow[] | null;
  holders_error?: boolean;
  holders_capped?: boolean;
  holders_eligible?: Num;
  holders_stacked?: Num;
  holders_cornered?: Num;
  offer_spread?: SpreadRow[] | null;
  offer_spread_error?: boolean;
  offer_spread_capped?: boolean;
  offer_spread_total?: Num;
  offer_spread_tight?: Num;
  rookies?: RookieRow[] | null;
  rookies_error?: boolean;
  rookies_total?: Num;
  scarcer?: ScarcerRow[] | null;
  scarcer_error?: boolean;
  scarcer_total?: Num;
  floor_rises?: MoverRow[] | null;
  floor_falls?: MoverRow[] | null;
  floor_movers_error?: boolean;
  floor_rises_total?: Num;
  floor_falls_total?: Num;
  coverage?: { total_editions?: Num; pct_trustworthy?: Num } | null;
}

type Tab = "deals" | "packs" | "specials" | "players" | "holders" | "spread" | "movers" | "rookies" | "scarcer";
const TABS: { k: Tab; label: string }[] = [
  { k: "deals", label: "Deals" },
  { k: "packs", label: "Pack EV" },
  { k: "specials", label: "Special serials" },
  { k: "players", label: "Players" },
  { k: "holders", label: "Holders" },
  { k: "spread", label: "Bid vs Floor" },
  { k: "movers", label: "Floor movers · 7 days" },
  { k: "rookies", label: "Rookie cards" },
  { k: "scarcer", label: "Scarcer for less" },
];

function noopSubscribe(): () => void {
  return () => {};
}
/** The `?tab=` the page was opened with, when it names a tab; else null. */
function readLinkedTab(): Tab | null {
  try {
    const want = new URLSearchParams(window.location.search).get("tab");
    return want && TABS.some((t) => t.k === want) ? (want as Tab) : null;
  } catch {
    return null;
  }
}

// Mirrors FLOOR_MOVERS_MAX_PRICE_MULTIPLE in lib/insights/panini-more-boards.ts (server module).
const MOVERS_MAX_PRICE_MULTIPLE = 5;
// Mirrors FLOOR_MOVERS_MIN_ASK in lib/insights/panini-more-boards.ts (server module).
const MOVERS_MIN_ASK = 5;

/** "2026-10-28" → "Oct 28" — a calendar day, never through a timezone. */
function calDay(day: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? "");
  if (!m) return "—";
  return `${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][Number(m[2]) - 1]} ${Number(m[3])}`;
}
function signedPct(n: Num): string {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return "—";
  const v = Number(n);
  return `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
}

// Mirror OFFER_SPREAD_MIN_ASK / OFFER_SPREAD_TIGHT_PCT in lib/insights/panini-more-boards.ts (server module).
const SPREAD_MIN_ASK = 5;
const SPREAD_TIGHT_PCT = 80;

// Mirrors HOLDER_STACKED_SHARE / HOLDER_CORNERED_SHARE in lib/insights/panini-more-boards.ts (that module
// imports the server client, so a client component cannot import it).
const STACKED_SHARE = 0.25;
const CORNERED_SHARE = 0.5;

function pct(share: Num | undefined): string {
  if (share === null || share === undefined || !Number.isFinite(Number(share))) return "—";
  return `${Math.round(Number(share) * 100)}%`;
}
/** Set and parallel, once each — on most Panini editions the two are the same string ("Kaboom · Kaboom"). */
function setLabel(r: { set_name: string | null; parallel: string | null }): string {
  const set = r.set_name?.trim() || null;
  const par = r.parallel?.trim() || null;
  if (set && par) return set === par ? set : `${set} · ${par}`;
  return set ?? par ?? "—";
}
function grip(r: HolderRow): string {
  const top1 = Number(r.top1_share ?? 0);
  const top3 = Number(r.top3_share ?? 0);
  if (top1 >= STACKED_SHARE && top3 >= CORNERED_SHARE) return "Stacked · Cornered";
  if (top1 >= STACKED_SHARE) return "Stacked";
  if (top3 >= CORNERED_SHARE) return "Cornered";
  return "—";
}

const mono = "var(--font-mono)";
const display = "var(--font-display)";

function usd(n: Num | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return "—";
  const v = Number(n);
  return "$" + v.toLocaleString("en-US", { maximumFractionDigits: v >= 100 ? 0 : 2, minimumFractionDigits: v >= 100 ? 0 : 2 });
}
function int(n: Num | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return "—";
  return Number(n).toLocaleString("en-US");
}
/** Absolute PT date — the reader's clock never enters render. */
function ptDate(iso: string | null): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "—";
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Los_Angeles" });
}
function serial(n: Num, cap: Num): string {
  if (n === null) return "—";
  return cap === null ? `#${n}` : `#${n}/${cap}`;
}

const th: React.CSSProperties = { textAlign: "left", padding: "6px 8px", fontFamily: mono, fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--rpc-text-muted)", borderBottom: "1px solid var(--rpc-border)", whiteSpace: "nowrap" };
const td: React.CSSProperties = { padding: "6px 8px", fontFamily: mono, fontSize: 12, color: "var(--rpc-text-secondary)", borderBottom: "1px solid var(--rpc-border-subtle)", whiteSpace: "nowrap" };

function Note({ children }: { children: React.ReactNode }) {
  return <div style={{ fontFamily: mono, fontSize: 12, lineHeight: 1.6, color: "var(--rpc-text-muted)", margin: "8px 0" }}>{children}</div>;
}
function Failed({ what }: { what: string }) {
  return <Note>{what} couldn&apos;t load right now — this is a failed read, not an empty board.</Note>;
}
function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div {...scrollRegion(head.join(", "))} style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 560 }}>
        <thead>
          <tr>{head.map((h) => <th scope="col" key={h} style={th}>{h}</th>)}</tr>
        </thead>
        <ShowMoreRows initial={25} mobileOnly>{children}</ShowMoreRows>
      </table>
    </div>
  );
}

export default function PaniniBoardsTabs({
  data,
  degraded,
}: {
  data: PaniniBoardsPayload | null;
  degraded: DegradedSummary | null;
}) {
  // Deep link (2026-11-23): Panini edition pages link a specific board (`?tab=movers`, `?tab=spread`). The URL's
  // tab is read through useSyncExternalStore — its server snapshot is null, so the ISR-cached render stays the same
  // for every URL (no hydration mismatch) — and a click overrides it. No setState inside an effect.
  const linkedTab = useSyncExternalStore(noopSubscribe, readLinkedTab, () => null);
  const [chosenTab, setTab] = useState<Tab | null>(null);
  const tab: Tab = chosenTab ?? linkedTab ?? "deals";

  // Sale-corroborated deals first; within each group, biggest estimated edge first.
  const deals = useMemo(() => {
    const rows = data?.deals ?? null;
    if (!rows) return null;
    const backed = rows.filter((r) => r.deal_basis === "fmv_and_recent_sales");
    const fmvOnly = rows.filter((r) => r.deal_basis !== "fmv_and_recent_sales");
    return { backed, fmvOnly };
  }, [data?.deals]);

  const players = useMemo(() => {
    const rows = data?.players ?? null;
    if (!rows) return null;
    return [...rows].sort((a, b) => (Number(b.editions ?? 0) - Number(a.editions ?? 0)) || (a.player_name ?? "").localeCompare(b.player_name ?? ""));
  }, [data?.players]);

  const cov = data?.coverage ?? null;

  return (
    <section style={{ marginTop: 32 }} aria-label="More Panini boards">
      <h2 style={{ fontFamily: display, fontWeight: 900, fontSize: 20, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: "0 0 8px" }}>
        More Panini boards
      </h2>
      <div role="note" style={{ padding: "10px 14px", background: "var(--rpc-red-bg)", border: "1px solid var(--rpc-red-border)", borderRadius: 6, marginBottom: 12 }}>
        <Note>
          <b>A floor, not a census.</b> Panini publishes no checklist, so RPC only knows a card once it has been listed for sale.
          {cov && cov.pct_trustworthy != null
            ? ` Of the ${int(cov.total_editions)} editions indexed, ${cov.pct_trustworthy}% sit in sets with broad listing coverage; the rest are known mostly through their listings.`
            : ""}{" "}
          Everything below is a board over what has been seen, refreshed about hourly.
        </Note>
      </div>
      <DegradedDataNotice summary={degraded} />

      <div role="tablist" onKeyDown={onTablistKeyDown} tabIndex={-1} style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "8px 0 12px" }}>
        {TABS.map((t) => (
          <button
            key={t.k}
            role="tab"
            aria-selected={tab === t.k}
            onClick={() => setTab(t.k)}
            style={{
              fontFamily: mono, fontSize: 11, letterSpacing: "0.08em", textTransform: "uppercase", padding: "6px 12px", borderRadius: 6, cursor: "pointer",
              background: tab === t.k ? "var(--rpc-red-bg)" : "transparent",
              border: `1px solid ${tab === t.k ? "var(--rpc-red-border)" : "var(--rpc-border)"}`,
              color: tab === t.k ? "var(--rpc-text-primary)" : "var(--rpc-text-muted)",
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {!data ? (
        <Failed what="These boards" />
      ) : tab === "deals" ? (
        data.deals_error || !deals ? (
          <Failed what="Deals" />
        ) : deals.backed.length + deals.fmvOnly.length === 0 ? (
          <Note>No listed card is priced at least 15% under its FMV right now.</Note>
        ) : (
          <>
            <Note>
              Listed serials asking at least 15% under FMV (adjusted for #1 / jersey / perfect-mint premiums), with the ask re-read in the last 7 days.
              Cards whose own edition FMV is ask-derived are excluded. <b>{int(deals.backed.length)}</b> are also under the median of recent sales;{" "}
              <b>{int(deals.fmvOnly.length)}</b> have no recent sale to check against and are listed after them.
            </Note>
            <Table head={["Player", "Parallel", "Serial", "Ask", "FMV", "Under FMV", "Recent sales", "Ask seen"]}>
              {[...deals.backed, ...deals.fmvOnly].map((r) => (
                <tr key={r.sku}>
                  <td style={td}>{r.player_name ?? "—"}{r.special_flag ? ` · ${r.special_flag}` : ""}</td>
                  <td style={td}>{r.parallel ?? "—"}</td>
                  <td style={td}>{serial(r.serial_number, r.mint_cap)}</td>
                  <td style={td}>{usd(r.ask_usd)}</td>
                  <td style={td}>{usd(r.fmv_usd)}</td>
                  <td style={td}>{r.discount_pct === null ? "—" : `${storedPctOffForAsk(Number(r.discount_pct), r.ask_usd == null ? null : Number(r.ask_usd))}%`}</td>
                  <td style={td}>
                    {r.deal_basis === "fmv_and_recent_sales"
                      ? `median ${usd(r.recent_sales_median_usd)} (${int(r.recent_sales_n)})`
                      : "none in 30 days"}
                  </td>
                  <td style={td}>{ptDate(r.ask_confirmed_at)}</td>
                </tr>
              ))}
            </Table>
            {data.deals_capped ? (
              <Note>
                {deals.fmvOnly.length > 0
                  ? <>Showing {int(data.deals?.length ?? 0)} deals: every sale-backed one, then the FMV-only ones by estimated edge — more FMV-only deals exist.</>
                  : <>Showing the top {int(data.deals?.length ?? 0)} sale-backed deals by estimated edge; more exist.</>}
              </Note>
            ) : null}
          </>
        )
      ) : tab === "packs" ? (
        data.packs_error || !data.packs ? (
          <Failed what="Pack EV" />
        ) : data.packs.length === 0 ? (
          <Note>No Panini pack products are tracked.</Note>
        ) : (
          <>
            <Table head={["Pack", "Price", "Typical pull", "Actual EV (mean)", "Recent sale", "Remaining", "Ripped"]}>
              {data.packs.map((p) => (
                <tr key={p.pack_type}>
                  <td style={td}>{p.pack_type === "fotl" ? "FOTL" : p.pack_type === "hobby" ? "Hobby" : p.pack_type} · {int(p.cards_per_pack)} cards</td>
                  <td style={td}>{usd(p.pack_cost_usd)}</td>
                  <td style={td}>{usd(p.typical_ev_usd)}</td>
                  <td style={td}>{usd(p.actual_ev_usd)}</td>
                  <td style={td}>{usd(p.recent_sale_usd)}</td>
                  <td style={td}>{int(p.packs_remaining)} of {int(p.packs_total)}</td>
                  <td style={td}>{p.packs_ripped_pct === null ? "—" : `${p.packs_ripped_pct}%`}</td>
                </tr>
              ))}
            </Table>
            <Note>
              Read the typical pull first: it adds up the median card for each slot in the pack — a stand-in for an ordinary pack, not a simulated median pack. The mean is dragged up by chase cards most packs never contain, and it is
              priced off FMV on a listing-fed index, so it is indicative pull value, not what the cards would sell for. Updated {ptDate(data.packs[0]?.updated_at ?? null)}.
            </Note>
          </>
        )
      ) : tab === "specials" ? (
        data.specials_error || !data.specials ? (
          <Failed what="Special serials" />
        ) : data.specials.length === 0 ? (
          <Note>No #1, jersey-number or perfect-mint serial is listed with a recently confirmed ask.</Note>
        ) : (
          <>
            <Note>
              #1s, jersey-number serials and perfect mints listed for sale with an ask re-read in the last 7 days
              {data.specials_listed != null && data.specials_total != null
                ? ` — ${int(data.specials_listed)} of the ${int(data.specials_total)} such serials RPC has seen`
                : ""}
              . &ldquo;Model value&rdquo; is the edition&apos;s FMV times a premium fitted to past sales of flagged serials; for an edition that has never
              traded, that FMV rests on asks.
            </Note>
            <Table head={["Player", "Parallel", "Serial", "Flag", "Ask", "Model value", "Last sale"]}>
              {data.specials.map((r) => (
                <tr key={r.sku}>
                  <td style={td}>{r.player_name ?? "—"}</td>
                  <td style={td}>{r.parallel ?? "—"}</td>
                  <td style={td}>{serial(r.serial_number, r.mint_cap)}</td>
                  <td style={td}>{r.all_flags ?? r.headline_flag ?? "—"}</td>
                  <td style={td}>{usd(r.serial_ask_usd)}</td>
                  <td style={td}>{usd(r.serial_fmv_usd)}</td>
                  <td style={td}>{r.last_sale_usd === null ? "—" : `${usd(r.last_sale_usd)} · ${ptDate(r.last_sale_at)}`}</td>
                </tr>
              ))}
            </Table>
          </>
        )
      ) : tab === "spread" ? (
        data.offer_spread_error || !data.offer_spread ? (
          <Failed what="Bid vs Floor" />
        ) : data.offer_spread.length === 0 ? (
          <Note>No cheapest listed copy asking ${SPREAD_MIN_ASK} or more carries an offer right now.</Note>
        ) : (
          <>
            <Note>
              The cheapest listed copy of each edition and the best offer Panini shows on <b>that same copy</b>, closest to its ask first.
              Panini offers are made on a specific serial, so this is a spread on one card, not an edition-wide bid. Asks under ${SPREAD_MIN_ASK} are left out,
              and both the ask and the offer were re-read in the last 7 days.
              {data.offer_spread_total != null && data.offer_spread_tight != null
                ? ` ${int(data.offer_spread_total)} floors carry an offer; on ${int(data.offer_spread_tight)} it is at least ${SPREAD_TIGHT_PCT}% of the ask.`
                : ""}
              {data.offer_spread[0]?.computed_at ? ` Updated ${ptDate(data.offer_spread[0].computed_at)}.` : ""}
            </Note>
            <Table head={["Player", "Set · Parallel", "Floor copy", "Ask", "Best offer", "Offer / ask", "Gap", "FMV", "Product"]}>
              {data.offer_spread.map((r) => (
                <tr key={r.external_id}>
                  <td style={td}>
                    <Link href={`/panini-blockchain/edition/${encodeURIComponent(r.external_id)}`} style={{ color: "var(--rpc-text-primary)", textDecoration: "none" }}>
                      {r.player_name ?? "—"}
                    </Link>
                  </td>
                  <td style={td}>{setLabel(r)}</td>
                  <td style={td}>{serial(r.floor_serial, r.mint_cap)}</td>
                  <td style={td}>{usd(r.ask_usd)}</td>
                  <td style={td}>{usd(r.best_offer_usd)}{r.offers_on_copy != null && r.offers_on_copy > 1 ? ` · ${int(r.offers_on_copy)} offers` : ""}</td>
                  <td style={td}>{r.offer_pct_of_ask == null ? "—" : `${r.offer_pct_of_ask}%`}</td>
                  <td style={td}>{usd(r.spread_usd)}</td>
                  <td style={td}>{usd(r.fmv_usd)}</td>
                  <td style={td}>{r.product_name ?? "—"}</td>
                </tr>
              ))}
            </Table>
            {data.offer_spread_capped ? <Note>Showing the {int(data.offer_spread.length)} tightest; more floors carry an offer.</Note> : null}
          </>
        )
      ) : tab === "rookies" ? (
        // Rookie cards (2026-11-23, Panini parity pass 3 — Top Shot's and All Day's rookie boards): every player whose
        // cards Panini flags "rookie card", busiest first. FMV total counts priced editions only (an unpriced one is
        // never summed as $0); sales are the ones ON RECORD, which reach RPC days late.
        data.rookies === undefined && !data.rookies_error ? (
          // A snapshot cached before this board existed carries no rookies key at all — that is not a failed read
          // (live 11-23 ~8:20 PM PT: the hourly snapshot predated the tab and it read "couldn't load").
          <Note>The rookie cards board joins this page&rsquo;s data with its next hourly refresh — check back shortly.</Note>
        ) : data.rookies_error || !data.rookies ? (
          <Failed what="Rookie cards" />
        ) : data.rookies.length === 0 ? (
          <Note>No Panini card RPC has read is flagged as a rookie card yet.</Note>
        ) : (
          <>
            <Note>
              Every player whose Panini cards are flagged <b>rookie card</b> on Panini&rsquo;s marketplace, across all products and sports,
              busiest first by sales in the last 30 days.{" "}
              {data.rookies_total != null && data.rookies_total > data.rookies.length ? `Top ${int(data.rookies.length)} of ${int(data.rookies_total)} players. ` : ""}
              FMV total covers the rookie editions RPC has priced (the count beside it); the cheapest ask was re-confirmed in the last 7 days.
              Panini sales reach RPC a few days late, so the newest days are under-counted.
              {data.rookies[0]?.computed_at ? ` Updated ${ptDate(data.rookies[0].computed_at)}.` : ""}
            </Note>
            <Table head={["Player", "Sport", "Rookie editions", "FMV total", "Cheapest ask", "Sales · 30d", "Volume · 30d", "Top rookie card"]}>
              {data.rookies.map((r) => (
                <tr key={r.player_name}>
                  <td style={td}>
                    <Link href={`/panini-blockchain/player/${encodeURIComponent(slugifyPlayerName(r.player_name))}`} style={{ color: "var(--rpc-text-primary)", textDecoration: "none" }}>
                      {r.player_name}
                    </Link>
                  </td>
                  <td style={td}>{r.sport ? paniniSportLabel(r.sport) : "—"}</td>
                  <td style={td}>{int(r.rc_editions)}{r.rc_products != null && r.rc_products > 1 ? ` · ${int(r.rc_products)} products` : ""}</td>
                  <td style={td}>
                    {r.fmv_total_usd != null ? usd(r.fmv_total_usd) : "no FMV yet"}
                    {r.fmv_total_usd != null && r.priced_editions != null && r.rc_editions != null && r.priced_editions < r.rc_editions ? ` (${int(r.priced_editions)} priced)` : ""}
                  </td>
                  <td style={td}>
                    {r.cheapest_ask_usd != null && r.cheapest_ask_external_id ? (
                      <Link href={`/panini-blockchain/edition/${encodeURIComponent(r.cheapest_ask_external_id)}`} style={{ color: "inherit" }}>{usd(r.cheapest_ask_usd)}</Link>
                    ) : "none listed"}
                  </td>
                  <td style={td}>{int(r.sales_30d)}</td>
                  <td style={td}>{usd(r.volume_30d_usd)}</td>
                  <td style={td}>
                    {r.top_external_id ? (
                      <Link href={`/panini-blockchain/edition/${encodeURIComponent(r.top_external_id)}`} style={{ color: "inherit" }}>
                        {r.top_set_name ?? "card"}{r.top_fmv_usd != null ? ` · ${usd(r.top_fmv_usd)}` : ""}
                      </Link>
                    ) : "—"}
                  </td>
                </tr>
              ))}
            </Table>
          </>
        )
      ) : tab === "scarcer" ? (
        // Scarcer for less (2026-11-23): a printing LISTED below what a MORE COMMON printing of the same card has been
        // SELLING for. Market facts only (an ask and realised sales), never a verdict: collectors pay up for some
        // parallels whatever their mint, so the row says what the market did and lets the reader judge.
        data.scarcer === undefined && !data.scarcer_error ? (
          // A snapshot cached before this board existed carries no key at all — not a failed read (the 11-23 rookies lesson).
          <Note>The Scarcer for less board joins this page&rsquo;s data with its next hourly refresh — check back shortly.</Note>
        ) : data.scarcer_error || !data.scarcer ? (
          <Failed what="Scarcer for less" />
        ) : data.scarcer.length === 0 ? (
          <Note>No Panini printing is listed below what a more common printing of the same card has been selling for.</Note>
        ) : (
          <>
            <Note>
              Each row is a printing whose cheapest listing (re-confirmed in the last 7 days) is <b>below the 90-day median sale of a more
              common printing of the same card</b> — same product, player, card number and parallel line, more copies minted. When several
              more common printings have 3+ sales, the comparison is the one that sells for the least. Some parallels sell above scarcer
              ones on looks alone, so this is a list to look at, not a call; each row also shows what the scarcer printing itself has sold for.{" "}
              {data.scarcer_total != null && data.scarcer_total > data.scarcer.length ? `Biggest ${int(data.scarcer.length)} of ${int(data.scarcer_total)} gaps. ` : ""}
              Panini sales reach RPC a few days late.
              {data.scarcer[0]?.computed_at ? ` Updated ${ptDate(data.scarcer[0].computed_at)}.` : ""}
            </Note>
            <Table head={["Player", "Printing", "Listed at", "Its own sales · 90d", "More common printing", "It sells for · 90d", "Gap"]}>
              {data.scarcer.map((r) => (
                <tr key={r.external_id}>
                  <td style={td}>
                    {r.player_name ? (
                      <Link href={`/panini-blockchain/player/${encodeURIComponent(slugifyPlayerName(r.player_name))}`} style={{ color: "var(--rpc-text-primary)", textDecoration: "none" }}>
                        {r.player_name}
                      </Link>
                    ) : "—"}
                    {r.product_name ? <div style={{ fontSize: 11, color: "var(--rpc-text-muted)" }}>{r.product_name}</div> : null}
                  </td>
                  <td style={td}>
                    <Link href={`/panini-blockchain/edition/${encodeURIComponent(r.external_id)}`} style={{ color: "inherit" }}>
                      {r.set_name ?? "card"}{r.mint_cap != null ? ` /${int(r.mint_cap)}` : ""}
                    </Link>
                  </td>
                  <td style={td}>{usd(r.low_ask_usd)}</td>
                  <td style={td}>{Number(r.own_sales_90d ?? 0) > 0 ? `${int(r.own_sales_90d)} · median ${usd(r.own_median_90d_usd)}` : "no sales"}</td>
                  <td style={td}>
                    {r.common_external_id ? (
                      <Link href={`/panini-blockchain/edition/${encodeURIComponent(r.common_external_id)}`} style={{ color: "inherit" }}>
                        {r.common_set_name ?? "card"}{r.common_mint_cap != null ? ` /${int(r.common_mint_cap)}` : ""}
                      </Link>
                    ) : "—"}
                  </td>
                  <td style={td}>{`${int(r.common_sales_90d)} · median ${usd(r.common_median_90d_usd)}`}</td>
                  <td style={td}>{r.gap_usd != null ? `${usd(r.gap_usd)}${r.gap_pct != null ? ` (${Math.round(Number(r.gap_pct))}%)` : ""}` : "—"}</td>
                </tr>
              ))}
            </Table>
          </>
        )
      ) : tab === "movers" ? (
        data.floor_movers_error || !data.floor_rises || !data.floor_falls ? (
          <Failed what="Floor movers" />
        ) : data.floor_rises.length === 0 && data.floor_falls.length === 0 && !data.floor_rises_total && !data.floor_falls_total ? (
          <Note>No edition&apos;s lowest confirmed ask of ${MOVERS_MIN_ASK} or more has moved over the last 7 days.</Note>
        ) : (
          (() => {
            const any = data.floor_rises[0] ?? data.floor_falls[0];
            const then = calDay(any?.day_then);
            const now = calDay(any?.day_now);
            const incomplete = [...data.floor_rises, ...data.floor_falls].some((r) => r.window_complete === false);
            const table = (rows: MoverRow[], label: string, total: Num | undefined) =>
              rows.length === 0 ? (
                <Note>
                  {total != null && total > 0
                    ? `${int(total)} floors ${label === "Rises" ? "rose" : "fell"}, none with both asks near RPC's price.`
                    : `No floor ${label === "Rises" ? "rose" : "fell"} over these 7 days.`}
                </Note>
              ) : (
                <>
                  <h3 style={{ fontFamily: display, fontWeight: 800, fontSize: 15, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: "14px 0 4px" }}>
                    {label}
                    {total != null ? <span style={{ fontFamily: mono, fontSize: 11, fontWeight: 400, color: "var(--rpc-text-muted)" }}>{total > rows.length ? ` · ${int(rows.length)} shown · ${int(total)} floors ${label === "Rises" ? "rose" : "fell"} in all` : ` · ${int(total)}`}</span> : null}
                  </h3>
                  <Table head={["Player", "Set · Parallel", `Ask ${then}`, `Ask ${now}`, "Change", "Listed", "Product"]}>
                    {rows.map((r) => (
                      <tr key={r.external_id}>
                        <td style={td}>
                          <Link href={`/panini-blockchain/edition/${encodeURIComponent(r.external_id)}`} style={{ color: "var(--rpc-text-primary)", textDecoration: "none" }}>
                            {r.player_name ?? "—"}
                          </Link>
                        </td>
                        <td style={td}>{setLabel(r)}{r.mint_cap != null ? ` /${r.mint_cap}` : ""}</td>
                        <td style={td}>{usd(r.ask_then_usd)}</td>
                        <td style={td}>{usd(r.ask_now_usd)}</td>
                        <td style={{ ...td, color: Number(r.change_pct) > 0 ? "var(--rpc-success-text)" : "var(--rpc-red-text)" }}>{signedPct(r.change_pct)}</td>
                        <td style={td}>{int(r.listed_now)}</td>
                        <td style={td}>{r.product_name ?? "—"}</td>
                      </tr>
                    ))}
                  </Table>
                </>
              );
            return (
              <>
                <Note>
                  The lowest ask RPC confirmed on Panini&rsquo;s marketplace on {then} against {now}, biggest moves first. Asks under ${MOVERS_MIN_ASK} on
                  either day are left out, and so are editions that <b>left the board</b> — no copy re-read in 7 days is not a sale, so it is not a move.
                  A rise is also left out when a copy at or under the old floor is still marked listed but has not been re-read: that floor aged out, the market did not move.
                  So is any move where either ask is more than {MOVERS_MAX_PRICE_MULTIPLE} times RPC&rsquo;s price for the card, or where RPC has no price: one far-off listing going up or coming down says nothing about the market.
                  A big rise usually means the cheaper copies sold or were pulled and one high ask is all that is left, so read it with the Listed count beside it.
                  {any?.computed_at ? ` Updated ${ptDate(any.computed_at)}.` : ""}
                </Note>
                {incomplete ? (
                  <Note>
                    <b>RPC missed a day of ask readings inside this window</b>, so a move shown here may have happened outside it.
                  </Note>
                ) : null}
                {table(data.floor_rises, "Rises", data.floor_rises_total)}
                {table(data.floor_falls, "Falls", data.floor_falls_total)}
              </>
            );
          })()
        )
      ) : tab === "holders" ? (
        data.holders_error || !data.holders ? (
          <Failed what="Holders" />
        ) : data.holders.length === 0 ? (
          <Note>No edition with a complete serial read has 10+ copies out of packs yet.</Note>
        ) : (
          <>
            <Note>
              Editions where a few collectors own most of the copies that have left packs. Shares are of owned copies — sealed
              and burnt copies are left out — and only for editions where RPC has read every serial and at least 10 copies are owned.
              <b> Stacked</b>: one collector owns {pct(STACKED_SHARE)} or more. <b>Cornered</b>: the top three own {pct(CORNERED_SHARE)} or more.
              {data.holders_eligible != null && data.holders_stacked != null && data.holders_cornered != null
                ? ` Of ${int(data.holders_eligible)} such editions, ${int(data.holders_stacked)} are stacked and ${int(data.holders_cornered)} are cornered.`
                : ""}
              {" "}Holders are counted, never named. Updated daily{data.holders[0]?.computed_at ? ` (${ptDate(data.holders[0].computed_at)})` : ""}.
            </Note>
            <Table head={["Player", "Set · Parallel", "Owned", "Holders", "Top holder", "Top 3", "Sealed", "Grip"]}>
              {data.holders.map((r) => (
                <tr key={r.external_id}>
                  <td style={td}>{r.player_name ?? "—"}</td>
                  <td style={td}>{setLabel(r)}{r.mint_cap ? ` /${r.mint_cap}` : ""}</td>
                  <td style={td}>{int(r.owned_copies)}</td>
                  <td style={td}>{int(r.holders)}</td>
                  <td style={td}>{pct(r.top1_share)} · {int(r.top1_copies)}</td>
                  <td style={td}>{pct(r.top3_share)}</td>
                  <td style={td}>{int(r.unopened_copies)}</td>
                  <td style={td}>{grip(r)}</td>
                </tr>
              ))}
            </Table>
            {data.holders_capped ? <Note>Showing the {int(data.holders.length)} editions with the largest single-holder share; more are tracked.</Note> : null}
          </>
        )
      ) : data.players_error || !players ? (
        <Failed what="Players" />
      ) : players.length === 0 ? (
        <Note>No players are indexed.</Note>
      ) : (
        <>
          <Note>
            Players by how many of their editions RPC has indexed. The value columns sum edition FMV, and for cards that have never traded that FMV
            comes from asks — so a single high ask can dominate a player&apos;s total. Treat them as a guide to where the value sits, not a price.
          </Note>
          <Table head={["Player", "Editions", "Chases (≤/25)", "Rookie editions", "Still in packs", "Top edition FMV", "Avg ripped"]}>
            {players.map((p) => (
              <tr key={p.player_name ?? ""}>
                <td style={td}>{p.player_name ?? "—"}</td>
                <td style={td}>{int(p.editions)}</td>
                <td style={td}>{int(p.chases)}</td>
                <td style={td}>{int(p.rookie_editions)}</td>
                <td style={td}>{int(p.sealed_in_packs)}</td>
                <td style={td}>{usd(p.top_fmv_usd)}</td>
                <td style={td}>{p.avg_rip_pct === null ? "—" : `${p.avg_rip_pct}%`}</td>
              </tr>
            ))}
          </Table>
          {data.players_capped ? <Note>Showing the {int(players.length)} players with the most indexed editions; more are indexed.</Note> : null}
        </>
      )}
    </section>
  );
}
