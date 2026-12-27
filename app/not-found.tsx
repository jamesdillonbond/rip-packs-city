import Link from "next/link";
import ThemeReassert from "@/components/ThemeReassert"
import type { Metadata } from "next";

// 2026-11-06 (Search Console: 61 "Duplicate without user-selected canonical"
// + 17 "Google chose different canonical" rows): Next places the not-found
// metadata LAST in the layout chain, so whatever this object leaves unset is
// inherited from the layouts above the 404 — and the collection layout sets a
// canonical, og:url and og:title naming the COLLECTION ROOT, while the root
// layout says `index, follow`. Live, every 404 under /<collection>/* (a purged
// UUID edition key, an unknown set) answered with
//   <link rel="canonical" href="/nba-top-shot"> · og:url /nba-top-shot ·
//   og:title "NBA Top Shot Analytics" · <meta robots "index, follow">
// beside Next's own noindex — a 404 claiming to be a duplicate of the hub.
// Setting these keys to null here clears them for every 404 site-wide
// (resolveAlternates / resolveOpenGraph / resolveTwitter all return null for a
// null source); `robots` overrides the root's index,follow. The page's own
// generateMetadata is NOT applied on notFound(), so NOT_FOUND_METADATA in
// lib/seo.ts cannot do this job — this file is the only place that can.
export const metadata: Metadata = {
  title: "404",
  description: "The page you're looking for isn't here.",
  robots: { index: false, follow: false },
  alternates: null,
  openGraph: null,
  twitter: null,
};

export default function NotFound() {
  return (
    <main
      data-rpc-not-found
      style={{
        minHeight: "100vh",
        background: "transparent",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        padding: "48px 24px",
        gap: 18,
      }}
    >
      <ThemeReassert />
      <div
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: "var(--text-sm)",
          letterSpacing: "0.3em",
          textTransform: "uppercase",
          color: "var(--rpc-text-muted)",
        }}
      >
        404
      </div>

      <h1
        style={{
          fontFamily: "var(--font-display)",
          fontWeight: 900,
          fontSize: "clamp(48px, 9vw, 96px)",
          letterSpacing: "0.04em",
          textTransform: "uppercase",
          lineHeight: 1,
          color: "var(--rpc-text-primary)",
          margin: 0,
        }}
      >
        <span className="sr-only">Page not found. </span>
        Bingo Bango Bongo
      </h1>

      <p
        style={{
          fontFamily: "var(--font-body)",
          fontSize: 16,
          lineHeight: 1.5,
          color: "var(--rpc-text-secondary)",
          maxWidth: 480,
          margin: 0,
        }}
      >
        But the page you&apos;re looking for isn&apos;t here.
      </p>

      {/* 2026-10-24: a dead end offered only "home". The places a lost collector
          most often meant to go, one tap each. */}
      <nav aria-label="Popular pages" style={{ display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "center", marginTop: 4 }}>
        {[
          { href: "/market", label: "Market" },
          { href: "/sniper", label: "Sniper" },
          { href: "/insights", label: "Insights" },
          { href: "/teams", label: "Teams" },
          { href: "/help", label: "Help" },
        ].map((l) => (
          <Link
            key={l.href}
            href={l.href}
            className="rpc-tap44"
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              letterSpacing: "0.12em",
              textTransform: "uppercase",
              color: "var(--rpc-text-primary)",
              border: "1px solid var(--rpc-border-hover)",
              borderRadius: "var(--radius-sm)",
              padding: "10px 14px",
              textDecoration: "none",
            }}
          >
            {l.label}
          </Link>
        ))}
      </nav>

      <Link prefetch={false}
        href="/"
        style={{
          marginTop: 8,
          fontFamily: "var(--font-body)",
          fontSize: 14,
          color: "var(--rpc-text-muted)",
          textDecoration: "underline",
          textUnderlineOffset: 4,
        }}
      >
        Back to{" "}
        <span style={{ color: "var(--rpc-red-text)" }}>Rip City</span>
      </Link>
    </main>
  );
}
