"use client";
import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { useEffect, useMemo, useState } from "react";
import { FreshnessStamp } from "@/components/insights/FreshnessStamp";
import DegradedDataNotice from "@/components/insights/DegradedDataNotice";
import type { DegradedSummary } from "@/lib/insights/board-status";
import { fmvBasis } from "@/lib/fmv-basis";
import { textIncludes } from "@/lib/filter-match";
import { fetchJson } from "@/lib/analytics/fetch-json";
import { SCOPE_SOURCES, countByProperty, paniniSetIdOf, propertyOfSetId, toScopeIndex, type PaniniScopeIndex } from "@/lib/panini/scope";

type Row = {
  /** The card key (`packcard-<product id>_…`) — places the row under a league (2026-11-26); absent on an older seed. */
  external_id?: string | null;
  player_name: string | null;
  set_name: string | null;
  tier: string | null;
  mint_cap: number | null;
  pulled_count: number | null;
  still_in_packs: number | null;
  rip_pct: number | null;
  fmv_usd: number | null;
  sealed_fmv_exposure_usd: number | null;
  serial_low_ask_usd: number | null;
  is_rookie: boolean | null;
  is_debut: boolean | null;
  // Serial-level PRICE COVERAGE (serials carrying a last_sale_usd), not market activity.
  // Renamed from `real_sales` 2026-07-28 — the old name read as a sales count and
  // contradicted the neighbouring fmv_confidence, which comes from a different source.
  serials_with_recorded_price: number | null;
  // Per-(set, parallel) listing-bias band from panini_coverage_audit: banded on the share of
  // pulled copies CURRENTLY LISTED (>=90 listing_gated, >=25 heavily_biased, >=10 partial,
  // else broad). A high share means most of what we know about that parallel arrived through
  // listings, so the sample is bias-prone. It is NOT a measurement of checklist coverage.
  coverage_flag: string | null;
  // Only ever read through lib/fmv-basis.ts, which maps ASK_ONLY -> a plain-English
  // "from asks" marker and everything else -> null. The enum value itself must NOT
  // be rendered (standing no-confidence-UI policy); this column exists so an
  // ask-derived FMV -- PANINI_ASK_ONLY_MULT x one seller's ask on a card that never traded -- stops
  // looking identical to a sale-derived one.
  fmv_confidence: string | null;
};

export type Totals = {
  editions: number | null;
  sealed_fmv_exposure_usd: number | null;
  chases_lte_25: number | null;
  sealed_copies: number | null;
  // `_hc` = the lower-bias subset (coverage_flag broad + partial). These are the HEADLINE
  // figures; the un-suffixed ones above are the all-sets blend, shown as a labelled secondary.
  editions_hc: number | null;
  sealed_fmv_exposure_usd_hc: number | null;
  sealed_copies_hc: number | null;
  pct_sealed_usd_from_biased_sets: number | null;
  // Added 2026-09-19. What the headline is MADE OF. ASK_ONLY = PANINI_ASK_ONLY_MULT x one seller's ask on a card
  // with NO recorded sale, so this is the share of the published total that no trade supports:
  // 52.4% on the day it was added, against 39.5% sale-backed. The board's own top row was a mint-12
  // card at $900,000 from a $1,000,000 ask with zero sales, while the most valuable edition that
  // has actually traded sat at $59,276. Optional so a payload predating the migration still renders.
  editions_ask_only?: number | null;
  sealed_fmv_exposure_usd_ask_only?: number | null;
  pct_sealed_usd_from_asks_only?: number | null;
  pct_sealed_usd_sale_backed?: number | null;
  // Added 2026-09-20. The SAME disclosure scoped to the broad+partial subset, because the four
  // fields above are computed over ALL SETS while the sentence that renders them says "of the
  // sealed value ABOVE" - and "above" is the _hc headline whenever `hc` is true. A footnote
  // describing a different population than the number it annotates is the defect, and it ran in
  // the flattering direction (51.7% published vs 53.8% true). Optional, same fail-soft convention
  // as the 09-19 additions, so a payload predating migration 20260920... still renders.
  editions_hc_ask_only?: number | null;
  sealed_fmv_exposure_usd_hc_ask_only?: number | null;
  pct_sealed_usd_from_asks_only_hc?: number | null;
  pct_sealed_usd_sale_backed_hc?: number | null;
  // 2026-09-24 (panini-1.1.0): the HIGH+MEDIUM share. Since panini-1.3.0 (2026-10-15) those labels mean
  // the latest sales agree closely, not "a sale in the last 30 days" — the column name predates that.
  pct_sealed_usd_recent_sale_backed?: number | null;
  pct_sealed_usd_recent_sale_backed_hc?: number | null;
};

