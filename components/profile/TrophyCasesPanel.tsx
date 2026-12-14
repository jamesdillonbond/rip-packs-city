"use client";

// components/profile/TrophyCasesPanel.tsx
//
// The owner's EXTRA trophy cases on the dashboard (2026-11-06): named cases and
// challenge entries (first challenge: Dame Time). The main case keeps its own
// section above; this panel never reads or writes it.
//
// ⚠ THREE STATES for the cases read (CLAUDE.md "Honesty"): loading · failed (a
// "couldn't load" notice, NEVER the "create your first case" empty state — that
// would invite a collector with three cases to rebuild them) · loaded. The open
// challenge list is separately `null` when its read failed, and then the join
// prompt simply isn't offered rather than claiming there are no challenges.

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import TrophySlab, { type TrophySlabData } from "@/components/TrophySlab";
import TrophyPickerModal from "@/components/profile/TrophyPickerModal";
import TrophyNoteEditor from "@/components/profile/TrophyNoteEditor";
import { apiErrorMessage } from "@/lib/api-error-message";
import { MAX_CASE_NAME_LEN, MAX_EXTRA_CASES } from "@/lib/trophy/cases";
import { mainCaseCandidates, parseChallengeRules } from "@/lib/trophy/challenge-rules";
import { openSlotsOf } from "@/lib/trophy/fill-slots";
import { challengeAnchorId, challengeCaseSharePath, challengeFocusFromUrl, challengeShopHref } from "@/lib/trophy/challenge-link";
import ShareProfileButtons from "@/components/profile/ShareProfileButtons";
import ChallengeCountdown from "@/components/profile/ChallengeCountdown";
import { pinsToken } from "@/lib/og/card-url";
import { formatCurrency } from "@/lib/format";

const condensedFont = "var(--font-display)";
// A visitor taking the wheel ends the deep-link re-alignment.
const USER_SCROLL_EVENTS = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
const monoFont = "var(--font-mono)";

export interface TrophyChallengeInfo {
  id: string;
  slug: string;
  title: string;
  tagline: string | null;
  description: string | null;
  rules?: unknown;
  ends_at: string | null;
  is_active: boolean;
}

export interface TrophyCaseData {
  id: string;
  name: string;
  created_at: string;
  completed_at: string | null;
  challenge: TrophyChallengeInfo | null;
  slabs: TrophySlabData[];
}

type Load =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "ok"; cases: TrophyCaseData[]; challenges: TrophyChallengeInfo[] | null; board: BoardListing; username: string | null };

/**
 * Whether a challenge entry can appear on the public board, which lists only
 * collectors with a profile username. "unknown" = that read failed; the copy
 * then claims neither listed nor unlisted (2026-11-07 review).
 */
export type BoardListing = "listed" | "needs_username" | "unknown";

/** A main-case pin, as far as the "use my main case" offer needs to know it. */
export type MainPin = { player_name: string | null; moment_id: string };

/**
 * The toast after copying main-case pins into an entry. Pure, so every outcome
 * is pinned: it says how many landed and, when some did not, the first reason —
 * a skipped piece is never silent.
 */
export function copyMainToast(title: string, res: { copied?: unknown; skipped?: unknown }, entered: boolean): string {
  const n = typeof res.copied === "number" ? res.copied : 0;
  const skipped = Array.isArray(res.skipped) ? (res.skipped as { reason?: string }[]) : [];
  const why = skipped[0]?.reason ? ` (${skipped.length} skipped: ${skipped[0].reason})` : "";
  const lead = entered ? `Entered ${title}` : `${title}`;
  if (n === 0) return `${lead} — none of your main-case pieces could be added${why || "."}`;
  return `${lead} with ${n} piece${n === 1 ? "" : "s"} from your main case${why}`;
}

/** One proposed piece from the fill route. */
export type FillPick = { slot: number; player_name: string | null; set_name: string | null; serial_number: number | null; fmv: number | null };

/** The confirm text for "Fill my case". Pure, so every outcome is pinned. */
export function fillConfirmCopy(title: string, picks: FillPick[], short: number): string {
  const lines = picks.map((p) => {
    const price = typeof p.fmv === "number" ? ` · ${formatCurrency(p.fmv)}` : "";
    const serial = typeof p.serial_number === "number" ? ` #${p.serial_number}` : "";
    return `Slot ${p.slot}: ${p.set_name ?? p.player_name ?? "Moment"}${serial}${price}`;
  });
  const tail = short > 0 ? `\n\nThat still leaves ${short} slot${short === 1 ? "" : "s"} empty — ${title} completes at 6.` : "";
  return `Pin these ${picks.length} to your ${title} entry?\n\n${lines.join("\n")}${tail}`;
}

