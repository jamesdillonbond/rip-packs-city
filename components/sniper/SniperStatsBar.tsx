"use client";

// Presentational stats bar for the collection sniper page. Behavior-preserving
// verbatim extraction — renders the deal/hot/badge/special/avg-discount summary
// row. Pure display; all values are computed in the page and passed in.
import { fmt, timeAgo } from "@/lib/sniper/helpers";
import { accentText } from "@/lib/accent-text";

export default function SniperStatsBar(props: {
  stats: { total: number; hot: number; badge: number; special: number; avgDiscount: number; asks?: number };
  isPinnacle: boolean;
  isAllDay: boolean;
  ownedCount: number;
  lastRefreshed: string | null | undefined;
  /**
   * 2026-10-15: whether a feed read has ARRIVED. Before the first read lands the
   * page computes `stats` from an empty list, so this bar read "0 deals · avg 0.0%
   * off" for the ~30 s the Top Shot feed takes — a conclusion drawn from a read
   * that had not happened. `loading` / `failed` render no counts at all.
   * Defaults to `ok` so a caller that always has data is unchanged.
   * 2026-11-14: `partial` — the feed answered but named reads that failed
   * (`sourcesFailed`); the counts are shown, labelled as covering only what loaded.
   */
  feedState?: "loading" | "failed" | "ok" | "partial";
  /**
   * 2026-12-05: Golazos' tier-median fallback. When the FMV feed returns no deals the page
   * lists asks ranked against their tier median instead, and this bar read "0 deals · 0 hot
   * (40%+) · avg 0.0% off" directly above a list of asks 93–96 % under their tier median.
   * When set (and the FMV feed is empty) the bar counts those rows and drops the hot /
   * avg-off claims, which are FMV measures. `null`/absent = no fallback on this page.
   */
  /**
   * `capped`: the count is a FULL page at the fetch limit, so more qualify than it shows.
   * The bar then reads "N+", never N (2026-12-05: "50 tier-median deals" over 200+).
   */
  relative?: { state: "loading" | "failed" | "ok"; count: number; capped?: boolean } | null;
}) {
  const { stats, isPinnacle, isAllDay, ownedCount, lastRefreshed, feedState = "ok", relative = null } = props;
  if (feedState === "loading" || feedState === "failed") {
    return (
      <div style={{ borderBottom: "1px solid var(--rpc-border)", background: "var(--rpc-surface-raised)", padding: "8px 16px" }}>
        <div className="rpc-mono flex items-center gap-6 flex-wrap" style={{ maxWidth: "var(--max-width)", margin: "0 auto", color: "var(--rpc-text-muted)" }}>
          <span role="status">
            {feedState === "loading" ? "Loading deals…" : "Deal feed unavailable — no count to show"}
          </span>
        </div>
      </div>
    );
  }
  // 2026-12-05: an ASKS board (UFC's Aptos Rarible asks, decided 11-26) lists every
  // open ask, most priced ABOVE FMV — the bar read "463 deals · 0 hot · avg 0.0% off"
  // over rows marked +4,681%. Neither "deals" nor a discount average is a claim
  // those rows support, so an all-asks board counts listings and drops both.
  const asksBoard = stats.total > 0 && (stats.asks ?? 0) === stats.total;
  const relativeBoard = relative != null && stats.total === 0;
  return (
    <div style={{ borderBottom: "1px solid var(--rpc-border)", background: "var(--rpc-surface-raised)", padding: "8px 16px" }}>
      {/* `.rpc-sn-stats`: on a phone the 24px gap between figures also sat between the
          wrapped lines, so five figures and the stamp were 115px tall; the rows close up there. */}
      <div className="rpc-sn-stats rpc-mono flex items-center gap-6 flex-wrap" data-testid="sniper-stats" style={{ maxWidth: "var(--max-width)", margin: "0 auto", color: "var(--rpc-text-muted)" }}>
        {relativeBoard ? (
          relative.state === "ok" ? (
            <span><span style={{ color: "var(--rpc-text-primary)", fontWeight: 600 }}>{relative.count}{relative.capped ? "+" : ""}</span> editions asked under their tier&apos;s median</span>
          ) : (
            <span role="status">{relative.state === "loading" ? "Loading asks…" : "Asks unavailable"}</span>
          )
        ) : (
          <span><span style={{ color: "var(--rpc-text-primary)", fontWeight: 600 }}>{stats.total}</span> {asksBoard ? "listed asks" : "deals"}</span>
        )}
        {!asksBoard && !relativeBoard && (
          <span><span style={{ color: "var(--rpc-danger-text)", fontWeight: 600 }}>{stats.hot}</span> hot (40%+)</span>
        )}
        {!isPinnacle && stats.badge > 0 && (
          <span><span style={{ color: "var(--tier-legendary-text)", fontWeight: 600 }}>{stats.badge}</span> badged</span>
        )}
        {/* All Day joined 2026-10-27: its deals are listings with real serials (#1 / jersey / last mint). */}
        {stats.special > 0 && (
          <span><span style={{ color: accentText("#c084fc"), fontWeight: 600 }}>{stats.special}</span> special serials</span>
        )}
        {!asksBoard && !relativeBoard && (
          <span>avg <span style={{ color: "var(--rpc-text-primary)", fontWeight: 600 }}>{fmt(stats.avgDiscount, 1)}%</span> off</span>
        )}
        {feedState === "partial" && (
          <span role="status" style={{ color: "var(--rpc-warning-text)" }}>partial feed — counts cover only what loaded</span>
        )}
        {!isAllDay && ownedCount > 0 && (
          <span style={{ color: "var(--rpc-text-muted)" }}>{ownedCount} owned editions tracked</span>
        )}
        {lastRefreshed && (
          <span className="ml-auto">
            {/* hydration-safe: `lastRefreshed` comes from SniperClient's
                useWarmCache `data?.lastRefreshed`, null at SSR, and the span is
                gated on it — nothing server-renders. Deliberately unpinned:
                a refresh clock belongs in the VIEWER's timezone. */}
            {/* An asks board (UFC Strike, 2026-12-06): its stamp is when the listings lane last RE-CHECKED the
                book (about twice a day), not when this page loaded. A bare clock time ("updated 01:33:22 AM")
                read as a moment ago at 10 AM; say how long ago instead. */}
            {asksBoard ? (
              <span>asks checked {timeAgo(lastRefreshed)}</span>
            ) : (
              // hydration-safe: same gate; a refresh clock belongs in the VIEWER's timezone.
              <>updated {new Date(lastRefreshed).toLocaleTimeString([], {
                hour: "2-digit", minute: "2-digit", second: "2-digit",
              })}</>
            )}
          </span>
        )}
      </div>
    </div>
  );
}