export type Coverage = {
  total_editions: number | null;
  trustworthy_editions: number | null;
  pct_trustworthy: number | null;
  listing_gated_editions: number | null;
  listing_gated_families: number | null;
  families: number | null;
  // Added after a self-audit: pct_trustworthy is a COMPOSITION share, not a coverage
  // percentage, and reads as the latter. The honest headline is the RANGE, plus the fact
  // that our own checklist count is a lower bound (it grew 474 -> 487 mid-discovery), so
  // every percent-of-checklist figure is best-case.
  best_family_checklist_pct: number | null;
  worst_family_checklist_pct: number | null;
  checklist_players_seen: number | null;
  checklist_players_new_24h: number | null;
  // Age in hours of the least / most recently refreshed parallel. The runner walks
  // families in rotation, not all at once, so the board is a MIX of refresh ages --
  // a single "updated N minutes ago" stamp on the page implies a uniform freshness
  // the data does not have. Measured 2026-08-02: newest 3.3h, oldest 383.9h (16 days).
  oldest_family_refresh_h: number | null;
  newest_family_refresh_h: number | null;
  // Added 2026-09-19 (migration 20260919172027). The two fields above are a MAX PER PARALLEL, and
  // a max cannot see the distribution under it: measured that day, `Base Prizms Aguila` reported
  // a 0.0h family refresh while 211 of its 340 editions (62.1%) had not been walked in 45+ days,
  // and the "oldest parallel, 64 days" headline came from a parallel holding ONE card. Both ends
  // of the old sentence were therefore wrong in opposite directions. These are the per-EDITION
  // ages -- the quantity a reader of a price board actually needs.
  edition_age_p50_h: number | null;
  edition_age_p90_h: number | null;
  edition_age_max_h: number | null;
  editions_stale_45d: number | null;
  pct_editions_stale_45d: number | null;
  editions_walked_7d: number | null;
  pct_editions_walked_7d: number | null;
};

const usd = (x: number | null | undefined) =>
  x == null || isNaN(Number(x)) || Number(x) <= 0
    ? "—"
    : "$" + Number(x).toLocaleString("en-US", { maximumFractionDigits: Math.abs(Number(x)) < 100 ? 2 : 0 });
const num = (x: number | null | undefined, d = 0) =>
  x == null || isNaN(Number(x)) ? "—" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d });