/** The fill route's `team` field, or null when absent or malformed. */
export function teamShortOf(v: unknown): FillShort["team"] {
  const t = v as { label?: unknown; stillNeeded?: unknown } | null | undefined;
  return t && typeof t.label === "string" && typeof t.stillNeeded === "number" && Number.isInteger(t.stillNeeded) && t.stillNeeded >= 0
    ? { label: t.label, stillNeeded: t.stillNeeded }
    : null;
}

/** What a short challenge entry still needs, from the fill route (2026-12-13). */
export interface FillShort {
  short: number;
  team?: { label: string; stillNeeded: number } | null;
  panini?: boolean;
}

/**
 * PURE. "You're 3 short of 6 — 2 must be from his Blazers years. Panini cards count too — pin those from a slot."
 * 2026-12-13 (3J close): all three unfinished entrants were short on pieces, not stuck on the site — and the line
 * said only "N short of 6". The team part shows only when the route returned it (a count it could vouch for).
 */
export function fillShortCopy(fs: FillShort): string {
  const base = `You're ${fs.short} short of 6`;
  const t = fs.team && fs.team.stillNeeded > 0
    ? ` — ${fs.team.stillNeeded === fs.short ? (fs.short === 1 ? "it" : "all of them") : fs.team.stillNeeded} must be from ${fs.team.label}`
    : "";
  const p = fs.panini ? ". Panini cards count too — pin those from a slot" : "";
  return `${base}${t}${p}`;
}

export function boardListingOf(d: { board_username?: unknown; board_username_known?: unknown } | null | undefined): BoardListing {
  if (d?.board_username_known !== true) return "unknown";
  return typeof d.board_username === "string" && d.board_username.length > 0 ? "listed" : "needs_username";
}

/** The challenge-entry status line. Pure, so every state is pinned. */
export function entryStatusCopy(filled: number, board: BoardListing): string {
  if (filled === 0) return "Challenge entry · tap a slot to add — each pick saves itself →";
  if (board === "listed") return `✓ Entry saved · ${filled} of 6 on the board →`;
  if (board === "needs_username") return `✓ Entry saved · ${filled} of 6 — set a username to appear on the board →`;
  return `✓ Entry saved · ${filled} of 6 →`;
}

/**
 * The live challenge the owner has NOT finished (entered below 6, or not entered),
 * for the main-case picker's "this is your main case" offer. Null on none. Pure.
 * "Live" is the challenge's `is_active` flag (flipped at close by
 * expire_ended_challenges), not a wall-clock read during render — a pin into a
 * closed challenge is refused server-side (409) either way.
 */
export function unfinishedLiveChallenge(
  cases: TrophyCaseData[],
  challenges: TrophyChallengeInfo[] | null
): { slug: string; title: string } | null {
  const live = (ch: TrophyChallengeInfo) => ch.is_active;
  for (const c of cases) {
    if (c.challenge && live(c.challenge) && c.slabs.length < 6) return { slug: c.challenge.slug, title: c.challenge.title };
  }
  const entered = new Set(cases.map((c) => c.challenge?.slug).filter(Boolean) as string[]);
  const open = (challenges ?? []).find((ch) => live(ch) && !entered.has(ch.slug));
  return open ? { slug: open.slug, title: open.title } : null;
}

/** Six fixed cells keyed by the slab's OWN slot (never array position). */
export function slotsOf(slabs: TrophySlabData[]): (TrophySlabData | null)[] {
  const out: (TrophySlabData | null)[] = [null, null, null, null, null, null];
  for (const s of slabs) if (s.slot >= 1 && s.slot <= 6) out[s.slot - 1] = s;
  return out;
}

const btn: React.CSSProperties = {
  fontFamily: condensedFont,
  fontWeight: 700,
  fontSize: 11,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  borderRadius: 8,
  padding: "6px 12px",
  cursor: "pointer",
  background: "transparent",
  border: "1px solid var(--rpc-border)",
  color: "var(--rpc-text-primary)",
  whiteSpace: "nowrap",
};

