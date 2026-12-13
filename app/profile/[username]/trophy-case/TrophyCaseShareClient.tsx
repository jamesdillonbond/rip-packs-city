"use client";

// The shareable trophy-case surface.
//
// Renders the six Moments large, with the collector's caption under each — the
// captions are the whole reason this page reads differently from a grid of
// thumbnails, and they are the one thing on a trophy the collector wrote
// themselves.
//
// ⚠ It reuses `TrophySlab` in `public` mode rather than drawing its own tiles.
// The slab already carries the tier holo, badge art, serial/FMV footer and the
// caption; a second renderer here would drift from the profile page the first
// time either changed, and a visitor arriving from a shared link would see a
// different case than the one the owner arranged.

import { useEffect, useState } from "react";
import Link from "next/link";
import RpcLogo from "@/components/RpcLogo";
import TrophySlab, { type TrophySlabData } from "@/components/TrophySlab";
import ShareProfileButtons from "@/components/profile/ShareProfileButtons";
import { accentFill, accentText, labelOn } from "@/lib/accent-text"
import { challengeEntryHref } from "@/lib/trophy/challenge-link"
import { pinsToken } from "@/lib/og/card-url"
import { track } from "@/lib/telemetry/track"
import ChallengeCountdown from "@/components/profile/ChallengeCountdown"

const MONO = "var(--font-mono)";
const DISPLAY = "var(--font-display)";