const CSS = `
.psq-wrap{max-width:1180px;margin:0 auto;padding:20px 16px 60px;color:var(--rpc-text-primary,#ECEAE3)}
.psq-h1{font-family:var(--font-display,'Barlow Condensed'),sans-serif;font-size:30px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;margin:0;border-bottom:3px solid var(--rpc-red,#E03A2F);padding-bottom:8px;display:inline-block}
.psq-sub{color:var(--rpc-text-secondary,#9A968C);font-size:12.5px;margin:10px 0 18px}
.psq-cov{background:var(--rpc-surface,#16161a);border:1px solid var(--rpc-border,rgba(255,255,255,.10));border-left:3px solid var(--rpc-red,#E03A2F);border-radius:8px;padding:10px 13px;margin:0 0 16px;font-size:12px;line-height:1.55;color:var(--rpc-text-secondary,#9A968C)}
.psq-cov b{color:var(--rpc-text-primary,#ECEAE3);font-weight:700}
.psq-note{color:var(--rpc-text-secondary,#9A968C);font-size:11.5px;margin:10px 2px 0}
.psq-note b{color:var(--rpc-text-primary,#ECEAE3);font-weight:700}
.psq-kpis{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin-bottom:18px}
@media(min-width:760px){.psq-kpis{grid-template-columns:repeat(4,1fr)}}
.psq-card{background:var(--rpc-surface,#16161a);border:1px solid var(--rpc-border,rgba(255,255,255,.10));border-radius:10px;padding:13px 14px}
.psq-card h3{font-size:10px;letter-spacing:.07em;text-transform:uppercase;color:var(--rpc-text-secondary,#9A968C);margin:0 0 7px;font-weight:700}
.psq-big{font-family:var(--font-mono,ui-monospace),monospace;font-size:22px;font-weight:600;color:var(--rpc-red-text)}
.psq-alt{color:var(--rpc-text-secondary,#9A968C);font-size:10.5px;margin-top:5px;line-height:1.4}
.psq-alt b{color:var(--rpc-text-primary,#ECEAE3);font-weight:600;font-family:var(--font-mono,ui-monospace),monospace}
.psq-band{font-size:9px;font-weight:800;letter-spacing:.03em;padding:2px 5px;border-radius:3px;text-transform:uppercase;white-space:nowrap}
.psq-band-broad{background:rgba(95,214,160,.16);color:var(--rpc-success-text,#5fd6a0)}
.psq-band-partial{background:rgba(224,166,75,.16);color:var(--rpc-warning-text,#e0a64b)}
.psq-band-biased{background:rgba(224,58,47,.18);color:var(--rpc-red-text,#f2705f)}
.psq-band-listed{background:rgba(255,255,255,.08);color:var(--rpc-text-secondary,#9A968C)}
.psq-controls{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:6px 0 12px}
.psq-controls input{background:var(--rpc-surface,#1b1b20);border:1px solid var(--rpc-border,rgba(255,255,255,.12));border-radius:8px;color:var(--rpc-text-primary,#ECEAE3);padding:7px 11px;font-size:12.5px;min-width:200px}
.psq-seg{display:flex;border:1px solid var(--rpc-border,rgba(255,255,255,.12));border-radius:8px;overflow:hidden}
.psq-seg button{background:transparent;border:0;color:var(--rpc-text-secondary,#9A968C);padding:7px 11px;font-size:11px;letter-spacing:.04em;text-transform:uppercase;cursor:pointer;font-weight:700}
.psq-seg button.on{background:var(--rpc-red-fill,#D93529);color:#fff}
.psq-scroll{overflow-x:auto}
.psq-tbl{width:100%;border-collapse:collapse;border:1px solid var(--rpc-border,rgba(255,255,255,.10));border-radius:10px;overflow:hidden}
.psq-tbl th,.psq-tbl td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--rpc-border-subtle,rgba(255,255,255,.06));white-space:nowrap}
.psq-tbl th{font-size:10px;letter-spacing:.05em;text-transform:uppercase;color:var(--rpc-text-secondary,#9A968C);font-weight:700;cursor:pointer}
.psq-tbl th.n,.psq-tbl td.n{text-align:right;font-family:var(--font-mono,ui-monospace),monospace}
.psq-tbl tbody tr:hover td{background:var(--rpc-bg-elev,rgba(255,255,255,.03))}
.psq-nm{font-weight:600;color:var(--rpc-text-primary,#F2F0EA)}
.psq-par{color:var(--rpc-text-secondary,#9A968C);font-size:11px}
.psq-rc{font-size:9px;font-weight:800;padding:1px 4px;border-radius:3px;color:#0c0c0e;background:#5fd6a0;margin-left:5px}
.psq-seal{color:var(--rpc-success-text,#5fd6a0);font-weight:700}
.psq-exp{color:var(--rpc-warning-text,#e0a64b);font-weight:700}
.psq-tier{font-size:9.5px;font-weight:800;padding:2px 6px;border-radius:4px;text-transform:uppercase}
/* Ask-derived FMV marker. Deliberately quiet -- it sits beside the value, not on top of it,
   because it qualifies the number rather than replacing it. */
.psq-basis{display:block;font-size:9px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--rpc-warning-text);margin-top:2px;cursor:help}
`;

// Ask-derived FMV marker for one row. Returns null for every sale-derived price, so the
// common case stays unmarked -- marking everything would drown the row that matters.
function basisFor(r: Row) {
  if (r.fmv_usd == null) return null;
  const b = fmvBasis(r.fmv_confidence);
  return b ? <span className="psq-basis" title={b.title}>{b.label}</span> : null;
}