export default function TrophyCasesPanel({
  ownerKey,
  savedChains,
  onToast,
  focusChallenge,
  mainPins = null,
  onLiveChallenge,
  openRequest = null,
}: {
  /** Reports the unfinished live challenge (or null) whenever the cases read lands. */
  onLiveChallenge?: (c: { slug: string; title: string } | null) => void;
  /** Open this challenge's picker (entering it first if needed). `n` re-triggers. */
  openRequest?: { slug: string; n: number } | null;
  /** The owner's MAIN-case pins (null = unknown/failed read: no offer is made). */
  mainPins?: MainPin[] | null;
  /** Challenge slug to land on (the dashboard captures it at mount); falls back to the URL. */
  focusChallenge?: string | null;
  ownerKey: string | null;
  savedChains: readonly string[] | null;
  onToast: (text: string, tone?: "success" | "info") => void;
}) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [pick, setPick] = useState<{ c: TrophyCaseData; slot: number } | null>(null);
  const [newName, setNewName] = useState("");
  // 2026-11-06: the name box used to sit bare under the LAST case, where it read as
  // "name this case and save it" — Trevor, right after filling his Dame Time
  // entry: "It should auto save as you create it. We don't need to put a name".
  // Every pick already saves itself; the box only STARTS a new named case, so
  // it now opens from a button that says exactly that.
  const [startingCase, setStartingCase] = useState(false);
  const [busy, setBusy] = useState(false);

  // Returns the cases it read (null on a failed read), so a caller that just
  // created one can open its picker without a second fetch.
  const refresh = useCallback(async (): Promise<TrophyCaseData[] | null> => {
    try {
      const res = await fetch("/api/profile/trophy-cases", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const d = await res.json();
      const cases: TrophyCaseData[] = Array.isArray(d?.cases) ? d.cases : [];
      setLoad({
        state: "ok",
        cases,
        challenges: Array.isArray(d?.challenges) ? d.challenges : null,
        board: boardListingOf(d),
        // The owner's public handle — the share link is /profile/<it>/… — or
        // null (none set, or unknown): then no share link is offered.
        username: typeof d?.board_username === "string" && d.board_username ? d.board_username : null,
      });
      return cases;
    } catch {
      setLoad((prev) => (prev.state === "ok" ? prev : { state: "failed" }));
      return null;
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (load.state !== "ok" || !onLiveChallenge) return;
    onLiveChallenge(unfinishedLiveChallenge(load.cases, load.challenges));
  }, [load, onLiveChallenge]);

  // Deep link (challengeEntryHref). The dashboard renders this panel FIRST on
  // such a visit, so the challenge is already near the top; this pins its row
  // (which may sit below other cases) to the top and HOLDS it for up to 8 s —
  // checked on a timer, not only on resize, because a reset of the scroll
  // position changes no size — and lets go the moment the visitor scrolls,
  // taps or types. Once per mount: a refresh after each pick must not yank.
  const loaded = load.state === "ok";
  const focusDone = useRef(false);
  const [focusSlug, setFocusSlug] = useState<string | null>(null);
  useEffect(() => {
    if (!loaded || focusDone.current) return;
    focusDone.current = true;
    const slug = focusChallenge ?? challengeFocusFromUrl(window.location.search, window.location.hash);
    if (!slug) return;
    setFocusSlug(slug);
    const target = () =>
      document.getElementById(challengeAnchorId(slug)) ?? document.getElementById("trophy-cases-more");
    const align = () => target()?.scrollIntoView?.({ block: "start" });
    align();
    const drifted = () => {
      const el = target();
      if (!el) return false;
      const want = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
      return Math.abs(el.getBoundingClientRect().top - want) > 8;
    };
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      clearInterval(tick);
      clearTimeout(timer);
      for (const ev of USER_SCROLL_EVENTS) window.removeEventListener(ev, stop);
    };
    const tick = setInterval(() => {
      if (drifted()) align();
    }, 200);
    for (const ev of USER_SCROLL_EVENTS) window.addEventListener(ev, stop, { passive: true });
    const timer = setTimeout(stop, 8000);
    return stop;
  }, [loaded, focusChallenge]);

  // "Enter with my N Dame pieces" / "Fill from my main case" (2026-11-07): the
  // first outside entrant filled his MAIN case with Dame and never entered.
  // Server-side copy re-checks every pin (copy-main route); this only reports.
  const copyFromMain = useCallback(
    async (caseId: string, title: string, entered: boolean): Promise<void> => {
      const res = await fetch("/api/profile/trophy-cases/copy-main", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ caseId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(`${entered ? `Entered ${title}, but ` : ""}couldn't copy your pieces: ${apiErrorMessage(data, res.status)}`, "info");
        return;
      }
      onToast(copyMainToast(title, data, entered), (data?.copied ?? 0) > 0 ? "success" : "info");
    },
    [onToast]
  );

  const enterWithMain = useCallback(
    async (ch: TrophyChallengeInfo) => {
      setBusy(true);
      try {
        const res = await fetch("/api/profile/trophy-cases", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ challengeSlug: ch.slug }),
        });
        const data = await res.json().catch(() => ({}));
        const caseId = data?.case?.id;
        if (!res.ok || typeof caseId !== "string") {
          onToast(apiErrorMessage(data, res.status), "info");
          return;
        }
        await copyFromMain(caseId, ch.title, true);
      } catch {
        onToast("Couldn't reach the server — try again.", "info");
      } finally {
        setBusy(false);
        await refresh();
      }
    },
    [copyFromMain, onToast, refresh]
  );

  const fillFromMain = useCallback(
    async (c: TrophyCaseData) => {
      if (!c.challenge) return;
      setBusy(true);
      try {
        await copyFromMain(c.id, c.challenge.title, false);
      } catch {
        onToast("Couldn't reach the server — try again.", "info");
      } finally {
        setBusy(false);
        await refresh();
      }
    },
    [copyFromMain, onToast, refresh]
  );

  // "Fill my case" (2026-11-08 weekend review): propose the pieces for the empty
  // slots (highest FMV, new editions first), confirm, then pin. The server gates
  // every piece exactly like a hand pin.
  const [shortBy, setShortBy] = useState<Record<string, FillShort>>({});
  // The share buttons render only with a public handle to build the URL on (see the
  // challenge-share block), so the completion toast points at them only then.
  const canShare = load.state === "ok" && !!load.username;

  const fillCase = useCallback(
    async (c: TrophyCaseData) => {
      if (!c.challenge) return;
      const title = c.challenge.title;
      setBusy(true);
      try {
        const post = (confirm: boolean) =>
          fetch("/api/profile/trophy-cases/fill", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ caseId: c.id, confirm }),
          });
        const res = await post(false);
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
          onToast(apiErrorMessage(d, res.status), "info");
          return;
        }
        const picks: FillPick[] = Array.isArray(d?.picks) ? d.picks : [];
        const short = typeof d?.short === "number" ? d.short : 0;
        const fs: FillShort = { short, team: teamShortOf(d?.team), panini: d?.paniniNotConsidered === true };
        setShortBy((m) => ({ ...m, [c.id]: fs }));
        if (picks.length === 0) {
          onToast(`None of your held pieces fit the empty slots. ${fillShortCopy(fs)}.`, "info");
          return;
        }
        if (!window.confirm(fillConfirmCopy(title, picks, short))) return;
        const done = await post(true);
        const dd = await done.json().catch(() => ({}));
        if (!done.ok) {
          onToast(apiErrorMessage(dd, done.status), "info");
          return;
        }
        const pinned = typeof dd?.pinned === "number" ? dd.pinned : 0;
        const left = typeof dd?.short === "number" ? dd.short : short;
        setShortBy((m) => ({ ...m, [c.id]: { short: left, team: teamShortOf(dd?.team), panini: fs.panini } }));
        onToast(
          left > 0 ? `Pinned ${pinned} — ${left} slot${left === 1 ? "" : "s"} still empty` : `Pinned ${pinned} — your ${title} entry is complete${canShare ? ". Share it from the buttons above your case." : ""}`,
          pinned > 0 ? "success" : "info"
        );
      } catch {
        onToast("Couldn't reach the server — try again.", "info");
      } finally {
        setBusy(false);
        await refresh();
      }
    },
    [onToast, refresh, canShare]
  );

  // 2026-12-13 (3J): chillez69 signed up, tapped Enter with no wallet saved and got an EMPTY picker twice before
  // finding the wallet form. The 12-12 hold covered only the ?challenge= link path; every picker this panel
  // opens goes through here. A KNOWN-empty wallet list says so instead (null = unknown and still opens).
  const noWalletSaved = savedChains != null && savedChains.length === 0;
  const openPicker = useCallback(
    (p: { c: TrophyCaseData; slot: number }) => {
      if (noWalletSaved) {
        onToast("Add your wallet first — your Case is picked from the Moments it holds.", "info");
        return;
      }
      setPick(p);
    },
    [noWalletSaved, onToast]
  );

  // "Enter" (2026-11-08): entering used to create an EMPTY case and stop there.
  // Both outside entrants that evening skipped it, filled their MAIN case one
  // modal per slot with the search box reset each time, then copied it over —
  // and said so ("I had to search each time", "only let me select one at a
  // time"). Entering now opens the challenge's picker straight away:
  // pre-searched for its player, every empty slot fillable in one go.
  const enterAndPick = useCallback(
    async (ch: TrophyChallengeInfo) => {
      setBusy(true);
      let created = false;
      try {
        const res = await fetch("/api/profile/trophy-cases", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ challengeSlug: ch.slug }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          onToast(apiErrorMessage(data, res.status), "info");
          return;
        }
        created = true;
        onToast(`Entered ${ch.title}`, "success");
      } catch {
        onToast("Couldn't reach the server — try again.", "info");
      } finally {
        setBusy(false);
      }
      if (!created) return;
      const cases = await refresh();
      const entry = cases?.find((c) => c.challenge?.slug === ch.slug);
      if (entry) openPicker({ c: entry, slot: 1 });
    },
    [onToast, refresh, openPicker]
  );

  // "Use my Dame Time case" from the MAIN-case picker (2026-11-08 weekend review):
  // open the entry's picker on its first empty slot, entering the challenge first
  // when the owner hasn't yet. Once per request (`n`).
  const handledRequest = useRef<number | null>(null);
  useEffect(() => {
    if (!openRequest || load.state !== "ok" || handledRequest.current === openRequest.n) return;
    // 2026-12-12: no wallet saved (a KNOWN empty list — null is unknown and proceeds) means the picker would
    // open empty. Hold the request unhandled; saving a wallet changes savedChains and re-runs this effect.
    if (savedChains != null && savedChains.length === 0) return;
    handledRequest.current = openRequest.n;
    const entry = load.cases.find((c) => c.challenge?.slug === openRequest.slug);
    if (entry) {
      const free = openSlotsOf(entry.slabs.map((s) => s.slot));
      if (free.length > 0) setPick({ c: entry, slot: free[0] });
      document.getElementById(challengeAnchorId(openRequest.slug))?.scrollIntoView?.({ block: "start" });
      return;
    }
    const ch = (load.challenges ?? []).find((x) => x.slug === openRequest.slug);
    if (ch) void enterAndPick(ch);
  }, [openRequest, load, enterAndPick, savedChains]);

  const send = useCallback(
    async (url: string, method: string, body: unknown, okText: string): Promise<boolean> => {
      setBusy(true);
      try {
        const res = await fetch(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          onToast(apiErrorMessage(data, res.status), "info");
          return false;
        }
        onToast(okText, "success");
        await refresh();
        return true;
      } catch {
        onToast("Couldn't reach the server — try again.", "info");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [onToast, refresh]
  );

  if (load.state === "loading") {
    // On a challenge visit this slot is first on the page — hold it, so the
    // main case below doesn't paint in its place and then jump down.
    if (!focusChallenge) return null;
    return (
      <section className="rpc-section" id="trophy-cases-more" style={{ scrollMarginTop: 80 }}>
        <div className="rpc-section-title">More Trophy Cases</div>
        <div role="status" style={{ fontFamily: monoFont, fontSize: 12, color: "var(--rpc-text-muted)" }}>
          Loading your challenge…
        </div>
      </section>
    );
  }
  if (load.state === "failed") {
    return (
      <section className="rpc-section">
        <div className="rpc-section-title">More Trophy Cases</div>
        <div role="status" style={{ fontFamily: monoFont, fontSize: 12, color: "var(--rpc-text-muted)" }}>
          Couldn&rsquo;t load your other trophy cases. This is a loading problem — nothing was removed. Refresh to try again.
        </div>
      </section>
    );
  }

  const { cases, challenges } = load;
  const entered = new Set(cases.map((c) => c.challenge?.slug).filter(Boolean) as string[]);
  const joinable = (challenges ?? []).filter((ch) => !entered.has(ch.slug));
  const atCap = cases.length >= MAX_EXTRA_CASES;

  return (
    <section className="rpc-section" id="trophy-cases-more" data-tour-anchor="trophy-cases" style={{ scrollMarginTop: 80 }}>
      <style>{`
        @media (max-width: 768px) {
          .rpc-xcase-grid { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
        }
      `}</style>
      <div className="rpc-section-title">More Trophy Cases</div>
      <div style={{ fontFamily: monoFont, fontSize: 11, color: "var(--rpc-text-muted)", marginBottom: 14, lineHeight: 1.5 }}>
        Build themed cases beyond your main six, and enter challenges. They show on your public profile.
      </div>

      {/* Open challenges you haven't entered */}
      {joinable.map((ch) => (
        <div
          key={ch.id}
          id={challengeAnchorId(ch.slug)}
          data-focused={focusSlug === ch.slug ? "true" : undefined}
          style={{
            scrollMarginTop: 80,
            boxShadow: focusSlug === ch.slug ? "0 0 0 2px var(--rpc-red-border)" : undefined,
            display: "flex",
            gap: 12,
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            padding: "12px 14px",
            marginBottom: 14,
            borderRadius: 10,
            border: "1px solid var(--rpc-border)",
            background: "var(--rpc-surface)",
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: condensedFont, fontWeight: 800, fontSize: 16, letterSpacing: "0.04em", textTransform: "uppercase" }}>
              Challenge · {ch.title}
            </div>
            {ch.tagline && (
              <div style={{ fontFamily: monoFont, fontSize: 11, color: "var(--rpc-text-muted)", marginTop: 2 }}>{ch.tagline}</div>
            )}
            <div style={{ marginTop: 4 }}>
              <ChallengeCountdown endsAt={ch.ends_at} compact />
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {(() => {
              const n = mainCaseCandidates(mainPins, ch.rules).length;
              return n > 0 ? (
                <button
                  type="button"
                  data-testid="enter-with-main"
                  disabled={busy || atCap}
                  onClick={() => void enterWithMain(ch)}
                  style={{ ...btn, background: "var(--rpc-red-fill)", borderColor: "var(--rpc-red-fill)", color: "#fff" }}
                >
                  Enter with my {n} {ch.title} piece{n === 1 ? "" : "s"}
                </button>
              ) : null;
            })()}
            <Link href={`/trophy-challenges/${ch.slug}`} style={{ ...btn, textDecoration: "none" }}>
              See entries
            </Link>
            <button
              type="button"
              disabled={busy || atCap}
              onClick={() => void enterAndPick(ch)}
              style={{ ...btn, borderColor: "var(--rpc-red-border)", color: "var(--rpc-red-text)" }}
            >
              Enter
            </button>
          </div>
        </div>
      ))}

      {cases.map((c) => (
        <CaseBlock
          key={c.id}
          c={c}
          focused={!!c.challenge && c.challenge.slug === focusSlug}
          board={load.board}
          username={load.username}
          busy={busy}
          onPick={(slot) => openPicker({ c, slot })}
          onRemove={(slot) =>
            send("/api/profile/trophy", "DELETE", { slot, caseId: c.id }, "Trophy removed")
          }
          onRename={(name) => send("/api/profile/trophy-cases", "PATCH", { caseId: c.id, name }, "Case renamed")}
          onDelete={() => send("/api/profile/trophy-cases", "DELETE", { caseId: c.id }, "Case deleted")}
          onNoteSaved={() => void refresh()}
          mainCandidates={
            c.challenge
              ? mainCaseCandidates(mainPins, c.challenge.rules, new Set(c.slabs.map((sl) => String(sl.moment_id)))).length
              : 0
          }
          onFillFromMain={() => void fillFromMain(c)}
          onFillCase={() => void fillCase(c)}
          shortBy={shortBy[c.id] ?? null}
        />
      ))}

      {/* Start another NAMED case — behind a button, so it never reads as the save
          step for the case above it (every pick saves on its own). */}
      {!startingCase ? (
        <button
          type="button"
          disabled={busy || atCap}
          onClick={() => setStartingCase(true)}
          style={{ ...btn, marginTop: 6 }}
          aria-expanded={false}
        >
          {atCap ? `Limit of ${MAX_EXTRA_CASES} extra cases reached` : "+ Start another case (named, your own theme)"}
        </button>
      ) : (
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!newName.trim()) return;
          if (await send("/api/profile/trophy-cases", "POST", { name: newName }, "Case created")) {
            setNewName("");
            setStartingCase(false);
          }
        }}
        style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 6 }}
      >
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          maxLength={MAX_CASE_NAME_LEN}
          placeholder={atCap ? `Limit of ${MAX_EXTRA_CASES} extra cases reached` : "New case name, e.g. Rookie Class"}
          disabled={busy || atCap}
          aria-label="New trophy case name"
          style={{
            flex: "1 1 220px",
            minWidth: 0,
            fontFamily: monoFont,
            fontSize: 12,
            padding: "8px 10px",
            borderRadius: 8,
            background: "var(--rpc-surface)",
            border: "1px solid var(--rpc-border)",
            color: "var(--rpc-text-primary)",
          }}
        />
        <button type="submit" disabled={busy || atCap || !newName.trim()} style={btn}>
          New case
        </button>
        <button type="button" onClick={() => { setStartingCase(false); setNewName(""); }} style={{ ...btn, color: "var(--rpc-text-muted)" }}>
          Cancel
        </button>
      </form>
      )}

      {pick && (
        <TrophyPickerModal
          slot={pick.slot}
          ownerKey={ownerKey}
          caseId={pick.c.id}
          challengeSlug={pick.c.challenge?.slug ?? null}
          title={pick.c.challenge ? pick.c.challenge.title : pick.c.name}
          initialQuery={pick.c.challenge ? (parseChallengeRules(pick.c.challenge.rules).playerNames[0] ?? "") : ""}
          onClose={() => setPick(null)}
          onPinned={async () => {
            setPick(null);
            await refresh();
            onToast("Trophy pinned", "success");
          }}
          pinnedMomentIds={pick.c.slabs.map((s) => s.moment_id)}
          replacingName={slotsOf(pick.c.slabs)[pick.slot - 1]?.player_name ?? null}
          openSlots={openSlotsOf(pick.c.slabs.map((s) => s.slot))}
          savedChains={savedChains}
          teamRule={pick.c.challenge ? parseChallengeRules(pick.c.challenge.rules).teamMinimum : null}
        />
      )}
    </section>
  );
}