export default function TrophyCaseShareClient({
  username,
  displayName,
  accentColor,
  trophies,
  readFailed,
  challenge = null,
}: {
  /** Set on /profile/<u>/trophy-case/<slug>: this page is ONE challenge entry
   *  (e.g. Dame Time), not the main case — its title, its share link, its CTA. */
  /** `endsAt` drives the "Closes in …" line beside the entry CTA (2026-11-09). */
  challenge?: { slug: string; title: string; endsAt?: string | null } | null;
  username: string;
  displayName: string;
  accentColor: string | null;
  trophies: Array<Record<string, unknown>>;
  /** The read errored — distinct from "this collector has pinned nothing". */
  readFailed: boolean;
}) {
  const accent = accentColor || "var(--rpc-red)";

  // Viewer's auth id, so a share from THIS page carries the same &ref= the
  // dashboard and profile shares do (the referral loop was only wired on those
  // two — the page built for sharing was the one that dropped it). Anonymous
  // viewers stay null; the ref is only meaningful for the owner sharing their
  // own case, and the server ignores self-referral anyway.
  const [viewerId, setViewerId] = useState<string | null>(null);
  // The viewer's PUBLIC handle (profile_bio.username, or null — never the Top
  // Shot name; see /api/profile/me 2026-09-02). Used only to tell the owner
  // apart from a visitor for copy: an owner looking at their own EMPTY case
  // should be sent to pin a trophy, not invited to "build your own" or to
  // share a page with nothing on it (re-QA 2026-09-03, qa0903b).
  const [viewerUsername, setViewerUsername] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (typeof fetch !== "function") return;
    try {
      fetch("/api/profile/me", { cache: "no-store" })
        .then(async (r) => {
          // A failed read leaves viewerId at its initial null — nothing is
          // CLAIMED from it (the ref is an optional attribution tag), so there
          // is no third state to render here.
          if (!r.ok || cancelled) return;
          const data = await r.json();
          if (cancelled) return;
          const id = data?.user?.id;
          setViewerId(typeof id === "string" && id ? id : null);
          const handle = data?.user?.username;
          setViewerUsername(typeof handle === "string" && handle ? handle : null);
        })
        .catch(() => {});
    } catch {
      // best-effort
    }
    return () => {
      cancelled = true;
    };
  }, []);

  const slabs = trophies
    .filter((t) => t && t.moment_id)
    .slice(0, 6) as unknown as TrophySlabData[];
  const isOwner = !!viewerUsername && viewerUsername.toLowerCase() === username.toLowerCase();
  // 2026-12-12 (3J launch night): 5 visitors arrived on alxo's shared 3J Case from X and every one left after
  // that single page — the only ENTER link sat under six slabs and the share buttons, three rows down on a
  // phone. A visitor now sees the way in before the slabs. Decided after hydration (client clock), so the
  // server never renders a "still open" claim about a Challenge that may have closed since the ISR build.
  const [challengeOpen, setChallengeOpen] = useState(false);
  useEffect(() => {
    if (!challenge) return;
    const end = challenge.endsAt ? Date.parse(challenge.endsAt) : NaN;
    // hydration-safe: inside useEffect — the server and first client render both have challengeOpen=false.
    setChallengeOpen(Number.isNaN(end) ? false : end > Date.now());
  }, [challenge]);
  // Nothing to share until something is pinned — and never a case we could
  // not read.
  const shareable = !readFailed && slabs.length > 0;

  return (
    <div style={{ minHeight: "100vh", background: "var(--rpc-black)", color: "var(--rpc-text-primary)" }}>
      <header
        style={{
          borderBottom: "1px solid var(--rpc-border)",
          position: "sticky",
          top: 0,
          zIndex: 50,
          // Theme-aware: the hardcoded dark rgba stayed black in light mode, where
          // --rpc-red-text flips to its light shade — FULL PROFILE → read 3.02:1
          // (axe, 2026-11-07). Same token GlobalSiteHeader uses.
          background: "var(--rpc-header-bg)",
          backdropFilter: "blur(20px)",
        }}
      >
        <div
          style={{
            maxWidth: 1100,
            margin: "0 auto",
            padding: "0 24px",
            height: 56,
            display: "flex",
            alignItems: "center",
            gap: 16,
          }}
        >
          <Link href="/" style={{ display: "flex", alignItems: "center", textDecoration: "none" }}>
            <RpcLogo size={30} />
          </Link>
          <div style={{ flex: 1 }} />
          <Link
            href={`/profile/${encodeURIComponent(username)}`}
            className="rpc-btn-ghost"
            style={{ textDecoration: "none", fontSize: 10 }}
          >
            FULL PROFILE →
          </Link>
        </div>
      </header>

      <main style={{ maxWidth: 1100, margin: "0 auto", padding: "40px 24px 64px" }}>
        <div style={{ textAlign: "center", marginBottom: 28 }}>
          <div
            style={{
              fontFamily: MONO,
              fontSize: 9,
              letterSpacing: "0.22em",
              color: "var(--rpc-text-muted)",
              textTransform: "uppercase",
            }}
          >
            🏆 {challenge ? challenge.title : "Trophy Case"}
          </div>
          <h1
            style={{
              fontFamily: DISPLAY,
              fontWeight: 900,
              fontSize: 34,
              letterSpacing: "0.05em",
              textTransform: "uppercase",
              lineHeight: 1.05,
              margin: "8px 0 6px",
            }}
          >
            {displayName}
          </h1>
          <Link
            href={`/profile/${encodeURIComponent(username)}`}
            style={{
              fontFamily: MONO,
              fontSize: 10,
              color: "var(--rpc-text-muted)",
              letterSpacing: "0.1em",
              textDecoration: "none",
            }}
          >
            @{username}
          </Link>
        </div>

        {challenge && challengeOpen && !isOwner && (
          <div
            data-testid="visitor-challenge-cta"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexWrap: "wrap",
              gap: 12,
              margin: "0 auto 28px",
              padding: "12px 16px",
              maxWidth: 640,
              borderRadius: 10,
              border: "1px solid var(--rpc-border)",
              background: "var(--rpc-surface)",
            }}
          >
            <span style={{ fontFamily: MONO, fontSize: 12, color: "var(--rpc-text-primary)", textAlign: "center" }}>
              Build your own {challenge.title} Case
            </span>
            {challenge.endsAt && <ChallengeCountdown endsAt={challenge.endsAt} compact />}
            <Link
              href={challengeEntryHref(challenge.slug)}
              onClick={() => track("trophy-share-cta-click", { surface: "challenge-case-top", challenge: challenge.slug, owner: false })}
              className="rpc-btn-primary"
              style={{
                textDecoration: "none",
                fontSize: 12,
                padding: "8px 16px",
                background: accentFill(accent),
                borderColor: accentFill(accent),
                color: labelOn(accent),
              }}
            >
              ENTER →
            </Link>
          </div>
        )}

        {readFailed ? (
          /* Says what is true — that WE could not read it — rather than making
             a claim about this collector's case out of our own outage. */
          <div
            style={{
              textAlign: "center",
              fontFamily: MONO,
              fontSize: 13,
              color: "var(--rpc-text-muted)",
              padding: "48px 0",
            }}
          >
            Couldn&rsquo;t load this {challenge ? `${challenge.title} case` : "trophy case"}. Refresh to try again.
          </div>
        ) : slabs.length === 0 ? (
          <div
            style={{
              textAlign: "center",
              fontFamily: MONO,
              fontSize: 13,
              color: "var(--rpc-text-muted)",
              padding: "48px 0",
            }}
          >
            {challenge ? `No ${challenge.title} pieces pinned yet.` : "No trophies pinned yet."}
            {isOwner && (
              <div style={{ marginTop: 14 }}>
                <Link
                  href={challenge ? challengeEntryHref(challenge.slug) : "/dashboard"}
                  data-owner-empty-cta
                  style={{ color: accentText(accent), textDecoration: "underline", textUnderlineOffset: 4, fontSize: 12 }}
                >
                  Pin your first trophy from your dashboard →
                </Link>
              </div>
            )}
          </div>
        ) : (
          <>
            <div
              className="rpc-case-grid"
              style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 20 }}
            >
              {slabs.map((s, i) => (
                <TrophySlab key={`case-${i}`} slab={s} slot={i + 1} mode="public" />
              ))}
            </div>
            {/* Two across on phones, never one. A six-slot case at one-wide is
                six screens of scrolling, and this is the page people ARRIVE on
                from a shared link — the whole case should be takeable in at a
                glance. Mirrors .rpc-trophy-grid on the profile page. */}
            <style>{`
              @media (max-width: 900px) { .rpc-case-grid { grid-template-columns: repeat(2, minmax(0,1fr)) !important; } }
            `}</style>
          </>
        )}

        <div
          style={{
            marginTop: 40,
            paddingTop: 28,
            borderTop: "1px solid var(--rpc-border)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 14,
          }}
        >
          {shareable && (
            <ShareProfileButtons
              username={username}
              trophyCount={slabs.length}
              surface="trophy-case"
              challenge={challenge}
              cardToken={pinsToken(slabs)}
              referrerId={viewerId}
              compact
            />
          )}
          {/* 2026-11-09 weekend review: the CTA had no reason to act NOW. The countdown
              is hydration-safe (renders nothing on the server) and says "Closed" after. */}
          {challenge?.endsAt && <ChallengeCountdown endsAt={challenge.endsAt} compact />}
          {challenge && (
            <Link
              href={`/trophy-challenges/${challenge.slug}`}
              style={{ fontFamily: MONO, fontSize: 11, letterSpacing: "0.1em", color: "var(--rpc-text-muted)" }}
            >
              See every {challenge.title} entry →
            </Link>
          )}
          <Link
            href={challenge ? challengeEntryHref(challenge.slug) : "/dashboard"}
            // 2026-11-08 weekend review: 8 visitors saw ONLY a shared Dame case and
            // none reached /login — but nothing recorded whether this was clicked,
            // so "nobody clicked" and "the click didn't convert" read the same.
            onClick={() => track("trophy-share-cta-click", { surface: challenge ? "challenge-case" : "main-case", challenge: challenge?.slug ?? null, owner: isOwner })}
            className="rpc-btn-primary"
            style={{
              textDecoration: "none",
              fontSize: 12,
              padding: "9px 20px",
              // Same pairing as ProfileClient's CTA: a raw accent under white read
              // 4.36:1 (brand red) or worse (any light team colour) — axe 2026-11-07.
              background: accentFill(accent),
              borderColor: accentFill(accent),
              color: labelOn(accent),
            }}
          >
            {challenge
              ? isOwner
                ? `EDIT YOUR ${challenge.title.toUpperCase()} CASE →`
                : `ENTER ${challenge.title.toUpperCase()} →`
              : isOwner
                ? "EDIT YOUR TROPHY CASE →"
                : "BUILD YOUR OWN TROPHY CASE →"}
          </Link>
        </div>
      </main>
    </div>
  );
}
