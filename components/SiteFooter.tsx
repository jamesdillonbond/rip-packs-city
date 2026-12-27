import Link from "next/link";
import RpcLogo from "@/components/RpcLogo";
import ThemeToggle from "@/components/ThemeToggle";
import { publishedChainsBadge, listedCollections } from "@/lib/collections";
import { CANDY_MLB_PUBLIC, PANINI_PUBLIC } from "@/lib/launch-flags";
import { IA_GROUPS, resolveHref, visibleItems, DEFAULT_COLLECTION } from "@/lib/ia";
import FooterLinkGroup from "@/components/FooterLinkGroup";

// 2026-12-25: the link columns fold at phone width (components/FooterLinkGroup.tsx has the
// measurement). The label and the open/closed rules live here, in a stylesheet a media query
// can reach, never inline.
const FOOTER_GROUP_CSS = `
.rpc-footer-group-label{font-size:var(--text-xs);letter-spacing:0.15em;text-transform:uppercase;color:var(--rpc-text-muted);margin-bottom:8px;}
.rpc-footer-group-toggle{display:none;}
.rpc-footer-group-links{display:flex;flex-direction:column;}
@media (max-width:640px){
  .rpc-footer-nav{display:block!important;padding:4px 24px!important;}
  .rpc-footer-group{border-bottom:1px solid var(--rpc-border);}
  .rpc-footer-group:last-child{border-bottom:none;}
  .rpc-footer-group-label{display:none;}
  .rpc-footer-group-toggle{display:flex;align-items:center;justify-content:space-between;width:100%;min-height:44px;padding:0;
    background:none;border:none;cursor:pointer;font-family:var(--font-mono);font-size:var(--text-xs);letter-spacing:0.15em;
    text-transform:uppercase;color:var(--rpc-text-secondary);}
  .rpc-footer-group[data-open="false"] .rpc-footer-group-links{display:none;}
  .rpc-footer-group-links{padding-bottom:10px;}
}
`;

// ⚠ EVERY <Link> IN THIS FILE CARRIES prefetch={false} (2026-12-26). The footer is about 60 links under
// every page. With Next's default, each one is fetched as soon as the footer scrolls into view: measured
// on production 5:05 to 5:20 PM PT 12-26, one visitor's 763 page views came with about 650 requests for
// EACH footer route (every Insights board, /about, /help, /leagues, /teams, each collection's overview),
// roughly 60 requests a page view, and that visitor was 86 % of all requests while the month's included
// request allowance was used up. prefetch={false} changes nothing a crawler or a screen reader sees: the
// <a href> is in the server HTML either way, so the internal-link equity this footer exists for is
// untouched. What it costs: a click on a footer link waits for a normal navigation.
// Pinned in __tests__/component-SiteFooter.test.tsx. The header's links are a separate decision.
// IA Phase 2 (2026-11-06): the footer renders the same job groups the header
// does, from lib/ia.ts — public items only (the footer is anon-facing and a
// server component), collection-scoped hrefs resolved to the default
// collection. Insights keeps its curated, flag-gated SEO column below (those
// boards are the crawl-equity targets); the other four groups get a column each.
const FOOTER_GROUP_IDS = ["market", "packs", "collectors", "trade"] as const;

// Public Insights surfaces worth crawling — the highest-depth boards. Linked
// here so every page that mounts the footer (all ~18K entity pages, overview,
// home, etc.) passes internal link equity into the /insights hubs and the
// per-collection overviews. SEO internal-linking pass, 2026-06-05.
const INSIGHTS_LINKS: Array<{ href: string; label: string }> = [
  { href: "/insights", label: "All Insights" },
  { href: "/insights/squeeze", label: "Squeeze Board" },
  { href: "/insights/deals", label: "Below FMV" },
  { href: "/insights/first-mint", label: "First-Mint Trophies" },
  { href: "/insights/rookies", label: "Rookie Index" },
  { href: "/insights/market", label: "The RPC Index" },
  { href: "/insights/pack-reality", label: "Pack Reality" },
  // STAGED — rides CANDY_MLB_PUBLIC so the footer never links a board that
  // 302s to /login. A brand-new surface has zero backlinks, so a site-wide
  // footer link is its single highest-leverage internal-linking entry point
  // (see memory: rpc-seo-internal-linking-lever).
  ...(CANDY_MLB_PUBLIC ? [{ href: "/insights/candy-mlb", label: "Candy MLB ICONs" }] : []),
  // Same treatment for Panini (added 2026-08-01): the board went live with no
  // footer entry at all, so a brand-new surface with zero backlinks had no
  // site-wide internal link pointing at it — the single highest-leverage one
  // available. Rides PANINI_PUBLIC so it can never link a board that 302s.
  ...(PANINI_PUBLIC ? [{ href: "/insights/panini-squeeze", label: "Panini WC Squeeze" }] : []),
];

