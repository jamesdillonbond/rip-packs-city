import type { SniperDeal } from "@/lib/sniper/types";
import { resolveViewUrl, resolveDapperUrl, trackClick } from "@/lib/sniper/helpers";
import { accentText } from "@/lib/accent-text"

// Outbound "View Listing" / "Dapper" action buttons for a sniper deal.
// Extracted verbatim in the Phase 1 refactor of the sniper page.
export function ActionCell({
  deal,
  accent,
  collectionSlug,
}: {
  deal: SniperDeal;
  accent: string;
  collectionSlug: string;
}) {
  const viewUrl = resolveViewUrl(deal, collectionSlug);
  const dapperUrl = resolveDapperUrl(deal, collectionSlug);
  if (!viewUrl && !dapperUrl) {
    return (
      <span className="rpc-mono" style={{ fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)" }}>
        —
      </span>
    );
  }
  return (
    <div style={{ display: "flex", gap: 6, alignItems: "center", justifyContent: "flex-end" }}>
      {viewUrl && (
        <a
          href={viewUrl}
          aria-label={`View listing for ${deal.playerName}`}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => trackClick(deal, null, { collection: collectionSlug, href: viewUrl, linkKind: "listing" })}
          className="rpc-btn-ghost"
          style={{ padding: "3px 8px", whiteSpace: "nowrap", textDecoration: "none", borderColor: `${accent}40`, color: accentText(accent) }}
        >
          View ↗
        </a>
      )}
      {dapperUrl && (
        <a
          href={dapperUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => trackClick(deal, null, { collection: collectionSlug, href: dapperUrl, linkKind: "dapper" })}
          className="rpc-btn-ghost"
          style={{ padding: "3px 8px", whiteSpace: "nowrap", textDecoration: "none", borderColor: `${accent}40`, color: accentText(accent) }}
        >
          Dapper ↗
        </a>
      )}
    </div>
  );
}
