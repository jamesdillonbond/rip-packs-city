"use client";

// components/search/GlobalSearch.tsx
//
// The site's first catalog search bar. Type a player, set, team, or an edition
// key ("8:145") and jump straight to the page.
//
// Deliberate behaviours, each of which is the honest option:
//
//  · A FAILED SEARCH IS NOT AN EMPTY SEARCH. /api/search answers 503 (never a
//    200 with an empty array) when the query fails, and this renders that as
//    "Search is unavailable right now." — never as "No results", which would
//    tell a user their moment doesn't exist because our database blinked.
//
//  · THE COVERAGE GAP IS STATED, NOT HIDDEN. Moment descriptions ARE searched
//    now (2026-08-13). ⚠ This comment used to cite "lillard game winner"
//    returning the For the Win moments as proof — that was set-name matching
//    misread as prose matching, and it is exactly the kind of claim to check
//    the ROWS of before repeating.
//    The prose covers only part of the catalog and only Top Shot, so a
//    narrative query matching nothing is ambiguous: it may mean "no such
//    moment" or "no description for that moment". The empty state says which,
//    using the LIVE figure the API measures (`meta.note`) rather than a
//    hardcoded percentage that goes stale on the next backfill. Do not replace
//    it with a tidier fixed sentence; that is the difference between a
//    limitation and a lie.
//
//  · RESPONSES CAN ARRIVE OUT OF ORDER. Each request carries a sequence number
//    and a stale response is dropped, so a slow "li" cannot overwrite a fast
//    "lillard". Debounced at 180ms.
//
//  · A PASTED WALLET IS NOT A CATALOG MISS (2026-12-15 deep audit F-1). The
//    header box is the first input on every page, so collectors paste wallet
//    addresses into it; the catalog has no wallet rows, so it dead-ended at
//    "No matches for 0x…". When the query is a supported address (lib/address,
//    any chain — never a bare toLowerCase), the FIRST option is "Look up this
//    wallet", to the same /share/<wallet> page the home-page wallet box opens.
//    The address is passed through untouched (Solana keys are case-sensitive).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useNarrowViewport } from "@/lib/hooks/use-narrow-viewport";
import { searchKindLabel } from "@/lib/search/href";
import { SEARCH_PANEL_GUTTER_PX, SEARCH_PANEL_MAX_WIDTH_PX, SEARCH_PANEL_MIN_WIDTH_PX, searchPanelRightShift } from "@/lib/search/panel-offset";
import { proxyIpfsImageUrl } from "@/lib/ipfs-media";
import { isSupportedAddress } from "@/lib/address";

interface Hit {
  kind: string;
  label: string;
  sublabel: string | null;
  href: string;
  collection: string;
  collectionName: string;
  thumbnailUrl: string | null;
  editionCount: number | null;
}

type Status = "idle" | "loading" | "ok" | "error";

interface Meta {
  note?: string;
  // 2026-11-06: present when the list is a "closest matches" answer to a query
  // that matched nothing exactly (a typo); the panel says so above the rows.
  fuzzy?: { from: string; matched: string[] };
}

const monoFont = "var(--font-mono)";
const DEBOUNCE_MS = 180;