// Listing-bias bands. Wording is deliberate: these describe how BROAD the sample is for a
// parallel, not how complete our checklist is. "Coverage" would overclaim — the band knows
// nothing about the cards we have never seen.
const BANDS: Record<string, { label: string; cls: string; hint: string }> = {
  broad: { label: "Broad", cls: "psq-band-broad", hint: "Under 10% of pulled copies are listed — the sample is not listing-driven." },
  partial: { label: "Partial", cls: "psq-band-partial", hint: "10–25% of pulled copies are listed — moderate listing bias." },
  heavily_biased: { label: "High bias", cls: "psq-band-biased", hint: "Over 25% of pulled copies are listed — most of what we see arrived via listings. Excluded from the headline." },
  listing_gated: { label: "Listed only", cls: "psq-band-listed", hint: "Over 90% of pulled copies are listed — visible to us essentially only while listed. Excluded from the headline." },
};

const CAPS = [
  { k: 0, label: "All" },
  { k: 25, label: "≤ /25" },
  { k: 10, label: "≤ /10" },
  { k: 1, label: "1-of-1s" },
];

export default function PaniniSqueezeClient({
  initialRows,
  fetchedAt,
  coverage = null,
  totals = null,
  degraded = null,
}: {
  initialRows: Row[];
  /** Age of the ROWS (MV refresh time), not when the page rendered. null = unknown -> "—". */
  fetchedAt: string | null;
  coverage?: Coverage | null;
  totals?: Totals | null;
  /** Non-null only when the backing query FAILED — see lib/insights/board-status.ts. */
  degraded?: DegradedSummary | null;
}) {
  const [sortK, setSortK] = useState<keyof Row>("fmv_usd");
  const [asc, setAsc] = useState(false);
  const [cap, setCap] = useState(0);
  const [rookie, setRookie] = useState(false);
  const [q, setQ] = useState("");
  // 2026-11-26: League chips. The whole board is on the client, so narrowing it here is exact. A row is
  // placed by the product id in its key; a failed index read shows no chips and filters nothing.
  const [league, setLeague] = useState("");
  const [leagueIndex, setLeagueIndex] = useState<PaniniScopeIndex | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetchJson<unknown>(SCOPE_SOURCES.panini.endpoint).then((r) => {
      if (cancelled) return;
      const index = r.ok ? toScopeIndex(r.json) : null;
      if (index) setLeagueIndex(index);
    });
    return () => { cancelled = true; };
  }, []);
  const leagueCounts = useMemo(() => countByProperty(leagueIndex, initialRows, (r) => paniniSetIdOf(r.external_id)), [leagueIndex, initialRows]);
  const leagueOptions = useMemo(
    () => (leagueIndex ? leagueIndex.properties.filter((p) => (leagueCounts.get(p.slug) ?? 0) > 0).sort((a, b) => (leagueCounts.get(b.slug) ?? 0) - (leagueCounts.get(a.slug) ?? 0)) : []),
    [leagueIndex, leagueCounts]
  );

  // Filter/sort over the FULL fetched board, then render a bounded slice. Keeps filters
  // complete without putting ~1.8k rows in the DOM.
  const RENDER_CAP = 300;
  const rows = useMemo(() => {
    let r = initialRows.filter((x) => {
      if (cap === 1 ? Number(x.mint_cap) !== 1 : cap > 0 && Number(x.mint_cap) > cap) return false;
      if (rookie && !x.is_rookie) return false;
      if (league && propertyOfSetId(leagueIndex, paniniSetIdOf(x.external_id)) !== league) return false;
      if (q && !textIncludes((x.player_name || "") + " " + (x.set_name || ""), q)) return false;
      return true;
    });
    r = [...r].sort((a, b) => {
      let x: any = a[sortK], y: any = b[sortK];
      if (sortK === "player_name" || sortK === "set_name" || sortK === "tier" || sortK === "coverage_flag") {
        x = (x || "").toLowerCase(); y = (y || "").toLowerCase();
        return asc ? (x < y ? -1 : x > y ? 1 : 0) : x < y ? 1 : x > y ? -1 : 0;
      }
      x = x == null ? (asc ? Infinity : -Infinity) : Number(x);
      y = y == null ? (asc ? Infinity : -Infinity) : Number(y);
      return asc ? x - y : y - x;
    });
    return r;
  }, [initialRows, sortK, asc, cap, rookie, q, league, leagueIndex]);

  const matched = rows.length;                 // how many editions actually match the filters
  const visible = rows.slice(0, RENDER_CAP);   // what we put in the DOM

  // ⛔ A FAILED READ HAS NO KPIs (deep-audit 2026-09-18 §2, P0). Under this
  // board's own "treat as unknown" banner the strip printed EDITIONS 0 ·
  // CHASES 0 · SEALED COPIES 0 — while the "Value sealed" tile happened to read
  // "—" only because usd() treats 0 as unset. One honest tile beside three
  // fabricated ones is the per-VALUE tell. Keyed on provenance, never on
  // initialRows.length: a successful read of zero editions stays 0.
  const readFailed = (degraded?.failed?.length ?? 0) > 0;

  // Slice-derived fallbacks — used only if the whole-board totals query fails (fail-soft).
  const sealedTotal = useMemo(() => initialRows.reduce((s, r) => s + (Number(r.sealed_fmv_exposure_usd) || 0), 0), [initialRows]);
  const chases = useMemo(() => initialRows.filter((r) => Number(r.mint_cap) <= 25).length, [initialRows]);
  const sealedCopies = useMemo(() => initialRows.reduce((s, r) => s + (Number(r.still_in_packs) || 0), 0), [initialRows]);

  // Only lead with the honest split when the view actually served it. If the `_hc` columns are
  // missing (older view, or a degraded totals fetch), fall back to the blended figures WITHOUT
  // the lower-bias labelling — mislabelling a blended number is worse than showing a blend.
  const hc = totals != null && totals.sealed_fmv_exposure_usd_hc != null && totals.editions_hc != null;

  // Self-measuring, like the coverage banner: counted off the rows we actually fetched, so the
  // disclosure can never go stale the way a hardcoded figure would. These are the editions whose
  // FMV is PANINI_ASK_ONLY_MULT x a single seller's ask because nothing has ever traded.
  const askDerived = useMemo(
    () => initialRows.reduce((n, r) => n + (r.fmv_usd != null && fmvBasis(r.fmv_confidence) ? 1 : 0), 0),
    [initialRows]
  );

  const th = (k: keyof Row, label: string, n = false) => (
    <th scope="col"
      className={n ? "n" : ""}
      onClick={() => (k === sortK ? setAsc(!asc) : (setSortK(k), setAsc(false)))}
      tabIndex={0}
      aria-sort={k === sortK ? (asc ? "ascending" : "descending") : "none"}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (k === sortK) setAsc(!asc); else { setSortK(k); setAsc(false); } }
      }}
    >
      {label}{k === sortK ? (asc ? " ▲" : " ▼") : ""}
    </th>
  );

  return (
    <div className="psq-wrap">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <h1 className="psq-h1">Panini · WC Prizm Squeeze</h1>
      <div className="psq-sub">
        2026 Prizm World Cup Soccer — which cards are still sealed in packs. Updated{" "}
        <FreshnessStamp iso={fetchedAt} />
      </div>

      <DegradedDataNotice summary={degraded} />

      {coverage && Number(coverage.total_editions) > 0 ? (
        <div className="psq-cov">
          <b>Coverage:</b> RPC indexes <b>{num(coverage.total_editions)}</b> editions of this set. Panini
          publishes no full checklist, so a card is indexed only once it has been <b>listed for sale</b>.
          {coverage.best_family_checklist_pct != null && coverage.worst_family_checklist_pct != null ? (
            <>
              {" "}Coverage per parallel runs from about{" "}
              <b>{num(coverage.best_family_checklist_pct, 0)}%</b> down to{" "}
              <b>{num(coverage.worst_family_checklist_pct, 0)}%</b> — thinnest exactly where cards are scarcest
            </>
          ) : (
            <> Coverage is thinnest exactly where cards are scarcest</>
          )}
          {Number(coverage.listing_gated_editions) > 0 ? (
            <>
              {" "}(<b>{num(coverage.listing_gated_editions)}</b> editions across{" "}
              <b>{num(coverage.listing_gated_families)}</b> of {num(coverage.families)} parallels are visible to us
              only while listed)
            </>
          ) : null}
          .
          {Number(coverage.checklist_players_new_24h) > 0 ? (
            <>
              {" "}We are also still finding players we had not seen (
              <b>{num(coverage.checklist_players_new_24h)}</b> new in the last 24h), so our own checklist count is a
              lower bound and these figures are best-case.
            </>
          ) : null}
          {coverage.edition_age_p50_h != null ? (
            <>
              {" "}Cards are re-priced in rotation, not all at once, so rows differ in age: the{" "}
              <b>typical row was last checked {Math.round(Number(coverage.edition_age_p50_h) / 24)} {Math.round(Number(coverage.edition_age_p50_h) / 24) === 1 ? "day" : "days"} ago</b>
              {coverage.edition_age_p90_h != null ? (
                <>
                  {" "}and the oldest tenth{" "}
                  <b>{Math.round(Number(coverage.edition_age_p90_h) / 24)} {Math.round(Number(coverage.edition_age_p90_h) / 24) === 1 ? "day" : "days"} ago</b>
                </>
              ) : null}
              .
              {coverage.pct_editions_stale_45d != null && Number(coverage.pct_editions_stale_45d) >= 1 ? (
                <>
                  {" "}<b>{num(coverage.pct_editions_stale_45d, 0)}%</b> of the editions on this board
                  ({num(coverage.editions_stale_45d)}) have not been re-checked in over 45 days.
                </>
              ) : null}
            </>
          ) : coverage.oldest_family_refresh_h != null && Number(coverage.oldest_family_refresh_h) >= 48 ? (
            // Fallback for a response that predates the per-edition columns. ⚠ These two are a MAX
            // PER PARALLEL and UNDERSTATE row age -- kept only so an old payload says something
            // rather than nothing, never as the preferred wording.
            <>
              {" "}Parallels are refreshed in rotation, not all at once, so rows differ in age: the
              most recently refreshed parallel is{" "}
              <b>{num(coverage.newest_family_refresh_h, 0)}h</b> old and the least recent is{" "}
              <b>{Math.round(Number(coverage.oldest_family_refresh_h) / 24)} days</b> old.
            </>
          ) : null}{" "}
          Treat this board as a <b>floor, not a census</b>.
        </div>
      ) : null}

      <div className="psq-kpis">
        <div className="psq-card">
          <h3>Editions{hc ? " · lower-bias" : ""}</h3>
          <div className="psq-big">{num(readFailed ? null : hc ? totals!.editions_hc : (totals?.editions ?? initialRows.length))}</div>
          {hc ? <div className="psq-alt">of <b>{num(totals!.editions)}</b> across all sets</div> : null}
        </div>
        <div className="psq-card">
          <h3>Value sealed in packs{hc ? " · lower-bias" : ""}</h3>
          <div className="psq-big">{usd(readFailed ? null : hc ? totals!.sealed_fmv_exposure_usd_hc : (totals?.sealed_fmv_exposure_usd ?? sealedTotal))}</div>
          {hc ? <div className="psq-alt"><b>{usd(totals!.sealed_fmv_exposure_usd)}</b> incl. high-bias sets</div> : null}
        </div>
        <div className="psq-card">
          <h3>Chases ≤ /25 · all sets</h3>
          <div className="psq-big">{num(readFailed ? null : (totals?.chases_lte_25 ?? chases))}</div>
          {hc ? <div className="psq-alt">not split by sample breadth</div> : null}
        </div>
        <div className="psq-card">
          <h3>Sealed copies{hc ? " · lower-bias" : ""}</h3>
          <div className="psq-big">{num(readFailed ? null : hc ? totals!.sealed_copies_hc : (totals?.sealed_copies ?? sealedCopies))}</div>
          {hc ? <div className="psq-alt">of <b>{num(totals!.sealed_copies)}</b> across all sets</div> : null}
        </div>
      </div>

      {/* The methodology line is load-bearing, not decoration: without it the two figures in
          each card look like a rounding difference rather than two different populations. */}
      {hc ? (
        <div className="psq-note">
          <b>Basis:</b>{" "}
          {totals!.pct_sealed_usd_from_biased_sets != null ? (
            <>
              <b>{num(totals!.pct_sealed_usd_from_biased_sets, 1)}%</b> of all-sets sealed value comes from sets whose
              discovery is listing-biased, so the headline excludes them and shows the all-sets blend underneath.
            </>
          ) : (
            <>
              The headline excludes sets whose discovery is listing-biased and shows the all-sets blend underneath.
            </>
          )}{" "}
          A set&rsquo;s band comes from the share of its pulled copies currently listed — a <b>bias-risk indicator</b>,
          not a measurement of how much of the checklist we hold.
        </div>
      ) : null}

      {/* What the headline is MADE OF. An aggregate is what a reader quotes, and this one is not
          majority sale-backed — so the composition travels with it. Rendered whenever the figure
          is present and non-trivial; null => no claim at all, never a measured zero.

          ⚠ 2026-09-20 — THE DENOMINATOR HAS TO MATCH THE NUMBER THIS SENTENCE POINTS AT. It says
          "of the sealed value ABOVE", and "above" is `sealed_fmv_exposure_usd_hc` whenever `hc` is
          true. The 09-19 columns are computed over ALL SETS, so for six weeks this footnote
          described a population the KPI did not have — 51.7% published against 53.8% true of the
          headline, i.e. it understated its own subject. Now it reads the `_hc` pair while the
          headline is `_hc`, and falls back to the all-sets pair otherwise. The all-sets columns are
          deliberately unchanged: other consumers may read them, and silently repopulating a
          published percentage is this very defect. */}
      {(() => {
        const askPct = hc && totals?.pct_sealed_usd_from_asks_only_hc != null
          ? totals.pct_sealed_usd_from_asks_only_hc
          : totals?.pct_sealed_usd_from_asks_only
        const askEditions = hc && totals?.pct_sealed_usd_from_asks_only_hc != null
          ? totals?.editions_hc_ask_only
          : totals?.editions_ask_only
        const salePct = hc && totals?.pct_sealed_usd_from_asks_only_hc != null
          ? totals?.pct_sealed_usd_sale_backed_hc
          : totals?.pct_sealed_usd_sale_backed
        return askPct != null && Number(askPct) >= 1 ? (
        <div className="psq-note">
          <b>What this total is made of:</b>{" "}
          <b>{num(askPct, 1)}%</b> of the sealed value above comes from{" "}
          <b>{num(askEditions)}</b> editions priced from a <b>single seller&rsquo;s asking price</b>
          {" "}with no recorded sale
          {salePct != null ? (
            <>
              , and <b>{num(salePct, 1)}%</b> from editions a real sale stands behind
              {/* The "(N% at HIGH or MEDIUM confidence … the rest at LOW)" clause, fed by
                  pct_sealed_usd_recent_sale_backed(_hc), was removed 2026-10-18 — Trevor: nothing
                  user-facing shows our confidence in the pricing. The columns stay in the payload. */}
            </>
          ) : null}
          . An asking price is what someone hopes to get, not what anyone paid — treat the headline as an
          upper bound.
        </div>
        ) : null
      })()}

      {/* ASK-DERIVED FMV disclosure (2026-08-01). This board's single largest FMV was 90% of one
          $500,010 ask on a card that has never traded, rendered identically to a sale-derived
          price. The per-row "from asks" marker is the fix; this line tells a reader the marker
          exists and how much of the board it covers. Count is measured, never hardcoded. */}
      {askDerived > 0 ? (
        <div className="psq-note">
          <b>Prices:</b> <b>{num(askDerived)}</b> of the priced editions below have never traded — their FMV is
          the lowest listed ask, discounted, and is marked <span className="psq-basis" style={{ display: "inline" }}>from asks</span>{" "}
          in the FMV column. An asking price is not a market price; treat those rows as one seller&rsquo;s opinion.
        </div>
      ) : null}

      <div className="psq-controls">
        <input placeholder="Filter player or parallel…" value={q} onChange={(e) => setQ(e.target.value.trim().toLowerCase())} />
        <div className="psq-seg">
          {CAPS.map((c) => (
            <button aria-pressed={cap === c.k} key={c.k} className={cap === c.k ? "on" : ""} onClick={() => setCap(c.k)}>{c.label}</button>
          ))}
        </div>
        <div className="psq-seg"><button aria-pressed={rookie} className={rookie ? "on" : ""} onClick={() => setRookie(!rookie)}>Rookies</button></div>
        {leagueOptions.length >= 2 ? (
          <div className="psq-seg" role="group" aria-label="League or brand" data-testid="psq-league">
            <button aria-pressed={league === ""} className={league === "" ? "on" : ""} onClick={() => setLeague("")}>All</button>
            {leagueOptions.map((o) => (
              <button key={o.slug} aria-pressed={league === o.slug} className={league === o.slug ? "on" : ""} onClick={() => setLeague(o.slug)}>
                {o.name} · {(leagueCounts.get(o.slug) ?? 0).toLocaleString("en-US")}
              </button>
            ))}
          </div>
        ) : leagueOptions.length === 1 ? (
          // One league on the board is not a choice — name it and link its page instead of offering a chip.
          <a className="psq-seg" data-testid="psq-league-only" href={`/panini-blockchain/property/${encodeURIComponent(leagueOptions[0].slug)}`} style={{ padding: "7px 11px", fontSize: 11, letterSpacing: ".04em", textTransform: "uppercase", fontWeight: 700, textDecoration: "none", color: "var(--rpc-text-secondary)" }}>
            League: {leagueOptions[0].name} · {(leagueCounts.get(leagueOptions[0].slug) ?? 0).toLocaleString("en-US")} →
          </a>
        ) : null}
      </div>

      <div className="psq-scroll">
        <table className="psq-tbl">
          <thead><tr>
            {th("player_name", "Player")}
            {th("set_name", "Parallel")}
            {th("coverage_flag", "Sample")}
            {th("tier", "Tier")}
            {th("mint_cap", "Mint", true)}
            {th("still_in_packs", "In packs", true)}
            {th("rip_pct", "Rip %", true)}
            {th("sealed_fmv_exposure_usd", "Sealed $", true)}
            {th("serial_low_ask_usd", "Ask", true)}
            {th("fmv_usd", "FMV", true)}
          </tr></thead>
          <ShowMoreRows initial={25} mobileOnly>
            {visible.length === 0 ? (
              <tr><td colSpan={10} className="psq-par">{readFailed ? "Couldn't load this board — treat it as unknown, not zero. Reload shortly." : "No editions match."}</td></tr>
            ) : visible.map((r) => (
              <tr key={(r.player_name || "") + (r.set_name || "") + r.mint_cap}>
                <td><span className="psq-nm">{r.player_name || "—"}</span>{r.is_rookie ? <span className="psq-rc">RC</span> : null}</td>
                <td className="psq-par">{r.set_name || "—"}</td>
                <td>
                  {r.coverage_flag && BANDS[r.coverage_flag] ? (
                    <span className={"psq-band " + BANDS[r.coverage_flag].cls} title={BANDS[r.coverage_flag].hint}>
                      {BANDS[r.coverage_flag].label}
                    </span>
                  ) : (
                    <span className="psq-par">—</span>
                  )}
                </td>
                <td><span className="psq-tier">{(r.tier || "—").toUpperCase()}</span></td>
                <td className="n">/{num(r.mint_cap)}</td>
                <td className={"n" + (Number(r.still_in_packs) > 0 ? " psq-seal" : "")}>{num(r.still_in_packs)}</td>
                <td className="n">{num(r.rip_pct, 1)}%</td>
                <td className="n psq-exp">{usd(r.sealed_fmv_exposure_usd)}</td>
                <td className="n">{usd(r.serial_low_ask_usd)}</td>
                {/* FMV + basis. 727 editions on this board are priced at PANINI_ASK_ONLY_MULT x a single
                    seller's ask because the card has never traded -- the top row by FMV was
                    one of them. Rendering that in the same typeface as a sale-derived price
                    is the overclaim this marker removes. Plain words only, never the
                    confidence enum. (2026-08-01) */}
                <td className="n">
                  <b>{usd(r.fmv_usd)}</b>
                  {basisFor(r)}
                </td>
              </tr>
            ))}
          </ShowMoreRows>
        </table>
      </div>

      {/* KPIs above are whole-board totals; this table is the top slice. Without saying so,
          a reader sees "Editions 1,833" over 300 rows and reasonably assumes the table is
          the whole set. */}
      <div className="psq-note">
        {readFailed ? (
          <>The board couldn&apos;t be loaded, so nothing is shown — that is not a count.</>
        ) : matched > visible.length ? (
          <>
            Showing <b>{num(visible.length)}</b> of <b>{num(matched)}</b> matching editions
            {" "}(highest {sortK === "fmv_usd" && !asc ? "FMV" : "sort value"} first).
          </>
        ) : (
          <>
            Showing all <b>{num(matched)}</b> matching editions.
          </>
        )}
        {totals?.editions == null ? null : hc ? (
          // The KPIs are no longer whole-board once the honest split is live — saying they are
          // would be the exact overclaim this change exists to remove.
          <>
            {" "}Filters and this table run across all <b>{num(totals.editions)}</b> indexed editions; the headline
            totals above cover the <b>{num(totals.editions_hc)}</b> in lower-bias sets.
          </>
        ) : (
          <> Filters and the totals above run across all <b>{num(totals.editions)}</b> indexed editions.</>
        )}
      </div>
    </div>
  );
}
