import type { Metadata } from "next";
import { BRAND_TITLE_TEMPLATE, pageShareMetadata } from "@/lib/seo";

// /trades/block — the Trade Block (Trevor, 2026-11-02: "Browsing can be public"). The
// parent /trades layout is signed-in and noindex; the block's browse and listing pages are
// anon-readable at the proxy, so this layout re-opens indexing for them. A closed or
// expired listing turns itself back to noindex in its own generateMetadata.
const DESCRIPTION =
  "Collectors' trade listings on Rip Packs City: what they'd trade, what they want back. NBA Top Shot, NFL All Day, LaLiga Golazos, Disney Pinnacle and UFC Strike — asset for asset, no cash.";

export const metadata: Metadata = {
  // R31: object + template, so /trades/block/<code> and /mine keep the brand.
  title: { absolute: "Trade Block | Rip Packs City", template: BRAND_TITLE_TEMPLATE },
  description: DESCRIPTION,
  robots: { index: true, follow: true },
  alternates: { canonical: "/trades/block" },
  // 2026-12-10: the browse page's own share tags (it showed the homepage's).
  // ⚠ A child page inherits this block whole, `og:url` included, so a listing
  // restates its own in generateMetadata ([code]/page.tsx).
  ...pageShareMetadata({ title: "Trade Block", description: DESCRIPTION, path: "/trades/block" }),
};

export default function TradeBlockLayout({ children }: { children: React.ReactNode }) {
  return children;
}