export default function GlobalSearch() {
  const router = useRouter();
  const narrow = useNarrowViewport();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [hits, setHits] = useState<Hit[]>([]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement | null>(null);
  // How far the result panel slides right of the box so it stays on screen (0 on a
  // desktop header). Measured when the panel opens and on resize: see panel-offset.ts.
  const [panelShift, setPanelShift] = useState(0);
  const seqRef = useRef(0);

  const trimmed = q.trim();

  useEffect(() => {
    if (trimmed.length < 2) {
      setHits([]);
      setStatus("idle");
      return;
    }
    setStatus("loading");
    const seq = ++seqRef.current;
    const t = setTimeout(() => {
      fetch("/api/search?q=" + encodeURIComponent(trimmed) + "&limit=12")
        .then(async (r) => {
          if (!r.ok) throw new Error(String(r.status));
          return r.json();
        })
        .then((j) => {
          // Drop a response that a newer keystroke has already superseded.
          if (seq !== seqRef.current) return;
          setHits(Array.isArray(j?.results) ? j.results : []);
          setMeta(j?.meta ?? null);
          setStatus("ok");
          setActive(0);
        })
        .catch(() => {
          if (seq !== seqRef.current) return;
          setHits([]);
          setMeta(null);
          setStatus("error");
        });
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [trimmed]);

  const measurePanel = useCallback(() => {
    const el = boxRef.current;
    if (!el) return;
    setPanelShift(searchPanelRightShift(el.getBoundingClientRect().right, document.documentElement.clientWidth));
  }, []);

  // The box can move under an open panel: a rotated phone, a resized window, and
  // (measured 2026-12-24 on a collection page at 390px) a header button that mounts
  // late and squeezes the box 78px narrower in the first second after load. A panel
  // opened in that second kept the earlier slide and sat 24 to 57px off the left
  // until the next keystroke. The box is the flex item that absorbs the squeeze, so
  // watching its size sees the header settle.
  useEffect(() => {
    if (!open) return;
    window.addEventListener("resize", measurePanel);
    const el = boxRef.current;
    const observer = el && typeof ResizeObserver !== "undefined" ? new ResizeObserver(measurePanel) : null;
    if (observer && el) observer.observe(el);
    return () => {
      window.removeEventListener("resize", measurePanel);
      observer?.disconnect();
    };
  }, [open, measurePanel]);

  // Close on outside click.
  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  const showPanel = open && trimmed.length >= 2;
  // 2026-12-23 sweep: one character opened nothing at all, so the box looked dead until the
  // second keystroke. Search still starts at 2 characters; the panel now says so.
  const tooShort = open && trimmed.length === 1;

  const walletHit: Hit | null = useMemo(
    () =>
      isSupportedAddress(trimmed)
        ? {
            kind: "wallet",
            label: "Look up this wallet →",
            sublabel: null,
            href: "/share/" + encodeURIComponent(trimmed),
            collection: "",
            collectionName: trimmed,
            thumbnailUrl: null,
            editionCount: null,
          }
        : null,
    [trimmed],
  );
  const shown: Hit[] = useMemo(() => (walletHit ? [walletHit, ...hits] : hits), [walletHit, hits]);

  function go(hit: Hit | undefined) {
    if (!hit) return;
    setOpen(false);
    setQ("");
    router.push(hit.href);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") { setOpen(false); return; }
    if (!showPanel || shown.length === 0) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(i + 1, shown.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); go(shown[active]); }
  }

  const panel = useMemo(() => {
    if (status === "loading" && shown.length === 0) {
      return <Msg>Searching…</Msg>;
    }
    if (status === "error" && !walletHit) {
      // Distinct from "no results" on purpose.
      return <Msg tone="error">Search is unavailable right now. Try again in a moment.</Msg>;
    }
    if (status === "ok" && shown.length === 0) {
      return (
        <div style={{ padding: "12px 14px" }}>
          <div style={{ fontFamily: monoFont, fontSize: 12, color: "var(--rpc-text-secondary)" }}>
            No matches for &ldquo;{trimmed}&rdquo;
          </div>
          <div style={{ fontFamily: monoFont, fontSize: 10, color: "var(--rpc-text-muted)", marginTop: 6, lineHeight: 1.6 }}>
            {/* Live, measured disclosure — never a hardcoded percentage. */}
            {meta?.note ??
              "Search covers players, sets, teams, play types, edition keys and moment descriptions."}
          </div>
        </div>
      );
    }
    return (
      <>
      {/* 2026-11-07 review: the ONLY disclosure that these are closest matches to
          a typo sat aria-hidden INSIDE the listbox, so a screen reader announced
          fuzzy rows as matches. A listbox may own only options, so the note is a
          polite live region just above it. */}
      {meta?.fuzzy && (
        <div role="status" aria-live="polite" data-testid="search-fuzzy-note" style={{ padding: "10px 14px 0", fontFamily: monoFont, fontSize: 10, letterSpacing: "0.06em", color: "var(--rpc-text-muted)" }}>
          No exact match for &ldquo;{meta.fuzzy.from}&rdquo; — closest matches:
        </div>
      )}
      <ul id="rpc-gs-listbox" role="listbox" aria-label="Search results" style={{ listStyle: "none", margin: 0, padding: 4, maxHeight: 420, overflowY: "auto" }}>
        {shown.map((h, i) => (
          <li key={h.kind + h.href}>
            <button
              type="button"
              id={`rpc-gs-opt-${i}`}
              role="option"
              aria-selected={i === active}
              tabIndex={-1}
              onMouseEnter={() => setActive(i)}
              onClick={() => go(h)}
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "8px 10px",
                borderRadius: 6,
                border: "none",
                textAlign: "left",
                cursor: "pointer",
                background: i === active ? "var(--rpc-surface)" : "transparent",
              }}
            >
              {h.thumbnailUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={proxyIpfsImageUrl(h.thumbnailUrl, 160) ?? undefined} alt="" style={{ width: 28, height: 28, objectFit: "cover", borderRadius: 4, flexShrink: 0 }} />
              ) : (
                <span style={{ width: 28, height: 28, borderRadius: 4, flexShrink: 0, background: "var(--rpc-surface)" }} />
              )}
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 13, color: "var(--rpc-text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {h.label}
                </span>
                <span style={{ display: "block", fontFamily: monoFont, fontSize: 9, letterSpacing: "0.08em", color: "var(--rpc-text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {h.kind === "wallet" ? "Wallet" : searchKindLabel(h.kind, h.collection === "disney-pinnacle", h.collection === "panini-blockchain")}
                  {" · "}
                  {h.collectionName}
                  {h.sublabel ? " · " + h.sublabel : ""}
                  {h.kind !== "edition" && h.editionCount ? " · " + h.editionCount + (h.editionCount === 1 ? " edition" : " editions") : ""}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      </>
    );
  }, [status, shown, walletHit, active, trimmed, meta]);

  return (
    <div ref={boxRef} style={{ position: "relative", flex: "0 1 320px", minWidth: 110 }}>
      <input
        type="search"
        value={q}
        // At phone width the field has 68–147px of text room; the long line read
        // "Search players, se". The accessible name below does not change.
        placeholder={narrow ? "Search" : "Search players, sets, teams…"}
        aria-label="Search the catalog"
        // Combobox wiring (2026-11-07): the listbox and arrow keys existed, but
        // the input never said so — a screen reader heard a plain search box
        // and the highlighted option was visual only. aria-activedescendant
        // names the active option; focus stays in the input.
        role="combobox"
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-expanded={!!showPanel}
        aria-controls="rpc-gs-listbox"
        aria-activedescendant={showPanel && active >= 0 && active < shown.length ? `rpc-gs-opt-${active}` : undefined}
        className="rpc-gs-input"
        onChange={(e) => { measurePanel(); setQ(e.target.value); setOpen(true); }}
        onFocus={() => { measurePanel(); setOpen(true); }}
        onKeyDown={onKeyDown}
        style={{
          width: "100%",
          height: 32,
          padding: "0 10px",
          borderRadius: 6,
          border: "1px solid var(--rpc-border)",
          background: "var(--rpc-surface)",
          color: "var(--rpc-text-primary)",
          fontFamily: monoFont,
          fontSize: 12,
          outline: "none",
        }}
      />
      {(showPanel || tooShort) && (
        <div
          data-testid="rpc-gs-panel"
          style={{
            position: "absolute",
            top: 38,
            // Right-anchored, not left+right: the input shrinks in a crowded
            // header (flex 0 1 320px), and a left-anchored panel with a 320px
            // minimum would then extend past the right edge of the viewport.
            // 2026-12-24: on a phone the box ends mid-screen, so a right-anchored
            // panel started off the LEFT edge and the results could not be read.
            // panelShift slides it back so its widest size starts one gutter in.
            left: "auto",
            right: panelShift ? -panelShift : 0,
            minWidth: `min(${SEARCH_PANEL_MIN_WIDTH_PX}px, calc(100vw - ${2 * SEARCH_PANEL_GUTTER_PX}px))`,
            maxWidth: `min(${SEARCH_PANEL_MAX_WIDTH_PX}px, calc(100vw - ${2 * SEARCH_PANEL_GUTTER_PX}px))`,
            background: "var(--rpc-header-bg)",
            border: "1px solid var(--rpc-border)",
            borderRadius: 8,
            boxShadow: "0 12px 32px rgba(0,0,0,0.45)",
            zIndex: 200,
          }}
        >
          {tooShort ? <Msg>Type one more character to search.</Msg> : panel}
        </div>
      )}
    </div>
  );
}

function Msg({ children, tone }: { children: React.ReactNode; tone?: "error" }) {
  return (
    <div
      style={{
        padding: "12px 14px",
        fontFamily: monoFont,
        fontSize: 12,
        color: tone === "error" ? "var(--rpc-danger-text)" : "var(--rpc-text-muted)",
      }}
    >
      {children}
    </div>
  );
}
