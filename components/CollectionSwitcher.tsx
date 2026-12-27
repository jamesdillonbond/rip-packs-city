"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type CollectionPage, listedCollections } from "@/lib/collections";
import { accentText } from "@/lib/accent-text";

interface CollectionSwitcherProps {
  activeCollectionId: string;
}

const KNOWN_PAGES: readonly CollectionPage[] = [
  "overview",
  "collection",
  "packs",
  "sniper",
  "badges",
  "sets",
  "market",
  "browse",
  "analytics",
];

function isCollectionPage(value: string): value is CollectionPage {
  return (KNOWN_PAGES as readonly string[]).includes(value);
}

function derivePageType(pathname: string | null): CollectionPage {
  // pathname looks like "/nba-top-shot/sniper"; we want the second segment.
  if (!pathname) return "overview";
  const parts = pathname.split("/").filter(Boolean);
  const candidate = parts[1] ?? "";
  return isCollectionPage(candidate) ? candidate : "overview";
}

export default function CollectionSwitcher({ activeCollectionId }: CollectionSwitcherProps) {
  const collections = listedCollections();
  const pathname = usePathname();
  const pageType = derivePageType(pathname);

  return (
    <div
      data-tour-anchor="collection-switcher"
      className="rpc-collection-switcher-row"
      style={{
        display: "flex",
        gap: 6,
        overflowX: "auto",
        padding: "8px 0 4px",
        scrollbarWidth: "none",
        msOverflowStyle: "none",
      }}
    >
      <style>{`
        .rpc-switcher-row::-webkit-scrollbar { display: none; }
        /* IA Phase 2 (2026-11-06): at md+ the site header carries the collection
           chip with the same seven destinations, so this row would be the second
           collection switcher on every collection page. It stays on phones, where
           the desktop header nav (and its chip) is hidden. */
        @media (min-width: 768px) { .rpc-collection-switcher-row { display: none !important; } }
      `}</style>
      <div className="rpc-switcher-row" style={{ display: "flex", gap: 6, overflowX: "auto", scrollbarWidth: "none" }}>
        {collections.map((col) => {
          const isActive = col.id === activeCollectionId;
          const supportsPage = col.pages.includes(pageType);
          const targetPath = `/${col.id}/${pageType}`;

          const chipStyle = {
            display: "flex",
            alignItems: "center",
            gap: 5,
            padding: "4px 10px",
            borderRadius: 20,
            border: isActive ? `1px solid ${col.accent}` : "1px solid var(--rpc-border-subtle)",
            background: isActive ? `${col.accent}18` : "transparent",
            color: isActive
              ? accentText(col.accent)
              : supportsPage
                ? "var(--rpc-text-muted)"
                : "var(--rpc-text-muted)",
            fontFamily: "var(--font-display)",
            fontWeight: 700 as const,
            fontSize: 11,
            letterSpacing: "0.06em",
            textTransform: "uppercase" as const,
            textDecoration: "none",
            whiteSpace: "nowrap" as const,
            flexShrink: 0,
            transition: "all 0.15s ease",
            opacity: supportsPage ? 1 : 0.4,
            cursor: supportsPage ? "pointer" : "not-allowed",
          };

          if (!supportsPage) {
            return (
              <span
                key={col.id}
                aria-disabled="true"
                title={`${col.shortLabel} doesn't have a ${pageType} page`}
                style={chipStyle}
              >
                <span style={{ fontSize: 13 }}>{col.icon}</span>
                {col.shortLabel}
              </span>
            );
          }

          return (
            // rpc-tap44: the pills measured 30px tall on 5 routes. They ARE the
            // cross-collection navigation, so the hit area goes to the floor;
            // the aria-disabled sibling above is not interactive and needs none.
            // Not prefetched (2026-12-26): each pill opens another collection's tab page, which is
            // rendered per request, so its prefetch returns the route tree and none of the page.
            <Link key={col.id} href={targetPath} prefetch={false} className="rpc-tap44" style={chipStyle}>
              <span style={{ fontSize: 13 }}>{col.icon}</span>
              {col.shortLabel}
            </Link>
          );
        })}
        {/* 2026-11-26: Panini and Candy each hold many leagues and brands — the map of where each lives. */}
        <Link
          href="/leagues"
          data-testid="collection-switcher-leagues"
          className="rpc-tap44"
          style={{ display: "flex", alignItems: "center", padding: "4px 10px", borderRadius: 20, border: "1px dashed var(--rpc-border-subtle)", color: "var(--rpc-text-muted)", fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 11, letterSpacing: "0.06em", textTransform: "uppercase", textDecoration: "none", whiteSpace: "nowrap", flexShrink: 0 }}
        >
          All leagues →
        </Link>
      </div>
    </div>
  );
}