const FOOTER_LINK_STYLE: React.CSSProperties = {
  color: "var(--rpc-text-muted)",
  textDecoration: "none",
  fontSize: "var(--text-xs)",
  letterSpacing: "0.04em",
  lineHeight: 1.9,
};

/** The copyright year, in Pacific time (the business's zone, not the server's UTC). */
export function footerCopyrightYear(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric" }).format(now);
}

export default function SiteFooter() {
  // Public per-collection front doors — derived from the registry so a newly
  // published collection appears automatically.
  const collectionLinks = listedCollections().map((c) => ({
    href: `/${c.id}/overview`,
    label: c.label,
  }));
  // Chain attribution derived from the registry — see publishedChainsBadge().
  // Renders "BUILT ON FLOW" today; becomes "BUILT ON FLOW + SOLANA" when the
  // candy-mlb registry entry is published. Fixes P4 (a Solana-backed board
  // footer-claiming "BUILT ON FLOW") without deleting real provenance.
  const chainBadge = publishedChainsBadge();

  return (
    <footer
      style={{
        background: "var(--rpc-surface)",
        borderTop: "1px solid var(--rpc-border)",
        fontFamily: "var(--font-mono)",
        fontSize: "var(--text-sm)",
        color: "var(--rpc-text-muted)",
      }}
    >
      <div
        className="rpc-footer-top"
        style={{
          maxWidth: "var(--max-width)",
          margin: "0 auto",
          padding: "24px 24px 16px",
        }}
      >
        {/* Left — Logo + wordmark */}
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <RpcLogo size={28} />
          <div>
            <div
              style={{
                fontSize: "var(--text-xs)",
                letterSpacing: "0.15em",
                color: "var(--rpc-text-muted)",
                marginTop: 2,
              }}
            >
              COLLECTOR INTELLIGENCE PLATFORM
            </div>
          </div>
        </div>

        {/* Right — Theme toggle + Social + Flow badge. The toggle also lives in
            the app header, but public surfaces (share, blog, entity pages) only
            mount the footer — this is their access point. */}
        <div style={{ display: "flex", alignItems: "center", gap: 16, justifyContent: "flex-end" }}>
          <ThemeToggle />
          <a
            href="https://twitter.com/RipPacksCity"
            target="_blank"
            rel="noopener noreferrer"
            style={{
              color: "var(--rpc-text-muted)",
              textDecoration: "none",
              letterSpacing: "0.1em",
              fontSize: "var(--text-xs)",
            }}
          >
            @RIPPACKSCITY
          </a>
          <span
            style={{
              background: "var(--rpc-surface-raised)",
              border: "1px solid var(--rpc-border)",
              borderRadius: "var(--radius-sm)",
              padding: "2px 8px",
              fontSize: "var(--text-xs)",
              letterSpacing: "0.1em",
              color: "var(--rpc-text-muted)",
            }}
          >
            {chainBadge}
          </span>
        </div>
      </div>

      {/* Explore — internal links into the public Insights hubs + per-collection
          overviews. Renders on every footer-bearing page so the entity corpus
          and the insights surfaces are reachable by a crawler from anywhere. */}
      <style>{FOOTER_GROUP_CSS}</style>
      <nav
        aria-label="Explore Rip Packs City"
        className="rpc-footer-nav"
        style={{
          borderTop: "1px solid var(--rpc-border)",
          padding: "18px 24px",
          maxWidth: "var(--max-width)",
          margin: "0 auto",
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: 20,
        }}
      >
        {FOOTER_GROUP_IDS.map((id) => {
          const g = IA_GROUPS.find((x) => x.id === id)!;
          return (
            <FooterLinkGroup key={g.id} label={g.label} groupId={g.id}>
              {visibleItems(g, false).map((l) => (
                <Link prefetch={false} key={l.href} href={resolveHref(l.href, DEFAULT_COLLECTION, l.page)} style={FOOTER_LINK_STYLE}>
                  {l.label}
                </Link>
              ))}
            </FooterLinkGroup>
          );
        })}

        <FooterLinkGroup label="Insights">
          {INSIGHTS_LINKS.map((l) => (
            <Link prefetch={false} key={l.href} href={l.href} style={FOOTER_LINK_STYLE}>
              {l.label}
            </Link>
          ))}
        </FooterLinkGroup>

        <FooterLinkGroup label="Collections">
          {collectionLinks.map((l) => (
            <Link prefetch={false} key={l.href} href={l.href} style={FOOTER_LINK_STYLE}>
              {l.label}
            </Link>
          ))}
        </FooterLinkGroup>
      </nav>

      {/* Bottom strip */}
      <div
        className="rpc-footer-bottom"
        style={{
          borderTop: "1px solid var(--rpc-border)",
          padding: "10px 24px",
          maxWidth: "var(--max-width)",
          margin: "0 auto",
          fontSize: "var(--text-xs)",
          color: "var(--rpc-text-secondary)",
          letterSpacing: "0.1em",
        }}
      >
        {/* 2026-12-23: the year is read at render, in Pacific time. It was the
            literal 2026, which would have been a year stale on January 1.
            suppressHydrationWarning: the home page hydrates this footer, and a
            page cached before midnight would otherwise disagree with the
            browser for one render. */}
        <span suppressHydrationWarning>&copy; {footerCopyrightYear()} RIP PACKS CITY</span>
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
          <Link prefetch={false} href="/about" style={{ color: "var(--rpc-text-secondary)", textDecoration: "none" }}>ABOUT</Link>
          {/* HELP (2026-10-24): FAQ + the contact email, which until then lived
              only inside /privacy and /terms. */}
          <Link prefetch={false} href="/help" style={{ color: "var(--rpc-text-secondary)", textDecoration: "none" }}>HELP &amp; CONTACT</Link>
          {/* 2026-11-27: beginner's guide (collectibles, blockchains, wallets, funding). */}
          <Link prefetch={false} href="/help/new-to-collecting" style={{ color: "var(--rpc-text-secondary)", textDecoration: "none" }}>NEW TO COLLECTING</Link>
          {/* PRICING left the footer 2026-09-07 (Trevor): it was the site's #1
              internal-link target (27,566 links in Search Console) for a page
              that says the product is free. The page stays live for the
              upgrade_url paths that name it; it is just no longer advertised. */}
          <Link prefetch={false} href="/legal/fmv-methodology" style={{ color: "var(--rpc-text-secondary)", textDecoration: "none" }}>FMV METHODOLOGY</Link>
          <Link prefetch={false} href="/terms" style={{ color: "var(--rpc-text-secondary)", textDecoration: "none" }}>TERMS</Link>
          {/* 2026-11-20 → 2026-12-20: /privacy promises a material change is
              "flagged on the home page", and this link carried a dated "updated"
              suffix for the email open-tracking disclosure. The window ended, so the
              suffix was dropped 2026-12-24. Flag the next material change here
              the same way, with an end date. */}
          <Link prefetch={false} href="/privacy" style={{ color: "var(--rpc-text-secondary)", textDecoration: "none" }}>PRIVACY</Link>
        </div>
      </div>

      {/* FMV disclaimer strip — surfaces "not investment advice" globally
          per the Phase 1 legal review. Same copy + methodology link as the
          inline FmvDisclaimer component used on per-page price displays;
          this footer placement is the catch-all so the disclosure fires on
          every surface even if a specific tile drops the inline variant. */}
      <div
        style={{
          borderTop: "1px solid var(--rpc-border)",
          padding: "10px 24px",
          maxWidth: "var(--max-width)",
          margin: "0 auto",
          fontSize: "var(--text-xs)",
          color: "var(--rpc-text-secondary)",
          letterSpacing: "0.06em",
          textAlign: "center",
        }}
      >
        FMV is for informational purposes only — not investment advice. Marketplaces are
        volatile; past prices do not predict future prices. {" "}
        <Link prefetch={false} href="/legal/fmv-methodology" style={{ color: "var(--rpc-text-muted)", textDecoration: "underline", textDecorationStyle: "dotted" }}>
          How is FMV calculated?
        </Link>
      </div>

      {/* Source credit (2026-12-18). Top Shot's builder page asks every tool that reads its
          public API to credit the source in the UI with this wording. It sits beside the
          independence line so a credit is never read as an endorsement; the estimates
          (FMV and the rest) are RPC's own and are said to be. */}
      <div
        data-testid="footer-source-credit"
        style={{
          borderTop: "1px solid var(--rpc-border)",
          padding: "10px 24px",
          maxWidth: "var(--max-width)",
          margin: "0 auto",
          fontSize: "var(--text-xs)",
          color: "var(--rpc-text-secondary)",
          letterSpacing: "0.06em",
          textAlign: "center",
        }}
      >
        Top Shot Moment, listing, sale and pack data: Data from NBA Top Shot. FMV and other
        estimates are Rip Packs City&apos;s own. Rip Packs City is independent and is not
        affiliated with or endorsed by NBA Top Shot or Dapper Labs.{" "}
        <Link prefetch={false} href="/about" style={{ color: "var(--rpc-text-muted)", textDecoration: "underline", textDecorationStyle: "dotted" }}>
          About RPC
        </Link>
      </div>

      <div
        style={{
          padding: "8px 24px 12px",
          maxWidth: "var(--max-width)",
          margin: "0 auto",
          fontFamily: "var(--font-mono)",
          fontSize: "var(--text-xs)",
          color: "var(--rpc-text-muted)",
          textAlign: "center",
        }}
      >
        Built in <span style={{ color: "var(--rpc-red-text)" }}>Rip City</span> for the Flow collectibles community.
      </div>
    </footer>
  );
}