function CaseBlock({
  c,
  focused,
  mainCandidates = 0,
  onFillFromMain,
  board,
  username,
  busy,
  onPick,
  onRemove,
  onRename,
  onDelete,
  onNoteSaved,
  onFillCase,
  shortBy = null,
}: {
  /** "Fill my case" — propose, confirm, pin (challenge entries only). */
  onFillCase?: () => void;
  /** Slots the last fill attempt could not cover from the owner's holdings. */
  shortBy?: FillShort | null;
  c: TrophyCaseData;
  board: BoardListing;
  username: string | null;
  busy: boolean;
  onPick: (slot: number) => void;
  onRemove: (slot: number) => void;
  onRename: (name: string) => Promise<boolean>;
  onDelete: () => void;
  onNoteSaved: () => void;
  focused?: boolean;
  /** Main-case pieces that look eligible and are not yet in this entry. */
  mainCandidates?: number;
  onFillFromMain?: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(c.name);
  const cells = slotsOf(c.slabs);
  const filled = c.slabs.length;
  const ch = c.challenge;

  return (
    <div
      id={ch ? challengeAnchorId(ch.slug) : undefined}
      data-focused={focused ? "true" : undefined}
      style={{
        marginBottom: 22,
        scrollMarginTop: 80,
        ...(focused ? { boxShadow: "0 0 0 2px var(--rpc-red-border)", borderRadius: 10, padding: 8 } : null),
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flexWrap: "wrap" }}>
          {renaming && !ch ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (await onRename(draft)) setRenaming(false);
              }}
              style={{ display: "flex", gap: 6 }}
            >
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                maxLength={MAX_CASE_NAME_LEN}
                aria-label="Trophy case name"
                style={{
                  fontFamily: monoFont,
                  fontSize: 12,
                  padding: "4px 8px",
                  borderRadius: 6,
                  background: "var(--rpc-surface)",
                  border: "1px solid var(--rpc-border)",
                  color: "var(--rpc-text-primary)",
                }}
              />
              <button type="submit" disabled={busy} style={{ ...btn, padding: "4px 10px" }}>Save</button>
              <button type="button" onClick={() => { setRenaming(false); setDraft(c.name); }} style={{ ...btn, padding: "4px 10px" }}>Cancel</button>
            </form>
          ) : (
            <div style={{ fontFamily: condensedFont, fontWeight: 800, fontSize: 18, letterSpacing: "0.04em", textTransform: "uppercase" }}>
              {c.name}
            </div>
          )}
          {ch && (
            <Link
              href={filled > 0 && board === "needs_username" ? "/profile/edit" : `/trophy-challenges/${ch.slug}`}
              role="status"
              style={{ fontFamily: monoFont, fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", color: filled > 0 ? "var(--rpc-success-text)" : "var(--rpc-text-muted)" }}
            >
              {/* Each pick saves itself; there is no save step and no name to give. */}
              {entryStatusCopy(filled, board)}
            </Link>
          )}
          {ch && filled < 6 && <ChallengeCountdown endsAt={ch.ends_at} compact />}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontFamily: monoFont, fontSize: 10, color: "var(--rpc-text-muted)", letterSpacing: "0.15em" }}>{filled} / 6</span>
          {!ch && !renaming && (
            <button type="button" disabled={busy} onClick={() => setRenaming(true)} style={{ ...btn, padding: "4px 10px" }}>
              Rename
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              const what = ch ? `your ${ch.title} entry` : `"${c.name}"`;
              if (window.confirm(`Delete ${what} and unpin its ${filled} trophies? Your main trophy case is not affected.`)) onDelete();
            }}
            style={{ ...btn, padding: "4px 10px", color: "var(--rpc-text-muted)" }}
          >
            Delete
          </button>
        </div>
      </div>
      {ch?.description && (
        <div style={{ fontFamily: monoFont, fontSize: 11, color: "var(--rpc-text-muted)", marginBottom: 10, lineHeight: 1.5 }}>
          {ch.description}
        </div>
      )}
      {/* Empty slots + Dame pieces sitting in the MAIN case → offer to copy
          them (the server re-checks each; see the copy-main route). */}
      {ch && filled < 6 && mainCandidates > 0 && onFillFromMain && (
        <button
          type="button"
          data-testid="fill-from-main"
          disabled={busy}
          onClick={onFillFromMain}
          style={{ ...btn, marginBottom: 12, borderColor: "var(--rpc-red-border)", color: "var(--rpc-red-text)" }}
        >
          Add {Math.min(mainCandidates, 6 - filled)} from my main case
        </button>
      )}
      {ch && filled < 6 && onFillCase && (
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
          <button
            type="button"
            data-testid="fill-my-case"
            disabled={busy}
            onClick={onFillCase}
            style={{ ...btn, background: "var(--rpc-red-fill)", borderColor: "var(--rpc-red-fill)", color: "#fff" }}
          >
            Fill my case ({6 - filled} left)
          </button>
          {shortBy && shortBy.short > 0 && (
            <span data-testid="fill-short" style={{ fontFamily: monoFont, fontSize: 11, color: "var(--rpc-text-secondary)" }}>
              {fillShortCopy(shortBy)}
              {(() => {
                const href = challengeShopHref(ch.rules);
                return href ? (
                  <>
                    {" "}·{" "}
                    <Link href={href} style={{ color: "var(--rpc-red-text)", textDecoration: "none" }}>
                      find more pieces →
                    </Link>
                  </>
                ) : null;
              })()}
            </span>
          )}
        </div>
      )}
      {/* Share THIS entry: its own page + card (/profile/<u>/trophy-case/<slug>).
          Only with something pinned and a public handle to build the URL on —
          a share of an empty case, or of a page that cannot exist, is no share. */}
      {ch && filled > 0 && username && (
        <div
          data-testid="challenge-share"
          style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 12 }}
        >
          <ShareProfileButtons
            username={username}
            trophyCount={filled}
            surface="trophy-case"
            challenge={{ slug: ch.slug, title: ch.title }}
            cardToken={pinsToken(c.slabs)}
            compact
          />
          <Link
            href={challengeCaseSharePath(username, ch.slug)}
            style={{ fontFamily: monoFont, fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}
          >
            View share page →
          </Link>
        </div>
      )}
      <div className="rpc-xcase-grid" style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 16 }}>
        {cells.map((s, i) => (
          <div key={c.id + "-" + i} style={{ display: "flex", flexDirection: "column" }}>
            <TrophySlab slab={s} slot={i + 1} mode="owner" onEmptyClick={onPick} onRemove={onRemove} />
            {s && <TrophyNoteEditor slot={i + 1} caseId={c.id} note={s.note} onSaved={onNoteSaved} />}
          </div>
        ))}
      </div>
    </div>
  );
}
